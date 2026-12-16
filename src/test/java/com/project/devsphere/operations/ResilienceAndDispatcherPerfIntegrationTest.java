package com.project.devsphere.operations;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.project.devsphere.clientportal.api.dto.ClientProjectOverviewResponse;
import com.project.devsphere.clientportal.api.dto.PublishMilestoneRequest;
import com.project.devsphere.clientportal.api.dto.PublishedMilestoneResponse;
import com.project.devsphere.clientportal.api.dto.PublishedReportResponse;
import com.project.devsphere.clientportal.api.dto.ReviewMilestoneRequest;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.notification.application.NotificationService;
import com.project.devsphere.notification.domain.Notification;
import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import com.project.devsphere.operations.infrastructure.redis.EmbeddedResp2RedisServer;
import com.project.devsphere.operations.infrastructure.redis.RedisProperties;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import com.project.devsphere.planning.api.dto.CreatePlanProposalRequest;
import com.project.devsphere.planning.api.dto.SolveProposalRequest;
import com.project.devsphere.planning.application.PlanProposalService;
import com.project.devsphere.planning.domain.PlanProposal;
import com.project.devsphere.project.api.dto.UpdateProjectRequest;
import com.project.devsphere.project.application.ProjectService;
import com.project.devsphere.project.domain.Project;
import com.project.devsphere.reporting.api.dto.CreateReportRequest;
import com.project.devsphere.resource.api.PutResourceCapacityRequest;
import com.project.devsphere.resource.api.SkillLevel;
import com.project.devsphere.resource.api.WeeklySlot;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreaker;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreakerRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.cache.Cache;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import java.math.BigDecimal;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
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
class ResilienceAndDispatcherPerfIntegrationTest {

    private static final String RUNTIME_TOKEN = UUID.randomUUID().toString();
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7")
            .withCommand("postgres", "-c", "max_connections=300")
            .withEnv("DATABASE_USER", "devsphere_app")
            .withEnv("DATABASE_PASSWORD", RUNTIME_TOKEN)
            .withCopyFileToContainer(
                    MountableFile.forHostPath(Path.of("infra/postgres/runtime-role.sql").toAbsolutePath()),
                    "/docker-entrypoint-initdb.d/010-runtime-role.sql"
            );

    static {
        POSTGRES.start();
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
        r.add("spring.datasource.hikari.maximum-pool-size", () -> 5);
        r.add("spring.datasource.hikari.minimum-idle", () -> 1);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        SecureRandom random = new SecureRandom();
        r.add("devsphere.auth.session.signing-key", () -> randomBase64Key(random));
        r.add("devsphere.auth.otp.hmac-key", () -> randomBase64Key(random));
        r.add("devsphere.auth.otp.encryption-key", () -> randomBase64Key(random));
    }

    private static String randomBase64Key(SecureRandom random) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private OutboxDispatcherService dispatcher;
    @Autowired private NotificationService notificationService;
    @Autowired private DevSphereCacheManager cacheManager;
    @Autowired private IntegrationCircuitBreakerRegistry breakerRegistry;
    @Autowired private ProjectService projectService;
    @MockitoSpyBean private PlanProposalService planProposalService;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper().registerModule(new JavaTimeModule());
    private final SecureRandom random = new SecureRandom();

    @BeforeEach
    void cleanState() {
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
        cacheManager.evictAll();
        breakerRegistry.reset(IntegrationCircuitBreakerRegistry.AI);
        breakerRegistry.reset(IntegrationCircuitBreakerRegistry.GITHUB);
        reset(planProposalService, mailSender);
    }

    @Test
    void scheduleSolveAndNotificationEmailDispatchWithoutActiveOuterTransaction() throws Exception {
        UUID pmId = createUser("pm-disp@example.test", "PM", "USER");
        String pmToken = issueAccessToken(pmId);
        UUID devId = createUser("dev-disp@example.test", "Dev", "USER");
        UUID workspaceId = createWorkspace(pmId, "ws-disp-" + UUID.randomUUID());
        addWorkspaceMember(workspaceId, devId, "MEMBER");
        UUID projectId = createProject(workspaceId, "DISP1", "Dispatch Perf", pmId);
        addProjectMemberWithRole(projectId, workspaceId, devId, "DEVELOPER", pmId);

        long pVer0 = getProjectVersion(projectId);
        PutResourceCapacityRequest capReq = new PutResourceCapacityRequest(
                devId,
                LocalDate.of(2026, 12, 1),
                null,
                List.of(new SkillLevel("java", 4)),
                List.of(
                        new WeeklySlot(1, 540, 1020),
                        new WeeklySlot(2, 540, 1020),
                        new WeeklySlot(3, 540, 1020),
                        new WeeklySlot(4, 540, 1020),
                        new WeeklySlot(5, 540, 1020)
                ),
                List.of(),
                480,
                new BigDecimal("100.00"),
                pVer0,
                null
        );
        mvc.perform(put("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/resources")
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(capReq)))
                .andExpect(status().isCreated());

        long pVer1 = getProjectVersion(projectId);
        CreatePlanProposalRequest createReq = new CreatePlanProposalRequest(
                PlanProposal.Kind.MANUAL_REPLAN,
                pVer1,
                null,
                null,
                null,
                Map.of(
                        "schemaVersion", 1,
                        "items", List.of(Map.of(
                                "tempKey", "T1",
                                "title", "Task 1",
                                "estimateMinutes", 60,
                                "requiredSkills", List.of(Map.of("skill", "java", "level", 3))
                        )),
                        "dependencies", List.of()
                ),
                List.of("Assume ready"),
                false,
                null
        );
        MvcResult proposalRes = mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals")
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(createReq)))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode proposalNode = json.readTree(proposalRes.getResponse().getContentAsString());
        UUID proposalId = UUID.fromString(proposalNode.get("id").asText());
        long proposalVersion = proposalNode.get("version").asLong();

        SolveProposalRequest solveReq = new SolveProposalRequest(
                pVer1,
                proposalVersion,
                10,
                LocalDate.of(2026, 12, 1),
                LocalDate.of(2026, 12, 31)
        );
        mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId
                        + "/plan-proposals/" + proposalId + "/solve-async")
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(solveReq)))
                .andExpect(status().isAccepted());

        AtomicBoolean solveTxActive = new AtomicBoolean(true);
        doAnswer(invocation -> {
            solveTxActive.set(TransactionSynchronizationManager.isActualTransactionActive());
            return invocation.callRealMethod();
        }).when(planProposalService).solveProposalForJob(any(), any(), any(), any(), any());

        OutboxDispatcherService.DispatchSummary solveSummary = dispatcher.dispatchKind(BackgroundJob.JobKind.SCHEDULE_SOLVE, 5);
        assertThat(solveSummary.succeeded()).isEqualTo(1);
        assertThat(solveTxActive.get()).isFalse();

        Notification notification = tx.execute(s -> notificationService.createNotification(
                workspaceId, devId, projectId, "ALERT_RAISED", "perf-email-1", "Alert", "Body", "/x",
                Notification.EmailStatus.PENDING));

        AtomicBoolean emailTxActive = new AtomicBoolean(true);
        doAnswer(invocation -> {
            emailTxActive.set(TransactionSynchronizationManager.isActualTransactionActive());
            return null;
        }).when(mailSender).send(any(SimpleMailMessage.class));

        OutboxDispatcherService.DispatchSummary emailSummary = dispatcher.dispatchKind(BackgroundJob.JobKind.NOTIFICATION_EMAIL, 5);
        assertThat(emailSummary.succeeded()).isEqualTo(1);
        assertThat(emailTxActive.get()).isFalse();
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE id = ?", String.class, notification.getId()))
                .isEqualTo("SENT");
    }

    @Test
    void projectSummaryCacheHitsMissesEvictsOnMutationsAndBlocksCrossTenantAccess() throws Exception {
        UUID pmId = createUser("pm-cache@example.test", "PM Cache", "USER");
        String pmToken = issueAccessToken(pmId);
        UUID clientId = createUser("client-cache@example.test", "Client Cache", "USER");
        String clientToken = issueAccessToken(clientId);
        UUID outsiderId = createUser("outsider-cache@example.test", "Outsider", "USER");
        String outsiderToken = issueAccessToken(outsiderId);

        UUID workspaceId = createWorkspace(pmId, "ws-cache-" + UUID.randomUUID());
        addWorkspaceMember(workspaceId, clientId, "MEMBER");
        UUID projectId = createProject(workspaceId, "CACH1", "Cached Project", pmId);
        addProjectMemberWithRole(projectId, workspaceId, clientId, "CLIENT", pmId);

        UUID milestoneId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO milestones (id, project_id, code, name, description, due_date, status, acceptance_status, published_to_client, created_at, updated_at, version)
                VALUES (?, ?, 'M1', 'Alpha', 'Alpha milestone', '2026-12-20', 'READY_FOR_ACCEPTANCE', 'PENDING_REVIEW', false, now(), now(), 0)
                """, milestoneId, projectId);

        Cache summaryCache = cacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY);
        assertThat(summaryCache).isNotNull();

        String overviewUrl = "/api/v1/client-portal/workspaces/" + workspaceId + "/projects/" + projectId + "/overview";
        long missesBefore = regionStats(DevSphereCacheManager.CACHE_PROJECT_SUMMARY).misses();

        // 1st GET -> cache miss, populates cache
        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(clientToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectName").value("Cached Project"))
                .andExpect(jsonPath("$.publishedMilestonesCount").value(0));

        assertThat(regionStats(DevSphereCacheManager.CACHE_PROJECT_SUMMARY).misses()).isEqualTo(missesBefore + 1);
        assertThat(summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class)).isNotNull();

        // Cross-tenant outsider must still get 403 even when cache is warm
        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(outsiderToken)))
                .andExpect(status().isForbidden());

        // 2nd GET -> cache hit
        long hitsBefore = regionStats(DevSphereCacheManager.CACHE_PROJECT_SUMMARY).hits();
        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(clientToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectName").value("Cached Project"));
        assertThat(regionStats(DevSphereCacheManager.CACHE_PROJECT_SUMMARY).hits()).isEqualTo(hitsBefore + 1);

        // Publish milestone -> post-commit eviction
        mvc.perform(patch("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId
                        + "/milestones/" + milestoneId + "/publish")
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(new PublishMilestoneRequest(true))))
                .andExpect(status().isOk());
        assertThat(summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class)).isNull();

        // Warm again -> shows 1 published milestone
        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(clientToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publishedMilestonesCount").value(1));
        assertThat(summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class)).isNotNull();

        // Review milestone -> post-commit eviction
        mvc.perform(post("/api/v1/client-portal/workspaces/" + workspaceId + "/projects/" + projectId
                        + "/milestones/" + milestoneId + "/review")
                        .header(HttpHeaders.AUTHORIZATION, bearer(clientToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(new ReviewMilestoneRequest("ACCEPTED", "Approved"))))
                .andExpect(status().isOk());
        assertThat(summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class)).isNull();

        // Re-warm and verify report approve + publish evict
        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(clientToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.acceptedMilestonesCount").value(1));

        MvcResult reportCreateRes = mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/reports")
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(new CreateReportRequest(
                                "WEEKLY", LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 7),
                                Map.of("summary", "Week 1"), null, null))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID reportId = UUID.fromString(json.readTree(reportCreateRes.getResponse().getContentAsString()).get("id").asText());

        mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId
                        + "/reports/" + reportId + "/approve")
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken)))
                .andExpect(status().isOk());
        assertThat(summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class)).isNull();

        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(clientToken))).andExpect(status().isOk());
        mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId
                        + "/reports/" + reportId + "/publish")
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken)))
                .andExpect(status().isOk());
        assertThat(summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class)).isNull();

        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(clientToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publishedReportsCount").value(1));

        // Project update -> post-commit eviction
        long version = getProjectVersion(projectId);
        UpdateProjectRequest updateReq = new UpdateProjectRequest(
                "Renamed Cached Project", null, null, null, null, null, null, null, version);
        mvc.perform(patch("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId)
                        .header(HttpHeaders.AUTHORIZATION, bearer(pmToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(updateReq)))
                .andExpect(status().isOk());
        assertThat(summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class)).isNull();

        mvc.perform(get(overviewUrl).header(HttpHeaders.AUTHORIZATION, bearer(clientToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectName").value("Renamed Cached Project"));

        // Verify read-only toResponse path skips extra version query and returns persisted version
        TransactionTemplate readOnlyTx = new TransactionTemplate(tx.getTransactionManager());
        readOnlyTx.setReadOnly(true);
        Long expectedVersion = getProjectVersion(projectId);
        UUID pmSessionId = createSession(pmId);
        SessionService.Principal pmPrincipal = new SessionService.Principal(pmId, pmSessionId, "PM Cache", "USER");
        Long responseVersion = readOnlyTx.execute(status -> {
            Project project = projectService.getProject(pmPrincipal, workspaceId, projectId);
            return projectService.toResponse(project).version();
        });
        assertThat(responseVersion).isEqualTo(expectedVersion);
    }

    @Test
    void adminResilienceEndpointsEnforceRbacNoStoreAndAuditReset() throws Exception {
        UUID adminId = createUser("resilience-admin@example.test", "Resilience Admin", "ADMIN");
        String adminToken = issueAccessToken(adminId);
        UUID userId = createUser("resilience-user@example.test", "Regular User", "USER");
        String userToken = issueAccessToken(userId);

        // Anonymous -> 401
        mvc.perform(get("/api/v1/admin/operations/resilience"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/operations/resilience/ai/reset"))
                .andExpect(status().isUnauthorized());

        // Non-admin -> 403
        mvc.perform(get("/api/v1/admin/operations/resilience")
                        .header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/admin/operations/resilience/ai/reset")
                        .header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                .andExpect(status().isForbidden());

        // Trip AI breaker past default threshold (5)
        IntegrationCircuitBreaker aiBreaker = breakerRegistry.get(IntegrationCircuitBreakerRegistry.AI);
        for (int i = 0; i < 5; i++) {
            var permit = aiBreaker.tryAcquire();
            assertThat(permit.isAllowed()).isTrue();
            aiBreaker.recordFailure(permit, 1_000L);
        }
        assertThat(aiBreaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);

        // Admin GET /resilience -> 200, Cache-Control: no-store, shows OPEN state
        mvc.perform(get("/api/v1/admin/operations/resilience")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.breakers[0].name").value("ai"))
                .andExpect(jsonPath("$.breakers[0].state").value("OPEN"))
                .andExpect(jsonPath("$.breakers[0].stateCode").value(2))
                .andExpect(jsonPath("$.breakers[1].name").value("github"))
                .andExpect(jsonPath("$.breakers[1].state").value("CLOSED"));

        // Admin POST /resilience/ai/reset -> 200, Cache-Control: no-store, resets state and records audit event
        mvc.perform(post("/api/v1/admin/operations/resilience/ai/reset")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.name").value("ai"))
                .andExpect(jsonPath("$.state").value("CLOSED"))
                .andExpect(jsonPath("$.stateCode").value(0))
                .andExpect(jsonPath("$.consecutiveFailures").value(0));

        assertThat(aiBreaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);

        Integer auditCount = jdbc.queryForObject("""
                SELECT count(*) FROM audit_logs
                WHERE actor_id = ?
                  AND action = 'CIRCUIT_BREAKER_RESET'
                  AND entity_type = 'resilience_breaker'
                  AND metadata->>'integration' = 'ai'
                """, Integer.class, adminId);
        assertThat(auditCount).isEqualTo(1);

        // Unknown integration -> 404 with no-store
        mvc.perform(post("/api/v1/admin/operations/resilience/unknown/reset")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, org.hamcrest.Matchers.containsString("no-store")));
    }

    @Test
    void clientProjectOverviewRoundTripsThroughRedisBackedProjectSummaryCache() throws Exception {
        String authToken = UUID.randomUUID().toString();
        try (EmbeddedResp2RedisServer redisServer = new EmbeddedResp2RedisServer(authToken)) {
            redisServer.start();
            RedisProperties props = new RedisProperties();
            props.setEnabled(true);
            props.setHost("127.0.0.1");
            props.setPort(redisServer.getPort());
            props.setPassword(authToken);
            try (RedisRespClient redisClient = new RedisRespClient(props)) {
                DevSphereCacheManager redisCacheManager = new DevSphereCacheManager(redisClient, new SimpleMeterRegistry());
                Cache summaryCache = redisCacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY);
                assertThat(summaryCache).isNotNull();

                UUID projectId = UUID.randomUUID();
                UUID milestoneId = UUID.randomUUID();
                UUID reportId = UUID.randomUUID();
                ClientProjectOverviewResponse original = new ClientProjectOverviewResponse(
                        projectId,
                        "Redis Cached Project",
                        "RCP",
                        "Desc",
                        "Obj",
                        "ACTIVE",
                        LocalDate.of(2026, 12, 1),
                        LocalDate.of(2026, 12, 31),
                        1,
                        1,
                        1,
                        List.of(new PublishedMilestoneResponse(
                                milestoneId, projectId, "M1", "Milestone 1", "Desc",
                                LocalDate.of(2026, 12, 15), LocalDate.of(2026, 12, 16),
                                "ACCEPTED", "ACCEPTED", true, UUID.randomUUID(),
                                java.time.Instant.parse("2026-12-09T10:00:00Z"), 2L, null
                        )),
                        List.of(new PublishedReportResponse(
                                reportId, projectId, "WEEKLY",
                                LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 7),
                                "PUBLISHED", java.time.Instant.parse("2026-12-08T08:00:00Z"),
                                Map.of("summary", "Published Report")
                        ))
                );

                summaryCache.put(projectId.toString(), original);
                ClientProjectOverviewResponse loaded = summaryCache.get(projectId.toString(), ClientProjectOverviewResponse.class);
                assertThat(loaded).isEqualTo(original);
            }
        }
    }

    // --- helpers -----------------------------------------------------------------------------

    private DevSphereCacheManager.CacheStats regionStats(String cacheName) {
        return cacheManager.stats().caches().stream()
                .filter(c -> cacheName.equals(c.name()))
                .findFirst()
                .orElseThrow();
    }

    private UUID createUser(String email, String displayName, String systemRole) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version)
                VALUES (?, ?, ?, 'argon2_dummy_hash', ?, 'ACTIVE', ?, ?, ?, 0)
                """, id, email, displayName, systemRole, now, now, now);
        return id;
    }

    private UUID createSession(UUID userId) {
        UUID sessionId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC).minusSeconds(1);
        byte[] refresh = new byte[32];
        random.nextBytes(refresh);
        jdbc.update("""
                INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, sessionId, userId, Base64.getEncoder().encodeToString(refresh), now, now.plusDays(7), UUID.randomUUID(), now);
        return sessionId;
    }

    private String issueAccessToken(UUID userId) {
        UUID sessionId = createSession(userId);
        return sessionTokens.issueAccess(userId, sessionId).value();
    }

    private String bearer(String token) {
        return "Bearer " + token;
    }

    private UUID createWorkspace(UUID ownerId, String slug) {
        return tx.execute(s -> {
            UUID workspaceId = UUID.randomUUID();
            jdbc.update("INSERT INTO workspaces(id, slug, name, owner_id) VALUES (?, ?, ?, ?)",
                    workspaceId, slug, "Workspace", ownerId);
            jdbc.update("INSERT INTO workspace_members(workspace_id, user_id, role) VALUES (?, ?, 'OWNER')",
                    workspaceId, ownerId);
            return workspaceId;
        });
    }

    private void addWorkspaceMember(UUID workspaceId, UUID userId, String role) {
        jdbc.update("INSERT INTO workspace_members(workspace_id, user_id, role) VALUES (?, ?, ?)",
                workspaceId, userId, role);
    }

    private UUID createProject(UUID workspaceId, String key, String name, UUID pmId) {
        return tx.execute(s -> {
            UUID projectId = UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO projects(id, workspace_id, project_key, name, objective, planned_start, committed_deadline)
                    VALUES (?, ?, ?, ?, 'Deliver cleanly', '2026-12-01', '2026-12-31')
                    """, projectId, workspaceId, key, name);
            addProjectMemberWithRole(projectId, workspaceId, pmId, "PM", pmId);
            return projectId;
        });
    }

    private void addProjectMemberWithRole(UUID projectId, UUID workspaceId, UUID userId, String role, UUID grantedBy) {
        UUID memberId = UUID.randomUUID();
        jdbc.update("INSERT INTO project_members(id, project_id, workspace_id, user_id) VALUES (?, ?, ?, ?)",
                memberId, projectId, workspaceId, userId);
        jdbc.update("""
                INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by, accepted_by, accepted_at)
                VALUES (?, ?, ?, ?, ?, now())
                """, projectId, memberId, role, grantedBy, userId);
    }

    private long getProjectVersion(UUID projectId) {
        Long version = jdbc.queryForObject("SELECT version FROM projects WHERE id = ?", Long.class, projectId);
        return version != null ? version : 0L;
    }
}
