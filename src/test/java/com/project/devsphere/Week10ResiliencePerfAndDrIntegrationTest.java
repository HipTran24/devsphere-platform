package com.project.devsphere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.AiExecutionService;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient.ChatPromptMessage;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient.CompletionRequest;
import com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException;
import com.project.devsphere.gitintegration.infrastructure.GitHubInstallationTokenService;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.application.ClaimedJob;
import com.project.devsphere.operations.application.DemoSeedDataService;
import com.project.devsphere.operations.application.JobResult;
import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.application.handlers.BackupCheckJobHandler;
import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import com.project.devsphere.operations.infrastructure.redis.EmbeddedResp2RedisServer;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreaker;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreakerRegistry;
import com.project.devsphere.solver.application.SchedulingSolver;
import com.project.devsphere.solver.domain.SolverInputSnapshot;
import com.project.devsphere.solver.domain.SolverResult;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.cache.Cache;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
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
                "devsphere.ai.allow-loopback-self-host=true",
                "devsphere.github.app.enabled=true",
                "devsphere.github.app.allow-loopback-api=true",
                "devsphere.resilience.ai.failure-threshold=3",
                "devsphere.resilience.ai.open-cooldown-ms=1500",
                "devsphere.resilience.ai.max-concurrent-calls=8",
                "devsphere.resilience.github.failure-threshold=3",
                "devsphere.resilience.github.open-cooldown-ms=1500",
                "devsphere.resilience.github.max-concurrent-calls=8"
        }
)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class Week10ResiliencePerfAndDrIntegrationTest {

    private static final String TEST_REDIS_AUTH = UUID.randomUUID().toString();
    private static final EmbeddedResp2RedisServer REDIS_SERVER = new EmbeddedResp2RedisServer(TEST_REDIS_AUTH);

    private static final HttpServer AI_STUB;
    private static final HttpServer GITHUB_STUB;
    private static final String DYNAMIC_GITHUB_PEM;

    private static final AtomicInteger AI_STUB_STATUS = new AtomicInteger(200);
    private static final AtomicInteger AI_STUB_HITS = new AtomicInteger(0);
    private static final AtomicInteger GITHUB_STUB_STATUS = new AtomicInteger(200);
    private static final AtomicInteger GITHUB_STUB_HITS = new AtomicInteger(0);

    static {
        try {
            REDIS_SERVER.start();

            AI_STUB = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            AI_STUB.createContext("/v1/chat/completions", exchange -> {
                AI_STUB_HITS.incrementAndGet();
                int status = AI_STUB_STATUS.get();
                if (status >= 400) {
                    writeJson(exchange, status, "{\"error\":{\"message\":\"Injected AI chaos " + status + "\"}}");
                    return;
                }
                String content = "{\"reply\":\"Recovered AI completion\"}";
                String escaped = content.replace("\\", "\\\\").replace("\"", "\\\"");
                String payload = "{\"id\":\"cmpl-m10\",\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\""
                        + escaped + "\"}}],\"usage\":{\"prompt_tokens\":16,\"completion_tokens\":8}}";
                writeJson(exchange, 200, payload);
            });
            AI_STUB.start();

            KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
            kpg.initialize(2048);
            KeyPair kp = kpg.generateKeyPair();
            String encoded = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(kp.getPrivate().getEncoded());
            DYNAMIC_GITHUB_PEM = ("-----BEGIN PRIVATE KEY-----\n" + encoded + "\n-----END PRIVATE KEY-----")
                    .replace("\n", "\\n");

            GITHUB_STUB = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            GITHUB_STUB.createContext("/app/installations/", exchange -> {
                GITHUB_STUB_HITS.incrementAndGet();
                int status = GITHUB_STUB_STATUS.get();
                if (status >= 400) {
                    writeJson(exchange, status, "{\"message\":\"Injected GitHub token chaos " + status + "\"}");
                    return;
                }
                writeJson(exchange, 201, "{\"token\":\"ghs_m10_stub_token\",\"expires_at\":\"2099-01-01T00:00:00Z\"}");
            });
            GITHUB_STUB.createContext("/repos/", exchange -> {
                GITHUB_STUB_HITS.incrementAndGet();
                int status = GITHUB_STUB_STATUS.get();
                if (status >= 400) {
                    writeJson(exchange, status, "{\"message\":\"Injected GitHub REST chaos " + status + "\"}");
                    return;
                }
                writeJson(exchange, 200, "[{\"number\":101,\"title\":\"M10 resilience check\",\"state\":\"open\"}]");
            });
            GITHUB_STUB.start();
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to initialize Week 10 test stubs", ex);
        }
    }

    @AfterAll
    static void stopStubs() {
        REDIS_SERVER.stop();
        AI_STUB.stop(0);
        GITHUB_STUB.stop(0);
    }

    @DynamicPropertySource
    static void dynamicProperties(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);

        SecureRandom sr = new SecureRandom();
        registry.add("devsphere.auth.otp.hmac-key", () -> randomBase64Key(sr));
        registry.add("devsphere.auth.otp.encryption-key", () -> randomBase64Key(sr));
        registry.add("devsphere.ai.encryption-key", () -> randomBase64Key(sr));
        registry.add("devsphere.github.webhook-secret", () -> UUID.randomUUID().toString());

        registry.add("devsphere.github.app.app-id", () -> "99001");
        registry.add("devsphere.github.app.private-key-pem", () -> DYNAMIC_GITHUB_PEM);
        registry.add("devsphere.github.app.api-base-url", () -> "http://127.0.0.1:" + GITHUB_STUB.getAddress().getPort());

        registry.add("devsphere.redis.enabled", () -> "true");
        registry.add("devsphere.redis.host", () -> "127.0.0.1");
        registry.add("devsphere.redis.port", REDIS_SERVER::getPort);
        registry.add("devsphere.redis.password", () -> TEST_REDIS_AUTH);
        registry.add("devsphere.redis.connect-timeout-ms", () -> 500);
        registry.add("devsphere.redis.read-timeout-ms", () -> 500);
        registry.add("devsphere.redis.circuit-breaker-cooldown-ms", () -> 500);

        registry.add("devsphere.resilience.ai.failure-threshold", () -> 3);
        registry.add("devsphere.resilience.ai.open-cooldown-ms", () -> 1500);
        registry.add("devsphere.resilience.ai.max-concurrent-calls", () -> 8);
        registry.add("devsphere.resilience.github.failure-threshold", () -> 3);
        registry.add("devsphere.resilience.github.open-cooldown-ms", () -> 1500);
        registry.add("devsphere.resilience.github.max-concurrent-calls", () -> 8);
    }

    @LocalServerPort
    private int port;

    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionService sessionService;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private OutboxDispatcherService dispatcher;
    @Autowired private RedisRespClient redisClient;
    @Autowired private DevSphereCacheManager cacheManager;
    @Autowired private IntegrationCircuitBreakerRegistry breakerRegistry;
    @Autowired private AiExecutionService aiExecutionService;
    @Autowired private OpenAiCompatibleClient openAiCompatibleClient;
    @Autowired private GitHubRestClient gitHubRestClient;
    @Autowired private GitHubInstallationTokenService gitHubTokenService;
    @Autowired private OperationsMetrics operationsMetrics;
    @Autowired private DemoSeedDataService demoSeedDataService;
    @Autowired @Qualifier("cpSatSchedulingSolver") @MockitoSpyBean private SchedulingSolver cpSatSolver;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final HttpClient httpClient = HttpClient.newHttpClient();
    private final SecureRandom random = new SecureRandom();

    @BeforeEach
    void resetTransientState() {
        REDIS_SERVER.clearAll();
        cacheManager.evictAll();
        breakerRegistry.reset(IntegrationCircuitBreakerRegistry.AI);
        breakerRegistry.reset(IntegrationCircuitBreakerRegistry.GITHUB);
        AI_STUB_STATUS.set(200);
        AI_STUB_HITS.set(0);
        GITHUB_STUB_STATUS.set(200);
        GITHUB_STUB_HITS.set(0);
        gitHubTokenService.invalidateToken(7001L);
        reset(cpSatSolver);
    }

    // =========================================================================
    // SCENARIO 1: AI & GitHub Fault-Tolerance Chaos, Fail-Fast & Self-Healing
    // =========================================================================

    @Test
    @Order(1)
    @DisplayName("Scenario 1: AI & GitHub circuit breakers trip on 503s, fail fast with 0 downstream hits, preserve core APIs, and self-heal after cooldown")
    void scenario1AiAndGithubChaosFailFastAndSelfHealing() throws Exception {
        assertThat(redisClient.ping()).isEqualTo("PONG");
        var publicTables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", publicTables) + " CASCADE");
        demoSeedDataService.seedDemoData();

        String adminToken = loginToken(DemoSeedDataService.ADMIN_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);
        String ownerToken = loginToken(DemoSeedDataService.OWNER_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);
        String pmToken = loginToken(DemoSeedDataService.PM_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);
        String devToken = loginToken(DemoSeedDataService.DEV1_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);
        SessionService.Principal pmPrincipal = sessionService.authenticate(pmToken).orElseThrow();

        UUID workspaceId = DemoSeedDataService.WORKSPACE_ID;
        UUID projectId = DemoSeedDataService.PROJECT_ID;
        String aiBaseUrl = "http://127.0.0.1:" + AI_STUB.getAddress().getPort();
        String aiApiKey = UUID.randomUUID().toString();

        configureWorkspaceAiStubRoute(workspaceId, ownerToken, aiBaseUrl, aiApiKey);

        // Flip both downstream stubs to HTTP 503
        AI_STUB_STATUS.set(503);
        GITHUB_STUB_STATUS.set(503);

        // 3 consecutive AI failures via AiExecutionService -> trips "ai" circuit breaker
        for (int i = 0; i < 3; i++) {
            UUID jobId = createAiJob(workspaceId, projectId, pmToken, "Chaos probe " + i);
            assertThatThrownBy(() -> aiExecutionService.executeJob(pmPrincipal, workspaceId, projectId, jobId))
                    .isInstanceOf(AiException.class)
                    .satisfies(ex -> assertThat(((AiException) ex).getCode()).isEqualTo("AI_UNAVAILABLE"));
        }

        // 3 consecutive GitHub failures via GitHubRestClient -> trips "github" circuit breaker
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> gitHubRestClient.listPullRequests(7001L, "devsphere-org", "devsphere-core"))
                    .isInstanceOf(GitHubApiUnavailableException.class);
        }

        assertThat(AI_STUB_HITS.get()).isEqualTo(3);
        assertThat(GITHUB_STUB_HITS.get()).isEqualTo(3);

        IntegrationCircuitBreaker aiBreaker = breakerRegistry.get(IntegrationCircuitBreakerRegistry.AI);
        IntegrationCircuitBreaker githubBreaker = breakerRegistry.get(IntegrationCircuitBreakerRegistry.GITHUB);
        assertThat(aiBreaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);
        assertThat(githubBreaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);

        // Verify Prometheus exposes OPEN (2.0) for both integrations
        HttpResponse<String> promOpen = getText("/actuator/prometheus", adminToken);
        assertThat(promOpen.statusCode()).isEqualTo(200);
        assertThat(promOpen.body()).containsPattern("devsphere_circuit_breaker_state\\{[^}]*integration=\"ai\"[^}]*\\}\\s+2\\.0");
        assertThat(promOpen.body()).containsPattern("devsphere_circuit_breaker_state\\{[^}]*integration=\"github\"[^}]*\\}\\s+2\\.0");

        // Trigger 5 additional AI & GitHub calls while OPEN -> fail fast in < 25ms, 0 HTTP requests
        int aiHitsBeforeOpenBurst = AI_STUB_HITS.get();
        int ghHitsBeforeOpenBurst = GITHUB_STUB_HITS.get();
        long aiShortBefore = aiBreaker.snapshot().totalShortCircuited();
        long ghShortBefore = githubBreaker.snapshot().totalShortCircuited();

        CompletionRequest directAiReq = new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                aiBaseUrl,
                "qwen-2.5-coder",
                aiApiKey,
                List.of(new ChatPromptMessage("user", "ping")),
                0.2d
        );
        for (int i = 0; i < 5; i++) {
            long t0 = System.nanoTime();
            assertThatThrownBy(() -> openAiCompatibleClient.chatCompletion(directAiReq))
                    .isInstanceOf(AiException.class)
                    .satisfies(ex -> assertThat(((AiException) ex).getCode()).isEqualTo("AI_UNAVAILABLE"));
            long aiElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0);
            assertThat(aiElapsedMs).isLessThan(25L);

            long t1 = System.nanoTime();
            assertThatThrownBy(() -> gitHubRestClient.listPullRequests(7001L, "devsphere-org", "devsphere-core"))
                    .isInstanceOf(GitHubApiUnavailableException.class);
            long ghElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t1);
            assertThat(ghElapsedMs).isLessThan(25L);
        }

        assertThat(AI_STUB_HITS.get()).isEqualTo(aiHitsBeforeOpenBurst);
        assertThat(GITHUB_STUB_HITS.get()).isEqualTo(ghHitsBeforeOpenBurst);
        assertThat(aiBreaker.snapshot().totalShortCircuited()).isEqualTo(aiShortBefore + 5);
        assertThat(githubBreaker.snapshot().totalShortCircuited()).isEqualTo(ghShortBefore + 5);

        // Core Scrum/Task/ClientPortal/Project endpoints remain 200 OK while AI & GitHub are down
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId, pmToken, null).statusCode())
                .isEqualTo(200);
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items", pmToken, null).statusCode())
                .isEqualTo(200);
        assertThat(sendJson("GET", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/sprints/"
                + DemoSeedDataService.SPRINT_ID + "/progress", pmToken, null).statusCode())
                .isEqualTo(200);
        assertThat(sendJson("GET", "/api/v1/client-portal/workspaces/" + workspaceId + "/projects/" + projectId + "/overview",
                pmToken, null).statusCode())
                .isEqualTo(200);

        // Admin resilience endpoints: ROLE_ADMIN 200 Cache-Control: no-store, non-admin 403
        HttpResponse<String> nonAdminResilience = sendJson("GET", "/api/v1/admin/operations/resilience", devToken, null);
        assertThat(nonAdminResilience.statusCode()).isEqualTo(403);
        HttpResponse<String> nonAdminReset = sendJson("POST", "/api/v1/admin/operations/resilience/ai/reset", devToken, null);
        assertThat(nonAdminReset.statusCode()).isEqualTo(403);

        HttpResponse<String> adminResilience = sendJson("GET", "/api/v1/admin/operations/resilience", adminToken, null);
        assertThat(adminResilience.statusCode()).isEqualTo(200);
        assertThat(adminResilience.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(adminResilience.body()).contains("\"state\":\"OPEN\"");

        // Wait past 1500ms cooldown, flip stubs to 200 OK, make 1 call -> HALF_OPEN -> CLOSED recovery
        Thread.sleep(1650L);
        AI_STUB_STATUS.set(200);
        GITHUB_STUB_STATUS.set(200);

        UUID recoveryJobId = createAiJob(workspaceId, projectId, pmToken, "Recovery probe");
        var aiRecovered = aiExecutionService.executeJob(pmPrincipal, workspaceId, projectId, recoveryJobId);
        assertThat(aiRecovered.status()).isEqualTo("SUCCESS");
        assertThat(aiBreaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);

        List<Map<String, Object>> prs = gitHubRestClient.listPullRequests(7001L, "devsphere-org", "devsphere-core");
        assertThat(prs).hasSize(1);
        assertThat(githubBreaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);

        HttpResponse<String> promClosed = getText("/actuator/prometheus", adminToken);
        assertThat(promClosed.statusCode()).isEqualTo(200);
        assertThat(promClosed.body()).containsPattern("devsphere_circuit_breaker_state\\{[^}]*integration=\"ai\"[^}]*\\}\\s+0\\.0");
        assertThat(promClosed.body()).containsPattern("devsphere_circuit_breaker_state\\{[^}]*integration=\"github\"[^}]*\\}\\s+0\\.0");

        // Verify admin manual reset + CIRCUIT_BREAKER_RESET audit log
        HttpResponse<String> adminReset = sendJson("POST", "/api/v1/admin/operations/resilience/ai/reset", adminToken, null);
        assertThat(adminReset.statusCode()).isEqualTo(200);
        assertThat(adminReset.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(json.readTree(adminReset.body()).get("state").asText()).isEqualTo("CLOSED");

        Integer resetAudits = jdbc.queryForObject("""
                SELECT count(*) FROM audit_logs
                WHERE action = 'CIRCUIT_BREAKER_RESET'
                  AND entity_type = 'resilience_breaker'
                  AND metadata->>'integration' = 'ai'
                """, Integer.class);
        assertThat(resetAudits).isGreaterThanOrEqualTo(1);
    }

    // =========================================================================
    // SCENARIO 2: High-Throughput API Latency (p95 < 500ms) & Zero-Idle-TX
    // =========================================================================

    @Test
    @Order(2)
    @DisplayName("Scenario 2: CACHE_PROJECT_SUMMARY cache hit, 0-idle-TX SCHEDULE_SOLVE dispatch, 0 leaked HikariCP connections, and 100 concurrent reads p95 < 500ms")
    void scenario2HighThroughputLatencyAndZeroIdleTxDispatcher() throws Exception {
        demoSeedDataService.seedDemoData();
        String adminToken = loginToken(DemoSeedDataService.ADMIN_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);
        String pmToken = loginToken(DemoSeedDataService.PM_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);
        String clientToken = loginToken(DemoSeedDataService.CLIENT_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);

        UUID workspaceId = DemoSeedDataService.WORKSPACE_ID;
        UUID projectId = DemoSeedDataService.PROJECT_ID;
        UUID sprintId = DemoSeedDataService.SPRINT_ID;

        // Warm CACHE_PROJECT_SUMMARY and verify cache hit
        String clientOverviewPath = "/api/v1/client-portal/workspaces/" + workspaceId + "/projects/" + projectId + "/overview";
        Cache summaryCache = cacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY);
        assertThat(summaryCache).isNotNull();

        long summaryHitsBefore = regionHits(DevSphereCacheManager.CACHE_PROJECT_SUMMARY);
        assertThat(sendJson("GET", clientOverviewPath, clientToken, null).statusCode()).isEqualTo(200);
        assertThat(sendJson("GET", clientOverviewPath, clientToken, null).statusCode()).isEqualTo(200);
        assertThat(regionHits(DevSphereCacheManager.CACHE_PROJECT_SUMMARY)).isEqualTo(summaryHitsBefore + 1);
        assertThat(summaryCache.get(projectId.toString())).isNotNull();

        // Enqueue async SCHEDULE_SOLVE and verify 0 active DB TX + 0 active HikariCP connections inside solver
        long projectVer = jdbc.queryForObject("SELECT version FROM projects WHERE id = ?", Long.class, projectId);
        HttpResponse<String> draftRes = sendJson(
                "POST", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals", pmToken,
                Map.of(
                        "kind", "MANUAL_REPLAN",
                        "expectedProjectVersion", projectVer,
                        "proposalPayload", Map.of(
                                "schemaVersion", 1,
                                "items", List.of(Map.of(
                                        "tempKey", "M10-PERF-1",
                                        "title", "Zero-Idle-TX Solver Task",
                                        "estimateMinutes", 120,
                                        "requiredSkills", List.of(Map.of("skill", "java", "level", 3))
                                )),
                                "dependencies", List.of()
                        )
                )
        );
        assertThat(draftRes.statusCode()).isEqualTo(201);
        JsonNode draftJson = json.readTree(draftRes.body());
        UUID proposalId = UUID.fromString(draftJson.get("id").asText());
        long proposalVer = draftJson.get("version").asLong();

        HttpResponse<String> solveAsyncRes = sendJson(
                "POST",
                "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals/" + proposalId + "/solve-async",
                pmToken,
                Map.of(
                        "expectedProjectVersion", projectVer,
                        "expectedProposalVersion", proposalVer,
                        "solverLimitSeconds", 10,
                        "horizonStart", LocalDate.of(2026, 12, 1).toString(),
                        "horizonEnd", LocalDate.of(2026, 12, 31).toString()
                )
        );
        assertThat(solveAsyncRes.statusCode()).isEqualTo(202);

        HikariPoolMXBean hikariPool = ((HikariDataSource) dataSource).getHikariPoolMXBean();
        AtomicBoolean txActiveInSolver = new AtomicBoolean(true);
        AtomicInteger activePoolConnInSolver = new AtomicInteger(-1);
        doAnswer(invocation -> {
            txActiveInSolver.set(TransactionSynchronizationManager.isActualTransactionActive());
            activePoolConnInSolver.set(hikariPool != null ? hikariPool.getActiveConnections() : -1);
            return (SolverResult) invocation.callRealMethod();
        }).when(cpSatSolver).solve(any(SolverInputSnapshot.class));

        OutboxDispatcherService.DispatchSummary solveDispatch = dispatcher.dispatchKind(BackgroundJob.JobKind.SCHEDULE_SOLVE, 5);
        assertThat(solveDispatch.succeeded()).isGreaterThanOrEqualTo(1);
        assertThat(solveDispatch.failed()).isZero();
        assertThat(txActiveInSolver.get()).isFalse();
        assertThat(activePoolConnInSolver.get()).isZero();
        assertThat(jdbc.queryForObject("SELECT solver_status FROM plan_proposals WHERE id = ?", String.class, proposalId))
                .isIn("OPTIMAL", "FEASIBLE");
        if (hikariPool != null) {
            assertThat(hikariPool.getActiveConnections()).isZero();
        }

        // Warm all read routes once before latency benchmark
        List<Map.Entry<String, String>> readRoutes = List.of(
                Map.entry("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId, pmToken),
                Map.entry(clientOverviewPath, clientToken),
                Map.entry("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/sprints/" + sprintId + "/progress", pmToken),
                Map.entry("/api/v1/admin/operations/health", adminToken)
        );
        for (var route : readRoutes) {
            assertThat(sendJson("GET", route.getKey(), route.getValue(), null).statusCode()).isEqualTo(200);
        }

        // 100 concurrent authenticated HTTP read requests across a 16-thread pool
        int totalRequests = 100;
        ExecutorService pool = Executors.newFixedThreadPool(16);
        CountDownLatch go = new CountDownLatch(1);
        List<Long> latenciesMs = Collections.synchronizedList(new ArrayList<>(totalRequests));
        List<Future<Integer>> futures = new ArrayList<>(totalRequests);

        try {
            for (int i = 0; i < totalRequests; i++) {
                var target = readRoutes.get(i % readRoutes.size());
                futures.add(pool.submit(() -> {
                    go.await(5, TimeUnit.SECONDS);
                    long startNs = System.nanoTime();
                    HttpResponse<String> res = sendJson("GET", target.getKey(), target.getValue(), null);
                    long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNs);
                    latenciesMs.add(elapsedMs);
                    return res.statusCode();
                }));
            }
            go.countDown();

            for (Future<Integer> future : futures) {
                assertThat(future.get(15, TimeUnit.SECONDS)).isEqualTo(200);
            }
        } finally {
            pool.shutdownNow();
        }

        List<Long> sorted = new ArrayList<>(latenciesMs);
        Collections.sort(sorted);
        long p50 = sorted.get((int) Math.ceil(0.50 * sorted.size()) - 1);
        long p95 = sorted.get((int) Math.ceil(0.95 * sorted.size()) - 1);
        long p99 = sorted.get((int) Math.ceil(0.99 * sorted.size()) - 1);
        System.out.printf("WEEK10_PERF_SUMMARY total=%d p50=%dms p95=%dms p99=%dms%n",
                sorted.size(), p50, p95, p99);

        assertThat(sorted).hasSize(totalRequests);
        assertThat(p95).isLessThan(500L);
        if (hikariPool != null) {
            assertThat(hikariPool.getActiveConnections()).isZero();
        }
    }

    // =========================================================================
    // SCENARIO 3: End-to-End PostgreSQL AES-256 Backup, Tamper & Restore Drill
    // =========================================================================

    @Test
    @Order(3)
    @DisplayName("Scenario 3: AES-256 backup, SHA-256 tamper rejection, live pg_restore --exit-on-error drill & BackupCheckJobHandler telemetry")
    void scenario3PostgresAes256BackupTamperRejectionAndRestoreDrill(@TempDir Path tempDir) throws Exception {
        demoSeedDataService.seedDemoData();
        String adminToken = loginToken(DemoSeedDataService.ADMIN_EMAIL, DemoSeedDataService.DEFAULT_DEMO_PASSPHRASE);

        Path emptyEnvFile = Files.createFile(tempDir.resolve("empty.env"));
        Path backupDir = Files.createDirectory(tempDir.resolve("backups"));

        byte[] encKeyBytes = new byte[32];
        random.nextBytes(encKeyBytes);
        String backupEncKey = HexFormat.of().formatHex(encKeyBytes);

        Map<String, String> drEnv = Map.of(
                "ENV_FILE", emptyEnvFile.toAbsolutePath().toString(),
                "PG_FORCE_DOCKER", "1",
                "PG_CONTAINER", DevsphereApplicationTests.POSTGRES.getContainerId(),
                "DATABASE_NAME", DevsphereApplicationTests.POSTGRES.getDatabaseName(),
                "MIGRATION_USER", DevsphereApplicationTests.POSTGRES.getUsername(),
                "MIGRATION_PASSWORD", DevsphereApplicationTests.POSTGRES.getPassword(),
                "BACKUP_DIR", backupDir.toAbsolutePath().toString(),
                "BACKUP_ENCRYPTION_KEY", backupEncKey
        );

        // 1. Run backup-postgres.sh --local-only
        ProcessOutput backupOut = runScript(drEnv, "infra/backup/backup-postgres.sh", "--local-only");
        assertThat(backupOut.exitCode())
                .as("backup-postgres.sh output:\n%s", backupOut.output())
                .isZero();

        Path dumpEnc = Files.list(backupDir)
                .filter(p -> p.getFileName().toString().endsWith(".dump.enc"))
                .findFirst()
                .orElseThrow();
        Path metaJson = Path.of(dumpEnc.toString().replace(".dump.enc", ".meta.json"));
        assertThat(Files.exists(metaJson)).isTrue();
        assertThat(Files.size(dumpEnc)).isGreaterThan(1024L);

        byte[] headerBytes = Files.readAllBytes(dumpEnc);
        String firstFive = new String(headerBytes, 0, 5, StandardCharsets.US_ASCII);
        assertThat(firstFive).isNotEqualTo("PGDMP");

        String actualSha256 = HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(headerBytes));
        JsonNode metaNode = json.readTree(metaJson.toFile());
        assertThat(metaNode.get("sha256").asText()).isEqualTo(actualSha256);

        // 2. Negative tamper test: copy .dump.enc + .meta.json, flip 1 byte -> checksum mismatch rejection
        Path tamperDir = Files.createDirectory(tempDir.resolve("tamper"));
        Path tamperedDump = tamperDir.resolve(dumpEnc.getFileName());
        Path tamperedMeta = tamperDir.resolve(metaJson.getFileName());
        Files.copy(dumpEnc, tamperedDump);
        Files.copy(metaJson, tamperedMeta);

        byte[] tamperedBytes = Files.readAllBytes(tamperedDump);
        tamperedBytes[16] ^= 0x01;
        Files.write(tamperedDump, tamperedBytes);

        ProcessOutput tamperOut = runScript(drEnv, "infra/backup/restore-verify.sh", "--file", tamperedDump.toString());
        assertThat(tamperOut.exitCode()).isNotZero();
        assertThat(tamperOut.output().toLowerCase()).contains("checksum mismatch");

        // 3. Positive restore drill
        long drillStartMs = System.currentTimeMillis();
        ProcessOutput restoreOut = runScript(drEnv, "infra/backup/restore-verify.sh", "--file", dumpEnc.toString());
        long drillElapsedMs = System.currentTimeMillis() - drillStartMs;
        assertThat(restoreOut.exitCode())
                .as("restore-verify.sh output:\n%s", restoreOut.output())
                .isZero();
        assertThat(restoreOut.output()).contains("RESTORE VERIFICATION DRILL: PASS");
        assertThat(restoreOut.output()).contains("Base tables verified: 55", "Verified public.project_invitations and all three project AI tables",
                "all three repository index tables", "all four System AI tables", "user_avatars/attachment_blobs");
        String sourceSchemaVersion = jdbc.queryForObject("""
                SELECT version FROM flyway_schema_history WHERE success AND version IS NOT NULL
                ORDER BY installed_rank DESC LIMIT 1
                """, String.class);
        assertThat(restoreOut.output()).containsPattern(
                "Latest Flyway migration status: " + Pattern.quote(sourceSchemaVersion) + ":(?:true|t)\\R");

        Matcher rowMatcher = Pattern.compile("Restored entity rows: users=(\\d+) projects=(\\d+) work_items=(\\d+)")
                .matcher(restoreOut.output());
        assertThat(rowMatcher.find()).isTrue();
        assertThat(Integer.parseInt(rowMatcher.group(1))).isGreaterThanOrEqualTo(1);
        assertThat(Integer.parseInt(rowMatcher.group(2))).isGreaterThanOrEqualTo(1);
        assertThat(Integer.parseInt(rowMatcher.group(3))).isGreaterThanOrEqualTo(1);

        Matcher dbMatcher = Pattern.compile("target_db=(devsphere_verify_\\S+)").matcher(restoreOut.output());
        assertThat(dbMatcher.find()).isTrue();
        String verifyDbName = dbMatcher.group(1);
        Integer remainingVerifyDbs = jdbc.queryForObject(
                "SELECT count(*) FROM pg_database WHERE datname = ?", Integer.class, verifyDbName);
        assertThat(remainingVerifyDbs).isZero();
        System.out.printf("WEEK10_DR_DRILL_SUMMARY elapsedMs=%d verifyDb=%s%n", drillElapsedMs, verifyDbName);

        verifyV010Backup(drEnv, tempDir);

        // 4. BackupCheckJobHandler against backupDir + Prometheus metric check
        BackupCheckJobHandler backupCheckHandler = new BackupCheckJobHandler(jdbc, backupDir.toString(), 26L);
        backupCheckHandler.setOperationsMetrics(operationsMetrics);
        JobResult checkResult = backupCheckHandler.handle(new ClaimedJob(
                UUID.randomUUID(), BackgroundJob.JobKind.BACKUP_CHECK, null, null, null, null, Map.of(), 1));
        assertThat(checkResult.details()).containsEntry("outcome", "HEALTHY");
        assertThat(checkResult.details()).containsEntry("backupDirectoryConfigured", true);
        assertThat(((Number) checkResult.details().get("tableCount")).intValue()).isGreaterThanOrEqualTo(36);

        HttpResponse<String> promRes = getText("/actuator/prometheus", adminToken);
        assertThat(promRes.statusCode()).isEqualTo(200);
        Matcher backupMetric = Pattern.compile(
                "devsphere_backup_last_success_timestamp_seconds(?:\\{[^}]*\\})?\\s+([0-9.E+]+)").matcher(promRes.body());
        assertThat(backupMetric.find()).isTrue();
        assertThat(Double.parseDouble(backupMetric.group(1))).isGreaterThan(0.0d);
    }

    private void verifyV010Backup(Map<String, String> drEnv, Path tempDir) throws Exception {
        String database = "backup_v010_" + UUID.randomUUID().toString().replace("-", "");
        String url = DevsphereApplicationTests.POSTGRES.getJdbcUrl().replaceFirst("/[^/?]+(?=\\?|$)", "/" + database);
        Map<String, String> legacyEnv = new HashMap<>(drEnv);
        legacyEnv.put("DATABASE_NAME", database);
        legacyEnv.put("BACKUP_DIR", Files.createDirectory(tempDir.resolve("legacy-backups")).toString());
        jdbc.execute("CREATE DATABASE " + database);
        try {
            Flyway.configure()
                    .dataSource(url, DevsphereApplicationTests.POSTGRES.getUsername(), DevsphereApplicationTests.POSTGRES.getPassword())
                    .target("10").load().migrate();
            ProcessOutput backup = runScript(legacyEnv, "infra/backup/backup-postgres.sh", "--local-only");
            assertThat(backup.exitCode()).as("V010 backup output:\n%s", backup.output()).isZero();
            ProcessOutput restore = runScript(legacyEnv, "infra/backup/restore-verify.sh");
            assertThat(restore.exitCode()).as("V010 restore output:\n%s", restore.output()).isZero();
            assertThat(restore.output()).contains("RESTORE VERIFICATION DRILL: PASS", "Base tables verified: 36")
                    .containsPattern("Latest Flyway migration status: 0?10:(?:true|t)\\R");
        } finally {
            jdbc.execute("DROP DATABASE " + database + " WITH (FORCE)");
        }
    }

    // --- Helpers -----------------------------------------------------------------------------

    private static String randomBase64Key(SecureRandom sr) {
        byte[] bytes = new byte[32];
        sr.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    private static void writeJson(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private String loginToken(String email, String password) {
        SessionService.Attempt attempt = sessionService.login(email, password);
        assertThat(attempt.outcome()).isEqualTo(SessionService.Outcome.SUCCESS);
        return attempt.access().value();
    }

    private void configureWorkspaceAiStubRoute(UUID workspaceId, String pmToken, String aiBaseUrl, String apiKey) throws Exception {
        HttpResponse<String> privacyRes = sendJson(
                "PUT", "/api/v1/workspaces/" + workspaceId + "/ai/config/privacy", pmToken,
                Map.of("privacyPolicy", "SELF_HOST_ONLY")
        );
        assertThat(privacyRes.statusCode()).isEqualTo(200);

        HttpResponse<String> connRes = sendJson(
                "PUT", "/api/v1/workspaces/" + workspaceId + "/ai/config/connections", pmToken,
                Map.of("connections", List.of(Map.of(
                        "id", "m10-chaos-vllm",
                        "provider", "VLLM_SELF_HOST",
                        "baseUrl", aiBaseUrl,
                        "model", "qwen-2.5-coder",
                        "enabled", true,
                        "apiKey", apiKey
                )))
        );
        assertThat(connRes.statusCode()).isEqualTo(200);

        HttpResponse<String> routeRes = sendJson(
                "PUT", "/api/v1/workspaces/" + workspaceId + "/ai/config/routes", pmToken,
                Map.of("routes", Map.of("CHAT_ANSWER", "m10-chaos-vllm"))
        );
        assertThat(routeRes.statusCode()).isEqualTo(200);
    }

    private UUID createAiJob(UUID workspaceId, UUID projectId, String pmToken, String prompt) throws Exception {
        HttpResponse<String> res = sendJson(
                "POST", "/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/ai/jobs", pmToken,
                Map.of("jobType", AiJob.JobType.CHAT_ANSWER.name(), "inputRefs", Map.of("prompt", prompt))
        );
        assertThat(res.statusCode()).isEqualTo(201);
        return UUID.fromString(json.readTree(res.body()).get("id").asText());
    }

    private long regionHits(String cacheName) {
        return cacheManager.stats().caches().stream()
                .filter(c -> cacheName.equals(c.name()))
                .findFirst()
                .map(DevSphereCacheManager.CacheStats::hits)
                .orElse(0L);
    }

    private HttpResponse<String> getText(String path, String token) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("Authorization", "Bearer " + token)
                .header("Accept", "text/plain")
                .GET()
                .build();
        return httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private HttpResponse<String> sendJson(String method, String path, String token, Object body) throws Exception {
        String payload = body == null ? "" : json.writeValueAsString(body);
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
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

    private record ProcessOutput(int exitCode, String output) {}

    private static ProcessOutput runScript(Map<String, String> envOverrides, String... command) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(command);
        pb.redirectErrorStream(true);
        pb.environment().putAll(envOverrides);
        Process process = pb.start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        boolean finished = process.waitFor(60, TimeUnit.SECONDS);
        if (!finished) {
            process.destroyForcibly();
            throw new IllegalStateException("Script timed out: " + String.join(" ", command));
        }
        return new ProcessOutput(process.exitValue(), output);
    }
}
