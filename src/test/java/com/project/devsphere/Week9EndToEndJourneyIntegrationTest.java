package com.project.devsphere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.application.DemoSeedDataService;
import com.project.devsphere.operations.application.DemoSeedRunner;
import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import com.project.devsphere.operations.infrastructure.redis.EmbeddedResp2RedisServer;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import com.project.devsphere.solver.application.SchedulingSolver;
import com.project.devsphere.solver.domain.SolverInputSnapshot;
import com.project.devsphere.solver.domain.SolverResult;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.messaging.converter.JacksonJsonMessageConverter;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.WebSocketClient;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;
import org.springframework.web.socket.messaging.WebSocketStompClient;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;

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
                "devsphere.seed.demo.enabled=true",
                "devsphere.github.webhook-secret=test-week9-e2e-webhook-key",
                "devsphere.solver.max-concurrent-global=2",
                "devsphere.solver.max-concurrent-per-project=1",
                "devsphere.solver.acquire-timeout-ms=250",
                "devsphere.security.rate-limit.enabled=true",
                "devsphere.security.rate-limit.auth-per-ip-5m=5",
                "devsphere.security.rate-limit.webhook-per-ip-5m=5"
        }
)
class Week9EndToEndJourneyIntegrationTest {

    private static final String TEST_REDIS_AUTH = "local-test-auth-token";
    private static final EmbeddedResp2RedisServer REDIS_SERVER = new EmbeddedResp2RedisServer(TEST_REDIS_AUTH);

    static {
        try {
            REDIS_SERVER.start();
        } catch (IOException ex) {
            throw new IllegalStateException("Failed to start EmbeddedResp2RedisServer", ex);
        }
    }

    @AfterAll
    static void stopEmbeddedRedis() {
        REDIS_SERVER.stop();
    }

    @DynamicPropertySource
    static void dynamicProperties(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);

        SecureRandom sr = new SecureRandom();
        byte[] otpHmac = new byte[32];
        byte[] otpEnc = new byte[32];
        byte[] aiKey = new byte[32];
        sr.nextBytes(otpHmac);
        sr.nextBytes(otpEnc);
        sr.nextBytes(aiKey);

        registry.add("devsphere.auth.otp.hmac-key", () -> Base64.getEncoder().encodeToString(otpHmac));
        registry.add("devsphere.auth.otp.encryption-key", () -> Base64.getEncoder().encodeToString(otpEnc));
        registry.add("devsphere.ai.encryption-key", () -> Base64.getEncoder().encodeToString(aiKey));

        registry.add("devsphere.redis.enabled", () -> "true");
        registry.add("devsphere.redis.host", () -> "127.0.0.1");
        registry.add("devsphere.redis.port", REDIS_SERVER::getPort);
        registry.add("devsphere.redis.password", () -> TEST_REDIS_AUTH);
        registry.add("devsphere.redis.connect-timeout-ms", () -> 500);
        registry.add("devsphere.redis.read-timeout-ms", () -> 500);
        registry.add("devsphere.redis.circuit-breaker-cooldown-ms", () -> 500);
    }

    @LocalServerPort
    private int port;

    @Autowired private ApplicationContext applicationContext;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionService sessionService;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private OutboxDispatcherService dispatcher;
    @Autowired private DemoSeedDataService demoSeedDataService;
    @Autowired private RedisRespClient redisClient;
    @Autowired private DevSphereCacheManager cacheManager;
    @Autowired @Qualifier("cpSatSchedulingSolver") @MockitoSpyBean private SchedulingSolver cpSatSolver;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final HttpClient httpClient = HttpClient.newHttpClient();
    private final SecureRandom random = new SecureRandom();

    @Test
    @DisplayName("Full Week 9 cross-module backend journey: Admin Console, RESP2 Redis Cache, Async/Split-TX CP-SAT, Multi-Tenant IDOR, TC-37 STOMP Eviction & Rate Limiting")
    void fullWeek9CrossModuleBackendJourney() throws Exception {
        REDIS_SERVER.clearAll();
        cacheManager.evictAll();
        assertThat(redisClient.ping()).isEqualTo("PONG");
        var publicTables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", publicTables) + " CASCADE");
        demoSeedDataService.seedDemoData();

        // =========================================================================
        // PHASE 1: Demo Seed + Auth + System Admin Overview/Users/Webhooks/AI/Ops
        // =========================================================================
        assertThat(applicationContext.getBeansOfType(DemoSeedRunner.class)).hasSize(1);

        CsrfSession csrf = fetchCsrf();
        String adminLoginJson = json.writeValueAsString(Map.of(
                "email", DemoSeedDataService.ADMIN_EMAIL,
                "password", DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE
        ));
        HttpResponse<String> adminLoginRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(httpUrl("/api/v1/auth/login")))
                        .header("Content-Type", "application/json")
                        .header("Cookie", csrf.cookiePair())
                        .header(csrf.headerName(), csrf.token())
                        .POST(HttpRequest.BodyPublishers.ofString(adminLoginJson, StandardCharsets.UTF_8))
                        .build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
        );
        assertThat(adminLoginRes.statusCode()).isEqualTo(200);
        String adminToken = json.readTree(adminLoginRes.body()).get("accessToken").asText();

        HttpResponse<String> seedRes = sendJson("POST", "/api/v1/admin/operations/seed-demo", adminToken, null);
        assertThat(seedRes.statusCode()).isEqualTo(200);
        JsonNode seedJson = json.readTree(seedRes.body());
        assertThat(seedJson.get("seeded").asBoolean()).isTrue();
        assertThat(seedJson.get("counts").get("users").asInt()).isEqualTo(7);

        String pmToken = sessionService.login(DemoSeedDataService.PM_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE).access().value();
        String dev1Token = sessionService.login(DemoSeedDataService.DEV1_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE).access().value();
        String dev2Token = sessionService.login(DemoSeedDataService.DEV2_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE).access().value();
        String clientToken = sessionService.login(DemoSeedDataService.CLIENT_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE).access().value();

        UUID workspaceId = DemoSeedDataService.WORKSPACE_ID;
        UUID projectId = DemoSeedDataService.PROJECT_ID;

        // Non-admin caller must receive 403 + Cache-Control: no-store on all M9 admin endpoints
        for (String adminPath : List.of(
                "/api/v1/admin/overview",
                "/api/v1/admin/users/" + DemoSeedDataService.DEV1_USER_ID,
                "/api/v1/admin/users/" + DemoSeedDataService.DEV1_USER_ID + "/sessions",
                "/api/v1/admin/webhooks",
                "/api/v1/admin/webhooks/stats",
                "/api/v1/admin/ai/usage",
                "/api/v1/admin/operations/realtime",
                "/api/v1/admin/operations/cache/stats"
        )) {
            HttpResponse<String> forbiddenRes = sendJson("GET", adminPath, dev1Token, null);
            assertThat(forbiddenRes.statusCode()).as("Non-admin access to %s", adminPath).isEqualTo(403);
            assertThat(forbiddenRes.headers().firstValue("Cache-Control")).contains("no-store");
        }

        // System Admin overview, user detail, and redacted sessions
        HttpResponse<String> overviewRes = sendJson("GET", "/api/v1/admin/overview", adminToken, null);
        assertThat(overviewRes.statusCode()).isEqualTo(200);
        assertThat(overviewRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode overviewJson = json.readTree(overviewRes.body());
        assertThat(overviewJson.get("totalUsers").asLong()).isGreaterThanOrEqualTo(7L);
        assertThat(overviewJson.get("totalWorkspaces").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(overviewJson.get("totalProjects").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(overviewJson.get("activeAuthSessions").asLong()).isGreaterThanOrEqualTo(5L);

        HttpResponse<String> userDetailRes = sendJson("GET", "/api/v1/admin/users/" + DemoSeedDataService.DEV1_USER_ID, adminToken, null);
        assertThat(userDetailRes.statusCode()).isEqualTo(200);
        assertThat(userDetailRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode userDetailJson = json.readTree(userDetailRes.body());
        assertThat(userDetailJson.get("email").asText()).isEqualTo(DemoSeedDataService.DEV1_EMAIL);
        assertThat(userDetailJson.get("activeSessionCount").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(userDetailJson.get("activeWorkspaceCount").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(userDetailJson.get("activeProjectCount").asLong()).isGreaterThanOrEqualTo(1L);

        HttpResponse<String> userSessionsRes = sendJson("GET", "/api/v1/admin/users/" + DemoSeedDataService.DEV1_USER_ID + "/sessions", adminToken, null);
        assertThat(userSessionsRes.statusCode()).isEqualTo(200);
        assertThat(userSessionsRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode sessionsArray = json.readTree(userSessionsRes.body());
        assertThat(sessionsArray.isArray()).isTrue();
        assertThat(sessionsArray.size()).isGreaterThanOrEqualTo(1);
        assertThat(userSessionsRes.body()).doesNotContain("refreshHash").doesNotContain("refresh_hash");

        // Seed two failed GitHub webhook events + a dead-lettered WEBHOOK_RETRY job
        UUID failedEvent1Id = UUID.randomUUID();
        UUID failedEvent2Id = UUID.randomUUID();
        UUID deadLetterJobId = UUID.randomUUID();
        String redactedMarker = "redacted-webhook-payload-marker";
        jdbc.update("""
                INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at)
                VALUES (?, ?, ?, 'w9-deliv-1', 'push', null, ?::jsonb, 'FAILED', 5, clock_timestamp() - interval '2 hours'),
                       (?, ?, ?, 'w9-deliv-2', 'pull_request', 'opened', '{"ref":"refs/heads/main"}'::jsonb, 'FAILED', 5, clock_timestamp() - interval '1 hour')
                """,
                failedEvent1Id, projectId, DemoSeedDataService.GITHUB_REPO_ID, "{\"marker\":\"" + redactedMarker + "\"}",
                failedEvent2Id, projectId, DemoSeedDataService.GITHUB_REPO_ID
        );
        jdbc.update("""
                INSERT INTO background_jobs (id, workspace_id, project_id, job_kind, idempotency_key, payload, status, attempts, last_error)
                VALUES (?, ?, ?, 'WEBHOOK_RETRY', 'w9-dead-webhook-job', ?::jsonb, 'FAILED', 5, 'exhausted')
                """,
                deadLetterJobId, workspaceId, projectId,
                "{\"schemaVersion\":1,\"githubEventId\":\"" + failedEvent2Id + "\"}"
        );

        HttpResponse<String> webhooksListRes = sendJson(
                "GET", "/api/v1/admin/webhooks?status=FAILED&projectId=" + projectId, adminToken, null);
        assertThat(webhooksListRes.statusCode()).isEqualTo(200);
        assertThat(webhooksListRes.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(json.readTree(webhooksListRes.body()).get("totalElements").asLong()).isEqualTo(2L);
        assertThat(webhooksListRes.body()).doesNotContain(redactedMarker).doesNotContain("\"payload\"");

        HttpResponse<String> webhookStatsRes = sendJson("GET", "/api/v1/admin/webhooks/stats", adminToken, null);
        assertThat(webhookStatsRes.statusCode()).isEqualTo(200);
        assertThat(webhookStatsRes.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(json.readTree(webhookStatsRes.body()).get("failedEvents").asLong()).isEqualTo(2L);

        // Retry event 1 via /admin/webhooks/{eventId}/retry -> dispatch via /admin/operations/jobs/dispatch
        HttpResponse<String> retryWebhookRes = sendJson("POST", "/api/v1/admin/webhooks/" + failedEvent1Id + "/retry", adminToken, null);
        assertThat(retryWebhookRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(retryWebhookRes.body()).get("processStatus").asText()).isEqualTo("RECEIVED");
        assertThat(json.readTree(retryWebhookRes.body()).get("attempts").asInt()).isZero();

        HttpResponse<String> dispatchWebhookRes = sendJson("POST", "/api/v1/admin/operations/jobs/dispatch?jobKind=WEBHOOK_RETRY", adminToken, null);
        assertThat(dispatchWebhookRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(dispatchWebhookRes.body()).get("succeeded").asInt()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT process_status FROM github_events WHERE id = ?", String.class, failedEvent1Id))
                .isEqualTo("DONE");

        // Requeue dead-lettered job 2 via /admin/operations/jobs/{id}/requeue -> WebhookRetryJobHandler dispatch recovery
        HttpResponse<String> requeueJobRes = sendJson("POST", "/api/v1/admin/operations/jobs/" + deadLetterJobId + "/requeue", adminToken, null);
        assertThat(requeueJobRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(requeueJobRes.body()).get("status").asText()).isEqualTo("QUEUED");
        assertThat(json.readTree(requeueJobRes.body()).get("attempts").asInt()).isZero();

        OutboxDispatcherService.DispatchSummary whRecovery = dispatcher.dispatchKind(BackgroundJob.JobKind.WEBHOOK_RETRY, 10);
        assertThat(whRecovery.succeeded()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT process_status FROM github_events WHERE id = ?", String.class, failedEvent2Id))
                .isEqualTo("DONE");

        // Seed AI connection & job and verify /admin/ai/usage never leaks encryptedCredential
        String cipherMarker = "encrypted-credential-marker-must-never-leak";
        jdbc.update("""
                UPDATE workspaces
                SET settings = '{"schemaVersion":1,"aiPrivacyPolicy":"SELF_HOST_ONLY"}'::jsonb,
                    ai_connections = ?::jsonb
                WHERE id = ?
                """,
                "[{\"id\":\"w9-conn\",\"provider\":\"OPENAI_COMPATIBLE\",\"baseUrl\":\"http://localhost:11434/v1\",\"model\":\"llama3\",\"enabled\":true,\"encryptedCredential\":\"" + cipherMarker + "\"}]",
                workspaceId
        );
        jdbc.update("""
                INSERT INTO ai_jobs (id, workspace_id, project_id, requested_by, job_type, status, model_name, connection_id,
                                     route_snapshot, prompt_version, output_json, validation_status, tokens_in, tokens_out, error_code)
                VALUES (gen_random_uuid(), ?, ?, ?, 'REQUIREMENT_PLAN', 'SUCCESS', 'llama3', 'w9-conn',
                        '{"schemaVersion":1}'::jsonb, 'v1', '{"ok":true}'::jsonb, 'VALID', 240, 120, null)
                """, workspaceId, projectId, DemoSeedDataService.PM_USER_ID);

        HttpResponse<String> aiUsageRes = sendJson(
                "GET", "/api/v1/admin/ai/usage?workspaceId=" + workspaceId + "&projectId=" + projectId, adminToken, null);
        assertThat(aiUsageRes.statusCode()).isEqualTo(200);
        assertThat(aiUsageRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode aiUsageJson = json.readTree(aiUsageRes.body());
        assertThat(aiUsageJson.get("totalJobs").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(aiUsageJson.get("totalTokensIn").asLong()).isGreaterThanOrEqualTo(240L);
        assertThat(aiUsageJson.get("configuredConnectionsCount").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(aiUsageRes.body()).doesNotContain("encryptedCredential").doesNotContain(cipherMarker);

        // =========================================================================
        // PHASE 2: Live Redis RESP2 Cache Miss -> Hit + Post-Commit Invalidation + Ops Cache
        // =========================================================================
        String cpmRedisKey = "devsphere:control-tower-cpm:" + projectId;
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNull();

        long missesBefore = cacheManager.stats().totalMisses();
        long hitsBefore = cacheManager.stats().totalHits();

        HttpResponse<String> graphMissRes = sendJson(
                "GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/control-tower/graph", pmToken, null);
        assertThat(graphMissRes.statusCode()).isEqualTo(200);
        long initialMakespan = json.readTree(graphMissRes.body()).get("projectMakespanMinutes").asLong();
        assertThat(initialMakespan).isGreaterThan(0L);
        assertThat(cacheManager.stats().totalMisses()).isEqualTo(missesBefore + 1);
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNotBlank();

        HttpResponse<String> graphHitRes = sendJson(
                "GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/control-tower/graph", pmToken, null);
        assertThat(graphHitRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(graphHitRes.body()).get("projectMakespanMinutes").asLong()).isEqualTo(initialMakespan);
        assertThat(cacheManager.stats().totalHits()).isEqualTo(hitsBefore + 1);

        // Admin cache stats
        HttpResponse<String> cacheStatsRes = sendJson("GET", "/api/v1/admin/operations/cache/stats", adminToken, null);
        assertThat(cacheStatsRes.statusCode()).isEqualTo(200);
        assertThat(cacheStatsRes.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode cacheStatsJson = json.readTree(cacheStatsRes.body());
        assertThat(cacheStatsJson.get("redisEnabled").asBoolean()).isTrue();
        assertThat(cacheStatsJson.get("redisCircuitState").asText()).isEqualTo("CLOSED");
        assertThat(cacheStatsJson.get("caches").size()).isEqualTo(3);

        // Mutate WorkItem via live HTTP -> verifies post-commit Redis cache eviction
        HttpResponse<String> createTaskRes = sendJson(
                "POST", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items", pmToken,
                Map.of(
                        "type", "TASK",
                        "title", "Week9 Cache Invalidation Task",
                        "description", "Verifies post-commit cache eviction",
                        "workKind", "NON_CODE",
                        "priority", "MEDIUM",
                        "estimateMinutes", 300
                )
        );
        assertThat(createTaskRes.statusCode()).isEqualTo(201);
        JsonNode createdTask = json.readTree(createTaskRes.body());
        UUID newTaskId = UUID.fromString(createdTask.get("id").asText());
        long newTaskVersion = createdTask.get("version").asLong();
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNull();

        // Repopulate cache -> mutate WorkItem estimate -> verify eviction
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/control-tower/graph", pmToken, null)
                .statusCode()).isEqualTo(200);
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNotBlank();

        HttpResponse<String> updateTaskRes = sendJson(
                "PATCH", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items/" + newTaskId, pmToken,
                Map.of("estimateMinutes", 600, "remainingMinutes", 600, "expectedVersion", newTaskVersion)
        );
        assertThat(updateTaskRes.statusCode()).isEqualTo(200);
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNull();

        // Repopulate cache -> add Dependency from DSP-7 -> newTask -> verify eviction + updated makespan
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/control-tower/graph", pmToken, null)
                .statusCode()).isEqualTo(200);
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNotBlank();

        HttpResponse<String> addDepRes = sendJson(
                "POST", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/dependencies", pmToken,
                Map.of("predecessorId", DemoSeedDataService.TASK_7_TODO_ID, "successorId", newTaskId, "linkType", "FINISH_TO_START", "lagMinutes", 0)
        );
        assertThat(addDepRes.statusCode()).isEqualTo(201);
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNull();

        HttpResponse<String> graphUpdatedRes = sendJson(
                "GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/control-tower/graph", pmToken, null);
        assertThat(graphUpdatedRes.statusCode()).isEqualTo(200);
        long updatedMakespan = json.readTree(graphUpdatedRes.body()).get("projectMakespanMinutes").asLong();
        assertThat(updatedMakespan).isEqualTo(initialMakespan + 600L);
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNotBlank();

        // Admin targeted cache evict -> Redis entry removed + audit recorded
        HttpResponse<String> evictRes = sendJson(
                "POST", "/api/v1/admin/operations/cache/evict", adminToken,
                Map.of("cacheName", DevSphereCacheManager.CACHE_CONTROL_TOWER_CPM, "key", projectId.toString())
        );
        assertThat(evictRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(evictRes.body()).get("scope").asText()).isEqualTo("ENTRY");
        assertThat(REDIS_SERVER.getRaw(cpmRedisKey)).isNull();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action = 'OPERATIONS_CACHE_EVICTED'", Integer.class))
                .isGreaterThanOrEqualTo(1);

        // Actuator readiness includes live Redis health indicator
        HttpResponse<String> readinessRes = sendJson("GET", "/actuator/health/readiness", adminToken, null);
        assertThat(readinessRes.statusCode()).isEqualTo(200);
        JsonNode readinessJson = json.readTree(readinessRes.body());
        assertThat(readinessJson.get("status").asText()).isEqualTo("UP");
        assertThat(readinessJson.get("components").get("redis").get("status").asText()).isEqualTo("UP");
        assertThat(readinessJson.get("components").get("redis").get("details").get("mode").asText()).isEqualTo("redis");

        // =========================================================================
        // PHASE 3: Async solve-async -> SCHEDULE_SOLVE Dispatch + Split-TX & Concurrency + Prometheus
        // =========================================================================
        long currentProjectVersion = getProjectVersion(projectId);
        long seededProposalVersion = jdbc.queryForObject(
                "SELECT version FROM plan_proposals WHERE id = ?", Long.class, DemoSeedDataService.PLAN_PROPOSAL_ID);

        HttpResponse<String> solveAsyncRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals/" + DemoSeedDataService.PLAN_PROPOSAL_ID + "/solve-async",
                pmToken,
                Map.of(
                        "expectedProjectVersion", currentProjectVersion,
                        "expectedProposalVersion", seededProposalVersion,
                        "solverLimitSeconds", 15,
                        "horizonStart", LocalDate.of(2026, 12, 1).toString(),
                        "horizonEnd", LocalDate.of(2026, 12, 31).toString()
                )
        );
        assertThat(solveAsyncRes.statusCode()).isEqualTo(202);
        JsonNode solveAsyncJson = json.readTree(solveAsyncRes.body());
        UUID solveJobId = UUID.fromString(solveAsyncJson.get("jobId").asText());
        assertThat(solveAsyncJson.get("status").asText()).isEqualTo("QUEUED");

        AtomicBoolean txActiveDuringSolve = new AtomicBoolean(true);
        AtomicInteger solverInvocations = new AtomicInteger(0);
        doAnswer(invocation -> {
            solverInvocations.incrementAndGet();
            txActiveDuringSolve.set(TransactionSynchronizationManager.isActualTransactionActive());
            return (SolverResult) invocation.callRealMethod();
        }).when(cpSatSolver).solve(any(SolverInputSnapshot.class));

        OutboxDispatcherService.DispatchSummary solveDispatch = dispatcher.dispatchKind(BackgroundJob.JobKind.SCHEDULE_SOLVE, 5);
        assertThat(solveDispatch.succeeded()).isEqualTo(1);
        assertThat(solverInvocations.get()).isEqualTo(1);
        assertThat(txActiveDuringSolve.get()).isFalse();
        assertThat(jdbc.queryForObject("SELECT status FROM background_jobs WHERE id = ?", String.class, solveJobId))
                .isEqualTo("SUCCESS");

        HttpResponse<String> solvedProposalRes = sendJson(
                "GET",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals/" + DemoSeedDataService.PLAN_PROPOSAL_ID,
                pmToken, null);
        assertThat(solvedProposalRes.statusCode()).isEqualTo(200);
        JsonNode solvedProposalJson = json.readTree(solvedProposalRes.body());
        assertThat(solvedProposalJson.get("solverStatus").asText()).isIn("OPTIMAL", "FEASIBLE");
        assertThat(solvedProposalJson.get("proposalPayload").get("items").get(0).get("developerId").asText()).isNotBlank();

        // Create second draft proposal and verify PlanProposalService.solveProposal split-TX + 429 concurrency guardrail
        long projVerForSync = getProjectVersion(projectId);
        Map<String, Object> syncPayload = Map.of(
                "schemaVersion", 1,
                "items", List.of(Map.of(
                        "tempKey", "M9-SYNC-1",
                        "title", "Split TX Verification Task",
                        "estimateMinutes", 120,
                        "requiredSkills", List.of(Map.of("skill", "java", "level", 3))
                )),
                "dependencies", List.of()
        );
        HttpResponse<String> draft2Res = sendJson(
                "POST", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals", pmToken,
                Map.of(
                        "kind", "MANUAL_REPLAN",
                        "expectedProjectVersion", projVerForSync,
                        "proposalPayload", syncPayload
                )
        );
        assertThat(draft2Res.statusCode()).isEqualTo(201);
        JsonNode draft2Json = json.readTree(draft2Res.body());
        UUID draft2Id = UUID.fromString(draft2Json.get("id").asText());
        long draft2Version = draft2Json.get("version").asLong();

        CountDownLatch enteredSolver = new CountDownLatch(1);
        CountDownLatch allowSolverFinish = new CountDownLatch(1);
        AtomicBoolean syncSolveTxActive = new AtomicBoolean(true);
        reset(cpSatSolver);
        doAnswer(invocation -> {
            syncSolveTxActive.set(TransactionSynchronizationManager.isActualTransactionActive());
            enteredSolver.countDown();
            allowSolverFinish.await(5, TimeUnit.SECONDS);
            return (SolverResult) invocation.callRealMethod();
        }).when(cpSatSolver).solve(any(SolverInputSnapshot.class));

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            String syncSolvePath = "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals/" + draft2Id + "/solve";
            Map<String, Object> syncSolveBody = Map.of(
                    "expectedProjectVersion", projVerForSync,
                    "expectedProposalVersion", draft2Version,
                    "solverLimitSeconds", 15,
                    "horizonStart", LocalDate.of(2026, 12, 1).toString(),
                    "horizonEnd", LocalDate.of(2026, 12, 31).toString()
            );

            Future<HttpResponse<String>> firstSolveFuture = pool.submit(() -> sendJson("POST", syncSolvePath, pmToken, syncSolveBody));
            assertThat(enteredSolver.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(syncSolveTxActive.get()).isFalse();

            HttpResponse<String> secondConcurrentSolve = sendJson("POST", syncSolvePath, pmToken, syncSolveBody);
            assertThat(secondConcurrentSolve.statusCode()).isEqualTo(429);
            assertThat(json.readTree(secondConcurrentSolve.body()).get("code").asText()).isEqualTo("RATE_LIMITED");

            allowSolverFinish.countDown();
            HttpResponse<String> firstSolveRes = firstSolveFuture.get(10, TimeUnit.SECONDS);
            assertThat(firstSolveRes.statusCode()).isEqualTo(200);
            assertThat(json.readTree(firstSolveRes.body()).get("solverStatus").asText()).isIn("OPTIMAL", "FEASIBLE");
        } finally {
            allowSolverFinish.countDown();
            pool.shutdownNow();
            reset(cpSatSolver);
        }

        // Verify Prometheus metrics expose all M9 cache & solver meters
        HttpResponse<String> promRes = getText("/actuator/prometheus", adminToken);
        assertThat(promRes.statusCode()).isEqualTo(200);
        String scrape = promRes.body();
        assertThat(scrape).contains(
                OperationsMetrics.PROMETHEUS_CACHE_REQUESTS + "{",
                OperationsMetrics.PROMETHEUS_CACHE_EVICTIONS + "{",
                OperationsMetrics.PROMETHEUS_SOLVER_DURATION + "_count{",
                OperationsMetrics.PROMETHEUS_SOLVER_ACTIVE_RUNS + "{",
                OperationsMetrics.PROMETHEUS_SOLVER_REJECTED + "{"
        );

        // =========================================================================
        // PHASE 4: Multi-Tenant IDOR Checks + TC-37 Live STOMP POLICY_VIOLATION Disconnect
        // =========================================================================
        TenantFixture tenantB = createIsolatedTenant();

        // Cross-tenant & role boundary rejections
        assertThat(sendJson("GET", "/api/v1/workspaces/" + tenantB.workspaceId() + "/projects/" + tenantB.projectId() + "/work-items",
                dev1Token, null).statusCode()).isEqualTo(403);
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + tenantB.projectId() + "/work-items",
                dev1Token, null).statusCode()).isIn(403, 404);
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals/" + DemoSeedDataService.PLAN_PROPOSAL_ID,
                tenantB.token(), null).statusCode()).isEqualTo(403);
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/control-tower/graph",
                tenantB.token(), null).statusCode()).isEqualTo(403);
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/control-tower/graph",
                clientToken, null).statusCode()).isEqualTo(403);

        // TC-37A: Live STOMP WS disconnect on POST /api/v1/admin/users/{id}/sessions/revoke
        CompletableFuture<CloseStatus> dev1CloseFuture = new CompletableFuture<>();
        WebSocketStompClient dev1WsClient = new WebSocketStompClient(
                new CloseStatusCapturingWebSocketClient(new StandardWebSocketClient(), dev1CloseFuture));
        dev1WsClient.setMessageConverter(new JacksonJsonMessageConverter());

        CompletableFuture<CloseStatus> dev2CloseFuture = new CompletableFuture<>();
        WebSocketStompClient dev2WsClient = new WebSocketStompClient(
                new CloseStatusCapturingWebSocketClient(new StandardWebSocketClient(), dev2CloseFuture));
        dev2WsClient.setMessageConverter(new JacksonJsonMessageConverter());

        try {
            StompSession dev1Stomp = connectStomp(dev1WsClient, dev1Token);
            StompSession dev2Stomp = connectStomp(dev2WsClient, dev2Token);
            Thread.sleep(150);

            HttpResponse<String> realtimeRes = sendJson("GET", "/api/v1/admin/operations/realtime", adminToken, null);
            assertThat(realtimeRes.statusCode()).isEqualTo(200);
            assertThat(realtimeRes.headers().firstValue("Cache-Control")).contains("no-store");
            JsonNode realtimeJson = json.readTree(realtimeRes.body());
            assertThat(realtimeJson.get("activeWebSocketSessions").asInt()).isGreaterThanOrEqualTo(2);
            assertThat(realtimeJson.get("activeAuthenticatedSessions").asInt()).isGreaterThanOrEqualTo(2);
            assertThat(realtimeJson.get("activeUsers").asInt()).isGreaterThanOrEqualTo(2);

            // Revoke DEV1 sessions -> immediate POLICY_VIOLATION WS close + 401 on subsequent REST calls
            HttpResponse<String> revokeRes = sendJson(
                    "POST", "/api/v1/admin/users/" + DemoSeedDataService.DEV1_USER_ID + "/sessions/revoke", adminToken, null);
            assertThat(revokeRes.statusCode()).isEqualTo(200);
            assertThat(json.readTree(revokeRes.body()).get("revokedSessions").asInt()).isGreaterThanOrEqualTo(1);

            CloseStatus dev1Closed = dev1CloseFuture.get(5, TimeUnit.SECONDS);
            assertThat(dev1Closed.getCode()).isEqualTo(CloseStatus.POLICY_VIOLATION.getCode());
            assertThat(dev1Stomp.isConnected()).isFalse();
            assertThat(sendJson("GET", "/api/v1/auth/me", dev1Token, null).statusCode()).isEqualTo(401);

            // TC-37B: Lock DEV2 via PATCH /api/v1/admin/users/{id}/status -> immediate POLICY_VIOLATION WS close
            long dev2Version = jdbc.queryForObject(
                    "SELECT version FROM users WHERE id = ?", Long.class, DemoSeedDataService.DEV2_USER_ID);
            HttpResponse<String> lockRes = sendJson(
                    "PATCH", "/api/v1/admin/users/" + DemoSeedDataService.DEV2_USER_ID + "/status", adminToken,
                    Map.of("status", "LOCKED", "expectedVersion", dev2Version)
            );
            assertThat(lockRes.statusCode()).isEqualTo(200);
            assertThat(json.readTree(lockRes.body()).get("status").asText()).isEqualTo("LOCKED");

            CloseStatus dev2Closed = dev2CloseFuture.get(5, TimeUnit.SECONDS);
            assertThat(dev2Closed.getCode()).isEqualTo(CloseStatus.POLICY_VIOLATION.getCode());
            assertThat(dev2Stomp.isConnected()).isFalse();
            assertThat(sendJson("GET", "/api/v1/auth/me", dev2Token, null).statusCode()).isEqualTo(401);
        } finally {
            dev1WsClient.stop();
            dev2WsClient.stop();
        }

        // =========================================================================
        // PHASE 5: Distributed Rate Limiting (429 RATE_LIMITED) over Live HTTP + Redis
        // =========================================================================
        CsrfSession rateCsrf = fetchCsrf();
        HttpResponse<String> rateLimitedRes = null;
        for (int attempt = 0; attempt < 6; attempt++) {
            String badLoginJson = json.writeValueAsString(Map.of(
                    "email", "rate-check-" + attempt + "@example.test",
                    "password", "non-matching-rate-probe"
            ));
            HttpResponse<String> res = httpClient.send(
                    HttpRequest.newBuilder(URI.create(httpUrl("/api/v1/auth/login")))
                            .header("Content-Type", "application/json")
                            .header("Cookie", rateCsrf.cookiePair())
                            .header(rateCsrf.headerName(), rateCsrf.token())
                            .POST(HttpRequest.BodyPublishers.ofString(badLoginJson, StandardCharsets.UTF_8))
                            .build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
            );
            if (res.statusCode() == 429) {
                rateLimitedRes = res;
                break;
            }
            assertThat(res.statusCode()).isEqualTo(401);
        }

        assertThat(rateLimitedRes).isNotNull();
        assertThat(rateLimitedRes.statusCode()).isEqualTo(429);
        assertThat(rateLimitedRes.headers().firstValue("Cache-Control")).contains("no-store");
        long retryAfterSec = Long.parseLong(rateLimitedRes.headers().firstValue("Retry-After").orElse("0"));
        assertThat(retryAfterSec).isPositive();
        assertThat(json.readTree(rateLimitedRes.body()).get("code").asText()).isEqualTo("RATE_LIMITED");
        assertThat(REDIS_SERVER.keyCount()).isGreaterThan(0);
        assertThat(REDIS_SERVER.getRaw("devsphere:rl:auth-ip:127.0.0.1")).isNull();
    }

    // --- Helpers -----------------------------------------------------------------------------

    private record CsrfSession(String headerName, String token, String cookiePair) {}

    private record TenantFixture(UUID workspaceId, UUID projectId, UUID userId, String token) {}

    private CsrfSession fetchCsrf() throws Exception {
        HttpResponse<String> csrfRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(httpUrl("/api/v1/auth/csrf"))).GET().build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
        );
        assertThat(csrfRes.statusCode()).isEqualTo(200);
        JsonNode body = json.readTree(csrfRes.body());
        String headerName = body.get("headerName").asText();
        String token = body.get("token").asText();
        String cookiePair = extractCookiePair(csrfRes.headers().allValues("Set-Cookie"), "__Host-devsphere-csrf");
        assertThat(cookiePair).isNotNull();
        return new CsrfSession(headerName, token, cookiePair);
    }

    private TenantFixture createIsolatedTenant() {
        return tx.execute(status -> {
            UUID userId = UUID.randomUUID();
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            jdbc.update("""
                    INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version)
                    VALUES (?, ?, 'Tenant B User', 'argon2_dummy_hash', 'USER', 'ACTIVE', ?, ?, ?, 0)
                    """, userId, "tenant-b-" + userId + "@example.test", now, now, now);

            UUID workspaceId = UUID.randomUUID();
            jdbc.update("INSERT INTO workspaces (id, slug, name, owner_id, status) VALUES (?, ?, 'Tenant B WS', ?, 'ACTIVE')",
                    workspaceId, "ws-tenant-b-" + workspaceId, userId);
            jdbc.update("INSERT INTO workspace_members (workspace_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')",
                    workspaceId, userId);

            UUID projectId = UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO projects (id, workspace_id, project_key, name, objective, planned_start, status, version)
                    VALUES (?, ?, 'TNB', 'Tenant B Project', 'Isolated', '2026-12-01', 'PLANNING', 0)
                    """, projectId, workspaceId);
            UUID pmMemberId = UUID.randomUUID();
            jdbc.update("INSERT INTO project_members (id, project_id, workspace_id, user_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    pmMemberId, projectId, workspaceId, userId);
            jdbc.update("INSERT INTO project_member_roles (id, project_id, project_member_id, role, granted_by, accepted_by, accepted_at) VALUES (?, ?, ?, 'PM', ?, ?, now())",
                    UUID.randomUUID(), projectId, pmMemberId, userId, userId);

            UUID sessionId = UUID.randomUUID();
            byte[] refresh = new byte[32];
            random.nextBytes(refresh);
            jdbc.update("""
                    INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """, sessionId, userId, Base64.getEncoder().encodeToString(refresh), now.minusSeconds(1), now.plusDays(7), UUID.randomUUID(), now);

            String token = sessionTokens.issueAccess(userId, sessionId).value();
            return new TenantFixture(workspaceId, projectId, userId, token);
        });
    }

    private long getProjectVersion(UUID projectId) {
        Long version = jdbc.queryForObject("SELECT version FROM projects WHERE id = ?", Long.class, projectId);
        return version != null ? version : 0L;
    }

    private String httpUrl(String path) {
        return "http://localhost:" + port + path;
    }

    private String wsUrl() {
        return "ws://localhost:" + port + "/ws";
    }

    private HttpResponse<String> getText(String path, String token) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create(httpUrl(path)))
                .header("Authorization", "Bearer " + token)
                .header("Accept", "text/plain")
                .GET()
                .build();
        return httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private HttpResponse<String> sendJson(String method, String path, String token, Object body) throws Exception {
        String payload = body == null ? "" : json.writeValueAsString(body);
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(httpUrl(path)))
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

    private StompSession connectStomp(WebSocketStompClient client, String token) throws Exception {
        StompHeaders headers = new StompHeaders();
        headers.add("Authorization", "Bearer " + token);
        return client.connectAsync(
                wsUrl(), new WebSocketHttpHeaders(), headers, new StompSessionHandlerAdapter() {}
        ).get(5, TimeUnit.SECONDS);
    }

    private static String extractCookiePair(List<String> setCookieHeaders, String cookieName) {
        for (String header : setCookieHeaders) {
            String firstSegment = header.split(";", 2)[0].trim();
            if (firstSegment.startsWith(cookieName + "=")) {
                return firstSegment;
            }
        }
        return null;
    }

    private static final class CloseStatusCapturingWebSocketClient implements WebSocketClient {
        private final WebSocketClient delegate;
        private final CompletableFuture<CloseStatus> closeStatusFuture;

        private CloseStatusCapturingWebSocketClient(
                WebSocketClient delegate,
                CompletableFuture<CloseStatus> closeStatusFuture) {
            this.delegate = delegate;
            this.closeStatusFuture = closeStatusFuture;
        }

        @Override
        public CompletableFuture<WebSocketSession> execute(WebSocketHandler handler, String uriTemplate, Object... uriVariables) {
            return delegate.execute(wrap(handler), uriTemplate, uriVariables);
        }

        @Override
        public CompletableFuture<WebSocketSession> execute(WebSocketHandler handler, WebSocketHttpHeaders headers, URI uri) {
            return delegate.execute(wrap(handler), headers, uri);
        }

        private WebSocketHandler wrap(WebSocketHandler handler) {
            return new WebSocketHandlerDecorator(handler) {
                @Override
                public void afterConnectionClosed(WebSocketSession session, CloseStatus closeStatus) throws Exception {
                    closeStatusFuture.complete(closeStatus);
                    super.afterConnectionClosed(session, closeStatus);
                }
            };
        }
    }
}
