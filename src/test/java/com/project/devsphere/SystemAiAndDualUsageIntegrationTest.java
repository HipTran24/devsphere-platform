package com.project.devsphere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.identity.application.SessionService;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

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
class SystemAiAndDualUsageIntegrationTest {

    private static final String TEST_PASSWORD = "A strong integration test password";

    private static HttpServer aiMockServer;
    private static int aiMockPort;
    private static final AtomicReference<MockResponder> mockResponder = new AtomicReference<>();
    private static final List<String> capturedAuthHeaders = Collections.synchronizedList(new ArrayList<>());
    private static final List<String> capturedModels = Collections.synchronizedList(new ArrayList<>());

    @LocalServerPort
    private int port;

    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionService sessionService;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper jsonMapper = new ObjectMapper().findAndRegisterModules();
    private final HttpClient httpClient = HttpClient.newHttpClient();
    private final Argon2PasswordEncoder passwordEncoder = new Argon2PasswordEncoder(16, 32, 1, 19456, 2);

    @FunctionalInterface
    interface MockResponder {
        MockReply respond(String requestBody) throws Exception;
    }

    record MockReply(int statusCode, String bodyJson) {}

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);
        byte[] aiKey = new byte[32];
        new SecureRandom().nextBytes(aiKey);
        String encodedAiKey = Base64.getEncoder().encodeToString(aiKey);
        registry.add("devsphere.ai.encryption-key", () -> encodedAiKey);
    }

    @BeforeAll
    static void startMockServer() throws IOException {
        aiMockServer = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        aiMockPort = aiMockServer.getAddress().getPort();
        aiMockServer.createContext("/v1/chat/completions", exchange -> {
            String auth = exchange.getRequestHeaders().getFirst("Authorization");
            capturedAuthHeaders.add(auth == null ? "" : auth);
            String reqBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            try {
                JsonNode parsed = new ObjectMapper().readTree(reqBody);
                capturedModels.add(parsed.path("model").asText(""));
            } catch (Exception ignored) {
                capturedModels.add("");
            }
            MockResponder responder = mockResponder.get();
            MockReply reply;
            try {
                reply = responder != null
                        ? responder.respond(reqBody)
                        : new MockReply(200, wrapChatCompletion("{\"ready\":true}", 5, 5));
            } catch (Exception ex) {
                reply = new MockReply(500, "{\"error\":\"mock\"}");
            }
            byte[] bytes = reply.bodyJson().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(reply.statusCode(), bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        aiMockServer.start();
    }

    @AfterAll
    static void stopMockServer() {
        if (aiMockServer != null) aiMockServer.stop(0);
    }

    @BeforeEach
    void resetState() {
        capturedAuthHeaders.clear();
        capturedModels.clear();
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"ready\":true}", 4, 4)));
        jdbc.update("DELETE FROM system_ai_providers");
        jdbc.update("DELETE FROM user_system_ai_quotas");
        jdbc.update("DELETE FROM user_ai_preferences");
        jdbc.update("DELETE FROM user_ai_connections");
        jdbc.update("""
                UPDATE system_ai_quota_config
                SET daily_token_limit = 50000, total_30d_token_limit = 1000000, window_days = 30
                WHERE singleton = true
                """);
    }

    private String selfHostUrl() {
        return "http://127.0.0.1:" + aiMockPort + "/v1";
    }

    private static String wrapChatCompletion(String contentJson, int tokensIn, int tokensOut) {
        try {
            ObjectMapper m = new ObjectMapper();
            return m.writeValueAsString(Map.of(
                    "id", "chatcmpl-test",
                    "object", "chat.completion",
                    "choices", List.of(Map.of(
                            "index", 0,
                            "message", Map.of("role", "assistant", "content", contentJson),
                            "finish_reason", "stop"
                    )),
                    "usage", Map.of("prompt_tokens", tokensIn, "completion_tokens", tokensOut, "total_tokens", tokensIn + tokensOut)
            ));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private UUID createUser(String email, String role) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, password_hash, display_name, status, system_role, email_verified_at)
                VALUES (?, ?, ?, ?, 'ACTIVE', ?, now())
                """, id, email, passwordEncoder.encode(TEST_PASSWORD), email.split("@")[0], role);
        return id;
    }

    private String login(String email) {
        var attempt = sessionService.login(email, TEST_PASSWORD);
        assertThat(attempt.outcome()).isEqualTo(SessionService.Outcome.SUCCESS);
        return attempt.access().value();
    }

    private HttpResponse<String> sendJson(String method, String path, String bearerToken, Object body) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + path))
                .header("Accept", "application/json");
        if (bearerToken != null) {
            builder.header("Authorization", "Bearer " + bearerToken);
        }
        if (body != null) {
            builder.header("Content-Type", "application/json");
            builder.method(method, HttpRequest.BodyPublishers.ofString(jsonMapper.writeValueAsString(body)));
        } else {
            builder.method(method, HttpRequest.BodyPublishers.noBody());
        }
        return httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private record WorkspaceProject(UUID workspaceId, UUID projectId) {}

    private WorkspaceProject createWorkspaceAndProject(UUID ownerId, String wsName, String projectKey) {
        UUID wsId = UUID.randomUUID();
        UUID prId = UUID.randomUUID();
        UUID pmId = UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO workspaces(id, slug, name, owner_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    wsId, "ws-" + wsId, wsName, ownerId);
            jdbc.update("INSERT INTO workspace_members(workspace_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')",
                    wsId, ownerId);
            jdbc.update("INSERT INTO projects(id, workspace_id, project_key, name, objective, planned_start) VALUES (?, ?, ?, ?, 'Ship AI', current_date)",
                    prId, wsId, projectKey, wsName + " Project");
            jdbc.update("INSERT INTO project_members(id, project_id, workspace_id, user_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    pmId, prId, wsId, ownerId);
            jdbc.update("INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by, accepted_by, accepted_at) VALUES (?, ?, 'PM', ?, ?, now())",
                    prId, pmId, ownerId, ownerId);
        });
        return new WorkspaceProject(wsId, prId);
    }

    @Test
    void adminManagesSystemAiProvidersEnforcesDailyAnd30DayQuotasSupportsDualPersonalSwitchingAndWorkspaceUsageLogs() throws Exception {
        String adminEmail = "sysai-admin-" + UUID.randomUUID() + "@example.test";
        createUser(adminEmail, "ADMIN");
        String adminToken = login(adminEmail);

        String userEmail = "sysai-user-" + UUID.randomUUID() + "@example.test";
        UUID userId = createUser(userEmail, "USER");
        String userToken = login(userEmail);

        // Non-admin must be rejected on System AI admin endpoints
        assertThat(sendJson("GET", "/api/v1/admin/ai/system", userToken, null).statusCode()).isEqualTo(403);
        assertThat(sendJson("GET", "/api/v1/admin/ai/usage/workspaces", userToken, null).statusCode()).isEqualTo(403);
        assertThat(sendJson("GET", "/api/v1/admin/ai/usage/logs", userToken, null).statusCode()).isEqualTo(403);

        // 1. Admin plugs in two System AI providers (including a self-hosted LLM) and switches freely
        String sysKey1 = "sys-secret-1-" + UUID.randomUUID();
        var createFirst = sendJson("POST", "/api/v1/admin/ai/system/providers", adminToken, Map.of(
                "name", "System Local Qwen",
                "provider", "VLLM_SELF_HOST",
                "baseUrl", selfHostUrl(),
                "model", "Qwen/Qwen3-32B",
                "apiKey", sysKey1,
                "activate", true
        ));
        assertThat(createFirst.statusCode()).isEqualTo(201);
        assertThat(createFirst.body()).contains("System Local Qwen", "Qwen/Qwen3-32B").doesNotContain(sysKey1);
        String firstProviderId = jsonMapper.readTree(createFirst.body()).path("id").asText();

        String sysKey2 = "sys-secret-2-" + UUID.randomUUID();
        var createSecond = sendJson("POST", "/api/v1/admin/ai/system/providers", adminToken, Map.of(
                "name", "System Local Llama",
                "provider", "VLLM_SELF_HOST",
                "baseUrl", selfHostUrl(),
                "model", "meta-llama/Llama-3.3-70B-Instruct",
                "apiKey", sysKey2,
                "activate", false
        ));
        assertThat(createSecond.statusCode()).isEqualTo(201);
        String secondProviderId = jsonMapper.readTree(createSecond.body()).path("id").asText();

        // Switch active System AI from provider 1 -> provider 2
        var switchRes = sendJson("POST", "/api/v1/admin/ai/system/providers/" + secondProviderId + "/activate", adminToken, null);
        assertThat(switchRes.statusCode()).isEqualTo(200);
        JsonNode adminView = jsonMapper.readTree(switchRes.body());
        assertThat(adminView.path("providers")).hasSize(2);
        assertThat(adminView.path("providers").get(0).path("id").asText()).isEqualTo(secondProviderId);
        assertThat(adminView.path("providers").get(0).path("active").asBoolean()).isTrue();

        // Admin configures tight daily (100) and 30-day total (180) quotas for testing
        var quotaSave = sendJson("PUT", "/api/v1/admin/ai/system/quota", adminToken, Map.of(
                "dailyTokenLimit", 100,
                "total30dTokenLimit", 180,
                "windowDays", 30
        ));
        assertThat(quotaSave.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(quotaSave.body()).path("dailyTokenLimit").asLong()).isEqualTo(100L);

        // 2. Create workspace & project; user has NO personal key and NO workspace AI -> uses System AI by default!
        WorkspaceProject wp = createWorkspaceAndProject(userId, "Alpha WS", "ALP");
        String runUrl = "/api/v1/workspaces/" + wp.workspaceId() + "/projects/" + wp.projectId() + "/ai/jobs/run";

        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"schemaVersion\":1,\"summary\":\"System OK\",\"blockers\":[]}", 60, 40)));
        var firstRun = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(firstRun.statusCode()).isEqualTo(200);
        assertThat(capturedModels.getLast()).isEqualTo("meta-llama/Llama-3.3-70B-Instruct");
        assertThat(capturedAuthHeaders.getLast()).isEqualTo("Bearer " + sysKey2);

        // User view shows System AI active and daily quota now 100/100 exhausted!
        var userViewRes = sendJson("GET", "/api/v1/users/me/ai/provider", userToken, null);
        assertThat(userViewRes.statusCode()).isEqualTo(200);
        JsonNode userView = jsonMapper.readTree(userViewRes.body());
        assertThat(userView.path("activeSource").asText()).isEqualTo("SYSTEM");
        assertThat(userView.path("systemAi").path("configured").asBoolean()).isTrue();
        assertThat(userView.path("quota").path("dailyUsed").asLong()).isEqualTo(100L);
        assertThat(userView.path("quota").path("dailyExhausted").asBoolean()).isTrue();
        assertThat(userView.path("quota").path("totalUsed").asLong()).isEqualTo(100L);

        // Second call same day must be rejected with 429 AI_SYSTEM_DAILY_QUOTA_EXCEEDED
        var dailyBlocked = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(dailyBlocked.statusCode()).isEqualTo(429);
        assertThat(dailyBlocked.body()).contains("AI_SYSTEM_DAILY_QUOTA_EXCEEDED");

        // 3. Simulate next day (daily quota auto-recovers!) -> user can use System AI again
        jdbc.update("UPDATE user_system_ai_quotas SET daily_date = daily_date - INTERVAL '1 day' WHERE user_id = ?", userId);
        // Switch System AI back to provider 1 to verify instant switching affects live traffic
        assertThat(sendJson("POST", "/api/v1/admin/ai/system/providers/" + firstProviderId + "/activate", adminToken, null).statusCode()).isEqualTo(200);

        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"schemaVersion\":1,\"summary\":\"Day 2 OK\",\"blockers\":[]}", 50, 30)));
        var day2Run = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(day2Run.statusCode()).isEqualTo(200);
        assertThat(capturedModels.getLast()).isEqualTo("Qwen/Qwen3-32B");

        // Total used is now 100 + 80 = 180 >= 180 -> 30-day total quota exhausted -> 403 AI_SYSTEM_TOTAL_QUOTA_EXCEEDED
        var totalBlocked = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(totalBlocked.statusCode()).isEqualTo(403);
        assertThat(totalBlocked.body()).contains("AI_SYSTEM_TOTAL_QUOTA_EXCEEDED");

        // 4. User plugs in TWO personal AI keys (dual mode) while System AI is exhausted, and switches freely!
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"ready\":true}", 2, 2)));
        String personalKeyA = "personal-key-a-" + UUID.randomUUID();
        var addPersonalA = sendJson("POST", "/api/v1/users/me/ai/connections?activate=true", userToken, Map.of(
                "id", "My Local A",
                "provider", "VLLM_SELF_HOST",
                "baseUrl", selfHostUrl(),
                "model", "personal-model-a",
                "apiKey", personalKeyA
        ));
        assertThat(addPersonalA.statusCode()).isEqualTo(201);
        JsonNode afterA = jsonMapper.readTree(addPersonalA.body());
        String personalAId = afterA.path("activeConnectionId").asText();
        assertThat(afterA.path("activeSource").asText()).isEqualTo("PERSONAL");

        String personalKeyB = "personal-key-b-" + UUID.randomUUID();
        var addPersonalB = sendJson("POST", "/api/v1/users/me/ai/connections?activate=false", userToken, Map.of(
                "id", "My Local B",
                "provider", "VLLM_SELF_HOST",
                "baseUrl", selfHostUrl(),
                "model", "personal-model-b",
                "apiKey", personalKeyB
        ));
        assertThat(addPersonalB.statusCode()).isEqualTo(201);
        JsonNode afterB = jsonMapper.readTree(addPersonalB.body());
        assertThat(afterB.path("connections")).hasSize(2);
        String personalBId = null;
        for (JsonNode c : afterB.path("connections")) {
            if ("My Local B".equals(c.path("id").asText())) personalBId = c.path("connectionId").asText();
        }
        assertThat(personalBId).isNotNull();

        // Execute with Personal A (succeeds even though System AI is exhausted!)
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"schemaVersion\":1,\"summary\":\"Personal A\",\"blockers\":[]}", 25, 15)));
        var runA = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(runA.statusCode()).isEqualTo(200);
        assertThat(capturedModels.getLast()).isEqualTo("personal-model-a");
        assertThat(capturedAuthHeaders.getLast()).isEqualTo("Bearer " + personalKeyA);

        // Switch to Personal B without deleting Personal A, and execute!
        assertThat(sendJson("PUT", "/api/v1/users/me/ai/active", userToken, Map.of(
                "source", "PERSONAL", "connectionId", personalBId)).statusCode()).isEqualTo(200);
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"schemaVersion\":1,\"summary\":\"Personal B\",\"blockers\":[]}", 30, 20)));
        var runB = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(runB.statusCode()).isEqualTo(200);
        assertThat(capturedModels.getLast()).isEqualTo("personal-model-b");
        assertThat(capturedAuthHeaders.getLast()).isEqualTo("Bearer " + personalKeyB);

        // Switch back to System AI (both personal keys remain saved!) + Admin resets user quota -> works again!
        assertThat(sendJson("PUT", "/api/v1/users/me/ai/active", userToken, Map.of("source", "SYSTEM")).statusCode()).isEqualTo(200);
        assertThat(sendJson("POST", "/api/v1/admin/ai/system/quotas/" + userId + "/reset", adminToken, Map.of("bonusTokens", 0)).statusCode()).isEqualTo(200);
        mockResponder.set(body -> new MockReply(200, wrapChatCompletion("{\"schemaVersion\":1,\"summary\":\"Reset OK\",\"blockers\":[]}", 10, 10)));
        var afterResetRun = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(afterResetRun.statusCode()).isEqualTo(200);
        assertThat(afterResetRun.body()).doesNotContain("Qwen/Qwen3-32B");
        assertThat(userView.path("systemAi").has("model")).isFalse();
        assertThat(userView.path("systemAi").has("name")).isFalse();
        assertThat(capturedModels.getLast()).isEqualTo("Qwen/Qwen3-32B");

        // Test 30-day window expiry enforcement
        jdbc.update("UPDATE user_system_ai_quotas SET expires_at = now() - INTERVAL '1 minute' WHERE user_id = ?", userId);
        var expiredRun = sendJson("POST", runUrl, userToken, Map.of("jobType", "PROGRESS_EXPLAIN"));
        assertThat(expiredRun.statusCode()).isEqualTo(403);
        assertThat(expiredRun.body()).contains("AI_SYSTEM_QUOTA_EXPIRED");

        // 5. Verify User detailed per-AI usage API (total = 100 + 80 + 40 + 50 + 20 = 290 tokens across 5 jobs)
        var userUsageRes = sendJson("GET", "/api/v1/users/me/ai/usage", userToken, null);
        assertThat(userUsageRes.statusCode()).isEqualTo(200);
        JsonNode userUsage = jsonMapper.readTree(userUsageRes.body());
        assertThat(userUsage.path("total").path("totalJobs").asLong()).isEqualTo(5L);
        assertThat(userUsage.path("total").path("totalTokens").asLong()).isEqualTo(290L);
        assertThat(userUsage.path("systemAi").path("totalJobs").asLong()).isEqualTo(3L);
        assertThat(userUsage.path("systemAi").path("totalTokens").asLong()).isEqualTo(200L);
        assertThat(userUsage.path("byConnection")).hasSizeGreaterThanOrEqualTo(3);
        assertThat(userUsage.path("recentLogs")).hasSize(5);
        for (String field : List.of("recentLogs","byConnection")) {
            for (JsonNode entry : userUsage.path(field)) {
                if ("SYSTEM".equals(entry.path("sourceType").asText())) {
                    assertThat(entry.path("model").asText("")).isEmpty();
                    assertThat(entry.path("connectionName").asText("")).isEmpty();
                } else if ("PERSONAL".equals(entry.path("sourceType").asText())) {
                    assertThat(entry.path("model").asText("")).isNotEmpty();
                }
            }
        }

        // 6. Verify Admin per-workspace usage breakdown and workspace-filtered usage logs
        var wsUsageRes = sendJson("GET", "/api/v1/admin/ai/usage/workspaces", adminToken, null);
        assertThat(wsUsageRes.statusCode()).isEqualTo(200);
        JsonNode wsUsageList = jsonMapper.readTree(wsUsageRes.body());
        JsonNode alphaRow = null;
        for (JsonNode row : wsUsageList) {
            if (wp.workspaceId().toString().equals(row.path("workspaceId").asText())) alphaRow = row;
        }
        assertThat(alphaRow).isNotNull();
        assertThat(alphaRow.path("totalJobs").asLong()).isEqualTo(5L);
        assertThat(alphaRow.path("systemJobs").asLong()).isEqualTo(3L);
        assertThat(alphaRow.path("personalJobs").asLong()).isEqualTo(2L);
        assertThat(alphaRow.path("totalTokens").asLong()).isEqualTo(290L);

        var logsAll = sendJson("GET", "/api/v1/admin/ai/usage/logs?workspaceId=" + wp.workspaceId(), adminToken, null);
        assertThat(logsAll.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(logsAll.body()).path("items")).hasSize(5);

        var logsPersonalOnly = sendJson("GET", "/api/v1/admin/ai/usage/logs?workspaceId=" + wp.workspaceId() + "&sourceType=PERSONAL", adminToken, null);
        assertThat(logsPersonalOnly.statusCode()).isEqualTo(200);
        assertThat(jsonMapper.readTree(logsPersonalOnly.body()).path("items")).hasSize(2);
    }
}
