package com.project.devsphere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import com.project.devsphere.planning.api.dto.CreatePlanProposalRequest;
import com.project.devsphere.planning.api.dto.SolveProposalRequest;
import com.project.devsphere.planning.domain.PlanProposal;
import com.project.devsphere.resource.api.PutResourceCapacityRequest;
import com.project.devsphere.resource.api.ResourceCapacitySnapshot;
import com.project.devsphere.resource.api.SkillLevel;
import com.project.devsphere.resource.api.WeeklySlot;
import com.project.devsphere.solver.application.SchedulingSolver;
import com.project.devsphere.solver.application.SolverConcurrencyGuard;
import com.project.devsphere.solver.domain.SolverInputSnapshot;
import com.project.devsphere.solver.domain.SolverResult;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "devsphere.database.manage-runtime-privileges=false",
        "devsphere.auth.mail.from=devsphere@example.test",
        "spring.mail.host=localhost",
        "spring.mail.port=2525",
        "devsphere.auth.mail.initial-delay-ms=600000",
        "devsphere.solver.max-concurrent-global=2",
        "devsphere.solver.max-concurrent-per-project=1",
        "devsphere.solver.acquire-timeout-ms=250"
})
@AutoConfigureMockMvc
class CpSatScaleAndConcurrencyIntegrationTest {

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private OutboxDispatcherService dispatcher;
    @Autowired private SolverConcurrencyGuard concurrencyGuard;
    @Autowired private MeterRegistry meterRegistry;
    @Autowired @Qualifier("cpSatSchedulingSolver") @MockitoSpyBean private SchedulingSolver cpSatSolver;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper().registerModule(new JavaTimeModule());
    private final SecureRandom random = new SecureRandom();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);
        byte[] sessionKey = new byte[32];
        byte[] hmac = new byte[32];
        byte[] encryption = new byte[32];
        sessionKey[0] = 43;
        hmac[0] = 47;
        encryption[0] = 53;
        registry.add("devsphere.auth.session.signing-key", () -> Base64.getEncoder().encodeToString(sessionKey));
        registry.add("devsphere.auth.otp.hmac-key", () -> Base64.getEncoder().encodeToString(hmac));
        registry.add("devsphere.auth.otp.encryption-key", () -> Base64.getEncoder().encodeToString(encryption));
    }

    @BeforeEach
    void cleanDatabase() {
        reset(cpSatSolver);
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
    }

    @Test
    @DisplayName("200-task / 12-developer / 90-day DAG solves within 15s with zero overlap, precedence, and skill satisfaction")
    void scaleBenchmark200Tasks12Developers90Days() {
        LocalDate horizonStart = LocalDate.of(2026, 12, 1);
        LocalDate horizonEnd = horizonStart.plusDays(90);

        String[][] skillProfiles = {
                {"java", "sql"},
                {"java", "spring"},
                {"react", "typescript"},
                {"react", "css"},
                {"devops", "docker"},
                {"python", "ml"}
        };

        List<ResourceCapacitySnapshot.DeveloperCapacityRecord> developers = new ArrayList<>();
        Map<UUID, Map<String, Integer>> devSkillMap = new HashMap<>();
        List<WeeklySlot> weekdaySlots = standardWeekdaySlots();

        for (int d = 0; d < 12; d++) {
            UUID devId = UUID.randomUUID();
            String[] pair = skillProfiles[d % skillProfiles.length];
            List<SkillLevel> skills = List.of(
                    new SkillLevel(pair[0], 4),
                    new SkillLevel(pair[1], 3)
            );
            Map<String, Integer> skillLookup = new HashMap<>();
            for (SkillLevel sl : skills) {
                skillLookup.put(sl.skill().toLowerCase(Locale.ROOT), sl.level());
            }
            devSkillMap.put(devId, skillLookup);

            developers.add(new ResourceCapacitySnapshot.DeveloperCapacityRecord(
                    devId,
                    true,
                    List.of(new ResourceCapacitySnapshot.CapacityInterval(
                            UUID.randomUUID(),
                            1L,
                            horizonStart,
                            null,
                            480,
                            new BigDecimal("100.00"),
                            480,
                            skills,
                            weekdaySlots,
                            List.of()
                    ))
            ));
        }

        List<SolverInputSnapshot.TaskItem> tasks = new ArrayList<>(200);
        List<SolverInputSnapshot.TaskDependency> dependencies = new ArrayList<>();
        String[] reqSkillNames = {"java", "react", "sql", "spring", "typescript", "devops", "python", "docker", "css", "ml"};

        for (int i = 0; i < 200; i++) {
            UUID taskId = UUID.randomUUID();
            String skill = reqSkillNames[i % reqSkillNames.length];
            int duration = 60 + (i % 6) * 30; // 60..210 minutes
            tasks.add(new SolverInputSnapshot.TaskItem(
                    taskId,
                    "SCALE-" + (i + 1),
                    "Scale Task " + (i + 1),
                    duration,
                    List.of(new SolverInputSnapshot.SkillRequirement(skill, 3)),
                    null,
                    null,
                    false
            ));

            // Realistic multi-chain DAG (20 parallel streams of 10 tasks + cross-stream dependencies)
            if (i >= 20) {
                dependencies.add(new SolverInputSnapshot.TaskDependency(
                        tasks.get(i - 20).taskId(),
                        taskId,
                        (i % 5 == 0) ? 30 : 0
                ));
            }
            if (i >= 40 && i % 7 == 0) {
                dependencies.add(new SolverInputSnapshot.TaskDependency(
                        tasks.get(i - 37).taskId(),
                        taskId,
                        0
                ));
            }
        }

        SolverInputSnapshot snapshot = new SolverInputSnapshot(
                UUID.randomUUID(),
                UUID.randomUUID(),
                1L,
                "UTC",
                horizonStart,
                horizonEnd,
                10,
                4,
                42,
                tasks,
                dependencies,
                developers,
                List.of()
        );

        long started = System.nanoTime();
        SolverResult result = cpSatSolver.solve(snapshot);
        Duration elapsed = Duration.ofNanos(System.nanoTime() - started);

        assertThat(result.status()).isIn(SolverResult.Status.OPTIMAL, SolverResult.Status.FEASIBLE);
        assertThat(elapsed).isLessThan(Duration.ofSeconds(15));
        assertThat(result.assignments()).hasSize(200);

        // Diagnostics must report pruning, warm-start hints, and build/solve timings
        assertThat(result.diagnostics().details())
                .containsKeys("candidatePairsPruned", "warmStartHintedTasks", "modelBuildMs", "solverWallMs");
        assertThat(((Number) result.diagnostics().details().get("candidatePairsPruned")).intValue()).isGreaterThan(0);
        assertThat(((Number) result.diagnostics().details().get("warmStartHintedTasks")).intValue()).isEqualTo(200);

        Map<UUID, SolverResult.TaskAssignment> byTask = result.assignments().stream()
                .collect(Collectors.toMap(SolverResult.TaskAssignment::taskId, a -> a));
        Map<UUID, SolverInputSnapshot.TaskItem> taskMap = tasks.stream()
                .collect(Collectors.toMap(SolverInputSnapshot.TaskItem::taskId, t -> t));

        // 1. Skill satisfaction & full coverage
        for (SolverInputSnapshot.TaskItem task : tasks) {
            SolverResult.TaskAssignment assign = byTask.get(task.taskId());
            assertThat(assign).isNotNull();
            Map<String, Integer> devSkills = devSkillMap.get(assign.developerId());
            assertThat(devSkills).isNotNull();
            for (SolverInputSnapshot.SkillRequirement req : task.requiredSkills()) {
                assertThat(devSkills.getOrDefault(req.skill().toLowerCase(Locale.ROOT), 0))
                        .isGreaterThanOrEqualTo(req.level());
            }
        }

        // 2. Precedence + lag satisfaction
        for (SolverInputSnapshot.TaskDependency dep : dependencies) {
            SolverResult.TaskAssignment pred = byTask.get(dep.predecessorId());
            SolverResult.TaskAssignment succ = byTask.get(dep.successorId());
            assertThat(succ.startAt()).isAfterOrEqualTo(pred.finishAt().plusSeconds((long) dep.lagMinutes() * 60L));
        }

        // 3. Zero interval overlap per developer
        Map<UUID, List<SolverResult.TaskAssignment>> byDev = result.assignments().stream()
                .collect(Collectors.groupingBy(SolverResult.TaskAssignment::developerId));
        for (List<SolverResult.TaskAssignment> devAssigns : byDev.values()) {
            devAssigns.sort(Comparator.comparing(SolverResult.TaskAssignment::startAt));
            for (int i = 1; i < devAssigns.size(); i++) {
                SolverResult.TaskAssignment prev = devAssigns.get(i - 1);
                SolverResult.TaskAssignment curr = devAssigns.get(i);
                assertThat(curr.startAt()).isAfterOrEqualTo(prev.finishAt());
            }
        }
    }

    @Test
    @DisplayName("Concurrent solve guard rejects excess per-project and global requests with 429 RATE_LIMITED and releases permits cleanly")
    void concurrentSolvesReturn429AndReleasePermits() throws Exception {
        ProjectSetup setupA = setupProjectWithDraft("A");
        ProjectSetup setupB = setupProjectWithDraft("B");
        ProjectSetup setupC = setupProjectWithDraft("C");

        // 1. Same-project concurrency rejection (max-concurrent-per-project = 1)
        CountDownLatch projectAEntered = new CountDownLatch(1);
        CountDownLatch releaseProjectA = new CountDownLatch(1);
        doAnswer(invocation -> {
            SolverInputSnapshot snap = invocation.getArgument(0);
            if (setupA.projectId.equals(snap.projectId())) {
                projectAEntered.countDown();
                releaseProjectA.await(5, TimeUnit.SECONDS);
            }
            return invocation.callRealMethod();
        }).when(cpSatSolver).solve(any(SolverInputSnapshot.class));

        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            Future<Integer> firstA = pool.submit(() -> performSolve(setupA));
            assertThat(projectAEntered.await(5, TimeUnit.SECONDS)).isTrue();

            MvcResult secondAResult = mvc.perform(post(solveUrl(setupA))
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + setupA.pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(solveRequest(setupA))))
                    .andExpect(status().isTooManyRequests())
                    .andExpect(jsonPath("$.code").value("RATE_LIMITED"))
                    .andReturn();
            assertThat(secondAResult.getResponse().getContentAsString()).contains("RATE_LIMITED");

            releaseProjectA.countDown();
            assertThat(firstA.get(10, TimeUnit.SECONDS)).isEqualTo(200);
        } finally {
            pool.shutdownNow();
        }

        // 2. Global concurrency rejection (max-concurrent-global = 2) across 3 distinct projects
        ProjectSetup setupA2 = setupProjectWithDraft("A2");
        reset(cpSatSolver);
        CountDownLatch twoGlobalEntered = new CountDownLatch(2);
        CountDownLatch releaseGlobals = new CountDownLatch(1);
        doAnswer(invocation -> {
            SolverInputSnapshot snap = invocation.getArgument(0);
            if (setupA2.projectId.equals(snap.projectId()) || setupB.projectId.equals(snap.projectId())) {
                twoGlobalEntered.countDown();
                releaseGlobals.await(5, TimeUnit.SECONDS);
            }
            return invocation.callRealMethod();
        }).when(cpSatSolver).solve(any(SolverInputSnapshot.class));

        ExecutorService globalPool = Executors.newFixedThreadPool(3);
        try {
            Future<Integer> runA = globalPool.submit(() -> performSolve(setupA2));
            Future<Integer> runB = globalPool.submit(() -> performSolve(setupB));
            assertThat(twoGlobalEntered.await(5, TimeUnit.SECONDS)).isTrue();

            mvc.perform(post(solveUrl(setupC))
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + setupC.pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(solveRequest(setupC))))
                    .andExpect(status().isTooManyRequests())
                    .andExpect(jsonPath("$.code").value("RATE_LIMITED"));

            releaseGlobals.countDown();
            assertThat(runA.get(10, TimeUnit.SECONDS)).isEqualTo(200);
            assertThat(runB.get(10, TimeUnit.SECONDS)).isEqualTo(200);
        } finally {
            globalPool.shutdownNow();
        }

        // 3. Permits and metrics are cleanly released and subsequent solve succeeds
        reset(cpSatSolver);
        assertThat(concurrencyGuard.getActiveRuns()).isZero();
        assertThat(meterRegistry.get(OperationsMetrics.SOLVER_ACTIVE_RUNS).gauge().value()).isZero();
        assertThat(meterRegistry.find(OperationsMetrics.SOLVER_REJECTED).tag("reason", "project_busy").counter().count())
                .isGreaterThanOrEqualTo(1.0);
        assertThat(meterRegistry.find(OperationsMetrics.SOLVER_REJECTED).tag("reason", "global_busy").counter().count())
                .isGreaterThanOrEqualTo(1.0);

        mvc.perform(post(solveUrl(setupC))
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + setupC.pmToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(solveRequest(setupC))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.solverStatus").value("OPTIMAL"));
    }

    @Test
    @DisplayName("Async solve-async endpoint returns 202 and OutboxDispatcherService dispatches SCHEDULE_SOLVE end-to-end")
    void asyncSolveDispatchesEndToEnd() throws Exception {
        ProjectSetup setup = setupProjectWithDraft("ASYNC");

        MvcResult asyncRes = mvc.perform(post("/api/v1/workspaces/" + setup.workspaceId + "/projects/" + setup.projectId
                        + "/plan-proposals/" + setup.proposalId + "/solve-async")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + setup.pmToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(solveRequest(setup))))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.jobId").isNotEmpty())
                .andExpect(jsonPath("$.status").value("QUEUED"))
                .andReturn();

        JsonNode asyncBody = json.readTree(asyncRes.getResponse().getContentAsString());
        UUID jobId = UUID.fromString(asyncBody.get("jobId").asText());

        // Idempotent re-enqueue returns the same jobId
        MvcResult duplicateRes = mvc.perform(post("/api/v1/workspaces/" + setup.workspaceId + "/projects/" + setup.projectId
                        + "/plan-proposals/" + setup.proposalId + "/solve-async")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + setup.pmToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(solveRequest(setup))))
                .andExpect(status().isAccepted())
                .andReturn();
        assertThat(UUID.fromString(json.readTree(duplicateRes.getResponse().getContentAsString()).get("jobId").asText()))
                .isEqualTo(jobId);

        OutboxDispatcherService.DispatchSummary summary = dispatcher.dispatchKind(BackgroundJob.JobKind.SCHEDULE_SOLVE, 10);
        assertThat(summary.claimed()).isEqualTo(1);
        assertThat(summary.succeeded()).isEqualTo(1);
        assertThat(summary.failed()).isZero();

        String jobStatus = jdbc.queryForObject("SELECT status FROM background_jobs WHERE id = ?", String.class, jobId);
        assertThat(jobStatus).isEqualTo("SUCCESS");

        mvc.perform(get("/api/v1/workspaces/" + setup.workspaceId + "/projects/" + setup.projectId
                        + "/plan-proposals/" + setup.proposalId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + setup.pmToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.solverStatus").value("OPTIMAL"))
                .andExpect(jsonPath("$.proposalPayload.items[0].developerId").value(setup.devId.toString()));

        Map<String, Object> dbRow = jdbc.queryForMap(
                "SELECT solver_status, status FROM plan_proposals WHERE id = ?", setup.proposalId);
        assertThat(dbRow.get("solver_status").toString()).isEqualTo("OPTIMAL");
        assertThat(dbRow.get("status").toString()).isEqualTo("DRAFT");
    }

    // --- helpers -----------------------------------------------------------------------------

    private record ProjectSetup(
            UUID workspaceId,
            UUID projectId,
            UUID pmUserId,
            String pmToken,
            UUID devId,
            UUID proposalId,
            long projectVersion,
            long proposalVersion
    ) {}

    private int performSolve(ProjectSetup setup) throws Exception {
        return mvc.perform(post(solveUrl(setup))
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + setup.pmToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(solveRequest(setup))))
                .andReturn().getResponse().getStatus();
    }

    private String solveUrl(ProjectSetup setup) {
        return "/api/v1/workspaces/" + setup.workspaceId + "/projects/" + setup.projectId
                + "/plan-proposals/" + setup.proposalId + "/solve";
    }

    private SolveProposalRequest solveRequest(ProjectSetup setup) {
        return new SolveProposalRequest(
                setup.projectVersion,
                setup.proposalVersion,
                15,
                LocalDate.of(2026, 12, 1),
                LocalDate.of(2026, 12, 31)
        );
    }

    private ProjectSetup setupProjectWithDraft(String key) throws Exception {
        UUID pmId = createUser("pm-" + key + "-" + UUID.randomUUID() + "@example.test", "PM " + key);
        String pmToken = issueAccessToken(pmId);
        UUID devId = createUser("dev-" + key + "-" + UUID.randomUUID() + "@example.test", "Dev " + key);

        UUID workspaceId = createWorkspace(pmId, "ws-" + key.toLowerCase(Locale.ROOT) + "-" + UUID.randomUUID(), "Workspace " + key);
        addWorkspaceMember(workspaceId, devId, "MEMBER");

        UUID projectId = createProject(workspaceId, ("P" + key).replaceAll("[^A-Z0-9]", "").substring(0, Math.min(8, 1 + key.length())), "Project " + key, pmId);
        addProjectMemberWithRole(projectId, workspaceId, devId, "DEVELOPER", pmId);

        long pVer0 = getProjectVersion(projectId);
        PutResourceCapacityRequest capReq = new PutResourceCapacityRequest(
                devId,
                LocalDate.of(2026, 12, 1),
                null,
                List.of(new SkillLevel("java", 4)),
                standardWeekdaySlots(),
                List.of(),
                480,
                new BigDecimal("100.00"),
                pVer0,
                null
        );
        mvc.perform(put("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/resources")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(capReq)))
                .andExpect(status().isCreated());

        long pVer1 = getProjectVersion(projectId);
        Map<String, Object> payload = Map.of(
                "schemaVersion", 1,
                "items", List.of(
                        Map.of(
                                "tempKey", "T1",
                                "title", "Implement API",
                                "estimateMinutes", 120,
                                "requiredSkills", List.of(Map.of("skill", "java", "level", 3))
                        ),
                        Map.of(
                                "tempKey", "T2",
                                "title", "Write Integration Test",
                                "estimateMinutes", 60,
                                "requiredSkills", List.of(Map.of("skill", "java", "level", 3))
                        )
                ),
                "dependencies", List.of(
                        Map.of("predecessorKey", "T1", "successorKey", "T2", "lagMinutes", 0)
                )
        );
        CreatePlanProposalRequest createReq = new CreatePlanProposalRequest(
                PlanProposal.Kind.MANUAL_REPLAN,
                pVer1,
                null,
                null,
                null,
                payload,
                List.of("Baseline assumption"),
                false,
                null
        );
        MvcResult createRes = mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/plan-proposals")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(createReq)))
                .andExpect(status().isCreated())
                .andReturn();

        JsonNode createNode = json.readTree(createRes.getResponse().getContentAsString());
        UUID proposalId = UUID.fromString(createNode.get("id").asText());
        long proposalVersion = createNode.get("version").asLong();
        long projectVersion = getProjectVersion(projectId);

        return new ProjectSetup(workspaceId, projectId, pmId, pmToken, devId, proposalId, projectVersion, proposalVersion);
    }

    private UUID createUser(String email, String displayName) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update(
                "INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version) " +
                        "VALUES (?, ?, ?, 'argon2_dummy_hash', 'USER', 'ACTIVE', ?, ?, ?, 0)",
                id, email, displayName, now, now, now
        );
        return id;
    }

    private String issueAccessToken(UUID userId) {
        UUID sessionId = UUID.randomUUID();
        UUID familyId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        byte[] refreshHashBytes = new byte[32];
        random.nextBytes(refreshHashBytes);
        String refreshHash = Base64.getEncoder().encodeToString(refreshHashBytes);

        jdbc.update(
                "INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at) " +
                        "VALUES (?, ?, ?, ?, ?, ?, ?)",
                sessionId, userId, refreshHash, now, now.plusDays(7), familyId, now
        );
        return sessionTokens.issueAccess(userId, sessionId).value();
    }

    private UUID createWorkspace(UUID ownerId, String slug, String name) {
        return tx.execute(s -> {
            UUID workspaceId = UUID.randomUUID();
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            jdbc.update(
                    "INSERT INTO workspaces (id, slug, name, owner_id, status, created_at, updated_at, version) " +
                            "VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, 0)",
                    workspaceId, slug, name, ownerId, now, now
            );
            jdbc.update(
                    "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at, created_at, updated_at, version) " +
                            "VALUES (?, ?, 'OWNER', 'ACTIVE', ?, ?, ?, 0)",
                    workspaceId, ownerId, now, now, now
            );
            return workspaceId;
        });
    }

    private void addWorkspaceMember(UUID workspaceId, UUID userId, String role) {
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update(
                "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at, created_at, updated_at, version) " +
                        "VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?, 0)",
                workspaceId, userId, role, now, now, now
        );
    }

    private UUID createProject(UUID workspaceId, String projectKey, String name, UUID pmUserId) {
        return tx.execute(s -> {
            UUID projectId = UUID.randomUUID();
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            jdbc.update(
                    "INSERT INTO projects (id, workspace_id, project_key, name, description, objective, status, timezone, planned_start, sprint_length_days, created_at, updated_at, version) " +
                            "VALUES (?, ?, ?, ?, 'Scale Project', 'Scale Objective', 'PLANNING', 'UTC', '2026-12-01', 14, ?, ?, 0)",
                    projectId, workspaceId, projectKey, name, now, now
            );
            UUID memberId = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO project_members (id, project_id, workspace_id, user_id, status, joined_at, created_at, updated_at, version) " +
                            "VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, 0)",
                    memberId, projectId, workspaceId, pmUserId, now, now, now
            );
            jdbc.update(
                    "INSERT INTO project_member_roles (id, project_id, project_member_id, role, granted_by, granted_at, accepted_by, accepted_at) " +
                            "VALUES (?, ?, ?, 'PM', ?, ?, ?, ?)",
                    UUID.randomUUID(), projectId, memberId, pmUserId, now, pmUserId, now
            );
            return projectId;
        });
    }

    private void addProjectMemberWithRole(UUID projectId, UUID workspaceId, UUID userId, String role, UUID grantedBy) {
        tx.executeWithoutResult(status -> {
            UUID memberId = UUID.randomUUID();
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            jdbc.update(
                    "INSERT INTO project_members (id, project_id, workspace_id, user_id, status, joined_at, created_at, updated_at, version) " +
                            "VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, 0)",
                    memberId, projectId, workspaceId, userId, now, now, now
            );
            jdbc.update(
                    "INSERT INTO project_member_roles (id, project_id, project_member_id, role, granted_by, granted_at, accepted_by, accepted_at) " +
                            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    UUID.randomUUID(), projectId, memberId, role, grantedBy, now, userId, now
            );
        });
    }

    private long getProjectVersion(UUID projectId) {
        Long v = jdbc.queryForObject("SELECT version FROM projects WHERE id = ?", Long.class, projectId);
        return v != null ? v : 0L;
    }

    private static List<WeeklySlot> standardWeekdaySlots() {
        return List.of(
                new WeeklySlot(1, 540, 1020),
                new WeeklySlot(2, 540, 1020),
                new WeeklySlot(3, 540, 1020),
                new WeeklySlot(4, 540, 1020),
                new WeeklySlot(5, 540, 1020)
        );
    }
}
