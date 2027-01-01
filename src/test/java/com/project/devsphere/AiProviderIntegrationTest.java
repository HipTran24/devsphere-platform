package com.project.devsphere;

import com.project.devsphere.ai.application.AiException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.application.AiSecretCipher;
import com.project.devsphere.ai.application.DeepSeekSetupService;
import com.project.devsphere.ai.application.AiConnectionConfigService;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.ai.application.AiTaskRouter;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.communication.application.ChatService;
import com.project.devsphere.communication.domain.ChatChannel;
import com.project.devsphere.identity.application.SessionService;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.messaging.converter.JacksonJsonMessageConverter;
import org.springframework.messaging.simp.stomp.StompFrameHandler;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.messaging.WebSocketStompClient;

import java.io.IOException;
import java.io.OutputStream;
import java.lang.reflect.Type;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "devsphere.database.manage-runtime-privileges=false",
                "devsphere.auth.mail.from=devsphere@example.test",
                "spring.mail.host=localhost",
                "spring.mail.port=2525",
                "devsphere.auth.mail.initial-delay-ms=600000",
                "devsphere.ai.scan-delay-ms=600000",
                "devsphere.ai.allow-loopback-self-host=true"
        }
)
class AiProviderIntegrationTest {

    private static final String TEST_PASSWORD = "A strong integration test password";

    private static HttpServer aiMockServer;
    private static int aiMockPort;
    private static final AtomicReference<MockResponder> mockResponder = new AtomicReference<>();
    private static final AtomicInteger aiMockHits = new AtomicInteger();
    private static final List<String> capturedAuthHeaders = java.util.Collections.synchronizedList(new ArrayList<>());

    private static HttpServer cloudSpyServer;
    private static int cloudSpyPort;
    private static final AtomicInteger cloudSpyHits = new AtomicInteger();

    @LocalServerPort
    private int port;

    @Autowired private JdbcTemplate jdbc;
    @Autowired private com.project.devsphere.operations.application.OutboxDispatcherService dispatcher;
    @Autowired private com.project.devsphere.ai.application.RepositoryScanWorker scanWorker;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionService sessionService;
    @Autowired private AiSecretCipher secretCipher;
    @Autowired private AiTaskRouter aiTaskRouter;
    @Autowired private ChatService chatService;
    @MockitoBean private JavaMailSender mailSender;
    @MockitoBean private com.project.devsphere.gitintegration.infrastructure.GitHubRestClient githubSource;

    private final ObjectMapper jsonMapper = new ObjectMapper().findAndRegisterModules();
    private final HttpClient httpClient = HttpClient.newHttpClient();
    private final Argon2PasswordEncoder passwordEncoder = new Argon2PasswordEncoder(16, 32, 1, 19456, 2);

    @FunctionalInterface
    interface MockResponder {
        MockReply respond(String requestBody) throws Exception;
    }

    record MockReply(int statusCode, String bodyJson) {
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);
        byte[] aiKey = new byte[32];
        new SecureRandom().nextBytes(aiKey);
        String encodedAiKey = Base64.getEncoder().encodeToString(aiKey);
        registry.add("devsphere.ai.encryption-key", () -> encodedAiKey);
    }

    @BeforeAll
    static void startMockServers() throws IOException {
        aiMockServer = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        aiMockPort = aiMockServer.getAddress().getPort();
        aiMockServer.createContext("/v1/chat/completions", exchange -> {
            aiMockHits.incrementAndGet();
            String auth = exchange.getRequestHeaders().getFirst("Authorization");
            if (auth != null) {
                capturedAuthHeaders.add(auth);
            }
            String reqBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            MockResponder responder = mockResponder.get();
            try {
                MockReply reply = responder.respond(reqBody);
                writeJsonResponse(exchange, reply.statusCode(), reply.bodyJson());
            } catch (Exception ex) {
                writeJsonResponse(exchange, 500, "{\"error\":\"mock responder failed\"}");
            }
        });
        aiMockServer.start();

        cloudSpyServer = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        cloudSpyPort = cloudSpyServer.getAddress().getPort();
        cloudSpyServer.createContext("/v1/chat/completions", exchange -> {
            cloudSpyHits.incrementAndGet();
            writeJsonResponse(exchange, 200, wrapChatCompletion("{\"answer\":\"cloud\"}", 10, 5));
        });
        cloudSpyServer.start();
    }

    @AfterAll
    static void stopMockServers() {
        if (aiMockServer != null) {
            aiMockServer.stop(0);
        }
        if (cloudSpyServer != null) {
            cloudSpyServer.stop(0);
        }
    }

    @BeforeEach
    void resetState() {
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
        aiMockHits.set(0);
        cloudSpyHits.set(0);
        capturedAuthHeaders.clear();
        mockResponder.set(req -> new MockReply(200, wrapChatCompletion("{\"summary\":\"ok\"}", 20, 10)));
    }

    private static void writeJsonResponse(HttpExchange exchange, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static String wrapChatCompletion(String contentJson, int promptTokens, int completionTokens) {
        String escapedContent = contentJson
                .replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "\\r")
                .replace("\t", "\\t");
        return "{"
                + "\"id\":\"chatcmpl-test\","
                + "\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\"" + escapedContent + "\"}}],"
                + "\"usage\":{\"prompt_tokens\":" + promptTokens + ",\"completion_tokens\":" + completionTokens + "}"
                + "}";
    }

    private record Fixture(
            UUID workspaceId,
            UUID projectId,
            UUID ownerId,
            UUID memberId,
            String ownerToken,
            String memberToken,
            SessionService.Principal ownerPrincipal,
            SessionService.Principal memberPrincipal
    ) {
    }

    private Fixture createFixture() {
        UUID ownerId = createUser("owner-" + UUID.randomUUID() + "@example.test", "Owner");
        UUID memberId = createUser("member-" + UUID.randomUUID() + "@example.test", "Developer");

        UUID workspaceId = UUID.randomUUID();
        UUID projectId = UUID.randomUUID();

        tx.executeWithoutResult(status -> {
            jdbc.update(
                    "INSERT INTO workspaces(id, slug, name, owner_id, status) VALUES (?, ?, 'AI Router WS', ?, 'ACTIVE')",
                    workspaceId, "ws-" + workspaceId, ownerId);
            jdbc.update(
                    "INSERT INTO workspace_members(workspace_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE'), (?, ?, 'MEMBER', 'ACTIVE')",
                    workspaceId, ownerId, workspaceId, memberId);
            jdbc.update(
                    "INSERT INTO projects(id, workspace_id, project_key, name, objective, planned_start) VALUES (?, ?, 'AI', 'AI Project', 'Ship safely', current_date)",
                    projectId, workspaceId);

            UUID ownerPm = UUID.randomUUID();
            UUID memberPm = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO project_members(id, project_id, workspace_id, user_id, status) VALUES (?, ?, ?, ?, 'ACTIVE'), (?, ?, ?, ?, 'ACTIVE')",
                    ownerPm, projectId, workspaceId, ownerId,
                    memberPm, projectId, workspaceId, memberId);
            jdbc.update(
                    "INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by, accepted_by, accepted_at) VALUES (?, ?, 'PM', ?, ?, now())",
                    projectId, ownerPm, ownerId, ownerId);
            jdbc.update(
                    "INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by) VALUES (?, ?, 'DEVELOPER', ?)",
                    projectId, memberPm, ownerId);
        });

        String ownerEmail = jdbc.queryForObject("SELECT email::text FROM users WHERE id = ?", String.class, ownerId);
        String memberEmail = jdbc.queryForObject("SELECT email::text FROM users WHERE id = ?", String.class, memberId);
        String ownerToken = sessionService.login(ownerEmail, TEST_PASSWORD).access().value();
        String memberToken = sessionService.login(memberEmail, TEST_PASSWORD).access().value();

        return new Fixture(
                workspaceId,
                projectId,
                ownerId,
                memberId,
                ownerToken,
                memberToken,
                sessionService.authenticate(ownerToken).orElseThrow(),
                sessionService.authenticate(memberToken).orElseThrow()
        );
    }

    private UUID createUser(String email, String displayName) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update(
                "INSERT INTO users(id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version) " +
                        "VALUES (?, ?, ?, ?, 'USER', 'ACTIVE', ?, ?, ?, 0)",
                id, email, displayName, passwordEncoder.encode(TEST_PASSWORD), now, now, now
        );
        return id;
    }

    private HttpResponse<String> sendJson(String method, String path, String token, Object body) throws Exception {
        String payload = body == null ? "" : jsonMapper.writeValueAsString(body);
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + path))
                .header("Authorization", "Bearer " + token)
                .header("Accept", "application/json");
        if ("GET".equals(method)) {
            builder.GET();
        } else {
            builder.header("Content-Type", "application/json")
                    .method(method, HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8));
        }
        return httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private String vllmBaseUrl() {
        return "http://127.0.0.1:" + aiMockPort;
    }

    private void configureDualConnectionsAndRoutes(Fixture f, Map<String, String> routes) throws Exception {
        HttpResponse<String> connRes = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/connections",
                f.ownerToken(),
                Map.of("connections", List.of(
                        Map.of(
                                "id", "openai-cloud",
                                "provider", "OPENAI",
                                "baseUrl", "https://api.openai.com",
                                "model", "gpt-4o",
                                "enabled", true,
                                "apiKey", "test-mock-cloud-key"
                        ),
                        Map.of(
                                "id", "vllm-local",
                                "provider", "VLLM_SELF_HOST",
                                "baseUrl", vllmBaseUrl(),
                                "model", "qwen-2.5-coder",
                                "enabled", true,
                                "apiKey", "vllm-local-token"
                        )
                ))
        );
        assertThat(connRes.statusCode()).isEqualTo(200);

        HttpResponse<String> routeRes = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/routes",
                f.ownerToken(),
                Map.of("routes", routes)
        );
        assertThat(routeRes.statusCode()).isEqualTo(200);
    }

    private UUID createAiJobViaApi(Fixture f, String jobType, Map<String, Object> inputRefs) throws Exception {
        HttpResponse<String> res = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs",
                f.memberToken(),
                Map.of(
                        "jobType", jobType,
                        "inputRefs", inputRefs
                )
        );
        assertThat(res.statusCode()).isEqualTo(201);
        return UUID.fromString(jsonMapper.readTree(res.body()).get("id").asText());
    }

    @Autowired private AccessPolicy access;
    @Autowired private AiConnectionConfigService configService;

    private static final String PERSONAL = "/api/v1/users/me/ai/provider";
    private static final String PROVIDERS = "/api/v1/admin/ai/providers";

    private String adminToken() {
        String email = "admin-" + UUID.randomUUID() + "@example.test";
        UUID user = createUser(email, "Provider Admin");
        jdbc.update("UPDATE users SET system_role='ADMIN' WHERE id=?", user);
        return sessionService.login(email, TEST_PASSWORD).access().value();
    }

    private Map<String, String> localConnection(String key) {
        return Map.of("id", "My inference server", "provider", "VLLM_SELF_HOST", "baseUrl", vllmBaseUrl(),
                "model", "local-model", "apiKey", key);
    }

    @Test
    void personalConnectionIsVerifiedPrivateAndRoutedOnlyForItsOwner() throws Exception {
        Fixture f = createFixture();
        String token = f.memberToken();
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai";
        String key = UUID.randomUUID().toString();
        var payload = localConnection(key);
        var probe = new AtomicReference<String>();
        mockResponder.set(body -> {
            probe.set(body);
            return new MockReply(200, wrapChatCompletion("{\"ready\":true}", 2, 2));
        });
        assertThat(sendJson("POST", PERSONAL + "/test", token, payload).statusCode()).isEqualTo(204);
        assertThat(probe.get()).contains("ready").doesNotContain("AI Project", key, f.workspaceId().toString());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM user_ai_connections", Integer.class)).isZero();
        var saved = sendJson("PUT", PERSONAL, token, payload);
        assertThat(saved.statusCode()).isEqualTo(200);
        assertThat(saved.body()).contains("local-model", "apiKeyConfigured").doesNotContain(key, "encryptedCredential");
        assertThat(jdbc.queryForObject("SELECT encrypted_credential FROM user_ai_connections", String.class))
                .startsWith("v1:").doesNotContain(key);
        assertThat(sendJson("GET", PERSONAL, f.ownerToken(), null).body()).doesNotContain("local-model");
        assertThat(sendJson("POST", PERSONAL + "/test", token, localConnection("")).statusCode()).isEqualTo(204);
        assertThat(capturedAuthHeaders.getLast()).isEqualTo("Bearer " + key);
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"summary\":\"Personal result\"}", 2, 2)));
        assertThat(sendJson("PUT", PERSONAL, token, localConnection("changed")).statusCode()).isEqualTo(503);
        for (var job : AiJob.JobType.values()) {
            var route = aiTaskRouter.resolveFor(f.memberId(), f.workspaceId(), f.projectId(), job, null);
            assertThat(route.personal()).isTrue();
            assertThat(route.model()).isEqualTo("local-model");
        }
        var run = sendJson("POST", path + "/jobs/run", token, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(run.statusCode()).isEqualTo(200);
        assertThat(run.body()).contains("Personal result").doesNotContain(key, vllmBaseUrl());
        assertThat(capturedAuthHeaders.getLast()).isEqualTo("Bearer " + key);
        int hits = aiMockHits.get();
        assertThat(sendJson("PUT", path + "/access/policy", token, Map.of("mode", "OFF")).statusCode()).isEqualTo(204);
        assertThat(sendJson("POST", path + "/jobs/run", token, Map.of("jobType", "PROGRESS_EXPLAIN")).statusCode()).isEqualTo(403);
        assertThat(sendJson("GET", path + "/access", f.ownerToken(), null).body()).contains("AUTO");
        assertThat(aiMockHits.get()).isEqualTo(hits);
        configureDualConnectionsAndRoutes(f, Map.of("CHAT_ANSWER", "vllm-local"));
        assertThat(sendJson("PUT", path + "/access/policy", token, Map.of("mode", "WORKSPACE")).statusCode()).isEqualTo(204);
        assertThat(aiTaskRouter.resolveFor(f.memberId(), f.workspaceId(), f.projectId(), AiJob.JobType.CHAT_ANSWER, null).personal()).isFalse();
        assertThat(sendJson("DELETE", PERSONAL, token, null).statusCode()).isEqualTo(204);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM user_ai_connections", Integer.class)).isZero();
    }

    @Test
    void officialOnlyAndProviderSwitchesBlockSavedPersonalWorkspaceAndLegacyPathsBeforeIo() throws Exception {
        var f = createFixture();
        String admin = adminToken();
        String workspace = "/api/v1/workspaces/" + f.workspaceId() + "/ai/config";
        var payload = localConnection("");
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"ready\":true}", 2, 1)));
        assertThat(sendJson("PUT", workspace + "/provider", f.memberToken(), payload).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", workspace + "/provider/test", f.ownerToken(), payload).statusCode()).isEqualTo(204);
        var shared = sendJson("PUT", workspace + "/provider", f.ownerToken(), payload);
        assertThat(shared.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(shared.body()).path("routes").size()).isEqualTo(AiJob.JobType.values().length);
        assertThat(sendJson("PUT", PERSONAL, f.memberToken(), payload).statusCode()).isEqualTo(200);
        int hits = aiMockHits.get();
        var enabled = Map.of("DEEPSEEK", false, "CODEX", true, "CLAUDE", true, "GEMINI", true,
                "CUSTOM", true, "VLLM_SELF_HOST", true);
        var changes = Map.of("officialOnly", true, "enabled", enabled);
        assertThat(sendJson("GET", PROVIDERS, f.ownerToken(), null).statusCode()).isEqualTo(403);
        assertThat(sendJson("PUT", PROVIDERS, f.memberToken(), changes).statusCode()).isEqualTo(403);
        assertThat(sendJson("PUT", PROVIDERS, admin, Map.of("officialOnly", true)).statusCode()).isEqualTo(400);
        assertThat(sendJson("PUT", PROVIDERS, admin, changes).statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(sendJson("GET", PROVIDERS, admin, null).body()).path("officialOnly").asBoolean()).isTrue();
        assertThat(sendJson("POST", PERSONAL + "/test", f.memberToken(), payload).statusCode()).isEqualTo(403);
        assertThat(sendJson("PUT", workspace + "/provider", f.ownerToken(), payload).statusCode()).isEqualTo(403);
        assertThat(sendJson("PUT", workspace + "/deepseek", f.ownerToken(), Map.of("apiKey", "invalid")).statusCode()).isEqualTo(403);
        assertThat(sendJson("PUT", workspace + "/connections", f.ownerToken(), Map.of("connections", List.of(
                Map.of("id", "official", "provider", "OPENAI", "baseUrl", "https://example.org", "model", "demo")))).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", PERSONAL + "/test", f.memberToken(), Map.of("id", "spoof", "provider", "CODEX",
                "baseUrl", "https://example.org", "model", "demo", "apiKey", "test")).statusCode()).isEqualTo(400);
        assertThatThrownBy(() -> aiTaskRouter.resolveFor(f.memberId(), f.workspaceId(), f.projectId(), AiJob.JobType.PR_REVIEW, null))
                .isInstanceOf(AiException.class);
        assertThatThrownBy(() -> aiTaskRouter.resolve(f.workspaceId(), AiJob.JobType.CHAT_ANSWER)).isInstanceOf(AiException.class);
        assertThat(aiMockHits.get()).isEqualTo(hits);
        assertThat(sendJson("PUT", PROVIDERS, admin, Map.of("officialOnly", false, "enabled", enabled)).statusCode()).isEqualTo(200);
        assertThat(sendJson("POST", PERSONAL + "/test", f.memberToken(), payload).statusCode()).isEqualTo(204);
        assertThat(sendJson("POST", PERSONAL + "/test", f.memberToken(), Map.of("id", "fake", "provider", "CUSTOM",
                "baseUrl", "https://api.deepseek.com/v1", "model", "demo", "apiKey", "test")).statusCode()).isEqualTo(403);
    }

    @Test
    void adminModelCatalogPersistsValidatesAndExposesSuggestedModelsWhileAllowingManualModelEntry() throws Exception {
        var f = createFixture();
        String admin = adminToken();
        String workspace = "/api/v1/workspaces/" + f.workspaceId() + "/ai/config";

        var initialRes = sendJson("GET", PROVIDERS, admin, null);
        assertThat(initialRes.statusCode()).isEqualTo(200);
        var initialJson = jsonMapper.readTree(initialRes.body());
        assertThat(initialJson.at("/models/DEEPSEEK")).extracting(JsonNode::asText)
                .contains("deepseek-chat", "deepseek-reasoner");
        assertThat(initialJson.at("/models/CODEX")).extracting(JsonNode::asText)
                .contains("gpt-4.1", "gpt-4o");

        var allEnabled = Map.of("DEEPSEEK", true, "CODEX", true, "CLAUDE", true, "GEMINI", true,
                "CUSTOM", true, "VLLM_SELF_HOST", true);

        // Reject invalid provider key or malformed Gemini model ID
        assertThat(sendJson("PUT", PROVIDERS, admin, Map.of(
                "officialOnly", false,
                "enabled", allEnabled,
                "models", Map.of("UNKNOWN_VENDOR", List.of("x"))
        )).statusCode()).isEqualTo(400);
        assertThat(sendJson("PUT", PROVIDERS, admin, Map.of(
                "officialOnly", false,
                "enabled", allEnabled,
                "models", Map.of("GEMINI", List.of("gemini-bad?key=leak"))
        )).statusCode()).isEqualTo(400);

        // Admin adds newly released models; duplicates and surrounding spaces are normalized
        var updatedCatalog = sendJson("PUT", PROVIDERS, admin, Map.of(
                "officialOnly", false,
                "enabled", allEnabled,
                "models", Map.of(
                        "DEEPSEEK", List.of("deepseek-v4", " deepseek-chat ", "deepseek-v4"),
                        "CODEX", List.of("gpt-5.4", "gpt-4.1"),
                        "VLLM_SELF_HOST", List.of("Qwen/Qwen3-Coder-32B")
                )
        ));
        assertThat(updatedCatalog.statusCode()).isEqualTo(200);
        var updatedJson = jsonMapper.readTree(updatedCatalog.body());
        assertThat(updatedJson.at("/models/DEEPSEEK")).extracting(JsonNode::asText)
                .containsExactly("deepseek-v4", "deepseek-chat");
        assertThat(updatedJson.at("/models/VLLM_SELF_HOST")).extracting(JsonNode::asText)
                .containsExactly("Qwen/Qwen3-Coder-32B");

        // Policy update omitting models preserves saved catalog
        assertThat(sendJson("PUT", PROVIDERS, admin, Map.of(
                "officialOnly", false,
                "enabled", allEnabled
        )).statusCode()).isEqualTo(200);

        // Both personal settings and workspace config expose the admin-updated model catalog
        var personalView = jsonMapper.readTree(sendJson("GET", PERSONAL, f.memberToken(), null).body());
        assertThat(personalView.at("/policy/models/DEEPSEEK")).extracting(JsonNode::asText)
                .containsExactly("deepseek-v4", "deepseek-chat");
        var workspaceView = jsonMapper.readTree(sendJson("GET", workspace, f.ownerToken(), null).body());
        assertThat(workspaceView.at("/policy/models/CODEX")).extracting(JsonNode::asText)
                .containsExactly("gpt-5.4", "gpt-4.1");

        // Users can still manually specify an unlisted model ID when testing/saving
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"ready\":true}", 2, 1)));
        var manualPayload = Map.of(
                "id", "My manual server",
                "provider", "VLLM_SELF_HOST",
                "baseUrl", vllmBaseUrl(),
                "model", "custom-manual-unlisted-v9",
                "apiKey", ""
        );
        assertThat(sendJson("PUT", PERSONAL, f.memberToken(), manualPayload).statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(sendJson("GET", PERSONAL, f.memberToken(), null).body())
                .at("/connection/model").asText()).isEqualTo("custom-manual-unlisted-v9");
    }

    @Test
    void personalSelfHostingMustMatchAnApprovedWorkspaceDestinationUnderLocalOnly() throws Exception {
        var f = createFixture();
        String config = "/api/v1/workspaces/" + f.workspaceId() + "/ai/config";
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"ready\":true}", 2, 1)));
        assertThat(sendJson("PUT", PERSONAL, f.memberToken(), localConnection("")).statusCode()).isEqualTo(200);
        assertThat(sendJson("PUT", config + "/privacy", f.ownerToken(), Map.of("privacyPolicy", "SELF_HOST_ONLY")).statusCode()).isEqualTo(200);
        assertThatThrownBy(() -> aiTaskRouter.resolveFor(f.memberId(), f.workspaceId(), f.projectId(), AiJob.JobType.CHAT_ANSWER, null))
                .isInstanceOf(AiException.class);
        assertThat(sendJson("PUT", config + "/provider", f.ownerToken(), localConnection("")).statusCode()).isEqualTo(200);
        assertThat(aiTaskRouter.resolveFor(f.memberId(), f.workspaceId(), f.projectId(), AiJob.JobType.CHAT_ANSWER, null).personal()).isTrue();
        approveOneAiRun(f, "REPOSITORY_CONTEXT");
        assertThat(sendJson("PUT", config + "/connections", f.ownerToken(), Map.of("connections", List.of())).statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM project_ai_access WHERE requester_id=?", String.class, f.ownerId()))
                .isEqualTo("REVOKED");
    }

    @Test
    void changingPersonalDestinationNeverForwardsTheStoredKeyOrLeavesOldSourceGrantsActive() throws Exception {
        var f = createFixture();
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"ready\":true}", 2, 1)));
        String token = f.ownerToken();
        assertThat(sendJson("PUT", PERSONAL, token, localConnection(UUID.randomUUID().toString())).statusCode()).isEqualTo(200);
        approveOneAiRun(f, "REPOSITORY_CONTEXT");
        assertThat(sendJson("POST", PERSONAL + "/test", token, Map.of("id", "Other provider", "provider", "CUSTOM",
                "baseUrl", "https://example.org", "model", "test", "apiKey", "")).statusCode()).isEqualTo(400);
        var newServer = Map.of("id", "Another server", "provider", "VLLM_SELF_HOST", "model", "local-model",
                "baseUrl", vllmBaseUrl() + "/v1", "apiKey", "");
        assertThat(sendJson("PUT", PERSONAL, token, newServer).statusCode()).isEqualTo(200);
        assertThat(aiMockHits.get()).isEqualTo(2);
        assertThat(capturedAuthHeaders).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT status FROM project_ai_access WHERE requester_id=?", String.class, f.ownerId()))
                .isEqualTo("REVOKED");
        assertThat(sendJson("GET", PERSONAL, token, null).body()).contains("\"apiKeyConfigured\":false");
    }

    @Test
    void developerMayRevokeOwnTimeLimitedGrantButCannotGrantOrRevokeAnothersAccess() throws Exception {
        var f = createFixture();
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/access";
        var request = Map.of("capability", "REPOSITORY_CONTEXT", "reason", "Review source");
        var result = sendJson("POST", path, f.memberToken(), request);
        String decision = path + "/" + jsonMapper.readTree(result.body()).path("id").asText() + "/decision";
        var grant = Map.of("decision", "APPROVE_UNTIL", "expiresAt", OffsetDateTime.now().plusHours(1).toString());
        assertThat(sendJson("POST", decision, f.memberToken(), grant).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", decision, f.ownerToken(), grant).statusCode()).isEqualTo(204);
        assertThat(sendJson("POST", decision, f.memberToken(), Map.of("decision","REVOKE")).statusCode()).isEqualTo(204);
        assertThat(sendJson("GET", path, f.memberToken(), null).body()).contains("REVOKED");
        var other = sendJson("POST", path, f.ownerToken(), request);
        String otherPath = path + "/" + jsonMapper.readTree(other.body()).path("id").asText() + "/decision";
        assertThat(sendJson("POST", otherPath, f.ownerToken(), grant).statusCode()).isEqualTo(204);
        assertThat(sendJson("POST", otherPath, f.memberToken(), Map.of("decision","REVOKE")).statusCode()).isEqualTo(403);
    }

    @Test
    void projectActionsUseServerContextAndRestrictHistoryAndMutations() throws Exception {
        Fixture f = createFixture();
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs";
        configureDualConnectionsAndRoutes(f, Map.of("PROGRESS_EXPLAIN", "vllm-local", "REPORT_SUMMARY", "vllm-local"));
        var request = new AtomicReference<String>();
        mockResponder.set(body -> {
            request.set(body);
            return new MockReply(200, wrapChatCompletion("{\"summary\":\"Useful summary\"}", 31, 8));
        });
        var progress = sendJson("POST", path + "/run", f.memberToken(),
                Map.of("jobType", "PROGRESS_EXPLAIN", "locale", "vi"));
        assertThat(progress.statusCode()).isEqualTo(200);
        var job = jsonMapper.readTree(progress.body());
        assertThat(job.path("validationStatus").asText()).isEqualTo("VALID");
        assertThat(request.get()).contains("Vietnamese", "AI Project", "totalWorkItems");
        assertThat(job.path("inputRefs").toString()).doesNotContain("AI Project", "workItemSample");
        String jobPath = path + "/" + job.get("id").asText();
        assertThat(sendJson("GET", jobPath, f.ownerToken(), null).statusCode()).isEqualTo(404);
        assertThat(sendJson("GET", path, f.ownerToken(), null).body()).doesNotContain(job.path("id").asText());
        assertThat(sendJson("POST", jobPath + "/complete", f.memberToken(),
                Map.of("outputJson", Map.of("summary", "edited"))).statusCode()).isEqualTo(409);
        assertThat(sendJson("POST", jobPath + "/execute", f.memberToken(), null).statusCode()).isEqualTo(409);
        assertThat(sendJson("POST", path, f.ownerToken(),
                Map.of("jobType", "REQUIREMENT_PLAN", "promptVersion", "project-v1")).statusCode()).isEqualTo(400);
        var report = Map.of("jobType", "REPORT_SUMMARY", "periodStart", "2026-08-02", "periodEnd", "2026-08-07");
        assertThat(sendJson("POST", path + "/run", f.memberToken(), report).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", path + "/run", f.memberToken(),
                Map.of("jobType", "ALERT_EXPLAIN", "targetId", UUID.randomUUID())).statusCode()).isEqualTo(404);
        assertThat(aiMockHits.get()).isEqualTo(1);
        var draft = sendJson("POST", path + "/run", f.ownerToken(), report);
        assertThat(draft.statusCode()).isEqualTo(200);
        assertThat(request.get()).contains("periodActivity", "2026-08-02", "2026-08-07");
        assertThat(jsonMapper.readTree(draft.body()).path("inputRefs").path("source").asText()).isEqualTo("PROJECT_ACTION");
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"bogus\":true}", 31, 8)));
        var invalid = sendJson("POST", path + "/run", f.memberToken(), Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(jsonMapper.readTree(invalid.body()).path("validationStatus").asText()).isEqualTo("INVALID");
    }

    @Test
    void deepSeekProbesBeforeSavingAndRoutesEveryTaskWithoutExposingTheKey() throws Exception {
        Fixture f = createFixture();
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/deepseek";
        String key = "sk-" + UUID.randomUUID();
        assertThat(sendJson("PUT", path, f.memberToken(), Map.of("apiKey", key)).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", path + "/test", f.memberToken(), null).statusCode()).isEqualTo(403);
        assertThat(sendJson("PUT", path, f.ownerToken(), Map.of("apiKey", "invalid")).statusCode()).isEqualTo(400);
        configureDualConnectionsAndRoutes(f, Map.of("CHAT_ANSWER", "vllm-local"));
        var client = org.mockito.Mockito.mock(OpenAiCompatibleClient.class);
        var setup = new DeepSeekSetupService(access, configService, secretCipher, client, tx);
        org.mockito.Mockito.when(client.probe(org.mockito.ArgumentMatchers.any())).thenAnswer(call -> {
            OpenAiCompatibleClient.CompletionRequest req = call.getArgument(0);
            assertThat(req.baseUrl()).isEqualTo("https://api.deepseek.com");
            assertThat(req.model()).isEqualTo("deepseek-flash");
            assertThat(req.apiKey()).isEqualTo(key);
            return new OpenAiCompatibleClient.CompletionResult(Map.of("ready", true), 10, 4, "");
        });
        var result = setup.connect(f.ownerPrincipal(), f.workspaceId(), key);
        assertThat(result.connections()).hasSize(3);
        assertThat(jsonMapper.writeValueAsString(result)).doesNotContain(key, "encryptedCredential");
        for (var task : AiJob.JobType.values()) {
            assertThat(aiTaskRouter.resolve(f.workspaceId(), task).model()).isEqualTo("deepseek-flash");
        }
        setup.test(f.ownerPrincipal(), f.workspaceId());
        var change = sendJson("PUT", path.replace("/deepseek", "/connections"), f.ownerToken(),
                Map.of("connections", List.of(Map.of("id", "deepseek-flash", "provider", "OPENAI",
                        "model", "deepseek-flash", "baseUrl", "https://api.openai.com"))));
        assertThat(change.statusCode()).isEqualTo(400);
        assertThat(sendJson("PUT", path.replace("/deepseek", "/privacy"), f.ownerToken(),
                Map.of("privacyPolicy", "SELF_HOST_ONLY")).statusCode()).isEqualTo(200);
        assertThat(sendJson("POST", path + "/test", f.ownerToken(), null).statusCode()).isEqualTo(403);
        assertThat(sendJson("PUT", path, f.ownerToken(), Map.of("apiKey", key)).statusCode()).isEqualTo(403);
    }

    @Test
    @DisplayName("Config API enforces owner RBAC, SSRF guard, encryptedCredential DB storage (V006), and credential preservation")
    void configEndpointsEnforceRbacSsrfEncryptionAndPreservation() throws Exception {
        Fixture f = createFixture();

        // 1. SSRF metadata & insecure OPENAI rejected with 400
        HttpResponse<String> ssrfRes = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/connections",
                f.ownerToken(),
                Map.of("connections", List.of(
                        Map.of("id", "bad-meta", "provider", "VLLM_SELF_HOST", "baseUrl", "http://169.254.169.254", "model", "m", "enabled", true)
                ))
        );
        assertThat(ssrfRes.statusCode()).isEqualTo(400);

        HttpResponse<String> badCloudRes = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/connections",
                f.ownerToken(),
                Map.of("connections", List.of(
                        Map.of("id", "bad-cloud", "provider", "OPENAI", "baseUrl", "http://127.0.0.1:" + aiMockPort, "model", "gpt-4o", "enabled", true)
                ))
        );
        assertThat(badCloudRes.statusCode()).isEqualTo(400);

        // 2. Non-owner member cannot modify connections, routes, or privacy (403 Forbidden)
        HttpResponse<String> memberPutConn = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/connections",
                f.memberToken(),
                Map.of("connections", List.of())
        );
        assertThat(memberPutConn.statusCode()).isEqualTo(403);

        HttpResponse<String> memberPutPrivacy = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/privacy",
                f.memberToken(),
                Map.of("privacyPolicy", "SELF_HOST_ONLY")
        );
        assertThat(memberPutPrivacy.statusCode()).isEqualTo(403);

        // 3. Owner configures connections with secret keys -> stored encrypted under encryptedCredential (passes ds_json_has_secret)
        configureDualConnectionsAndRoutes(f, Map.of("REQUIREMENT_PLAN", "vllm-local"));

        String rawDbConnections = jdbc.queryForObject(
                "SELECT ai_connections::text FROM workspaces WHERE id = ?",
                String.class,
                f.workspaceId()
        );
        assertThat(rawDbConnections)
                .contains("\"encryptedCredential\"")
                .contains("v1:")
                .doesNotContain("test-mock-cloud-key")
                .doesNotContain("vllm-local-token")
                .doesNotContain("\"apiKey\"");

        // 4. Member GET returns redacted view with apiKeyConfigured=true and zero secrets
        HttpResponse<String> memberGet = sendJson(
                "GET",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config",
                f.memberToken(),
                null
        );
        assertThat(memberGet.statusCode()).isEqualTo(200);
        assertThat(memberGet.body())
                .doesNotContain("test-mock-cloud-key")
                .doesNotContain("vllm-local-token")
                .doesNotContain("encryptedCredential");
        JsonNode getRoot = jsonMapper.readTree(memberGet.body());
        assertThat(getRoot.get("privacyPolicy").asText()).isEqualTo("CLOUD_ALLOWED");
        assertThat(getRoot.get("connections").get(0).get("apiKeyConfigured").asBoolean()).isTrue();
        assertThat(getRoot.get("routes").get("REQUIREMENT_PLAN").asText()).isEqualTo("vllm-local");

        // 5. Updating connection without apiKey preserves existing encryptedCredential
        HttpResponse<String> updateWithoutKey = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/connections",
                f.ownerToken(),
                Map.of("connections", List.of(
                        Map.of(
                                "id", "openai-cloud",
                                "provider", "OPENAI",
                                "baseUrl", "https://api.openai.com",
                                "model", "gpt-4.1",
                                "enabled", true
                        )
                ))
        );
        assertThat(updateWithoutKey.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(updateWithoutKey.body()).get("connections").get(0).get("apiKeyConfigured").asBoolean())
                .isTrue();

        List<Map<String, Object>> parsedDb = jsonMapper.readValue(
                jdbc.queryForObject("SELECT ai_connections::text FROM workspaces WHERE id = ?", String.class, f.workspaceId()),
                new TypeReference<>() {}
        );
        assertThat(secretCipher.decrypt((String) parsedDb.get(0).get("encryptedCredential"))).isEqualTo("test-mock-cloud-key");
    }

    @Test
    @DisplayName("TC-21 & TC-22: Executes VLLM_SELF_HOST over HTTP, and blocks OPENAI under SELF_HOST_ONLY with 503 AI_UNAVAILABLE and 0 HTTP calls")
    void executesSelfHostAndBlocksCloudUnderSelfHostOnly() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of(
                "REQUIREMENT_PLAN", "vllm-local",
                "CHAT_ANSWER", "openai-cloud"
        ));

        // TC-21: Verify CLOUD_ALLOWED resolves openai-cloud for CHAT_ANSWER and executes vllm-local for REQUIREMENT_PLAN
        assertThat(aiTaskRouter.resolve(f.workspaceId(), AiJob.JobType.CHAT_ANSWER).provider())
                .isEqualTo(AiProviderType.OPENAI);

        mockResponder.set(req -> new MockReply(
                200,
                wrapChatCompletion("{\"items\":[{\"tempKey\":\"T1\",\"estimateMinutes\":90}]}", 120, 45)
        ));
        UUID planJobId = createAiJobViaApi(f, "REQUIREMENT_PLAN", Map.of("schemaVersion", 1, "requirement", "Build auth"));
        HttpResponse<String> execPlan = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + planJobId + "/execute",
                f.memberToken(),
                null
        );
        assertThat(execPlan.statusCode()).isEqualTo(200);
        JsonNode planNode = jsonMapper.readTree(execPlan.body());
        assertThat(planNode.get("status").asText()).isEqualTo("SUCCESS");
        assertThat(planNode.get("validationStatus").asText()).isEqualTo("VALID");
        assertThat(planNode.get("tokensIn").asInt()).isEqualTo(120);
        assertThat(planNode.get("tokensOut").asInt()).isEqualTo(45);
        assertThat(capturedAuthHeaders).contains("Bearer vllm-local-token");

        // TC-22: Switch to SELF_HOST_ONLY -> OPENAI route strictly fails with 503 AI_UNAVAILABLE before any HTTP call
        HttpResponse<String> privacyRes = sendJson(
                "PUT",
                "/api/v1/workspaces/" + f.workspaceId() + "/ai/config/privacy",
                f.ownerToken(),
                Map.of("privacyPolicy", "SELF_HOST_ONLY")
        );
        assertThat(privacyRes.statusCode()).isEqualTo(200);

        UUID cloudChatJobId = createAiJobViaApi(f, "CHAT_ANSWER", Map.of("schemaVersion", 1, "prompt", "Hello"));
        HttpResponse<String> blockedExec = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + cloudChatJobId + "/execute",
                f.memberToken(),
                null
        );
        assertThat(blockedExec.statusCode()).isEqualTo(503);
        assertThat(jsonMapper.readTree(blockedExec.body()).get("code").asText()).isEqualTo("AI_UNAVAILABLE");
        Map<String, Object> failedRow = jdbc.queryForMap(
                "SELECT status, validation_status, error_code FROM ai_jobs WHERE id = ?",
                cloudChatJobId
        );
        assertThat(failedRow.get("status")).isEqualTo("FAILED");
        assertThat(failedRow.get("validation_status")).isEqualTo("PENDING");
        assertThat(failedRow.get("error_code")).isEqualTo("AI_UNAVAILABLE");

        // Extra proof with DB-seeded OPENAI pointing to loopback spy server: 0 outbound HTTP requests
        String spyConnJson = jsonMapper.writeValueAsString(List.of(Map.of(
                "id", "openai-cloud",
                "provider", "OPENAI",
                "baseUrl", "http://127.0.0.1:" + cloudSpyPort,
                "model", "gpt-4o",
                "enabled", true
        )));
        jdbc.update("UPDATE workspaces SET ai_connections = ?::jsonb WHERE id = ?", spyConnJson, f.workspaceId());
        assertThatThrownBy(() -> aiTaskRouter.resolve(f.workspaceId(), AiJob.JobType.CHAT_ANSWER))
                .hasMessageContaining("SELF_HOST_ONLY");
        assertThat(cloudSpyHits.get()).isZero();
    }

    @Test
    @DisplayName("TC-23, TC-24, TC-25 & 503 resilience: ValidationGate rejects invalid plans/reviews, flags fabricated report metrics NEEDS_REVIEW, and handles provider 500")
    void validationGateAndProviderFailureIntegration() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of(
                "REQUIREMENT_PLAN", "vllm-local",
                "PR_REVIEW", "vllm-local",
                "REPORT_SUMMARY", "vllm-local"
        ));

        // TC-23a: Negative estimate -> FAILED + INVALID
        mockResponder.set(req -> new MockReply(
                200,
                wrapChatCompletion("{\"items\":[{\"tempKey\":\"T1\",\"estimateMinutes\":-30}]}", 50, 20)
        ));
        UUID negPlanId = createAiJobViaApi(f, "REQUIREMENT_PLAN", Map.of("schemaVersion", 1));
        HttpResponse<String> negPlanRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + negPlanId + "/execute",
                f.memberToken(),
                null
        );
        assertThat(negPlanRes.statusCode()).isEqualTo(200);
        JsonNode negPlanJson = jsonMapper.readTree(negPlanRes.body());
        assertThat(negPlanJson.get("status").asText()).isEqualTo("FAILED");
        assertThat(negPlanJson.get("validationStatus").asText()).isEqualTo("INVALID");
        assertThat(negPlanJson.get("validationReport").get("invalidEstimates")).hasSize(1);

        // TC-23b: Dependency cycle -> FAILED + INVALID + dependencyCycleDetected
        mockResponder.set(req -> new MockReply(
                200,
                wrapChatCompletion(
                        "{\"items\":[{\"tempKey\":\"T1\",\"estimateMinutes\":30},{\"tempKey\":\"T2\",\"estimateMinutes\":30}],"
                                + "\"dependencies\":[{\"predecessorKey\":\"T1\",\"successorKey\":\"T2\"},{\"predecessorKey\":\"T2\",\"successorKey\":\"T1\"}]}",
                        50, 20)
        ));
        UUID cyclePlanId = createAiJobViaApi(f, "REQUIREMENT_PLAN", Map.of("schemaVersion", 1));
        HttpResponse<String> cyclePlanRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + cyclePlanId + "/execute",
                f.memberToken(),
                null
        );
        JsonNode cycleJson = jsonMapper.readTree(cyclePlanRes.body());
        assertThat(cycleJson.get("status").asText()).isEqualTo("FAILED");
        assertThat(cycleJson.get("validationStatus").asText()).isEqualTo("INVALID");
        assertThat(cycleJson.get("validationReport").get("dependencyCycleDetected").asBoolean()).isTrue();

        // TC-24: PR_REVIEW out-of-bounds finding rejected, in-bounds finding accepted
        mockResponder.set(req -> new MockReply(
                200,
                wrapChatCompletion("{\"status\":\"REQUIRES_CHANGES\",\"findings\":[{\"filePath\":\"src/App.java\",\"lineNumber\":200,\"message\":\"Out of range\"}]}", 40, 15)
        ));
        UUID badReviewId = createAiJobViaApi(f, "PR_REVIEW", Map.of(
                "schemaVersion", 1,
                "diffFiles", Map.of("src/App.java", 30)
        ));
        HttpResponse<String> badReviewRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + badReviewId + "/execute",
                f.memberToken(),
                null
        );
        JsonNode badReviewJson = jsonMapper.readTree(badReviewRes.body());
        assertThat(badReviewJson.get("status").asText()).isEqualTo("FAILED");
        assertThat(badReviewJson.get("validationStatus").asText()).isEqualTo("INVALID");
        assertThat(badReviewJson.get("validationReport").get("invalidFindings")).hasSize(1);

        // TC-25: Seed real DB facts (2 work items: 1 DONE, 1 TO_DO; 1 open alert; 1 active sprint)
        tx.executeWithoutResult(status -> {
            UUID doneTaskId = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO work_items(id, project_id, type, title, status) VALUES (?, ?, 'TASK', 'Done task', 'TO_DO')",
                    doneTaskId, f.projectId());
            jdbc.update("UPDATE work_items SET status = 'IN_PROGRESS', started_at = now() WHERE id = ?", doneTaskId);
            jdbc.update("UPDATE work_items SET status = 'IN_REVIEW' WHERE id = ?", doneTaskId);
            jdbc.update("UPDATE work_items SET status = 'DONE', completed_at = now(), accepted_by = ? WHERE id = ?", f.ownerId(), doneTaskId);

            jdbc.update(
                    "INSERT INTO work_items(id, project_id, type, title, status) VALUES (?, ?, 'TASK', 'Open task', 'TO_DO')",
                    UUID.randomUUID(), f.projectId());
            jdbc.update(
                    "INSERT INTO sprints(id, project_id, name, goal, start_date, end_date, status) VALUES (?, ?, 'S1', 'Goal', current_date, current_date + 14, 'ACTIVE')",
                    UUID.randomUUID(), f.projectId());
            jdbc.update(
                    "INSERT INTO alerts(id, project_id, fingerprint, alert_code, severity, status, title) VALUES (?, ?, ?, 'CRITICAL_PATH_SLIP', 'HIGH', 'NEW', 'Delay risk')",
                    UUID.randomUUID(), f.projectId(), "a".repeat(64));
        });

        mockResponder.set(req -> new MockReply(
                200,
                wrapChatCompletion(
                        "{\"summary\":\"Fabricated metrics\",\"metrics\":{\"totalWorkItems\":99,\"completedWorkItems\":99,\"openAlerts\":0,\"activeSprints\":1}}",
                        60, 25)
        ));
        UUID fabricatedReportJobId = createAiJobViaApi(f, "REPORT_SUMMARY", Map.of("schemaVersion", 1));
        HttpResponse<String> fabricatedReportRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + fabricatedReportJobId + "/execute",
                f.memberToken(),
                null
        );
        JsonNode fabricatedNode = jsonMapper.readTree(fabricatedReportRes.body());
        assertThat(fabricatedNode.get("status").asText()).isEqualTo("FAILED");
        assertThat(fabricatedNode.get("validationStatus").asText()).isEqualTo("NEEDS_REVIEW");
        assertThat(fabricatedNode.get("validationReport").get("factMismatches")).hasSize(3);

        // Accurate metrics pass VALID
        mockResponder.set(req -> new MockReply(
                200,
                wrapChatCompletion(
                        "{\"summary\":\"Accurate metrics\",\"metrics\":{\"totalWorkItems\":2,\"completedWorkItems\":1,\"openAlerts\":1,\"activeSprints\":1}}",
                        60, 25)
        ));
        UUID accurateReportJobId = createAiJobViaApi(f, "REPORT_SUMMARY", Map.of("schemaVersion", 1));
        HttpResponse<String> accurateReportRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + accurateReportJobId + "/execute",
                f.memberToken(),
                null
        );
        JsonNode accurateNode = jsonMapper.readTree(accurateReportRes.body());
        assertThat(accurateNode.get("status").asText()).isEqualTo("SUCCESS");
        assertThat(accurateNode.get("validationStatus").asText()).isEqualTo("VALID");

        // Provider HTTP 500 -> 503 AI_UNAVAILABLE
        mockResponder.set(req -> new MockReply(500, "{\"error\":\"upstream overloaded\"}"));
        UUID failingJobId = createAiJobViaApi(f, "REQUIREMENT_PLAN", Map.of("schemaVersion", 1));
        HttpResponse<String> failingRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + failingJobId + "/execute",
                f.memberToken(),
                null
        );
        assertThat(failingRes.statusCode()).isEqualTo(503);
        assertThat(jsonMapper.readTree(failingRes.body()).get("code").asText()).isEqualTo("AI_UNAVAILABLE");

        // NOTE-3: Guard AiJob.Status.RUNNING against concurrent duplicate execution -> 409 AI_JOB_ALREADY_RUNNING
        UUID runningJobId = createAiJobViaApi(f, "REQUIREMENT_PLAN", Map.of("schemaVersion", 1));
        jdbc.update("UPDATE ai_jobs SET status = 'RUNNING' WHERE id = ?", runningJobId);
        HttpResponse<String> runningRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/" + runningJobId + "/execute",
                f.memberToken(),
                null
        );
        assertThat(runningRes.statusCode()).isEqualTo(409);
        assertThat(jsonMapper.readTree(runningRes.body()).get("code").asText()).isEqualTo("AI_JOB_ALREADY_RUNNING");
    }

    private void setAiAccessLevel(Fixture f, String token, String accessLevel) throws Exception {
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/access/level";
        var res = sendJson("PUT", path, token, Map.of("accessLevel", accessLevel));
        assertThat(res.statusCode()).as(res.body()).isEqualTo(200);
    }

    private void approveOneAiRun(Fixture f, String capability) throws Exception {
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/access";
        var request = sendJson("POST", path, f.ownerToken(), Map.of("capability", capability, "reason", "Confirm project workflow."));
        assertThat(request.statusCode()).isEqualTo(201);
        String id = jsonMapper.readTree(request.body()).path("id").asText();
        assertThat(sendJson("POST", path + "/" + id + "/decision", f.memberToken(),
                Map.of("decision", "APPROVE_ONCE")).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", path + "/" + id + "/decision", f.ownerToken(),
                Map.of("decision", "APPROVE_ONCE")).statusCode()).isEqualTo(204);
    }

    @Test
    void reviewsSelectedCommitWithUnchangedFilesFromTheFullRepositoryIndex() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("PUSH_REVIEW", "vllm-local"));
        String head = "b".repeat(40);
        UUID repository = UUID.randomUUID();
        UUID activity = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO github_repositories(id,workspace_id,project_id,github_installation_id,github_repo_id,full_name,default_branch,private)
                VALUES (?,?,?,80,81,'fixture/full-review','main',false)
                """, repository, f.workspaceId(), f.projectId());
        jdbc.update("""
                INSERT INTO github_activities(id,project_id,repository_id,kind,github_object_id,commit_sha,state,title,happened_at)
                VALUES (?,?,?,'COMMIT',?,?,'SYNCED','Adjust invoice routing',now())
                """, activity, f.projectId(), repository, head, head);
        var revision = new com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision(
                "fixture/full-review", "main", head);
        org.mockito.Mockito.doReturn(List.of(Map.of("filename", "src/InvoiceRouter.java",
                        "patch", "@@ -1 +1 @@\n-oldCall();\n+routeInvoice();")))
                .when(githubSource).reviewFiles(80, 81, revision.fullName(), null, head, false);
        org.mockito.Mockito.when(githubSource.sourceRevision(80, 81, revision.fullName(), false)).thenReturn(revision);
        var archive = new java.io.ByteArrayOutputStream();
        try (var zip = new java.util.zip.ZipOutputStream(archive)) {
            for (var entry : List.of("src/InvoiceRouter.java", "internal/UnchangedCaller.java")) {
                zip.putNextEntry(new java.util.zip.ZipEntry("full-review/" + entry));
                zip.write(("class Caller { void routeInvoice() {} }").getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        org.mockito.Mockito.when(githubSource.sourceArchive(80, revision, false)).thenReturn(archive.toByteArray());
        var sent = new AtomicReference<String>();
        mockResponder.set(body -> {
            sent.set(body);
            return new MockReply(200, wrapChatCompletion("""
                    {"schemaVersion":1,"summary":"Review used the unchanged caller.","findings":[]}
                    """, 60, 20));
        });
        String endpoint = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs/run";
        var body = Map.of("jobType", "PUSH_REVIEW", "targetId", activity, "scanRepository", true);
        setAiAccessLevel(f, f.ownerToken(), "LIMITED_ASK");
        assertThat(sendJson("POST", endpoint, f.ownerToken(), body).statusCode()).isEqualTo(403);
        org.mockito.Mockito.verifyNoInteractions(githubSource);
        approveOneAiRun(f, "REPOSITORY_CONTEXT");
        var reply = sendJson("POST", endpoint, f.ownerToken(), body);
        assertThat(reply.statusCode()).as(reply.body()).isEqualTo(200);
        assertThat(sent.get()).contains("internal/UnchangedCaller.java", "repositorySource");
        var result = jsonMapper.readTree(reply.body());
        assertThat(result.at("/inputRefs/indexedFiles").asInt()).isEqualTo(2);
        assertThat(result.at("/reviewExcerpts/0/filePath").asText()).isEqualTo("src/InvoiceRouter.java");
        assertThat(sendJson("POST", endpoint, f.ownerToken(), body).statusCode()).isEqualTo(403);
    }

    @Test
    void importsWholeProjectPlanAndAppliesOnlyAfterPmApproval() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("REQUIREMENT_PLAN", "vllm-local"));
        // A populated project must retain a stable draft version through the initial solver enqueue.
        UUID approved = UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            jdbc.update("""
                    INSERT INTO requirements(id, project_id, code, title, status, requested_by, approved_by, version)
                    VALUES (?, ?, 'REQ-1', 'Invoice', 'APPROVED', ?, ?, 3)
                    """, approved, f.projectId(), f.ownerId(), f.ownerId());
            jdbc.update("""
                    INSERT INTO requirement_versions(project_id, requirement_id, version_no, description, approved_at)
                    VALUES (?, ?, 1, 'Invoice workflow', now())
                    """, f.projectId(), approved);
        });
        jdbc.update("""
                INSERT INTO developer_capacity(project_id,user_id,skills,weekly_slots,minutes_per_workday,effective_from)
                VALUES (?,?,'[{"skill":"java","level":4}]',
                '[{"dayOfWeek":1,"startMinute":540,"endMinute":1020},{"dayOfWeek":2,"startMinute":540,"endMinute":1020},
                  {"dayOfWeek":3,"startMinute":540,"endMinute":1020},{"dayOfWeek":4,"startMinute":540,"endMinute":1020},
                  {"dayOfWeek":5,"startMinute":540,"endMinute":1020}]',480,current_date)
                """, f.projectId(), f.memberId());
        var sent = new AtomicReference<String>();
        mockResponder.set(body -> {
            sent.set(body);
            return new MockReply(200, wrapChatCompletion("""
                    {"schemaVersion":1,"summary":"Deliver billing and exports.",
                    "assumptions":["The export will contain approved invoices."],
                    "conflicts":["Confirm the export review date."],
                    "phases":[
                    {"title":"Billing","epics":[{"key":"E1","title":"Invoice workflow","tasks":[
                    {"key":"T1","title":"Calculate invoice","description":"Implement invoice calculations.",
                    "estimateMinutes":60,"skill":"java","skillLevel":2,"dependsOn":[]}]}]},
                    {"title":"Exports","epics":[{"key":"E2","title":"Invoice reporting","tasks":[
                    {"key":"T2","title":"Export CSV","description":"Export approved invoices.",
                    "estimateMinutes":90,"skill":"java","skillLevel":2,"dependsOn":["T1"]}]}]}]}
                    """, 250, 130));
        });
        String scope = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId();
        String endpoint = scope + "/ai/roadmaps/import";
        var input = Map.of("locale","vi",
                "plan","Deliver billing and an export.\nExport after billing.\npassword=should-be-removed");
        setAiAccessLevel(f, f.ownerToken(), "LIMITED_ASK");
        assertThat(sendJson("POST", endpoint, f.memberToken(), input).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", endpoint, f.ownerToken(), input).statusCode()).isEqualTo(403);
        assertThat(sent.get()).isNull();
        approveOneAiRun(f, "FULL_ACCESS");
        var imported = sendJson("POST", endpoint, f.ownerToken(), input);
        assertThat(imported.statusCode()).as(imported.body()).isEqualTo(201);
        assertThat(sent.get()).contains("importedProjectPlan", "Export after billing", "[redacted]")
                .doesNotContain("should-be-removed");
        var draft = jsonMapper.readTree(imported.body());
        assertThat(draft.path("status").asText()).isEqualTo("DRAFT");
        assertThat(draft.at("/proposalPayload/importedPlan").asBoolean()).isTrue();
        assertThat(draft.at("/proposalPayload/requirementRevisions/0/version").asLong()).isEqualTo(3L);
        assertThat(draft.at("/proposalPayload/items")).hasSize(2);
        assertThat(draft.at("/proposalPayload/dependencies/0/predecessorKey").asText()).isEqualTo("T1");
        assertThat(draft.at("/proposalPayload/planConflicts")).hasSize(1);
        assertThat(draft.path("assumptions")).hasSize(1);
        String proposal = scope + "/plan-proposals/" + draft.path("id").asText();
        String statusPath = endpoint + "/" + draft.path("id").asText() + "/schedule";
        assertThat(sendJson("GET", statusPath, f.ownerToken(), null).body()).contains("QUEUED");
        assertThat(sendJson("GET", statusPath, f.memberToken(), null).statusCode()).isEqualTo(403);
        dispatcher.dispatchKind(com.project.devsphere.operations.domain.BackgroundJob.JobKind.SCHEDULE_SOLVE, 1);
        assertThat(sendJson("GET", statusPath, f.ownerToken(), null).body()).contains("SUCCESS");
        var solved = sendJson("GET", proposal, f.ownerToken(), null);
        assertThat(solved.statusCode()).as(solved.body()).isEqualTo(200);
        var schedule = jsonMapper.readTree(solved.body());
        assertThat(schedule.path("solverStatus").asText()).isIn("OPTIMAL","FEASIBLE");
        assertThat(schedule.path("status").asText()).isEqualTo("PENDING_APPROVAL");
        assertThat(schedule.at("/proposalPayload/items/1/developerId").asText()).isEqualTo(f.memberId().toString());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_items WHERE project_id=?", Long.class, f.projectId())).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sprints WHERE project_id=?", Long.class, f.projectId())).isZero();
        var versions = Map.of("expectedProjectVersion", schedule.path("baseProjectVersion").asLong(),
                "expectedProposalVersion", schedule.path("version").asLong());
        assertThat(sendJson("POST", proposal + "/approve", f.memberToken(), versions).statusCode()).isEqualTo(403);
        var applied = sendJson("POST", proposal + "/approve", f.ownerToken(), versions);
        assertThat(applied.statusCode()).as(applied.body()).isEqualTo(200);
        assertThat(jsonMapper.readTree(applied.body()).path("status").asText()).isEqualTo("APPLIED");
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM work_items WHERE project_id=? AND type='TASK' AND assignee_id=?
                  AND sprint_id IS NOT NULL AND parent_id IS NOT NULL
                """, Long.class, f.projectId(), f.memberId())).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_item_dependencies WHERE project_id=?",
                Long.class, f.projectId())).isEqualTo(1);
    }

    @Test
    void buildsRoadmapAndOnlyCreatesWorkAfterPmApproves() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("REQUIREMENT_PLAN", "vllm-local"));
        jdbc.update("""
                INSERT INTO developer_capacity(project_id,user_id,skills,weekly_slots,minutes_per_workday,effective_from)
                VALUES (?,?,'[{"skill":"java","level":4}]',
                '[{"dayOfWeek":1,"startMinute":540,"endMinute":1020},{"dayOfWeek":2,"startMinute":540,"endMinute":1020},
                  {"dayOfWeek":3,"startMinute":540,"endMinute":1020},{"dayOfWeek":4,"startMinute":540,"endMinute":1020},
                  {"dayOfWeek":5,"startMinute":540,"endMinute":1020}]',480,current_date)
                """, f.projectId(), f.memberId());
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("""
                {"schemaVersion":1,"summary":"Two phases for invoices.","phases":[
                  {"title":"Invoices","epics":[{"key":"E1","title":"Issue invoice","tasks":[
                    {"key":"T1","title":"Build invoice","description":"Generate and verify the invoice total.",
                    "estimateMinutes":60,"skill":"java","skillLevel":2,"dependsOn":[]}]}]},
                  {"title":"Exports","epics":[{"key":"E2","title":"Export invoice","tasks":[
                    {"key":"T2","title":"Export CSV","description":"Export the invoice.",
                    "estimateMinutes":60,"skill":"java","skillLevel":2,"dependsOn":["T1"]}]}]}]}
                """, 250, 130)));
        String scope = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId();
        String roadmaps = scope + "/ai/roadmaps";
        setAiAccessLevel(f, f.ownerToken(), "LIMITED_ASK");
        assertThat(sendJson("POST", roadmaps, f.ownerToken(), Map.of("locale", "en")).statusCode()).isEqualTo(403);
        approveOneAiRun(f, "FULL_ACCESS");
        var generated = sendJson("POST", roadmaps, f.ownerToken(), Map.of("locale", "en"));
        assertThat(generated.statusCode()).as(generated.body()).isEqualTo(201);
        var roadmap = jsonMapper.readTree(generated.body());
        assertThat(roadmap.at("/content/phases")).hasSize(2);
        String prepare = roadmaps + "/" + roadmap.path("id").asText() + "/proposal";
        var full = sendJson("POST", prepare, f.ownerToken(), Map.of("phase", 0));
        assertThat(full.statusCode()).as(full.body()).isEqualTo(200);
        assertThat(jsonMapper.readTree(full.body()).at("/proposalPayload/items")).hasSize(2);
        assertThat(sendJson("POST", prepare, f.ownerToken(), Map.of("phase", 2)).statusCode()).isEqualTo(409);
        var phase = sendJson("POST", prepare, f.ownerToken(), Map.of("phase", 1));
        assertThat(phase.statusCode()).as(phase.body()).isEqualTo(200);
        var draft = jsonMapper.readTree(phase.body());
        String proposal = scope + "/plan-proposals/" + draft.path("id").asText();
        var solved = sendJson("POST", proposal + "/solve", f.ownerToken(), Map.of(
                "expectedProjectVersion", draft.path("baseProjectVersion").asLong(),
                "expectedProposalVersion", draft.path("version").asLong(), "solverLimitSeconds", 5));
        assertThat(solved.statusCode()).as(solved.body()).isEqualTo(200);
        var plan = jsonMapper.readTree(solved.body());
        assertThat(plan.path("solverStatus").asText()).isIn("OPTIMAL", "FEASIBLE");
        assertThat(plan.at("/proposalPayload/items/0/developerId").asText()).isEqualTo(f.memberId().toString());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_items WHERE project_id = ?", Long.class, f.projectId())).isZero();
        var applied = sendJson("POST", proposal + "/approve", f.ownerToken(), Map.of(
                "expectedProjectVersion", plan.path("baseProjectVersion").asLong(),
                "expectedProposalVersion", plan.path("version").asLong()));
        assertThat(applied.statusCode()).as(applied.body()).isEqualTo(200);
        assertThat(jsonMapper.readTree(applied.body()).path("status").asText()).isEqualTo("APPLIED");
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM work_items WHERE project_id = ? AND type = 'TASK'
                  AND assignee_id = ? AND parent_id IS NOT NULL AND sprint_id IS NOT NULL
                """, Long.class, f.projectId(), f.memberId())).isEqualTo(1);
        assertThat(sendJson("POST", prepare, f.ownerToken(), Map.of("phase", 2)).statusCode()).isEqualTo(403);
        approveOneAiRun(f, "FULL_ACCESS");
        var second = sendJson("POST", prepare, f.ownerToken(), Map.of("phase", 2));
        assertThat(second.statusCode()).as(second.body()).isEqualTo(200);
        var secondDraft = jsonMapper.readTree(second.body());
        String secondPath = scope + "/plan-proposals/" + secondDraft.path("id").asText();
        var secondSolve = sendJson("POST", secondPath + "/solve", f.ownerToken(), Map.of(
                "expectedProjectVersion", secondDraft.path("baseProjectVersion").asLong(),
                "expectedProposalVersion", secondDraft.path("version").asLong(), "solverLimitSeconds", 5));
        assertThat(secondSolve.statusCode()).as(secondSolve.body()).isEqualTo(200);
        var secondPlan = jsonMapper.readTree(secondSolve.body());
        assertThat(secondPlan.path("solverStatus").asText()).isIn("OPTIMAL", "FEASIBLE");
        var secondApply = sendJson("POST", secondPath + "/approve", f.ownerToken(), Map.of(
                "expectedProjectVersion", secondPlan.path("baseProjectVersion").asLong(),
                "expectedProposalVersion", secondPlan.path("version").asLong()));
        assertThat(secondApply.statusCode()).as(secondApply.body()).isEqualTo(200);
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM schedule_entries se JOIN projects p ON p.active_schedule_version_id = se.schedule_version_id
                WHERE p.id = ?
                """, Long.class, f.projectId())).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_item_dependencies WHERE project_id = ?",
                Long.class, f.projectId())).isEqualTo(1);
    }

    @Test
    void repositoryInventoryRequiresApprovalDeduplicatesBranchesAndFollowsPush() throws Exception {
        var f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("CHAT_ANSWER","vllm-local"));
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/repository-index";
        var request = Map.of("automatic",true);
        var main = new com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision(
                "fixture/graph", "main", "a".repeat(40));
        var feature = new com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision(
                main.fullName(), "feature/one", main.sha());
        var pushed = new com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision(
                main.fullName(), feature.branch(), "b".repeat(40));
        var repo = jdbc.queryForObject("""
                INSERT INTO github_repositories(workspace_id,project_id,github_installation_id,github_repo_id,full_name,default_branch,private)
                VALUES (?,?,21,42,'fixture/graph','main',true) RETURNING id
                """, UUID.class, f.workspaceId(),f.projectId());
        setAiAccessLevel(f, f.ownerToken(), "LIMITED_ASK");
        assertThat(sendJson("GET",path,f.memberToken(),null).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST",path,f.ownerToken(),request).statusCode()).isEqualTo(403);
        approveOneAiRun(f,"REPOSITORY_CONTEXT");
        assertThat(sendJson("POST",path,f.ownerToken(),request).body()).contains("SOURCE_UNVERIFIED");
        jdbc.update("UPDATE github_repositories SET private=false WHERE id=?",repo);
        assertThat(sendJson("POST",path,f.ownerToken(),request).body()).contains("SOURCE_TIMED_ACCESS");
        org.mockito.Mockito.verifyNoInteractions(githubSource);
        jdbc.update("UPDATE project_ai_access SET one_run=false WHERE project_id=?",f.projectId());
        var bytes = new java.io.ByteArrayOutputStream();
        try (var zip = new java.util.zip.ZipOutputStream(bytes)) {
            zip.putNextEntry(new java.util.zip.ZipEntry("root/Service.py"));
            zip.write("def calculateOrder(): return 123456".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new java.util.zip.ZipEntry("root/Runner.py"));
            zip.write("calculateOrder()".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        org.mockito.Mockito.when(githubSource.sourceRevision(21,42,main.fullName(),false)).thenReturn(main);
        org.mockito.Mockito.when(githubSource.sourceBranches(21,main,false)).thenReturn(List.of(main,feature)).thenReturn(List.of(main,pushed));
        org.mockito.Mockito.when(githubSource.sourceArchive(21,main,false)).thenReturn(bytes.toByteArray());
        org.mockito.Mockito.when(githubSource.sourceArchive(21,pushed,false)).thenReturn(bytes.toByteArray());
        var response = sendJson("POST",path,f.ownerToken(),request);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(202);
        scanWorker.runNext();
        var status = sendJson("GET",path,f.ownerToken(),null);
        assertThat(status.body()).contains("READY",feature.branch());
        assertThat(jdbc.queryForObject("SELECT encrypted_graph FROM ai_source_graphs", String.class))
                .doesNotContain("calculateOrder","Service.py","123456");
        assertThat(sendJson("GET",path+"/"+main.sha(),f.ownerToken(),null).body())
                .contains("calculateOrder","Service.py","Runner.py").doesNotContain("123456");
        jdbc.update("""
                INSERT INTO github_events(project_id,repository_id,delivery_id,event_type,payload,process_status)
                VALUES (?,?,'test-push','push','{}','DONE')
                """,f.projectId(),repo);
        scanWorker.runNext();
        assertThat(sendJson("GET",path,f.ownerToken(),null).body()).contains(pushed.sha());
        org.mockito.Mockito.verify(githubSource).sourceArchive(21,main,false);
        org.mockito.Mockito.verify(githubSource).sourceArchive(21,pushed,false);
        var providerPrompt = new AtomicReference<String>();
        mockResponder.set(body -> {
            providerPrompt.set(body);
            return new MockReply(200, wrapChatCompletion(
                    "{\"schemaVersion\":1,\"answer\":\"See Service.py:1.\"}", 42, 20));
        });
        String chat = path.replace("repository-index","chat/messages");
        var question = sendJson("POST",chat,f.ownerToken(),Map.of("body","Review calculateOrder",
                "useRepositorySource",true,"branch",feature.branch(),"compareBranches",true));
        assertThat(question.statusCode()).as(question.body()).isEqualTo(201);
        assertThat(jsonMapper.readTree(question.body()).at("/repositorySource/commit").asText()).isEqualTo(pushed.sha());
        assertThat(providerPrompt.get()).contains("branchComparison","currentIndexedBranches","inventory","possibleLinks");
        assertThat(sendJson("POST",chat,f.ownerToken(),Map.of("body","Review",
                "useRepositorySource",true,"branch","gone")).body()).contains("SOURCE_BRANCH_MISSING");
        jdbc.update("UPDATE project_ai_access SET status='REVOKED' WHERE project_id=?",f.projectId());
        assertThat(sendJson("GET",path+"/"+main.sha(),f.ownerToken(),null).statusCode()).isEqualTo(403);
        jdbc.update("UPDATE github_repositories SET active=false WHERE id=?",repo);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM ai_source_graphs", Integer.class)).isZero();
    }

    @Test
    void sourceModeIndexesTheConnectedRepositoryOnlyWhenRequested() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("CHAT_ANSWER", "vllm-local"));
        var revision = new com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision(
                "fixture/source", "main", "b".repeat(40));
        jdbc.update("""
                INSERT INTO github_repositories(workspace_id, project_id, github_installation_id, github_repo_id, full_name, default_branch, private)
                VALUES (?, ?, 21, 42, 'fixture/source', 'main', false)
                """, f.workspaceId(), f.projectId());
        var bytes = new java.io.ByteArrayOutputStream();
        try (var zip = new java.util.zip.ZipOutputStream(bytes)) {
            zip.putNextEntry(new java.util.zip.ZipEntry("fixture-source/internal/InvoiceRouter.java"));
            zip.write("class InvoiceRouter { void routeInvoice() {} }".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        org.mockito.Mockito.when(githubSource.sourceRevision(21, 42, "fixture/source", false)).thenReturn(revision);
        org.mockito.Mockito.when(githubSource.sourceArchive(21, revision, false)).thenReturn(bytes.toByteArray());
        var providerBody = new AtomicReference<String>();
        mockResponder.set(body -> {
            providerBody.set(body);
            return new MockReply(200, wrapChatCompletion(
                    "{\"schemaVersion\":1,\"answer\":\"Routing lives in internal/InvoiceRouter.java:1.\"}", 46, 22));
        });
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/chat/messages";
        setAiAccessLevel(f, f.ownerToken(), "LIMITED_ASK");
        assertThat(sendJson("POST", path, f.memberToken(), Map.of("body", "Find routeInvoice", "useRepositorySource", true))
                .statusCode()).isEqualTo(403);
        org.mockito.Mockito.verifyNoInteractions(githubSource);
        assertThat(sendJson("POST", path, f.ownerToken(), Map.of("body", "What is blocked right now?")).statusCode()).isEqualTo(201);
        assertThat(providerBody.get()).doesNotContain("InvoiceRouter.java");
        org.mockito.Mockito.verifyNoInteractions(githubSource);

        var promptRes = sendJson("POST", path, f.ownerToken(), Map.of("body", "Find routeInvoice", "useRepositorySource", true));
        assertThat(promptRes.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(promptRes.body()).at("/permissionPrompt/hasRepository").asBoolean()).isTrue();
        approveOneAiRun(f, "REPOSITORY_CONTEXT");

        var response = sendJson("POST", path, f.ownerToken(), Map.of("body", "Find routeInvoice", "useRepositorySource", true));
        assertThat(response.statusCode()).isEqualTo(201);
        assertThat(providerBody.get()).contains("internal/InvoiceRouter.java", "class InvoiceRouter");
        var result = jsonMapper.readTree(response.body());
        assertThat(result.at("/repositorySource/indexedFiles").asInt()).isEqualTo(1);
        assertThat(result.at("/repositorySource/excerptCount").asInt()).isEqualTo(1);
        assertThat(result.at("/repositorySource/evidence/0/path").asText()).isEqualTo("internal/InvoiceRouter.java");
        assertThat(result.at("/repositorySource/evidence/0/text").isMissingNode()).isTrue();
        assertThat(result.at("/assistantMessage/body").asText()).contains("InvoiceRouter.java:1");
        UUID jobId = UUID.fromString(result.get("jobId").asText());
        assertThat(jdbc.queryForObject("SELECT (input_refs || output_json)::text FROM ai_jobs WHERE id = ?", String.class, jobId))
                .contains("repositoryCommit").doesNotContain("InvoiceRouter.java", "Find routeInvoice", "routeInvoice");
        assertThat(jsonMapper.readTree(sendJson("GET", path, f.ownerToken(), null).body())).hasSize(2);
    }

    @Test
    @DisplayName("3-level AI access policy enforces FULL_WORKSPACE default (strictly single-workspace + auto repo), LIMITED_ASK inline prompts, and NONE denial")
    void threeLevelAiAccessPolicyEnforcesNoneLimitedAskAndFullWorkspaceScope() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("CHAT_ANSWER", "vllm-local"));

        // Create a sprint in THIS workspace's project AND a separate workspace + project + sprint to verify strict workspace isolation
        jdbc.update("""
                INSERT INTO sprints(project_id, name, goal, start_date, end_date, status)
                VALUES (?, 'Workspace Billing Sprint', 'Full billing architecture inside this workspace', current_date, current_date + 14, 'PLANNED')
                """, f.projectId());
        tx.executeWithoutResult(status -> {
            UUID otherWorkspace = UUID.randomUUID();
            UUID foreignProject = UUID.randomUUID();
            jdbc.update("INSERT INTO workspaces(id, slug, name, owner_id, status) VALUES (?, 'other-ws', 'Other Secret Workspace', ?, 'ACTIVE')",
                    otherWorkspace, f.ownerId());
            jdbc.update("INSERT INTO workspace_members(workspace_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')",
                    otherWorkspace, f.ownerId());
            jdbc.update("""
                    INSERT INTO projects(id, workspace_id, project_key, name, status, timezone, planned_start, sprint_length_days)
                    VALUES (?, ?, 'EXT', 'Foreign Workspace Secret Project', 'PLANNING', 'UTC', current_date, 14)
                    """, foreignProject, otherWorkspace);
            jdbc.update("""
                    INSERT INTO sprints(project_id, name, goal, start_date, end_date, status)
                    VALUES (?, 'Foreign Secret Sprint', 'Must never leak across workspaces', current_date, current_date + 14, 'PLANNED')
                    """, foreignProject);
        });

        // Connect an active public repo to this project
        var revision = new com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision(
                "fixture/fullws", "main", "c".repeat(40));
        jdbc.update("""
                INSERT INTO github_repositories(workspace_id, project_id, github_installation_id, github_repo_id, full_name, default_branch, private)
                VALUES (?, ?, 31, 52, 'fixture/fullws', 'main', false)
                """, f.workspaceId(), f.projectId());
        var bytes = new java.io.ByteArrayOutputStream();
        try (var zip = new java.util.zip.ZipOutputStream(bytes)) {
            zip.putNextEntry(new java.util.zip.ZipEntry("fullws/src/BillingService.java"));
            zip.write("class BillingService { void chargeInvoice() {} }".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        org.mockito.Mockito.when(githubSource.sourceRevision(31, 52, "fixture/fullws", false)).thenReturn(revision);
        org.mockito.Mockito.when(githubSource.sourceArchive(31, revision, false)).thenReturn(bytes.toByteArray());

        var capturedPrompt = new AtomicReference<String>();
        mockResponder.set(body -> {
            capturedPrompt.set(body);
            return new MockReply(200, wrapChatCompletion("{\"schemaVersion\":1,\"answer\":\"Checked BillingService and Workspace Billing Sprint.\"}", 40, 20));
        });

        String accessPath = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/access";
        String chatPath = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/chat/messages";

        // 1. Default level is FULL_WORKSPACE: scans repo AND includes full workspace data, NEVER foreign workspaces
        var initialView = jsonMapper.readTree(sendJson("GET", accessPath, f.ownerToken(), null).body());
        assertThat(initialView.path("accessLevel").asText()).isEqualTo("FULL_WORKSPACE");
        assertThat(initialView.path("chatAutoExpand").asBoolean()).isFalse();

        var fullRes = sendJson("POST", chatPath, f.ownerToken(), Map.of("body", "Explain BillingService and all workspace sprints"));
        assertThat(fullRes.statusCode()).as(fullRes.body()).isEqualTo(201);
        assertThat(capturedPrompt.get()).contains("Workspace Billing Sprint", "BillingService.java", "FULL_WORKSPACE")
                .doesNotContain("Foreign Workspace Secret Project", "Foreign Secret Sprint");
        assertThat(jsonMapper.readTree(fullRes.body()).path("appliedScope").asText()).isEqualTo("FULL_WORKSPACE");
        assertThat(jsonMapper.readTree(fullRes.body()).at("/repositorySource/indexedFiles").asInt()).isEqualTo(1);

        // 2. Level NONE blocks AI chat with 403 AI_ACCESS_NONE
        setAiAccessLevel(f, f.ownerToken(), "NONE");
        var noneRes = sendJson("POST", chatPath, f.ownerToken(), Map.of("body", "Any question"));
        assertThat(noneRes.statusCode()).isEqualTo(403);
        assertThat(jsonMapper.readTree(noneRes.body()).path("code").asText()).isEqualTo("AI_ACCESS_NONE");

        // 3. Level LIMITED_ASK:
        //    - deep question returns 200 permissionPrompt without calling LLM
        //    - LIMITED_ONLY answers strictly with limited data (no sibling workspace projects or repo code)
        //    - ALLOW_ONCE expands for a single turn only
        //    - ALLOW_ALWAYS enables chatAutoExpand so subsequent deep questions expand without prompting
        setAiAccessLevel(f, f.ownerToken(), "LIMITED_ASK");
        capturedPrompt.set(null);
        var promptRes = sendJson("POST", chatPath, f.ownerToken(), Map.of("body", "Inspect BillingService.java and workspace projects"));
        assertThat(promptRes.statusCode()).isEqualTo(200);
        assertThat(capturedPrompt.get()).isNull();
        assertThat(jsonMapper.readTree(promptRes.body()).at("/permissionPrompt/requestedScope").asText()).isEqualTo("WORKSPACE_AND_REPO");

        var limitedOnly = sendJson("POST", chatPath, f.ownerToken(), Map.of(
                "body", "Inspect BillingService.java and workspace sprints",
                "expansionMode", "LIMITED_ONLY"));
        assertThat(limitedOnly.statusCode()).isEqualTo(201);
        assertThat(jsonMapper.readTree(limitedOnly.body()).path("appliedScope").asText()).isEqualTo("LIMITED");
        var limitedPayload = jsonMapper.readTree(jsonMapper.readTree(capturedPrompt.get()).at("/messages/1/content").asText());
        assertThat(limitedPayload.path("dataScope").asText()).isEqualTo("LIMITED");
        assertThat(limitedPayload.has("projectSprints")).isFalse();
        assertThat(limitedPayload.has("workspaceOverview")).isFalse();
        assertThat(limitedPayload.has("repositorySource")).isFalse();

        var allowOnce = sendJson("POST", chatPath, f.ownerToken(), Map.of(
                "body", "Inspect BillingService.java and workspace sprints",
                "expansionMode", "ALLOW_ONCE"));
        assertThat(allowOnce.statusCode()).isEqualTo(201);
        assertThat(jsonMapper.readTree(allowOnce.body()).path("appliedScope").asText()).isEqualTo("EXPANDED_ONCE");
        var expandedPayload = jsonMapper.readTree(jsonMapper.readTree(capturedPrompt.get()).at("/messages/1/content").asText());
        assertThat(expandedPayload.path("dataScope").asText()).isEqualTo("FULL_WORKSPACE");
        assertThat(expandedPayload.path("projectSprints").toString()).contains("Workspace Billing Sprint");
        assertThat(expandedPayload.path("repositorySource").toString()).contains("BillingService.java");

        // Still asks again after ALLOW_ONCE
        var asksAgain = sendJson("POST", chatPath, f.ownerToken(), Map.of("body", "Inspect BillingService.java again"));
        assertThat(asksAgain.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(asksAgain.body()).has("permissionPrompt")).isTrue();

        // ALLOW_ALWAYS persists chatAutoExpand=true and subsequent deep questions auto-expand without prompting
        var allowAlways = sendJson("POST", chatPath, f.ownerToken(), Map.of(
                "body", "Inspect BillingService.java again",
                "expansionMode", "ALLOW_ALWAYS"));
        assertThat(allowAlways.statusCode()).isEqualTo(201);
        assertThat(jsonMapper.readTree(allowAlways.body()).path("appliedScope").asText()).isEqualTo("EXPANDED_AUTO");
        assertThat(jsonMapper.readTree(sendJson("GET", accessPath, f.ownerToken(), null).body()).path("chatAutoExpand").asBoolean()).isTrue();

        var autoNext = sendJson("POST", chatPath, f.ownerToken(), Map.of("body", "Check BillingService.java third time"));
        assertThat(autoNext.statusCode()).isEqualTo(201);
        assertThat(jsonMapper.readTree(autoNext.body()).path("appliedScope").asText()).isEqualTo("EXPANDED_AUTO");

        // Resetting chatAutoExpand restores asking
        assertThat(sendJson("PUT", accessPath + "/chat-auto-expand", f.ownerToken(), Map.of("enabled", false)).statusCode()).isEqualTo(200);
        var asksAfterReset = sendJson("POST", chatPath, f.ownerToken(), Map.of("body", "Check BillingService.java fourth time"));
        assertThat(asksAfterReset.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(asksAfterReset.body()).has("permissionPrompt")).isTrue();
    }

    @Test
    @DisplayName("Private AI Assistant chat is isolated from shared channels and restricted strictly to the project creator")
    void privateAiAssistantChatIsIsolatedAndRestrictedToProjectCreator() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("CHAT_ANSWER", "vllm-local"));

        // Persist explicit project creator in settings so even another PM or transferred owner is rejected
        jdbc.update("""
                UPDATE projects
                SET settings = jsonb_set(settings, '{createdBy}', to_jsonb(?::text), true)
                WHERE id = ?
                """, f.ownerId().toString(), f.projectId());

        ChatChannel teamChannel = chatService.createChannel(
                f.ownerPrincipal(), f.workspaceId(), f.projectId(), ChatChannel.Type.TEAM, "ai-collab", null);
        chatService.addMember(f.ownerPrincipal(), f.workspaceId(), f.projectId(), teamChannel.getId(), f.memberId());

        mockResponder.set(req -> new MockReply(
                200,
                wrapChatCompletion("{\"schemaVersion\":1,\"answer\":\"Sprint velocity looks healthy with zero blockers.\"}", 35, 18)
        ));

        // 1. Shared group channels NEVER invoke AI even when someone writes @ProjectAI
        HttpResponse<String> sharedSend = sendJson(
                "POST",
                "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId()
                        + "/chat/channels/" + teamChannel.getId() + "/messages",
                f.ownerToken(),
                Map.of("body", "Hey @ProjectAI what is our sprint status?")
        );
        assertThat(sharedSend.statusCode()).isEqualTo(201);
        Integer sharedMessagesCount = jdbc.queryForObject(
                "SELECT count(*) FROM chat_messages WHERE channel_id = ?",
                Integer.class,
                teamChannel.getId()
        );
        assertThat(sharedMessagesCount).isEqualTo(1);

        // 2. Non-creator project members (even if granted PM) are strictly denied 403 ACCESS_DENIED
        String privateChatPath = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/chat/messages";
        assertThat(sendJson("GET", privateChatPath, f.memberToken(), null).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", privateChatPath, f.memberToken(), Map.of("body", "What is our status?", "locale", "vi")).statusCode())
                .isEqualTo(403);
        assertThat(sendJson("DELETE", privateChatPath, f.memberToken(), null).statusCode()).isEqualTo(403);

        // 3. Project creator chats privately in /ai/chat/messages without polluting shared chat_messages
        HttpResponse<String> creatorAsk = sendJson(
                "POST",
                privateChatPath,
                f.ownerToken(),
                Map.of("body", "What is our sprint status?", "locale", "en")
        );
        assertThat(creatorAsk.statusCode()).isEqualTo(201);
        JsonNode turn = jsonMapper.readTree(creatorAsk.body());
        assertThat(turn.get("userMessage").get("senderKind").asText()).isEqualTo("USER");
        assertThat(turn.get("userMessage").get("body").asText()).isEqualTo("What is our sprint status?");
        assertThat(turn.get("assistantMessage").get("senderKind").asText()).isEqualTo("AI");
        assertThat(turn.get("assistantMessage").get("body").asText()).isEqualTo("Sprint velocity looks healthy with zero blockers.");

        // Shared channel still has only the 1 human message
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM chat_messages WHERE channel_id = ?",
                Integer.class,
                teamChannel.getId()
        )).isEqualTo(1);

        // Creator reloads private history and sees both USER and AI messages
        HttpResponse<String> historyRes = sendJson("GET", privateChatPath, f.ownerToken(), null);
        assertThat(historyRes.statusCode()).isEqualTo(200);
        JsonNode history = jsonMapper.readTree(historyRes.body());
        assertThat(history).hasSize(2);
        assertThat(history.get(1).get("body").asText()).isEqualTo("Sprint velocity looks healthy with zero blockers.");

        // Creator clears private chat history while preserving ai_jobs usage audit record
        HttpResponse<String> clearRes = sendJson("DELETE", privateChatPath, f.ownerToken(), null);
        assertThat(clearRes.statusCode()).isEqualTo(204);
        assertThat(jsonMapper.readTree(sendJson("GET", privateChatPath, f.ownerToken(), null).body())).isEmpty();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM ai_jobs WHERE project_id = ? AND job_type = 'CHAT_ANSWER'",
                Integer.class,
                f.projectId()
        )).isGreaterThanOrEqualTo(1);
    }

    @Test
    void onlyPmCanApproveReviewedRequirementTasksOnceWithOriginalDependencies() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of("REQUIREMENT_PLAN", "vllm-local"));
        UUID requirementId = UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            jdbc.update("""
                    INSERT INTO requirements(id, project_id, code, title, current_version, requested_by)
                    VALUES (?, ?, 'REQ-1', 'Invoice', 1, ?)
                    """, requirementId, f.projectId(), f.ownerId());
            jdbc.update("""
                    INSERT INTO requirement_versions(id, project_id, requirement_id, version_no, description)
                    VALUES (?, ?, ?, 1, 'Invoice workflow')
                    """, UUID.randomUUID(), f.projectId(), requirementId);
        });
        String path = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId() + "/ai/jobs";
        var run = Map.of("jobType", "REQUIREMENT_PLAN", "targetId", requirementId, "locale", "vi");
        String result = jsonMapper.writeValueAsString(Map.of("summary", "Invoice workflow", "items", List.of(
                Map.of("key", "T1", "title", "Draft", "description", "Write draft", "estimateMinutes", 30, "dependsOn", List.of()),
                Map.of("key", "T2", "title", "Check", "description", "Verify", "estimateMinutes", 15, "dependsOn", List.of("T1")))));
        mockResponder.set(req -> new MockReply(200, wrapChatCompletion(result, 60, 30)));
        assertThat(sendJson("POST", path + "/run", f.memberToken(), run).statusCode()).isEqualTo(403);
        var response = sendJson("POST", path + "/run", f.ownerToken(), run);
        assertThat(response.statusCode()).isEqualTo(200);
        String backlog = path + "/" + jsonMapper.readTree(response.body()).get("id").asText() + "/backlog";
        var first = Map.of("key", "T1", "title", "Edited draft", "estimateMinutes", 45, "workKind", "CODE");
        var second = Map.of("key", "T2", "title", "Review draft", "estimateMinutes", 10);
        var approved = Map.of("items", List.of(first, second));
        assertThat(sendJson("POST", backlog, f.memberToken(), approved).statusCode()).isEqualTo(403);
        assertThat(sendJson("POST", backlog, f.ownerToken(), Map.of("items", List.of(second))).statusCode()).isEqualTo(400);
        assertThat(sendJson("POST", backlog, f.ownerToken(), Map.of("items", List.of(
                Map.of("key", "T3", "title", "Extra", "estimateMinutes", 5)))).statusCode()).isEqualTo(400);
        var duplicate = Map.of("key", "T2", "title", "Edited draft", "estimateMinutes", 5);
        assertThat(sendJson("POST", backlog, f.ownerToken(), Map.of("items", List.of(first, duplicate))).statusCode()).isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_items WHERE requirement_id = ?", Integer.class, requirementId)).isZero();

        var imported = sendJson("POST", backlog, f.ownerToken(), approved);
        assertThat(imported.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(imported.body()).get("dependencyCount").asInt()).isEqualTo(1);
        var retry = sendJson("POST", backlog, f.ownerToken(), approved);
        assertThat(jsonMapper.readTree(retry.body())).isEqualTo(jsonMapper.readTree(imported.body()));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_items WHERE requirement_id = ?", Integer.class, requirementId)).isEqualTo(2);
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM work_item_dependencies d
                JOIN work_items p ON p.id = d.predecessor_id JOIN work_items s ON s.id = d.successor_id
                WHERE d.project_id = ? AND p.title = 'Edited draft' AND p.work_kind = 'CODE'
                AND p.estimate_minutes = 45 AND s.title = 'Review draft'
                """, Integer.class, f.projectId())).isEqualTo(1);

        var next = sendJson("POST", path + "/run", f.ownerToken(), run);
        String stale = path + "/" + jsonMapper.readTree(next.body()).get("id").asText() + "/backlog";
        jdbc.update("UPDATE requirements SET version = version + 1 WHERE id = ?", requirementId);
        var rejected = sendJson("POST", stale, f.ownerToken(), approved);
        assertThat(rejected.statusCode()).isEqualTo(409);
        assertThat(rejected.body()).contains("PLAN_STALE");
    }

    @Test
    @DisplayName("POST /ai/jobs/run executes progress, alert, report summary, and proposal critique with role-scoped context")
    void projectAiActionsEnforcePermissionsAndValidateAllRemainingProjectBranches() throws Exception {
        Fixture f = createFixture();
        configureDualConnectionsAndRoutes(f, Map.of(
                "PROGRESS_EXPLAIN", "vllm-local",
                "ALERT_EXPLAIN", "vllm-local",
                "REPORT_SUMMARY", "vllm-local",
                "AI_CRITIQUE", "vllm-local"
        ));

        UUID viewerId = createUser("viewer-" + UUID.randomUUID() + "@example.test", "Viewer");
        UUID sprintId = UUID.randomUUID();
        UUID alertId = UUID.randomUUID();
        UUID proposalId = UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO workspace_members(workspace_id, user_id, role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')",
                    f.workspaceId(), viewerId);
            UUID viewerPm = UUID.randomUUID();
            jdbc.update("INSERT INTO project_members(id, project_id, workspace_id, user_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    viewerPm, f.projectId(), f.workspaceId(), viewerId);
            jdbc.update("INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by) VALUES (?, ?, 'VIEWER', ?)",
                    f.projectId(), viewerPm, f.ownerId());

            jdbc.update("""
                    INSERT INTO sprints(id, project_id, name, goal, start_date, end_date, status, committed_points)
                    VALUES (?, ?, 'Sprint 1', 'Deliver AI actions', current_date, current_date + 14, 'ACTIVE', 8)
                    """, sprintId, f.projectId());
            UUID taskId = UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO work_items(id, project_id, sprint_id, type, title, status, is_blocked, blocked_reason, story_points)
                    VALUES (?, ?, ?, 'TASK', 'API wiring', 'TO_DO', true, 'Waiting on upstream schema', 5)
                    """, taskId, f.projectId(), sprintId);
            jdbc.update("UPDATE work_items SET status = 'IN_PROGRESS', started_at = now() WHERE id = ?", taskId);
            jdbc.update("""
                    INSERT INTO alerts(id, project_id, work_item_id, fingerprint, alert_code, severity, status, title)
                    VALUES (?, ?, ?, ?, 'BLOCKED_WORK_ITEM', 'HIGH', 'NEW', 'API wiring is blocked')
                    """, alertId, f.projectId(), taskId, "b".repeat(64));
            jdbc.update("""
                    INSERT INTO plan_proposals(id, project_id, kind, base_project_version, proposal_payload, created_by, version)
                    SELECT ?, id, 'MANUAL_REPLAN', version,
                           jsonb_build_object('schemaVersion', 1, 'items', jsonb_build_array(
                               jsonb_build_object('tempKey', 'T1', 'targetId', ?::text, 'title', 'API wiring', 'estimateMinutes', 60),
                               jsonb_build_object('tempKey', 'T2', 'title', 'New task', 'estimateMinutes', 45)
                           )),
                           ?, 1
                    FROM projects WHERE id = ?
                    """, proposalId, taskId, f.ownerId(), f.projectId());
        });
        String viewerEmail = jdbc.queryForObject("SELECT email::text FROM users WHERE id = ?", String.class, viewerId);
        String viewerToken = sessionService.login(viewerEmail, TEST_PASSWORD).access().value();

        String base = "/api/v1/workspaces/" + f.workspaceId() + "/projects/" + f.projectId();
        String runPath = base + "/ai/jobs/run";

        // 1. PROGRESS_EXPLAIN allowed for Developer and PM, forbidden for Viewer
        mockResponder.set(req -> new MockReply(200, wrapChatCompletion(
                "{\"schemaVersion\":1,\"summary\":\"Sprint 1 has 1 blocked item.\",\"blockers\":[\"Waiting on upstream schema\"],\"nextSteps\":[\"Unblock API wiring\"]}",
                55, 28)));
        assertThat(sendJson("POST", runPath, viewerToken, Map.of("jobType", "PROGRESS_EXPLAIN", "targetId", sprintId)).statusCode())
                .isEqualTo(403);
        var progressRes = sendJson("POST", runPath, f.memberToken(), Map.of("jobType", "PROGRESS_EXPLAIN", "targetId", sprintId, "locale", "vi"));
        assertThat(progressRes.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(progressRes.body()).get("validationStatus").asText()).isEqualTo("VALID");

        // 2. ALERT_EXPLAIN allowed for Developer and PM, forbidden for Viewer
        mockResponder.set(req -> new MockReply(200, wrapChatCompletion(
                "{\"schemaVersion\":1,\"summary\":\"Task is blocked on schema.\",\"impact\":\"Delays Sprint 1\",\"recommendedAction\":\"Finalize schema today\"}",
                48, 24)));
        assertThat(sendJson("POST", runPath, viewerToken, Map.of("jobType", "ALERT_EXPLAIN", "targetId", alertId)).statusCode())
                .isEqualTo(403);
        var alertRes = sendJson("POST", runPath, f.memberToken(), Map.of("jobType", "ALERT_EXPLAIN", "targetId", alertId, "locale", "en"));
        assertThat(alertRes.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(alertRes.body()).get("outputJson").get("recommendedAction").asText())
                .isEqualTo("Finalize schema today");

        // 3. AI_CRITIQUE restricted to PM and tolerates blank targetId in proposal_payload
        mockResponder.set(req -> new MockReply(200, wrapChatCompletion(
                "{\"schemaVersion\":1,\"critique\":\"Schedule has 1 blocked item to account for.\",\"verdict\":\"REVISE\",\"recommendations\":[\"Add buffer for blocked task\"]}",
                52, 26)));
        assertThat(sendJson("POST", runPath, f.memberToken(), Map.of("jobType", "AI_CRITIQUE", "targetId", proposalId)).statusCode())
                .isEqualTo(403);
        var critiqueRes = sendJson("POST", runPath, f.ownerToken(), Map.of("jobType", "AI_CRITIQUE", "targetId", proposalId, "locale", "vi"));
        assertThat(critiqueRes.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(critiqueRes.body()).get("outputJson").get("verdict").asText()).isEqualTo("REVISE");

        // 4. REPORT_SUMMARY restricted to PM and produces validated job usable in POST /reports
        mockResponder.set(req -> new MockReply(200, wrapChatCompletion(
                "{\"schemaVersion\":1,\"summary\":\"Weekly progress summary.\",\"nextSteps\":[\"Resolve blocker\"],"
                        + "\"metrics\":{\"totalWorkItems\":1,\"completedWorkItems\":0,\"inProgressWorkItems\":1,\"blockedWorkItems\":1,"
                        + "\"openAlerts\":1,\"resolvedAlerts\":0,\"activeSprints\":1,\"totalSprints\":1,\"totalMilestones\":0,\"acceptedMilestones\":0}}",
                70, 35)));
        var reportRunBody = Map.of("jobType", "REPORT_SUMMARY", "periodStart", "2026-12-01", "periodEnd", "2026-12-07", "locale", "en");
        assertThat(sendJson("POST", runPath, f.memberToken(), reportRunBody).statusCode()).isEqualTo(403);
        var reportAiRes = sendJson("POST", runPath, f.ownerToken(), reportRunBody);
        assertThat(reportAiRes.statusCode()).isEqualTo(200);
        String reportJobId = jsonMapper.readTree(reportAiRes.body()).get("id").asText();

        var createdReport = sendJson("POST", base + "/reports", f.ownerToken(), Map.of(
                "type", "WEEKLY",
                "aiJobId", reportJobId,
                "periodStart", "2026-12-01",
                "periodEnd", "2026-12-07",
                "content", Map.of("schemaVersion", 1, "summary", "Weekly progress summary.")
        ));
        assertThat(createdReport.statusCode()).isEqualTo(201);
        assertThat(jsonMapper.readTree(createdReport.body()).get("aiJobId").asText()).isEqualTo(reportJobId);
    }
}
