package com.project.devsphere.identity;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.identity.api.PublicEndpointRateLimitFilter;
import com.project.devsphere.identity.application.DistributedRateLimiter;
import com.project.devsphere.identity.application.OAuthException;
import com.project.devsphere.identity.application.OAuthService;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.identity.infrastructure.persistence.OAuthAccountRepository;
import org.springframework.transaction.support.TransactionTemplate;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.identity.infrastructure.oauth.OAuthProperties;
import com.project.devsphere.identity.infrastructure.oauth.OAuthProviderClient;
import com.project.devsphere.identity.infrastructure.oauth.OAuthStateStore;
import com.project.devsphere.operations.infrastructure.redis.EmbeddedResp2RedisServer;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "devsphere.database.manage-runtime-privileges=false",
        "devsphere.auth.mail.from=devsphere@example.test",
        "spring.mail.host=localhost",
        "spring.mail.port=2525",
        "devsphere.auth.mail.initial-delay-ms=600000",
        "devsphere.security.rate-limit.enabled=true",
        "devsphere.security.rate-limit.auth-per-ip-5m=100"
})
@AutoConfigureMockMvc
class OAuthAndUserProfileIntegrationTest {

    private static final String RUNTIME_TOKEN = UUID.randomUUID().toString();
    private static final String REDIS_AUTH_TOKEN = UUID.randomUUID().toString();
    private static final String GOOGLE_CLIENT_ID = "google-client-" + UUID.randomUUID();
    private static final String GOOGLE_CLIENT_SECRET = "google-runtime-" + UUID.randomUUID();
    private static final String GITHUB_CLIENT_ID = "github-client-" + UUID.randomUUID();
    private static final String GITHUB_CLIENT_SECRET = "github-runtime-" + UUID.randomUUID();

    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7")
            .withCommand("postgres", "-c", "max_connections=300")
            .withEnv("DATABASE_USER", "devsphere_app")
            .withEnv("DATABASE_PASSWORD", RUNTIME_TOKEN)
            .withCopyFileToContainer(
                    MountableFile.forHostPath(Path.of("infra/postgres/runtime-role.sql").toAbsolutePath()),
                    "/docker-entrypoint-initdb.d/010-runtime-role.sql"
            );

    private static final EmbeddedResp2RedisServer REDIS_SERVER = new EmbeddedResp2RedisServer(REDIS_AUTH_TOKEN);
    private static final HttpServer MOCK_OAUTH_SERVER;
    private static final int MOCK_OAUTH_PORT;

    private static final Map<String, String> CODE_TO_CHALLENGE = new ConcurrentHashMap<>();
    private static final Map<String, String> TOKEN_TO_PROVIDER_USER = new ConcurrentHashMap<>();
    private static final AtomicReference<MockGoogleProfile> NEXT_GOOGLE_PROFILE = new AtomicReference<>();
    private static final AtomicReference<MockGitHubProfile> NEXT_GITHUB_PROFILE = new AtomicReference<>();
    private static final AtomicBoolean REJECT_NEXT_CODE_EXCHANGE = new AtomicBoolean(false);

    record MockGoogleProfile(String sub, String email, boolean emailVerified, String name, String picture) {}
    record MockGitHubProfile(long id, String login) {}

    static {
        POSTGRES.start();
        try {
            REDIS_SERVER.start();
            MOCK_OAUTH_SERVER = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            MOCK_OAUTH_PORT = MOCK_OAUTH_SERVER.getAddress().getPort();
            configureMockOAuthRoutes(MOCK_OAUTH_SERVER);
            MOCK_OAUTH_SERVER.start();
        } catch (IOException ex) {
            throw new IllegalStateException("Failed to start test dependencies", ex);
        }
    }

    @AfterAll
    static void shutdown() {
        MOCK_OAUTH_SERVER.stop(0);
        REDIS_SERVER.stop();
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.hikari.maximum-pool-size", () -> 5);
        registry.add("spring.datasource.hikari.minimum-idle", () -> 1);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);

        SecureRandom random = new SecureRandom();
        registry.add("devsphere.auth.session.signing-key", () -> randomBase64Key(random));
        registry.add("devsphere.auth.otp.hmac-key", () -> randomBase64Key(random));
        registry.add("devsphere.auth.otp.encryption-key", () -> randomBase64Key(random));

        registry.add("devsphere.redis.enabled", () -> "true");
        registry.add("devsphere.redis.host", () -> "127.0.0.1");
        registry.add("devsphere.redis.port", REDIS_SERVER::getPort);
        registry.add("devsphere.redis.password", () -> REDIS_AUTH_TOKEN);

        String baseUrl = "http://127.0.0.1:" + MOCK_OAUTH_PORT;
        registry.add("devsphere.auth.oauth.allow-loopback", () -> "true");
        registry.add("devsphere.auth.oauth.google.enabled", () -> "true");
        registry.add("devsphere.auth.oauth.google.client-id", () -> GOOGLE_CLIENT_ID);
        registry.add("devsphere.auth.oauth.google.client-secret", () -> GOOGLE_CLIENT_SECRET);
        registry.add("devsphere.auth.oauth.google.redirect-uri", () -> "http://127.0.0.1:3000/auth/google/callback");
        registry.add("devsphere.auth.oauth.google.auth-url", () -> baseUrl + "/google/auth");
        registry.add("devsphere.auth.oauth.google.token-url", () -> baseUrl + "/google/token");
        registry.add("devsphere.auth.oauth.google.userinfo-url", () -> baseUrl + "/google/userinfo");

        registry.add("devsphere.auth.oauth.github.enabled", () -> "true");
        registry.add("devsphere.auth.oauth.github.client-id", () -> GITHUB_CLIENT_ID);
        registry.add("devsphere.auth.oauth.github.client-secret", () -> GITHUB_CLIENT_SECRET);
        registry.add("devsphere.auth.oauth.github.redirect-uri", () -> "http://127.0.0.1:3000/auth/github/callback");
        registry.add("devsphere.auth.oauth.github.auth-url", () -> baseUrl + "/github/auth");
        registry.add("devsphere.auth.oauth.github.token-url", () -> baseUrl + "/github/token");
        registry.add("devsphere.auth.oauth.github.user-url", () -> baseUrl + "/github/user");
    }

    private static String randomBase64Key(SecureRandom random) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private RedisRespClient redisClient;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private OAuthProperties oauthProperties;
    @Autowired private OAuthProviderClient oauthProviderClient;
    @Autowired private OAuthStateStore oauthStateStore;
    @Autowired private OAuthAccountRepository oauthAccountRepository;
    @Autowired private SessionService sessionService;
    @Autowired private AccessPolicy accessPolicy;
    @Autowired private AuditLogService auditLogService;
    @Autowired private TransactionTemplate transactionTemplate;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();

    @BeforeEach
    void resetState() throws Exception {
        if (!REDIS_SERVER.isRunning()) {
            REDIS_SERVER.start();
        }
        REDIS_SERVER.clearAll();
        if (redisClient.isCircuitOpen()) {
            Thread.sleep(550);
        }
        CODE_TO_CHALLENGE.clear();
        TOKEN_TO_PROVIDER_USER.clear();
        REJECT_NEXT_CODE_EXCHANGE.set(false);
        NEXT_GOOGLE_PROFILE.set(new MockGoogleProfile(
                "google-sub-default",
                "oauth-user@example.test",
                true,
                "OAuth User",
                "https://cdn.example.test/avatar.png"
        ));
        NEXT_GITHUB_PROFILE.set(new MockGitHubProfile(9001001L, "octocat-dev"));

        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
    }

    @Test
    void googleOAuthLoginCreatesUserIssuesSessionSetsCookieLogsAuditAndRejectsReplay() throws Exception {
        String email = "alice.oauth@example.test";
        NEXT_GOOGLE_PROFILE.set(new MockGoogleProfile("g-sub-alice-1", email, true, "Alice OAuth", "https://example.test/a.png"));

        MvcResult startRes = mvc.perform(get("/api/v1/auth/google/start").secure(true))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.provider").value("GOOGLE"))
                .andExpect(jsonPath("$.expiresInSeconds").value(600))
                .andReturn();

        JsonNode startJson = json.readTree(startRes.getResponse().getContentAsString());
        String state = startJson.get("state").asText();
        String authUrl = startJson.get("authorizationUrl").asText();
        assertThat(authUrl).contains("code_challenge_method=S256", "code_challenge=", "response_type=code");

        String code = registerExpectedPkceChallengeFromAuthUrl(authUrl);

        MvcResult callbackRes = mvc.perform(get("/api/v1/auth/google/callback").secure(true)
                        .param("code", code)
                        .param("state", state))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.newAccount").value(true))
                .andExpect(jsonPath("$.user.email").value(email))
                .andExpect(jsonPath("$.user.displayName").value("Alice OAuth"))
                .andExpect(jsonPath("$.user.systemRole").value("USER"))
                .andReturn();

        JsonNode loginJson = json.readTree(callbackRes.getResponse().getContentAsString());
        String accessToken = loginJson.get("accessToken").asText();
        UUID userId = UUID.fromString(loginJson.get("user").get("userId").asText());
        Cookie refreshCookie = callbackRes.getResponse().getCookie("__Secure-devsphere-refresh");
        assertThat(refreshCookie).isNotNull();
        assertThat(callbackRes.getResponse().getHeader(HttpHeaders.SET_COOKIE))
                .contains("Path=/api/v1/auth", "HttpOnly", "Secure", "SameSite=Lax");

        // Zero workspace or project memberships granted automatically
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM workspace_members WHERE user_id = ?", Integer.class, userId))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM project_members WHERE user_id = ?", Integer.class, userId))
                .isZero();

        // Audit log recorded cleanly
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_logs WHERE actor_id = ? AND action = 'OAUTH_GOOGLE_LOGIN'",
                Integer.class, userId)).isEqualTo(1);

        // Bearer token works on /api/v1/auth/me and /api/v1/users/me
        mvc.perform(get("/api/v1/auth/me").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.userId").value(userId.toString()));

        mvc.perform(get("/api/v1/users/me").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.email").value(email))
                .andExpect(jsonPath("$.hasPassword").value(false))
                .andExpect(jsonPath("$.oauthAccounts[0].provider").value("GOOGLE"));

        // State replay must be rejected with 401 OAUTH_STATE_INVALID
        mvc.perform(get("/api/v1/auth/google/callback").secure(true)
                        .param("code", code)
                        .param("state", state))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("OAUTH_STATE_INVALID"));

        // Second login returns newAccount=false for same user
        MvcResult start2 = mvc.perform(get("/api/v1/auth/google/start").secure(true))
                .andExpect(status().isOk()).andReturn();
        JsonNode start2Json = json.readTree(start2.getResponse().getContentAsString());
        String code2 = registerExpectedPkceChallengeFromAuthUrl(start2Json.get("authorizationUrl").asText());
        mvc.perform(get("/api/v1/auth/google/callback").secure(true)
                        .param("code", code2)
                        .param("state", start2Json.get("state").asText()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.newAccount").value(false))
                .andExpect(jsonPath("$.user.userId").value(userId.toString()));
    }

    @Test
    void googleOAuthRejectsWrongPkceUnverifiedEmailLockedAccountAndSubjectConflict() throws Exception {
        // 1. Wrong PKCE code_verifier -> fails code exchange
        MvcResult startWrongPkce = mvc.perform(get("/api/v1/auth/google/start").secure(true))
                .andExpect(status().isOk()).andReturn();
        JsonNode startWrongJson = json.readTree(startWrongPkce.getResponse().getContentAsString());
        String wrongState = startWrongJson.get("state").asText();
        String wrongCode = "code-" + UUID.randomUUID();
        CODE_TO_CHALLENGE.put(wrongCode, "non-matching-challenge");

        mvc.perform(get("/api/v1/auth/google/callback").secure(true)
                        .param("code", wrongCode)
                        .param("state", wrongState))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.code").value("OAUTH_PROVIDER_ERROR"));

        // 2. Unverified Google email -> 403 EMAIL_UNVERIFIED
        NEXT_GOOGLE_PROFILE.set(new MockGoogleProfile("g-sub-unverified", "unverified@example.test", false, "Unverified", null));
        MvcResult startUnverified = mvc.perform(get("/api/v1/auth/google/start").secure(true))
                .andExpect(status().isOk()).andReturn();
        JsonNode startUnverifiedJson = json.readTree(startUnverified.getResponse().getContentAsString());
        String unverifiedCode = registerExpectedPkceChallengeFromAuthUrl(startUnverifiedJson.get("authorizationUrl").asText());

        mvc.perform(get("/api/v1/auth/google/callback").secure(true)
                        .param("code", unverifiedCode)
                        .param("state", startUnverifiedJson.get("state").asText()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("EMAIL_UNVERIFIED"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE email = 'unverified@example.test'::citext", Integer.class))
                .isZero();

        // 3. Locked user -> 423 ACCOUNT_LOCKED
        UUID lockedUserId = createUser("locked.oauth@example.test", "Locked User", "USER", "LOCKED", true);
        NEXT_GOOGLE_PROFILE.set(new MockGoogleProfile("g-sub-locked", "locked.oauth@example.test", true, "Locked User", null));
        MvcResult startLocked = mvc.perform(get("/api/v1/auth/google/start").secure(true))
                .andExpect(status().isOk()).andReturn();
        JsonNode startLockedJson = json.readTree(startLocked.getResponse().getContentAsString());
        String lockedCode = registerExpectedPkceChallengeFromAuthUrl(startLockedJson.get("authorizationUrl").asText());

        mvc.perform(get("/api/v1/auth/google/callback").secure(true)
                        .param("code", lockedCode)
                        .param("state", startLockedJson.get("state").asText()))
                .andExpect(status().isLocked())
                .andExpect(jsonPath("$.code").value("ACCOUNT_LOCKED"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM auth_sessions WHERE user_id = ?", Integer.class, lockedUserId))
                .isZero();

        // 4. Subject conflict for existing linked Google email -> 409 OAUTH_ACCOUNT_CONFLICT
        UUID existingUserId = createUser("conflict.oauth@example.test", "Conflict User", "USER", "ACTIVE", true);
        jdbc.update("""
                INSERT INTO oauth_accounts (id, user_id, provider, provider_subject, provider_login)
                VALUES (?, ?, 'GOOGLE', 'g-sub-original', 'conflict.oauth@example.test')
                """, UUID.randomUUID(), existingUserId);

        NEXT_GOOGLE_PROFILE.set(new MockGoogleProfile("g-sub-different", "conflict.oauth@example.test", true, "Conflict User", null));
        MvcResult startConflict = mvc.perform(get("/api/v1/auth/google/start").secure(true))
                .andExpect(status().isOk()).andReturn();
        JsonNode startConflictJson = json.readTree(startConflict.getResponse().getContentAsString());
        String conflictCode = registerExpectedPkceChallengeFromAuthUrl(startConflictJson.get("authorizationUrl").asText());

        mvc.perform(get("/api/v1/auth/google/callback").secure(true)
                        .param("code", conflictCode)
                        .param("state", startConflictJson.get("state").asText()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("OAUTH_ACCOUNT_CONFLICT"));
    }

    @Test
    void githubLinkCannotOutliveTheSessionFamilyThatStartedIt() throws Exception {
        UUID userId = createUser("revoked-link@example.test", "Developer", "USER", "ACTIVE", true);
        String token = issueAccessToken(userId);
        var result = mvc.perform(get("/api/v1/auth/github/start").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk()).andReturn();
        JsonNode start = json.readTree(result.getResponse().getContentAsString());
        String code = registerExpectedPkceChallengeFromAuthUrl(start.get("authorizationUrl").asText());

        SessionService.Principal original = sessionService.authenticate(token).orElseThrow();
        UUID family = sessionService.list(original).getFirst().familyId();
        assertThat(sessionService.revoke(original, family)).isTrue();
        issueAccessToken(userId); // A new sign-in must not resurrect the pending link.
        mvc.perform(get("/api/v1/auth/github/callback").secure(true)
                        .param("code", code).param("state", start.get("state").asText()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("OAUTH_STATE_INVALID"));
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM oauth_accounts WHERE user_id = ? AND provider = 'GITHUB'",
                Integer.class, userId)).isZero();
    }

    @Test
    void githubLinkRequiresBearerPreventsDuplicateConflictAndSupportsProfilePatchSessionsAndUnlink() throws Exception {
        // Unauthenticated github/start rejected with 401
        mvc.perform(get("/api/v1/auth/github/start").secure(true))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_INVALID"));

        UUID userA = createUser("dev-a@example.test", "Developer A", "USER", "ACTIVE", true);
        UUID userB = createUser("dev-b@example.test", "Developer B", "USER", "ACTIVE", true);
        String tokenA = issueAccessToken(userA);
        String tokenB = issueAccessToken(userB);

        // User A links GitHub account
        NEXT_GITHUB_PROFILE.set(new MockGitHubProfile(777888L, "dev-a-gh"));
        MvcResult ghStartA = mvc.perform(get("/api/v1/auth/github/start").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.provider").value("GITHUB"))
                .andReturn();
        JsonNode ghStartAJson = json.readTree(ghStartA.getResponse().getContentAsString());
        String ghCodeA = registerExpectedPkceChallengeFromAuthUrl(ghStartAJson.get("authorizationUrl").asText());

        mvc.perform(get("/api/v1/auth/github/callback").secure(true)
                        .param("code", ghCodeA)
                        .param("state", ghStartAJson.get("state").asText()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.githubLogin").value("dev-a-gh"))
                .andExpect(jsonPath("$.providerSubject").value("777888"))
                .andExpect(jsonPath("$.linked").value(true));

        // State replay rejected
        mvc.perform(get("/api/v1/auth/github/callback").secure(true)
                        .param("code", ghCodeA)
                        .param("state", ghStartAJson.get("state").asText()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("OAUTH_STATE_INVALID"));

        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_logs WHERE actor_id = ? AND action = 'GITHUB_ACCOUNT_LINKED'",
                Integer.class, userA)).isEqualTo(1);

        // User B attempts to link the SAME GitHub subject -> 409 OAUTH_ACCOUNT_CONFLICT
        MvcResult ghStartB = mvc.perform(get("/api/v1/auth/github/start").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isOk()).andReturn();
        JsonNode ghStartBJson = json.readTree(ghStartB.getResponse().getContentAsString());
        String ghCodeB = registerExpectedPkceChallengeFromAuthUrl(ghStartBJson.get("authorizationUrl").asText());

        mvc.perform(get("/api/v1/auth/github/callback").secure(true)
                        .param("code", ghCodeB)
                        .param("state", ghStartBJson.get("state").asText()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("OAUTH_ACCOUNT_CONFLICT"));

        // Profile GET + PATCH + version conflict + unsafe avatarKey + clearAvatar
        mvc.perform(get("/api/v1/users/me").secure(true))
                .andExpect(status().isUnauthorized());

        mvc.perform(get("/api/v1/users/me").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.oauthAccounts[0].provider").value("GITHUB"))
                .andExpect(jsonPath("$.oauthAccounts[0].providerLogin").value("dev-a-gh"));

        mvc.perform(patch("/api/v1/users/me").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "displayName", "Developer A Updated",
                                "avatarKey", "avatars/user-a/photo_1.png",
                                "expectedVersion", 0
                        ))))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.displayName").value("Developer A Updated"))
                .andExpect(jsonPath("$.avatarKey").value("avatars/user-a/photo_1.png"))
                .andExpect(jsonPath("$.version").value(1));

        // Verify devsphere.actor_id was propagated into V006 audit_logs trigger
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_logs WHERE entity_type = 'users' AND entity_id = ? AND actor_id = ? AND action = 'UPDATE'",
                Integer.class, userA, userA)).isGreaterThanOrEqualTo(1);

        // Stale expectedVersion -> 409 VERSION_CONFLICT
        mvc.perform(patch("/api/v1/users/me").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "displayName", "Stale Update",
                                "expectedVersion", 0
                        ))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("VERSION_CONFLICT"));

        // Unsafe avatarKey rejected -> 400 VALIDATION_FAILED
        for (String badAvatar : new String[]{"/etc/passwd", "avatars/../secret.png", "avatars/bad$key.png"}) {
            mvc.perform(patch("/api/v1/users/me").secure(true)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "avatarKey", badAvatar,
                                    "expectedVersion", 1
                            ))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
        }

        // clearAvatar=true clears avatarKey
        mvc.perform(patch("/api/v1/users/me").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "clearAvatar", true,
                                "expectedVersion", 1
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarKey").doesNotExist())
                .andExpect(jsonPath("$.version").value(2));

        // Sessions list & revoke under /api/v1/users/me/sessions
        String extraTokenA = issueAccessToken(userA);
        MvcResult sessionsRes = mvc.perform(get("/api/v1/users/me/sessions").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andReturn();
        JsonNode sessionsJson = json.readTree(sessionsRes.getResponse().getContentAsString());
        assertThat(sessionsJson.size()).isEqualTo(2);
        String nonCurrentFamilyId = null;
        for (JsonNode s : sessionsJson) {
            if (!s.get("current").asBoolean()) {
                nonCurrentFamilyId = s.get("familyId").asText();
            }
        }
        assertThat(nonCurrentFamilyId).isNotNull();

        mvc.perform(delete("/api/v1/users/me/sessions/" + nonCurrentFamilyId).secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isNoContent())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

        mvc.perform(get("/api/v1/users/me").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + extraTokenA))
                .andExpect(status().isUnauthorized());

        // Unlink GitHub (204), verify audit log, second unlink returns 404
        mvc.perform(delete("/api/v1/users/me/github").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isNoContent())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_logs WHERE actor_id = ? AND action = 'GITHUB_ACCOUNT_UNLINKED'",
                Integer.class, userA)).isEqualTo(1);

        mvc.perform(delete("/api/v1/users/me/github").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("OAUTH_LINK_NOT_FOUND"));
    }

    @Test
    void unlinkGitHubRejectedWhenLastAuthMethodOnPasswordlessAccount() throws Exception {
        UUID passwordlessUser = createUser("only-github@example.test", "Only GitHub", "USER", "ACTIVE", false);
        jdbc.update("""
                INSERT INTO oauth_accounts (id, user_id, provider, provider_subject, provider_login)
                VALUES (?, ?, 'GITHUB', 'gh-only-1', 'only-gh')
                """, UUID.randomUUID(), passwordlessUser);
        String token = issueAccessToken(passwordlessUser);

        mvc.perform(delete("/api/v1/users/me/github").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("LAST_AUTH_METHOD"));
    }

    @Test
    void notificationsEndpointsRequireBearerAndSucceedOverRealHttp() throws Exception {
        mvc.perform(get("/api/v1/notifications").secure(true))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer"))
                .andExpect(jsonPath("$.code").value("AUTH_INVALID"));

        UUID userId = createUser("notify@example.test", "Notify User", "USER", "ACTIVE", true);
        String token = issueAccessToken(userId);
        UUID notificationId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("""
                INSERT INTO notifications (id, user_id, event_type, event_key, title, body, email_status, created_at, updated_at, version)
                VALUES (?, ?, 'MENTION', ?, 'New mention', 'You were mentioned', 'NOT_REQUESTED', ?, ?, 0)
                """, notificationId, userId, "mention-" + notificationId, now, now);

        mvc.perform(get("/api/v1/notifications").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$[0].id").value(notificationId.toString()))
                .andExpect(jsonPath("$[0].title").value("New mention"));

        mvc.perform(patch("/api/v1/notifications/" + notificationId + "/read").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.readAt").isNotEmpty());

        mvc.perform(post("/api/v1/notifications/read-all").secure(true)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
    }

    @Test
    void oauthSsrfGuardAndDisabledConfigAndRateLimiterEnforced() throws Exception {
        assertThat(oauthProviderClient.redirectPolicy()).isEqualTo(HttpClient.Redirect.NEVER);

        // Loopback forbidden when allowLoopback=false or prod profile is active
        OAuthProperties strictProps = new OAuthProperties();
        strictProps.setAllowLoopback(false);
        OAuthProviderClient strictClient = new OAuthProviderClient(strictProps, json, new MockEnvironment());
        assertThatThrownBy(() -> strictClient.validateEndpointUri("http://127.0.0.1:8080/token", "tokenUrl"))
                .isInstanceOf(OAuthException.class);
        assertThatThrownBy(() -> strictClient.validateEndpointUri("https://169.254.169.254/latest", "tokenUrl"))
                .isInstanceOf(OAuthException.class);
        assertThatThrownBy(() -> strictClient.validateEndpointUri("https://10.0.0.5/token", "tokenUrl"))
                .isInstanceOf(OAuthException.class);
        assertThatThrownBy(() -> strictClient.validateEndpointUri("http://[::ffff:127.0.0.1]/token", "tokenUrl"))
                .isInstanceOf(OAuthException.class);

        OAuthProperties prodLoopbackProps = new OAuthProperties();
        prodLoopbackProps.setAllowLoopback(true);
        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        OAuthProviderClient prodClient = new OAuthProviderClient(prodLoopbackProps, json, prodEnv);
        assertThat(prodClient.isEffectiveAllowLoopback()).isFalse();
        assertThatThrownBy(() -> prodClient.validateEndpointUri("http://127.0.0.1:8080/token", "tokenUrl"))
                .isInstanceOf(OAuthException.class);

        // Rate limiting covers public OAuth endpoints
        PublicEndpointRateLimitFilter filter = new PublicEndpointRateLimitFilter(
                new DistributedRateLimiter((RedisRespClient) null), true, 3, 10);
        for (String path : new String[]{"/api/v1/auth/google/start", "/api/v1/auth/google/callback", "/api/v1/auth/github/callback"}) {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", path);
            req.setRemoteAddr("198.51.100.42");
            MockHttpServletResponse res = new MockHttpServletResponse();
            filter.doFilter(req, res, new MockFilterChain());
            assertThat(res.getStatus()).isEqualTo(200);
        }
        // 4th request exceeds limit of 3
        MockHttpServletRequest blockedReq = new MockHttpServletRequest("GET", "/api/v1/auth/google/start");
        blockedReq.setRemoteAddr("198.51.100.42");
        MockHttpServletResponse blockedRes = new MockHttpServletResponse();
        filter.doFilter(blockedReq, blockedRes, new MockFilterChain());
        assertThat(blockedRes.getStatus()).isEqualTo(429);
        assertThat(blockedRes.getContentAsString()).contains("RATE_LIMITED");

        // Disabled OAuth config returns 503 OAUTH_NOT_CONFIGURED
        OAuthProperties disabledProps = new OAuthProperties();
        OAuthStateStore memoryStore = new OAuthStateStore((RedisRespClient) null, disabledProps, json, java.time.Clock.systemUTC());
        OAuthService disabledOAuthService = new OAuthService(
                disabledProps,
                new OAuthProviderClient(disabledProps, json, new MockEnvironment()),
                memoryStore,
                oauthAccountRepository,
                sessionService,
                accessPolicy,
                auditLogService,
                jdbc,
                transactionTemplate
        );
        assertThatThrownBy(disabledOAuthService::startGoogleLogin)
                .isInstanceOf(OAuthException.class)
                .satisfies(ex -> {
                    OAuthException oex = (OAuthException) ex;
                    assertThat(oex.getStatus().value()).isEqualTo(503);
                    assertThat(oex.getCode()).isEqualTo("OAUTH_NOT_CONFIGURED");
                });

        OAuthStateStore.IssuedState issued = memoryStore.issue(OAuthStateStore.Purpose.GOOGLE_LOGIN, null);
        assertThat(memoryStore.consume(issued.state(), OAuthStateStore.Purpose.GITHUB_LINK)).isEmpty();
        assertThat(memoryStore.consume(issued.state(), OAuthStateStore.Purpose.GOOGLE_LOGIN)).isEmpty();
    }

    private UUID createUser(String email, String displayName, String role, String status, boolean withPassword) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version)
                VALUES (?, ?::citext, ?, ?, ?, ?, ?, ?, ?, 0)
                """, id, email, displayName, withPassword ? "argon2_placeholder_hash" : null, role, status, now, now, now);
        return id;
    }

    private String issueAccessToken(UUID userId) {
        UUID sessionId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC).minusSeconds(1);
        byte[] refresh = new byte[32];
        new SecureRandom().nextBytes(refresh);
        jdbc.update("""
                INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, sessionId, userId, Base64.getEncoder().encodeToString(refresh), now, now.plusDays(7), UUID.randomUUID(), now);
        return sessionTokens.issueAccess(userId, sessionId).value();
    }

    private static String registerExpectedPkceChallengeFromAuthUrl(String authUrl) {
        Map<String, String> query = parseQueryString(authUrl.substring(authUrl.indexOf('?') + 1));
        String challenge = query.get("code_challenge");
        assertThat(challenge).isNotBlank();
        String code = "code-" + UUID.randomUUID();
        CODE_TO_CHALLENGE.put(code, challenge);
        return code;
    }

    private static void configureMockOAuthRoutes(HttpServer server) {
        server.createContext("/google/token", exchange -> handleTokenExchange(exchange, "google"));
        server.createContext("/google/userinfo", exchange -> {
            String auth = exchange.getRequestHeaders().getFirst("Authorization");
            if (auth == null || !auth.startsWith("Bearer ") || !TOKEN_TO_PROVIDER_USER.containsKey(auth.substring(7))) {
                sendJson(exchange, 401, Map.of("error", "invalid_token"));
                return;
            }
            MockGoogleProfile p = NEXT_GOOGLE_PROFILE.get();
            Map<String, Object> body = new HashMap<>();
            body.put("sub", p.sub());
            body.put("email", p.email());
            body.put("email_verified", p.emailVerified());
            if (p.name() != null) body.put("name", p.name());
            if (p.picture() != null) body.put("picture", p.picture());
            sendJson(exchange, 200, body);
        });
        server.createContext("/github/token", exchange -> handleTokenExchange(exchange, "github"));
        server.createContext("/github/user", exchange -> {
            String auth = exchange.getRequestHeaders().getFirst("Authorization");
            if (auth == null || !auth.startsWith("Bearer ") || !TOKEN_TO_PROVIDER_USER.containsKey(auth.substring(7))) {
                sendJson(exchange, 401, Map.of("message", "Bad credentials"));
                return;
            }
            MockGitHubProfile p = NEXT_GITHUB_PROFILE.get();
            sendJson(exchange, 200, Map.of("id", p.id(), "login", p.login()));
        });
    }

    private static void handleTokenExchange(HttpExchange exchange, String provider) throws IOException {
        if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            sendJson(exchange, 405, Map.of("error", "method_not_allowed"));
            return;
        }
        String rawBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        Map<String, String> form = parseQueryString(rawBody);
        if (REJECT_NEXT_CODE_EXCHANGE.get()) {
            sendJson(exchange, 400, Map.of("error", "invalid_grant"));
            return;
        }
        String code = form.get("code");
        String verifier = form.get("code_verifier");
        String expectedChallenge = code == null ? null : CODE_TO_CHALLENGE.remove(code);
        if (expectedChallenge == null || verifier == null || !expectedChallenge.equals(s256(verifier))) {
            sendJson(exchange, 400, Map.of("error", "invalid_grant"));
            return;
        }
        String token = provider + "-tok-" + UUID.randomUUID();
        TOKEN_TO_PROVIDER_USER.put(token, provider);
        sendJson(exchange, 200, Map.of("access_token", token, "token_type", "Bearer"));
    }

    private static String s256(String verifier) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static Map<String, String> parseQueryString(String raw) {
        Map<String, String> map = new HashMap<>();
        if (raw == null || raw.isBlank()) {
            return map;
        }
        for (String pair : raw.split("&")) {
            int idx = pair.indexOf('=');
            if (idx > 0) {
                String k = URLDecoder.decode(pair.substring(0, idx), StandardCharsets.UTF_8);
                String v = URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8);
                map.put(k, v);
            }
        }
        return map;
    }

    private static void sendJson(HttpExchange exchange, int status, Map<String, Object> body) throws IOException {
        byte[] bytes = new ObjectMapper().writeValueAsBytes(body);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }
}
