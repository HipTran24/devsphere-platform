package com.project.devsphere;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.monitoring.application.CpmAnalyzer;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import com.project.devsphere.operations.infrastructure.cache.PostCommitCacheEvictor;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import com.project.devsphere.operations.infrastructure.redis.EmbeddedResp2RedisServer;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import com.project.devsphere.workitem.api.dto.CreateDependencyRequest;
import com.project.devsphere.workitem.api.dto.CreateWorkItemRequest;
import com.project.devsphere.workitem.api.dto.UpdateWorkItemRequest;
import com.project.devsphere.workitem.api.dto.WorkItemResponse;
import com.project.devsphere.workitem.application.DependencyService;
import com.project.devsphere.workitem.application.WorkItemService;
import com.project.devsphere.workitem.domain.WorkItem;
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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "devsphere.database.manage-runtime-privileges=false",
        "devsphere.auth.mail.from=devsphere@example.test",
        "spring.mail.host=localhost",
        "spring.mail.port=2525",
        "devsphere.auth.mail.initial-delay-ms=600000"
})
@AutoConfigureMockMvc
class RedisRespClientAndCacheIntegrationTest {

    private static final String TEST_AUTH_TOKEN = "local-test-auth-token";
    private static final EmbeddedResp2RedisServer REDIS_SERVER = new EmbeddedResp2RedisServer(TEST_AUTH_TOKEN);

    static {
        try {
            REDIS_SERVER.start();
        } catch (IOException ex) {
            throw new IllegalStateException("Failed to start EmbeddedResp2RedisServer", ex);
        }
    }

    @AfterAll
    static void stopRedis() {
        REDIS_SERVER.stop();
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);
        registry.add("devsphere.redis.enabled", () -> "true");
        registry.add("devsphere.redis.host", () -> "127.0.0.1");
        registry.add("devsphere.redis.port", REDIS_SERVER::getPort);
        registry.add("devsphere.redis.password", () -> TEST_AUTH_TOKEN);
        registry.add("devsphere.redis.connect-timeout-ms", () -> 500);
        registry.add("devsphere.redis.read-timeout-ms", () -> 500);
        registry.add("devsphere.redis.circuit-breaker-cooldown-ms", () -> 500);
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private RedisRespClient redisClient;
    @Autowired private DevSphereCacheManager cacheManager;
    @Autowired private PostCommitCacheEvictor postCommitEvictor;
    @Autowired private CpmAnalyzer cpmAnalyzer;
    @Autowired private WorkItemService workItemService;
    @Autowired private DependencyService dependencyService;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper();
    private final SecureRandom random = new SecureRandom();

    private UUID adminId;
    private String adminToken;
    private String userToken;

    @BeforeEach
    void setUp() throws Exception {
        if (!REDIS_SERVER.isRunning()) {
            REDIS_SERVER.start();
        }
        REDIS_SERVER.clearAll();
        cacheManager.evictAll();
        Thread.sleep(550);
        redisClient.ping();

        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class);
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
        adminId = createUser("redis-admin@example.test", "Redis Admin", "ADMIN");
        adminToken = issueAccessToken(adminId);
        userToken = issueAccessToken(createUser("redis-user@example.test", "Redis User", "USER"));
    }

    private UUID createUser(String email, String displayName, String role) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version)
                VALUES (?, ?, ?, 'argon2_dummy_hash', ?, 'ACTIVE', ?, ?, ?, 0)
                """, id, email, displayName, role, now, now, now);
        return id;
    }

    private String issueAccessToken(UUID userId) {
        return issueSession(userId).token();
    }

    private record IssuedSession(UUID sessionId, String token) {}

    private IssuedSession issueSession(UUID userId) {
        UUID sessionId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC).minusSeconds(1);
        byte[] refresh = new byte[32];
        random.nextBytes(refresh);
        jdbc.update("""
                INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, sessionId, userId, Base64.getEncoder().encodeToString(refresh), now, now.plusDays(7), UUID.randomUUID(), now);
        return new IssuedSession(sessionId, sessionTokens.issueAccess(userId, sessionId).value());
    }

    private record ProjectFixture(UUID workspaceId, UUID projectId, UUID pmId, String pmToken, SessionService.Principal pmPrincipal) {}

    private ProjectFixture createProjectFixture() {
        return tx.execute(status -> {
            UUID pmId = createUser(UUID.randomUUID() + "@example.test", "PM User", "USER");
            IssuedSession session = issueSession(pmId);
            SessionService.Principal principal = new SessionService.Principal(pmId, session.sessionId(), "pm@example.test", "USER");
            UUID workspaceId = UUID.randomUUID();
            UUID projectId = UUID.randomUUID();
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            jdbc.update("INSERT INTO workspaces (id, slug, name, owner_id, status, created_at, updated_at, version) VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, 0)",
                    workspaceId, "ws-" + workspaceId, "WS", pmId, now, now);
            jdbc.update("INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at, created_at, updated_at, version) VALUES (?, ?, 'OWNER', 'ACTIVE', ?, ?, ?, 0)",
                    workspaceId, pmId, now, now, now);
            jdbc.update("INSERT INTO projects (id, workspace_id, project_key, name, objective, status, timezone, planned_start, sprint_length_days, created_at, updated_at, version) VALUES (?, ?, 'RC1', 'Redis Cache Project', 'Objective', 'PLANNING', 'UTC', '2026-12-01', 14, ?, ?, 0)",
                    projectId, workspaceId, now, now);
            UUID memberId = UUID.randomUUID();
            jdbc.update("INSERT INTO project_members (id, project_id, workspace_id, user_id, status, joined_at, created_at, updated_at, version) VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, 0)",
                    memberId, projectId, workspaceId, pmId, now, now, now);
            jdbc.update("INSERT INTO project_member_roles (id, project_id, project_member_id, role, granted_by, granted_at, accepted_by, accepted_at) VALUES (?, ?, ?, 'PM', ?, ?, ?, ?)",
                    UUID.randomUUID(), projectId, memberId, pmId, now, pmId, now);
            return new ProjectFixture(workspaceId, projectId, pmId, session.token(), principal);
        });
    }

    @Test
    void wiredResp2ClientSupportsAuthPingSetPxGetDelAndIncr() throws Exception {
        assertThat(redisClient.ping()).isEqualTo("PONG");
        assertThat(redisClient.set("it:key", "val-1", 150)).isTrue();
        assertThat(redisClient.get("it:key")).isEqualTo("val-1");
        assertThat(redisClient.pttl("it:key")).isBetween(1L, 150L);
        Thread.sleep(200);
        assertThat(redisClient.get("it:key")).isNull();

        assertThat(redisClient.incr("it:seq")).isEqualTo(1L);
        assertThat(redisClient.incr("it:seq")).isEqualTo(2L);
        assertThat(redisClient.del("it:seq")).isEqualTo(1L);
    }

    @Test
    void controlTowerGraphUsesRedisCacheMissHitAndTtlExpiry() throws Exception {
        ProjectFixture f = createProjectFixture();
        workItemService.createWorkItem(f.pmPrincipal(), f.workspaceId(), f.projectId(),
                new CreateWorkItemRequest(WorkItem.Type.TASK, "Alpha", "desc", WorkItem.WorkKind.NON_CODE,
                        null, null, null, null, WorkItem.Priority.MEDIUM, null, 90, null, null, null));

        long missesBefore = cacheManager.stats().totalMisses();
        long hitsBefore = cacheManager.stats().totalHits();

        mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/control-tower/graph", f.workspaceId(), f.projectId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + f.pmToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectMakespanMinutes").value(90));

        assertThat(cacheManager.stats().totalMisses()).isEqualTo(missesBefore + 1);
        assertThat(REDIS_SERVER.getRaw("devsphere:control-tower-cpm:" + f.projectId())).isNotBlank();

        // Second call is served from Redis cache
        mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/control-tower/graph", f.workspaceId(), f.projectId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + f.pmToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectMakespanMinutes").value(90));

        assertThat(cacheManager.stats().totalHits()).isEqualTo(hitsBefore + 1);

        // Shorten Redis TTL and confirm expiry causes miss -> recompute
        assertThat(redisClient.pexpire("control-tower-cpm:" + f.projectId(), 100)).isTrue();
        Thread.sleep(180);

        cpmAnalyzer.analyzeProject(f.projectId());
        assertThat(cacheManager.stats().totalMisses()).isEqualTo(missesBefore + 2);
    }

    @Test
    void workItemAndDependencyMutationsEvictAfterCommitAndRollbackPreservesCache() {
        ProjectFixture f = createProjectFixture();
        WorkItemResponse taskA = workItemService.createWorkItem(f.pmPrincipal(), f.workspaceId(), f.projectId(),
                new CreateWorkItemRequest(WorkItem.Type.TASK, "Task A", "desc", WorkItem.WorkKind.NON_CODE,
                        null, null, null, null, WorkItem.Priority.MEDIUM, null, 60, null, null, null));
        WorkItemResponse taskB = workItemService.createWorkItem(f.pmPrincipal(), f.workspaceId(), f.projectId(),
                new CreateWorkItemRequest(WorkItem.Type.TASK, "Task B", "desc", WorkItem.WorkKind.NON_CODE,
                        null, null, null, null, WorkItem.Priority.MEDIUM, null, 40, null, null, null));

        // Populate cache
        assertThat(cpmAnalyzer.analyzeProject(f.projectId()).projectMakespanMinutes()).isEqualTo(60L);
        String redisKey = "devsphere:control-tower-cpm:" + f.projectId();
        assertThat(REDIS_SERVER.getRaw(redisKey)).isNotBlank();

        // Rollback safety: evictor inside rolled-back tx must NOT evict Redis
        assertThatThrownBy(() -> tx.executeWithoutResult(status -> {
            postCommitEvictor.evictProjectCaches(f.projectId());
            throw new IllegalStateException("forced rollback");
        })).isInstanceOf(IllegalStateException.class);
        assertThat(REDIS_SERVER.getRaw(redisKey)).isNotBlank();
        assertThat(cacheManager.getCache(DevSphereCacheManager.CACHE_CONTROL_TOWER_CPM)
                .get(f.projectId(), CpmAnalyzer.CpmAnalysisResult.class)).isNotNull();

        // Dependency add evicts post-commit -> recomputes makespan = 60 + 40 = 100
        var dep = dependencyService.addDependency(f.pmPrincipal(), f.workspaceId(), f.projectId(),
                new CreateDependencyRequest(taskA.id(), taskB.id(), "FINISH_TO_START", 0));
        assertThat(REDIS_SERVER.getRaw(redisKey)).isNull();
        assertThat(cpmAnalyzer.analyzeProject(f.projectId()).projectMakespanMinutes()).isEqualTo(100L);

        // WorkItem update evicts post-commit -> recomputes makespan = 60 + 120 = 180
        workItemService.updateWorkItem(f.pmPrincipal(), f.workspaceId(), f.projectId(), taskB.id(),
                new UpdateWorkItemRequest(null, null, null, null, 120, 120, null, null, null, null, null, null, taskB.version()));
        assertThat(REDIS_SERVER.getRaw(redisKey)).isNull();
        assertThat(cpmAnalyzer.analyzeProject(f.projectId()).projectMakespanMinutes()).isEqualTo(180L);

        // Dependency removal evicts post-commit -> makespan returns to 120
        dependencyService.removeDependency(f.pmPrincipal(), f.workspaceId(), f.projectId(), dep.id());
        assertThat(REDIS_SERVER.getRaw(redisKey)).isNull();
        assertThat(cpmAnalyzer.analyzeProject(f.projectId()).projectMakespanMinutes()).isEqualTo(120L);
    }

    @Test
    void circuitBreakerFallsBackToInMemoryAndMarksHealthDownWhenRedisStopsMidFlight() throws Exception {
        ProjectFixture f = createProjectFixture();
        workItemService.createWorkItem(f.pmPrincipal(), f.workspaceId(), f.projectId(),
                new CreateWorkItemRequest(WorkItem.Type.TASK, "Resilient Task", "desc", WorkItem.WorkKind.NON_CODE,
                        null, null, null, null, WorkItem.Priority.MEDIUM, null, 75, null, null, null));

        // Warm cache in both Redis and local in-memory fallback
        assertThat(cpmAnalyzer.analyzeProject(f.projectId()).projectMakespanMinutes()).isEqualTo(75L);

        // Stop Redis server mid-flight
        REDIS_SERVER.stop();

        long fallbackBefore = cacheManager.stats().totalFallbackHits();

        // API continues serving seamlessly from local fallback
        mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/control-tower/graph", f.workspaceId(), f.projectId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + f.pmToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectMakespanMinutes").value(75));

        assertThat(redisClient.isCircuitOpen()).isTrue();
        assertThat(cacheManager.stats().totalFallbackHits()).isEqualTo(fallbackBefore + 1);

        // Health reports redis DOWN when enabled & circuit open
        mvc.perform(get("/actuator/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.components.redis.status").value("DOWN"))
                .andExpect(jsonPath("$.components.redis.details.mode").value("redis"))
                .andExpect(jsonPath("$.components.redis.details.circuitState").value("OPEN"));

        mvc.perform(get("/actuator/health/readiness").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.components.redis.status").value("DOWN"));
    }

    @Test
    void adminCacheEndpointsPrometheusAndAuditLogsWorkEndToEnd() throws Exception {
        ProjectFixture f = createProjectFixture();
        workItemService.createWorkItem(f.pmPrincipal(), f.workspaceId(), f.projectId(),
                new CreateWorkItemRequest(WorkItem.Type.TASK, "Cached Task", "desc", WorkItem.WorkKind.NON_CODE,
                        null, null, null, null, WorkItem.Priority.MEDIUM, null, 50, null, null, null));
        cpmAnalyzer.analyzeProject(f.projectId()); // miss
        cpmAnalyzer.analyzeProject(f.projectId()); // hit

        // Access control on /cache/stats and /cache/evict
        mvc.perform(get("/api/v1/admin/operations/cache/stats")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/operations/cache/evict")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/operations/cache/stats").header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/admin/operations/cache/evict").header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken))
                .andExpect(status().isForbidden());

        // Admin reads stats
        mvc.perform(get("/api/v1/admin/operations/cache/stats").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.redisEnabled").value(true))
                .andExpect(jsonPath("$.redisCircuitState").value("CLOSED"))
                .andExpect(jsonPath("$.totalHits").isNumber())
                .andExpect(jsonPath("$.caches.length()").value(3));

        // Invalid cache name returns 400
        mvc.perform(post("/api/v1/admin/operations/cache/evict")
                        .param("cacheName", "not-a-cache")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isBadRequest())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // Evict single entry via JSON body and verify audit log
        mvc.perform(post("/api/v1/admin/operations/cache/evict")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(new EvictPayload("control-tower-cpm", f.projectId().toString()))))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.scope").value("ENTRY"))
                .andExpect(jsonPath("$.evictedCaches[0]").value("control-tower-cpm"));

        assertThat(REDIS_SERVER.getRaw("devsphere:control-tower-cpm:" + f.projectId())).isNull();

        // Evict all caches
        mvc.perform(post("/api/v1/admin/operations/cache/evict")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("ALL"))
                .andExpect(jsonPath("$.evictedCaches.length()").value(3));

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action = 'OPERATIONS_CACHE_EVICTED' AND actor_id = ?",
                Integer.class, adminId)).isEqualTo(2);

        // Actuator health & prometheus metrics
        mvc.perform(get("/actuator/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.components.redis.status").value("UP"))
                .andExpect(jsonPath("$.components.redis.details.mode").value("redis"));

        String scrape = mvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(scrape).contains(
                OperationsMetrics.PROMETHEUS_CACHE_REQUESTS + "{",
                OperationsMetrics.PROMETHEUS_CACHE_EVICTIONS + "{",
                "cache=\"control-tower-cpm\"");
    }

    private record EvictPayload(String cacheName, String key) {}
}
