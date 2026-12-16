package com.project.devsphere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.infrastructure.redis.EmbeddedResp2RedisServer;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Date;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "devsphere.database.manage-runtime-privileges=false",
                "devsphere.auth.mail.from=devsphere@example.test",
                "spring.mail.host=localhost",
                "spring.mail.port=2525",
                "devsphere.auth.mail.initial-delay-ms=600000",
                "spring.quartz.auto-startup=false",
                "devsphere.quartz.auto-startup=false",
                "devsphere.security.rate-limit.enabled=true",
                "devsphere.security.rate-limit.auth-per-ip-5m=200",
                "devsphere.security.rate-limit.webhook-per-ip-5m=200",
                "devsphere.auth.oauth.allow-loopback=true",
                "devsphere.github.app.enabled=true",
                "devsphere.github.app.allow-loopback-api=true"
        }
)
class Week11FinalBackendUatIntegrationTest {

    private static final String DB_RUNTIME_TOKEN = UUID.randomUUID().toString();
    private static final String REDIS_AUTH_TOKEN = UUID.randomUUID().toString();
    private static final String WEBHOOK_SECRET = "uat-webhook-" + UUID.randomUUID();
    private static final String GOOGLE_CLIENT_ID = "google-uat-client-" + UUID.randomUUID();
    private static final String GOOGLE_CLIENT_SECRET = "google-uat-secret-" + UUID.randomUUID();
    private static final String GITHUB_CLIENT_ID = "github-uat-client-" + UUID.randomUUID();
    private static final String GITHUB_CLIENT_SECRET = "github-uat-secret-" + UUID.randomUUID();

    @TempDir
    static Path backupDir;

    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7")
            .withCommand("postgres", "-c", "max_connections=300")
            .withEnv("DATABASE_USER", "devsphere_app")
            .withEnv("DATABASE_PASSWORD", DB_RUNTIME_TOKEN)
            .withCopyFileToContainer(
                    MountableFile.forHostPath(Path.of("infra/postgres/runtime-role.sql").toAbsolutePath()),
                    "/docker-entrypoint-initdb.d/010-runtime-role.sql"
            );

    private static final EmbeddedResp2RedisServer REDIS_SERVER = new EmbeddedResp2RedisServer(REDIS_AUTH_TOKEN);
    private static final HttpServer OAUTH_AND_GITHUB_STUB;
    private static final int STUB_PORT;

    private static final Map<String, String> CODE_TO_CHALLENGE = new ConcurrentHashMap<>();
    private static final Map<String, String> TOKEN_TO_PROVIDER = new ConcurrentHashMap<>();
    private static final AtomicReference<MockGoogleProfile> NEXT_GOOGLE_PROFILE = new AtomicReference<>();
    private static final AtomicReference<MockGitHubProfile> NEXT_GITHUB_PROFILE = new AtomicReference<>();

    record MockGoogleProfile(String sub, String email, boolean emailVerified, String name, String picture) {}
    record MockGitHubProfile(long id, String login) {}

    static {
        POSTGRES.start();
        try {
            REDIS_SERVER.start();
            OAUTH_AND_GITHUB_STUB = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            STUB_PORT = OAUTH_AND_GITHUB_STUB.getAddress().getPort();
            configureStubRoutes(OAUTH_AND_GITHUB_STUB);
            OAUTH_AND_GITHUB_STUB.start();
        } catch (IOException ex) {
            throw new IllegalStateException("Failed to start UAT infrastructure stubs", ex);
        }
    }

    @AfterAll
    static void shutdown() {
        OAUTH_AND_GITHUB_STUB.stop(0);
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
        registry.add("devsphere.ai.encryption-key", () -> randomBase64Key(random));
        registry.add("devsphere.github.webhook-secret", () -> WEBHOOK_SECRET);

        registry.add("devsphere.redis.enabled", () -> "true");
        registry.add("devsphere.redis.host", () -> "127.0.0.1");
        registry.add("devsphere.redis.port", REDIS_SERVER::getPort);
        registry.add("devsphere.redis.password", () -> REDIS_AUTH_TOKEN);
        registry.add("devsphere.redis.connect-timeout-ms", () -> 500);
        registry.add("devsphere.redis.read-timeout-ms", () -> 500);
        registry.add("devsphere.redis.circuit-breaker-cooldown-ms", () -> 500);

        String baseUrl = "http://127.0.0.1:" + STUB_PORT;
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
        registry.add("devsphere.github.app.api-base-url", () -> baseUrl);

        registry.add("devsphere.backup.directory", () -> backupDir.toAbsolutePath().toString());
        registry.add("devsphere.backup.max-age-hours", () -> "26");
    }

    private static String randomBase64Key(SecureRandom random) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    @LocalServerPort
    private int port;

    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private RedisRespClient redisClient;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final HttpClient httpClient = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
    private final SecureRandom random = new SecureRandom();

    @Test
    @DisplayName("Week 11 Final Multi-Role End-to-End Backend UAT over HTTP + PostgreSQL 18.7 + Redis")
    void fullMultiRoleBackendUatJourney() throws Exception {
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
        REDIS_SERVER.clearAll();
        assertThat(redisClient.ping()).isEqualTo("PONG");

        // Provision system ADMIN and persona accounts (OWNER & DEVELOPERs exercise real OAuth2 PKCE)
        UUID adminId = insertUser("uat-admin@example.test", "UAT System Admin", "ADMIN", "ACTIVE");
        String adminToken = issueAccessToken(adminId);

        UUID pmUserId = insertUser("uat-pm@example.test", "UAT Project Manager", "USER", "ACTIVE");
        String pmToken = issueAccessToken(pmUserId);

        UUID replacementPmId = insertUser("uat-pm2@example.test", "UAT Replacement PM", "USER", "ACTIVE");
        String replacementPmToken = issueAccessToken(replacementPmId);

        UUID clientUserId = insertUser("uat-client@example.test", "UAT Enterprise Client", "USER", "ACTIVE");
        String clientToken = issueAccessToken(clientUserId);

        UUID viewerUserId = insertUser("uat-viewer@example.test", "UAT Internal Viewer", "USER", "ACTIVE");
        String viewerToken = issueAccessToken(viewerUserId);

        // =========================================================================
        // PHASE 1: Google OAuth2 PKCE Login, Profile GET/PATCH & Sessions List
        // =========================================================================
        OAuthLoginResult ownerLogin = loginViaGoogleOAuth(
                "g-sub-uat-owner",
                "uat-owner@example.test",
                "UAT Workspace Owner",
                "https://cdn.example.test/owner.png"
        );
        UUID ownerId = ownerLogin.userId();
        String ownerToken = ownerLogin.accessToken();

        HttpResponse<String> getMeRes = sendJson("GET", "/api/v1/users/me", ownerToken, null);
        assertThat(getMeRes.statusCode()).isEqualTo(200);
        assertThat(getMeRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode meJson = json.readTree(getMeRes.body());
        assertThat(meJson.get("email").asText()).isEqualTo("uat-owner@example.test");
        assertThat(meJson.get("oauthAccounts").get(0).get("provider").asText()).isEqualTo("GOOGLE");
        long ownerVersion = meJson.get("version").asLong();

        HttpResponse<String> patchMeRes = sendJson("PATCH", "/api/v1/users/me", ownerToken, Map.of(
                "displayName", "UAT Owner Verified",
                "avatarKey", "avatars/uat-owner/profile.png",
                "expectedVersion", ownerVersion
        ));
        assertThat(patchMeRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(patchMeRes.body()).get("displayName").asText()).isEqualTo("UAT Owner Verified");

        HttpResponse<String> sessionsRes = sendJson("GET", "/api/v1/users/me/sessions", ownerToken, null);
        assertThat(sessionsRes.statusCode()).isEqualTo(200);
        assertThat(sessionsRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode sessionsJson = json.readTree(sessionsRes.body());
        assertThat(sessionsJson.isArray()).isTrue();
        assertThat(sessionsJson.size()).isGreaterThanOrEqualTo(1);
        assertThat(sessionsJson.get(0).get("current").asBoolean()).isTrue();

        // Both developers also authenticate via Google OAuth2 PKCE
        OAuthLoginResult devAuthorLogin = loginViaGoogleOAuth(
                "g-sub-uat-dev-author",
                "uat-dev-author@example.test",
                "UAT Author Dev",
                null
        );
        UUID devAuthorId = devAuthorLogin.userId();
        String devAuthorToken = devAuthorLogin.accessToken();

        OAuthLoginResult devReviewerLogin = loginViaGoogleOAuth(
                "g-sub-uat-dev-reviewer",
                "uat-dev-reviewer@example.test",
                "UAT Reviewer Dev",
                null
        );
        UUID devReviewerId = devReviewerLogin.userId();
        String devReviewerToken = devReviewerLogin.accessToken();

        // =========================================================================
        // PHASE 2: Both Developers Link Distinct GitHub Accounts via OAuth2 PKCE
        // =========================================================================
        String devAuthorGithub = "uat-author-gh";
        String devReviewerGithub = "uat-reviewer-gh";
        linkGitHubViaOAuth(devAuthorToken, 8801001L, devAuthorGithub);
        linkGitHubViaOAuth(devReviewerToken, 8801002L, devReviewerGithub);

        Integer linkedAccountsCount = jdbc.queryForObject(
                "SELECT count(*) FROM oauth_accounts WHERE user_id IN (?, ?) AND provider = 'GITHUB'",
                Integer.class, devAuthorId, devReviewerId
        );
        assertThat(linkedAccountsCount).isEqualTo(2);

        // =========================================================================
        // PHASE 3: Workspace, Project, PM Nomination, Backlog, Sprint, GitHub PR/CI,
        //          Independent Code Review PASS, Task Acceptance & Notifications
        // =========================================================================
        HttpResponse<String> wsRes = sendJson("POST", "/api/v1/workspaces", ownerToken, Map.of(
                "name", "UAT Enterprise Workspace",
                "slug", "uat-enterprise-ws",
                "description", "Final v1.0 backend acceptance workspace"
        ));
        assertThat(wsRes.statusCode()).isEqualTo(201);
        UUID workspaceId = UUID.fromString(json.readTree(wsRes.body()).get("id").asText());

        // Invite and accept all team members into workspace via HTTP
        inviteAndAcceptWorkspaceMember(workspaceId, ownerToken, "uat-pm@example.test", pmToken);
        inviteAndAcceptWorkspaceMember(workspaceId, ownerToken, "uat-pm2@example.test", replacementPmToken);
        inviteAndAcceptWorkspaceMember(workspaceId, ownerToken, "uat-dev-author@example.test", devAuthorToken);
        inviteAndAcceptWorkspaceMember(workspaceId, ownerToken, "uat-dev-reviewer@example.test", devReviewerToken);
        inviteAndAcceptWorkspaceMember(workspaceId, ownerToken, "uat-client@example.test", clientToken);
        inviteAndAcceptWorkspaceMember(workspaceId, ownerToken, "uat-viewer@example.test", viewerToken);

        // OWNER creates project without self-assigning PM, then nominates PM -> PM accepts
        HttpResponse<String> projRes = sendJson("POST", "/api/v1/workspaces/" + workspaceId + "/projects", ownerToken, Map.of(
                "projectKey", "UATV1",
                "name", "DevSphere v1.0 UAT Project",
                "description", "Final backend acceptance project",
                "objective", "Verify full v1.0 lifecycle across all roles",
                "timezone", "Asia/Ho_Chi_Minh",
                "plannedStart", "2026-12-01",
                "sprintLengthDays", 14,
                "selfAssignPm", false
        ));
        assertThat(projRes.statusCode()).isEqualTo(201);
        UUID projectId = UUID.fromString(json.readTree(projRes.body()).get("id").asText());

        HttpResponse<String> nominatePmRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/pm-assignments",
                ownerToken,
                Map.of("candidateUserId", pmUserId.toString(), "expectedVersion", fetchProjectVersion(ownerToken, workspaceId, projectId))
        );
        assertThat(nominatePmRes.statusCode()).isEqualTo(201);
        UUID initialAssignmentId = UUID.fromString(json.readTree(nominatePmRes.body()).get("id").asText());

        HttpResponse<String> acceptPmRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/pm-assignments/" + initialAssignmentId + "/accept",
                pmToken,
                Map.of("expectedVersion", fetchProjectVersion(pmToken, workspaceId, projectId))
        );
        assertThat(acceptPmRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(acceptPmRes.body()).get("status").asText()).isEqualTo("ACCEPTED");

        // PM grants DEVELOPER, CLIENT, and VIEWER roles
        grantProjectRole(workspaceId, projectId, pmToken, devAuthorId, "DEVELOPER");
        grantProjectRole(workspaceId, projectId, pmToken, devReviewerId, "DEVELOPER");
        grantProjectRole(workspaceId, projectId, pmToken, replacementPmId, "DEVELOPER");
        grantProjectRole(workspaceId, projectId, pmToken, clientUserId, "CLIENT");
        grantProjectRole(workspaceId, projectId, pmToken, viewerUserId, "VIEWER");

        // PM creates & approves Requirement + creates CODE Backlog Task + Acceptance Criterion
        HttpResponse<String> reqRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/requirements",
                pmToken,
                Map.of(
                        "title", "OAuth2 PKCE & Release Audit Compliance",
                        "description", "Ensure OAuth2 PKCE, quality gates, and emergency PM recovery operate end-to-end",
                        "acceptanceSummary", "All role boundaries and V006 triggers satisfied"
                )
        );
        assertThat(reqRes.statusCode()).isEqualTo(201);
        UUID requirementId = UUID.fromString(json.readTree(reqRes.body()).get("id").asText());

        HttpResponse<String> approveReqRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/requirements/" + requirementId + "/approve",
                pmToken,
                null
        );
        assertThat(approveReqRes.statusCode()).isEqualTo(200);

        HttpResponse<String> taskRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items",
                pmToken,
                Map.of(
                        "type", "TASK",
                        "workKind", "CODE",
                        "title", "Implement UAT evidence workflow",
                        "description", "Backend task gated by PR + CI + independent review",
                        "requirementId", requirementId.toString(),
                        "priority", "HIGH",
                        "storyPoints", 5.0,
                        "estimateMinutes", 240,
                        "assigneeId", devAuthorId.toString()
                )
        );
        assertThat(taskRes.statusCode()).isEqualTo(201);
        JsonNode taskJson = json.readTree(taskRes.body());
        UUID workItemId = UUID.fromString(taskJson.get("id").asText());
        String workItemKey = taskJson.get("itemKey").asText();

        HttpResponse<String> critRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + workItemId + "/criteria",
                pmToken,
                Map.of("description", "All UAT integration assertions pass", "evidenceKind", "MANUAL", "weight", 1.0)
        );
        assertThat(critRes.statusCode()).isEqualTo(201);
        UUID criterionId = UUID.fromString(json.readTree(critRes.body()).get("id").asText());

        // PM activates project (PLANNING -> ACTIVE)
        HttpResponse<String> activateRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate",
                pmToken,
                Map.of("expectedVersion", fetchProjectVersion(pmToken, workspaceId, projectId))
        );
        assertThat(activateRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(activateRes.body()).get("status").asText()).isEqualTo("ACTIVE");

        // PM creates Sprint, adds backlog item, and starts Sprint
        HttpResponse<String> sprintRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/sprints",
                pmToken,
                Map.of(
                        "name", "UAT Sprint 1",
                        "goal", "Deliver verified v1.0 release evidence",
                        "startDate", "2026-12-01",
                        "endDate", "2026-12-15"
                )
        );
        assertThat(sprintRes.statusCode()).isEqualTo(201);
        JsonNode sprintJson = json.readTree(sprintRes.body());
        UUID sprintId = UUID.fromString(sprintJson.get("id").asText());
        long sprintVersion = sprintJson.get("version").asLong();

        HttpResponse<String> addSprintItemRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/sprints/" + sprintId + "/items",
                pmToken,
                Map.of("action", "ADD", "itemIds", List.of(workItemId.toString()))
        );
        assertThat(addSprintItemRes.statusCode()).isEqualTo(200);

        HttpResponse<String> startSprintRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/sprints/" + sprintId + "/start",
                pmToken,
                Map.of("expectedVersion", sprintVersion)
        );
        assertThat(startSprintRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(startSprintRes.body()).get("status").asText()).isEqualTo("ACTIVE");
        sprintVersion = json.readTree(startSprintRes.body()).get("version").asLong();

        // PM connects GitHub repository
        long githubRepoId = 9911001L;
        HttpResponse<String> repoRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/github/repositories",
                pmToken,
                Map.of(
                        "githubInstallationId", 77001L,
                        "githubRepoId", githubRepoId,
                        "fullName", "devsphere-uat/core-api",
                        "defaultBranch", "main",
                        "isPrivate", true
                )
        );
        assertThat(repoRes.statusCode()).isEqualTo(201);
        UUID repositoryId = UUID.fromString(json.readTree(repoRes.body()).get("id").asText());

        // Task lifecycle: TO_DO -> IN_PROGRESS -> IN_REVIEW, verify criterion, then GitHub PR/CI + Independent Review PASS
        long itemVersion = fetchWorkItemVersion(devAuthorToken, workspaceId, projectId, workItemId);
        HttpResponse<String> inProgRes = sendJson(
                "PATCH",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + workItemId + "/status",
                devAuthorToken,
                Map.of("status", "IN_PROGRESS", "expectedVersion", itemVersion)
        );
        assertThat(inProgRes.statusCode()).isEqualTo(200);
        itemVersion = json.readTree(inProgRes.body()).get("version").asLong();

        HttpResponse<String> inRevRes = sendJson(
                "PATCH",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + workItemId + "/status",
                devAuthorToken,
                Map.of("status", "IN_REVIEW", "expectedVersion", itemVersion)
        );
        assertThat(inRevRes.statusCode()).isEqualTo(200);

        HttpResponse<String> verifyCritRes = sendJson(
                "PATCH",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + workItemId + "/criteria/" + criterionId + "/verify",
                pmToken,
                Map.of("status", "VERIFIED")
        );
        assertThat(verifyCritRes.statusCode()).isEqualTo(200);

        // Signed GitHub webhooks: PR #42 opened by devAuthor + check_run CI SUCCESS
        String headSha = "abcd1234abcd1234abcd1234abcd1234abcd1234";
        sendSignedWebhook("uat-del-pr-42", "pull_request", Map.of(
                "action", "opened",
                "repository", Map.of("id", githubRepoId),
                "pull_request", Map.of(
                        "number", 42,
                        "state", "open",
                        "merged", false,
                        "title", workItemKey + " Implement UAT evidence workflow",
                        "user", Map.of("login", devAuthorGithub),
                        "head", Map.of("sha", headSha, "ref", "feat/" + workItemKey)
                )
        ));
        sendSignedWebhook("uat-del-check-42", "check_run", Map.of(
                "action", "completed",
                "repository", Map.of("id", githubRepoId),
                "check_run", Map.of(
                        "id", 550042L,
                        "name", "maven-verify",
                        "head_sha", headSha,
                        "status", "completed",
                        "conclusion", "success",
                        "started_at", "2026-12-09T10:00:00Z",
                        "completed_at", "2026-12-09T10:05:00Z",
                        "pull_requests", List.of(Map.of("number", 42))
                )
        ));
        assertThat(jdbc.queryForObject(
                "SELECT conclusion FROM ci_runs WHERE repository_id = ? AND github_run_id = 550042",
                String.class, repositoryId
        )).isEqualTo("SUCCESS");

        // Author self-review must be rejected (422), then independent Developer Reviewer PASS succeeds (201)
        HttpResponse<String> selfReviewRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/code-reviews",
                devAuthorToken,
                Map.of(
                        "repositoryId", repositoryId.toString(),
                        "prNumber", 42,
                        "headSha", headSha,
                        "scope", "PR",
                        "status", "PASS",
                        "summary", "Self-review attempt",
                        "findings", List.of()
                )
        );
        assertThat(selfReviewRes.statusCode()).isEqualTo(422);
        assertThat(json.readTree(selfReviewRes.body()).get("code").asText()).isEqualTo("REVIEW_AUTHOR_INDEPENDENCE_VIOLATION");

        HttpResponse<String> peerReviewRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/code-reviews",
                devReviewerToken,
                Map.of(
                        "repositoryId", repositoryId.toString(),
                        "prNumber", 42,
                        "headSha", headSha,
                        "scope", "PR",
                        "status", "PASS",
                        "summary", "Independent human review approved all changes",
                        "findings", List.of()
                )
        );
        assertThat(peerReviewRes.statusCode()).isEqualTo(201);
        assertThat(json.readTree(peerReviewRes.body()).get("status").asText()).isEqualTo("PASS");

        HttpResponse<String> qgRes = sendJson(
                "GET",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + workItemId + "/quality-gate",
                pmToken,
                null
        );
        assertThat(qgRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(qgRes.body()).get("passed").asBoolean()).isTrue();

        HttpResponse<String> acceptTaskRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + workItemId + "/accept",
                pmToken,
                null
        );
        assertThat(acceptTaskRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(acceptTaskRes.body()).get("status").asText()).isEqualTo("DONE");

        // VIEWER can read project & sprint progress, but cannot mutate backlog
        assertThat(sendJson(
                "GET",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/sprints/" + sprintId + "/progress",
                viewerToken,
                null
        ).statusCode()).isEqualTo(200);
        assertThat(sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items",
                viewerToken,
                Map.of("type", "TASK", "title", "Viewer forbidden mutation")
        ).statusCode()).isEqualTo(403);

        // Team channel + mention notification -> real HTTP GET /notifications & POST /notifications/read-all
        HttpResponse<String> channelRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/chat/channels",
                pmToken,
                Map.of("type", "TEAM", "name", "uat-engineering")
        );
        assertThat(channelRes.statusCode()).isEqualTo(201);
        UUID teamChannelId = UUID.fromString(json.readTree(channelRes.body()).get("id").asText());

        assertThat(sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/chat/channels/" + teamChannelId + "/members",
                pmToken,
                Map.of("userId", devAuthorId.toString())
        ).statusCode()).isEqualTo(201);

        assertThat(sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/chat/channels/" + teamChannelId + "/messages",
                pmToken,
                Map.of("body", "Task " + workItemKey + " accepted!", "mentions", List.of(devAuthorId.toString()))
        ).statusCode()).isEqualTo(201);

        HttpResponse<String> notifListRes = sendJson("GET", "/api/v1/notifications?unreadOnly=true", devAuthorToken, null);
        assertThat(notifListRes.statusCode()).isEqualTo(200);
        JsonNode notifArray = json.readTree(notifListRes.body());
        assertThat(notifArray.isArray()).isTrue();
        assertThat(notifArray.size()).isGreaterThanOrEqualTo(1);

        HttpResponse<String> readAllRes = sendJson("POST", "/api/v1/notifications/read-all", devAuthorToken, null);
        assertThat(readAllRes.statusCode()).isEqualTo(200);

        HttpResponse<String> unreadAfterRes = sendJson("GET", "/api/v1/notifications?unreadOnly=true", devAuthorToken, null);
        assertThat(unreadAfterRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(unreadAfterRes.body()).size()).isZero();

        // =========================================================================
        // PHASE 4: Milestone Publish -> CLIENT Review ACCEPTED -> Report Publish &
        //          PDF/XLSX Export + CLIENT 403 Quarantine on Internal Endpoints
        // =========================================================================
        UUID milestoneId = UUID.randomUUID();
        OffsetDateTime nowUtc = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("""
                INSERT INTO milestones (
                    id, project_id, code, name, description, due_date, forecast_date,
                    status, acceptance_status, published_to_client, acceptance_history,
                    created_at, updated_at, version
                ) VALUES (?, ?, 'MS-UAT-1', 'v1.0 Backend Release Milestone', 'Final UAT deliverable',
                    ?, ?, 'READY_FOR_ACCEPTANCE', 'NOT_SUBMITTED', false, '[]'::jsonb, ?, ?, 0)
                """, milestoneId, projectId, Date.valueOf(LocalDate.of(2026, 12, 15)), Date.valueOf(LocalDate.of(2026, 12, 15)), nowUtc, nowUtc);

        HttpResponse<String> publishMsRes = sendJson(
                "PATCH",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/milestones/" + milestoneId + "/publish",
                pmToken,
                Map.of("publishedToClient", true, "expectedVersion", 0, "submitForReview", true)
        );
        assertThat(publishMsRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(publishMsRes.body()).get("publishedToClient").asBoolean()).isTrue();

        HttpResponse<String> reviewMsRes = sendJson(
                "POST",
                "/api/v1/client-portal/workspaces/" + workspaceId + "/projects/" + projectId + "/milestones/" + milestoneId + "/review",
                clientToken,
                Map.of("decision", "ACCEPTED", "comments", "Verified release evidence and accepted milestone.",
                        "expectedVersion", json.readTree(publishMsRes.body()).get("version").asLong())
        );
        assertThat(reviewMsRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(reviewMsRes.body()).get("acceptanceStatus").asText()).isEqualTo("ACCEPTED");

        HttpResponse<String> createReportRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/reports",
                pmToken,
                Map.of(
                        "type", "SPRINT",
                        "periodStart", "2026-12-01",
                        "periodEnd", "2026-12-15",
                        "content", Map.of("summary", "UAT Sprint 1 Final Executive Summary", "completedPoints", 5)
                )
        );
        assertThat(createReportRes.statusCode()).isEqualTo(201);
        UUID reportId = UUID.fromString(json.readTree(createReportRes.body()).get("id").asText());

        HttpResponse<String> publishReportRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/reports/" + reportId + "/publish",
                pmToken,
                null
        );
        assertThat(publishReportRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(publishReportRes.body()).get("status").asText()).isEqualTo("PUBLISHED");

        // CLIENT can view published report & export binary PDF and XLSX
        HttpResponse<String> clientReportsRes = sendJson(
                "GET",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/reports?type=SPRINT",
                clientToken,
                null
        );
        assertThat(clientReportsRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(clientReportsRes.body())).hasSize(1);

        HttpResponse<byte[]> pdfRes = sendBytes(
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/reports/" + reportId + "/export?format=PDF",
                clientToken
        );
        assertThat(pdfRes.statusCode()).isEqualTo(200);
        assertThat(new String(pdfRes.body(), StandardCharsets.US_ASCII)).startsWith("%PDF-1.4");

        HttpResponse<byte[]> xlsxRes = sendBytes(
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/reports/" + reportId + "/export?format=XLSX",
                clientToken
        );
        assertThat(xlsxRes.statusCode()).isEqualTo(200);
        assertThat(hasZipEntry(xlsxRes.body(), "xl/worksheets/sheet1.xml")).isTrue();

        // CLIENT must receive 403 Forbidden across internal engineering & admin endpoints
        for (String internalPath : List.of(
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/github/repositories",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/ci-runs",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/code-reviews",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/alerts",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/chat/channels/" + teamChannelId + "/messages",
                "/api/v1/admin/overview"
        )) {
            assertThat(sendJson("GET", internalPath, clientToken, null).statusCode())
                    .as("CLIENT must get 403 on internal endpoint %s", internalPath)
                    .isEqualTo(403);
        }

        // =========================================================================
        // PHASE 5: Part H5 Emergency Locked-PM Recovery -> Close Sprint -> Complete -> Archive
        // =========================================================================
        long pmAccountVersion = jdbc.queryForObject("SELECT version FROM users WHERE id = ?", Long.class, pmUserId);
        HttpResponse<String> lockPmRes = sendJson(
                "PATCH",
                "/api/v1/admin/users/" + pmUserId + "/status",
                adminToken,
                Map.of("status", "LOCKED", "expectedVersion", pmAccountVersion)
        );
        assertThat(lockPmRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(lockPmRes.body()).get("status").asText()).isEqualTo("LOCKED");

        // Trigger ds_user_lock transitioned project ACTIVE -> ON_HOLD and revoked PM sessions
        assertThat(jdbc.queryForObject("SELECT status FROM projects WHERE id = ?", String.class, projectId))
                .isEqualTo("ON_HOLD");
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId, pmToken, null).statusCode())
                .isEqualTo(401);

        // OWNER nominates replacement PM -> candidate accepts -> reactivates ON_HOLD -> ACTIVE
        HttpResponse<String> nominateReplRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/pm-assignments",
                ownerToken,
                Map.of("candidateUserId", replacementPmId.toString(), "expectedVersion", fetchProjectVersion(ownerToken, workspaceId, projectId))
        );
        assertThat(nominateReplRes.statusCode()).isEqualTo(201);
        UUID replAssignmentId = UUID.fromString(json.readTree(nominateReplRes.body()).get("id").asText());

        HttpResponse<String> acceptReplRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/pm-assignments/" + replAssignmentId + "/accept",
                replacementPmToken,
                Map.of("expectedVersion", fetchProjectVersion(replacementPmToken, workspaceId, projectId))
        );
        assertThat(acceptReplRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(acceptReplRes.body()).get("status").asText()).isEqualTo("ACCEPTED");

        HttpResponse<String> reactivateRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate",
                replacementPmToken,
                Map.of("expectedVersion", fetchProjectVersion(replacementPmToken, workspaceId, projectId))
        );
        assertThat(reactivateRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(reactivateRes.body()).get("status").asText()).isEqualTo("ACTIVE");

        // Replacement PM closes active sprint, then completes project; OWNER archives project
        HttpResponse<String> closeSprintRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/sprints/" + sprintId + "/close",
                replacementPmToken,
                Map.of("reviewNotes", "All UAT items DONE", "retrospectiveNotes", "Smooth emergency handover", "expectedVersion", sprintVersion)
        );
        assertThat(closeSprintRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(closeSprintRes.body()).get("status").asText()).isEqualTo("CLOSED");

        HttpResponse<String> completeRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete",
                replacementPmToken,
                Map.of("confirmation", true, "expectedVersion", fetchProjectVersion(replacementPmToken, workspaceId, projectId))
        );
        assertThat(completeRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(completeRes.body()).get("status").asText()).isEqualTo("COMPLETED");

        HttpResponse<String> archiveRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive",
                ownerToken,
                Map.of("confirmation", true, "expectedVersion", fetchProjectVersion(ownerToken, workspaceId, projectId))
        );
        assertThat(archiveRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(archiveRes.body()).get("status").asText()).isEqualTo("ARCHIVED");

        // =========================================================================
        // PHASE 6: Admin Backup Verification & Retention Purge (100% Audit Integrity)
        // =========================================================================
        createTestBackupArtifact("devsphere_backup_20261209_120000Z");

        HttpResponse<String> backupsRes = sendJson("GET", "/api/v1/admin/operations/backups", adminToken, null);
        assertThat(backupsRes.statusCode()).isEqualTo(200);
        assertThat(backupsRes.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(json.readTree(backupsRes.body()).get("status").asText()).isEqualTo("HEALTHY");

        HttpResponse<String> verifyRes = sendJson("POST", "/api/v1/admin/operations/backups/verify", adminToken, null);
        assertThat(verifyRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(verifyRes.body()).get("recentBackupJobs").get(0).get("status").asText()).isEqualTo("SUCCESS");

        // Seed 1 expired session + 1 expired token to verify retention cleanup without touching audit_logs
        jdbc.update(
                "INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at) " +
                        "VALUES (?, ?, ?, now() - interval '45 days', now() - interval '35 days', ?, now() - interval '45 days')",
                UUID.randomUUID(), viewerUserId, "expired-hash-" + UUID.randomUUID(), UUID.randomUUID()
        );
        jdbc.update(
                "INSERT INTO auth_tokens (id, user_id, email, purpose, token_hash, expires_at, created_at) " +
                        "VALUES (?, ?, 'uat-viewer@example.test', 'VERIFY_EMAIL', ?, now() - interval '10 days', now() - interval '11 days')",
                UUID.randomUUID(), viewerUserId, "hash-" + UUID.randomUUID()
        );

        long auditCountBeforePurge = jdbc.queryForObject("SELECT count(*) FROM audit_logs", Long.class);
        assertThat(auditCountBeforePurge).isGreaterThan(0L);

        HttpResponse<String> purgeRes = sendJson("POST", "/api/v1/admin/operations/maintenance/purge-expired", adminToken, null);
        assertThat(purgeRes.statusCode()).isEqualTo(200);
        assertThat(purgeRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode purgeJson = json.readTree(purgeRes.body());
        assertThat(purgeJson.get("deletedAuthSessions").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(purgeJson.get("deletedAuthTokens").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(purgeJson.get("totalDeleted").asLong()).isGreaterThanOrEqualTo(2L);

        long auditCountAfterPurge = jdbc.queryForObject("SELECT count(*) FROM audit_logs", Long.class);
        assertThat(auditCountAfterPurge).isGreaterThanOrEqualTo(auditCountBeforePurge + 1L);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action = 'OPERATIONS_RETENTION_PURGED' AND actor_id = ?",
                Integer.class, adminId
        )).isEqualTo(1);
    }

    // --- Helper Flows --------------------------------------------------------

    record OAuthLoginResult(UUID userId, String accessToken) {}

    private OAuthLoginResult loginViaGoogleOAuth(String sub, String email, String name, String picture) throws Exception {
        NEXT_GOOGLE_PROFILE.set(new MockGoogleProfile(sub, email, true, name, picture));
        HttpResponse<String> startRes = sendJson("GET", "/api/v1/auth/google/start", null, null);
        assertThat(startRes.statusCode()).isEqualTo(200);
        JsonNode startJson = json.readTree(startRes.body());
        String state = startJson.get("state").asText();
        String code = registerChallengeFromAuthUrl(startJson.get("authorizationUrl").asText());

        HttpResponse<String> callbackRes = sendJson(
                "GET",
                "/api/v1/auth/google/callback?code=" + urlEncode(code) + "&state=" + urlEncode(state),
                null,
                null
        );
        assertThat(callbackRes.statusCode()).isEqualTo(200);
        JsonNode callbackJson = json.readTree(callbackRes.body());
        return new OAuthLoginResult(
                UUID.fromString(callbackJson.get("user").get("userId").asText()),
                callbackJson.get("accessToken").asText()
        );
    }

    private void linkGitHubViaOAuth(String bearerToken, long githubId, String githubLogin) throws Exception {
        NEXT_GITHUB_PROFILE.set(new MockGitHubProfile(githubId, githubLogin));
        HttpResponse<String> startRes = sendJson("GET", "/api/v1/auth/github/start", bearerToken, null);
        assertThat(startRes.statusCode()).isEqualTo(200);
        JsonNode startJson = json.readTree(startRes.body());
        String state = startJson.get("state").asText();
        String code = registerChallengeFromAuthUrl(startJson.get("authorizationUrl").asText());

        HttpResponse<String> callbackRes = sendJson(
                "GET",
                "/api/v1/auth/github/callback?code=" + urlEncode(code) + "&state=" + urlEncode(state),
                null,
                null
        );
        assertThat(callbackRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(callbackRes.body()).get("githubLogin").asText()).isEqualTo(githubLogin);
    }

    private void inviteAndAcceptWorkspaceMember(UUID workspaceId, String ownerToken, String email, String memberToken) throws Exception {
        HttpResponse<String> inviteRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/invitations",
                ownerToken,
                Map.of("email", email, "role", "MEMBER")
        );
        assertThat(inviteRes.statusCode()).isEqualTo(201);
        String inviteToken = json.readTree(inviteRes.body()).get("token").asText();

        HttpResponse<String> acceptRes = sendJson(
                "POST",
                "/api/v1/workspaces/invitations/accept",
                memberToken,
                Map.of("token", inviteToken)
        );
        assertThat(acceptRes.statusCode()).isEqualTo(200);
    }

    private void grantProjectRole(UUID workspaceId, UUID projectId, String pmToken, UUID userId, String role) throws Exception {
        HttpResponse<String> res = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/members",
                pmToken,
                Map.of("userId", userId.toString(), "role", role)
        );
        assertThat(res.statusCode()).isEqualTo(201);
    }

    private long fetchProjectVersion(String token, UUID workspaceId, UUID projectId) throws Exception {
        HttpResponse<String> res = sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId, token, null);
        assertThat(res.statusCode()).isEqualTo(200);
        return json.readTree(res.body()).get("version").asLong();
    }

    private long fetchWorkItemVersion(String token, UUID workspaceId, UUID projectId, UUID workItemId) throws Exception {
        HttpResponse<String> res = sendJson(
                "GET",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + workItemId,
                token,
                null
        );
        assertThat(res.statusCode()).isEqualTo(200);
        return json.readTree(res.body()).get("version").asLong();
    }

    private void sendSignedWebhook(String deliveryId, String eventType, Map<String, Object> payload) throws Exception {
        byte[] body = json.writeValueAsBytes(payload);
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(WEBHOOK_SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String signature = "sha256=" + HexFormat.of().formatHex(mac.doFinal(body));

        HttpResponse<String> res = httpClient.send(
                HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1/github/webhook"))
                        .header("Content-Type", "application/json")
                        .header("X-Hub-Signature-256", signature)
                        .header("X-GitHub-Delivery", deliveryId)
                        .header("X-GitHub-Event", eventType)
                        .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                        .build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
        );
        assertThat(res.statusCode()).isEqualTo(200);
        assertThat(json.readTree(res.body()).get("status").asText()).isEqualTo("ok");
    }

    private HttpResponse<String> sendJson(String method, String path, String token, Object body) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("Accept", "application/json");
        if (token != null) {
            builder.header("Authorization", "Bearer " + token);
        }
        if ("GET".equals(method)) {
            builder.GET();
        } else {
            String payload = body == null ? "" : json.writeValueAsString(body);
            builder.header("Content-Type", "application/json")
                    .method(method, HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8));
        }
        return httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private HttpResponse<byte[]> sendBytes(String path, String token) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("Authorization", "Bearer " + token)
                .GET()
                .build();
        return httpClient.send(request, HttpResponse.BodyHandlers.ofByteArray());
    }

    private UUID insertUser(String email, String displayName, String systemRole, String status) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version)
                VALUES (?, ?::citext, ?, 'argon2_placeholder_hash', ?, ?, ?, ?, ?, 0)
                """, id, email, displayName, systemRole, status, now, now, now);
        return id;
    }

    private String issueAccessToken(UUID userId) {
        UUID sessionId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC).minusSeconds(1);
        byte[] refreshBytes = new byte[32];
        random.nextBytes(refreshBytes);
        jdbc.update("""
                INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, sessionId, userId, Base64.getEncoder().encodeToString(refreshBytes), now, now.plusDays(7), UUID.randomUUID(), now);
        return sessionTokens.issueAccess(userId, sessionId).value();
    }

    private void createTestBackupArtifact(String baseName) throws Exception {
        byte[] payload = new byte[128];
        random.nextBytes(payload);
        Files.write(backupDir.resolve(baseName + ".dump.enc"), payload);
        String sha256 = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(payload));
        Files.writeString(backupDir.resolve(baseName + ".dump.enc.sha256"),
                sha256 + "  " + baseName + ".dump.enc\n", StandardCharsets.UTF_8);
        Files.writeString(backupDir.resolve(baseName + ".meta.json"), """
                {
                  "timestamp": "20261209_120000Z",
                  "database": "devsphere",
                  "file": "%s.dump.enc",
                  "bytes": 128,
                  "sha256": "%s",
                  "encryption": "aes-256-cbc-pbkdf2-600k"
                }
                """.formatted(baseName, sha256), StandardCharsets.UTF_8);
    }

    private static boolean hasZipEntry(byte[] zipBytes, String entryName) throws IOException {
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entryName.equals(entry.getName())) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String registerChallengeFromAuthUrl(String authUrl) {
        Map<String, String> query = parseQueryString(authUrl.substring(authUrl.indexOf('?') + 1));
        String challenge = query.get("code_challenge");
        assertThat(challenge).isNotBlank();
        String code = "code-" + UUID.randomUUID();
        CODE_TO_CHALLENGE.put(code, challenge);
        return code;
    }

    private static String urlEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private static void configureStubRoutes(HttpServer server) {
        server.createContext("/google/token", exchange -> handleTokenExchange(exchange, "google"));
        server.createContext("/google/userinfo", exchange -> {
            if (!hasValidBearer(exchange)) {
                sendStubJson(exchange, 401, Map.of("error", "invalid_token"));
                return;
            }
            MockGoogleProfile p = NEXT_GOOGLE_PROFILE.get();
            Map<String, Object> body = new HashMap<>();
            body.put("sub", p.sub());
            body.put("email", p.email());
            body.put("email_verified", p.emailVerified());
            if (p.name() != null) {
                body.put("name", p.name());
            }
            if (p.picture() != null) {
                body.put("picture", p.picture());
            }
            sendStubJson(exchange, 200, body);
        });
        server.createContext("/github/token", exchange -> handleTokenExchange(exchange, "github"));
        server.createContext("/github/user", exchange -> {
            if (!hasValidBearer(exchange)) {
                sendStubJson(exchange, 401, Map.of("message", "Bad credentials"));
                return;
            }
            MockGitHubProfile p = NEXT_GITHUB_PROFILE.get();
            sendStubJson(exchange, 200, Map.of("id", p.id(), "login", p.login()));
        });
    }

    private static boolean hasValidBearer(HttpExchange exchange) {
        String auth = exchange.getRequestHeaders().getFirst("Authorization");
        return auth != null && auth.startsWith("Bearer ") && TOKEN_TO_PROVIDER.containsKey(auth.substring(7));
    }

    private static void handleTokenExchange(HttpExchange exchange, String provider) throws IOException {
        if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            sendStubJson(exchange, 405, Map.of("error", "method_not_allowed"));
            return;
        }
        Map<String, String> form = parseQueryString(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
        String code = form.get("code");
        String verifier = form.get("code_verifier");
        String expectedChallenge = code == null ? null : CODE_TO_CHALLENGE.remove(code);
        if (expectedChallenge == null || verifier == null || !expectedChallenge.equals(s256(verifier))) {
            sendStubJson(exchange, 400, Map.of("error", "invalid_grant"));
            return;
        }
        String token = provider + "-tok-" + UUID.randomUUID();
        TOKEN_TO_PROVIDER.put(token, provider);
        sendStubJson(exchange, 200, Map.of("access_token", token, "token_type", "Bearer"));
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
                map.put(
                        URLDecoder.decode(pair.substring(0, idx), StandardCharsets.UTF_8),
                        URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8)
                );
            }
        }
        return map;
    }

    private static void sendStubJson(HttpExchange exchange, int status, Map<String, Object> body) throws IOException {
        byte[] bytes = new ObjectMapper().writeValueAsBytes(body);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }
}
