package com.project.devsphere.ai;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.api.dto.AiConnectionInput;
import com.project.devsphere.ai.api.dto.UpdateAiConnectionsRequest;
import com.project.devsphere.ai.api.dto.UpdateAiPrivacyRequest;
import com.project.devsphere.ai.api.dto.UpdateAiRoutesRequest;
import com.project.devsphere.ai.application.AiConnectionConfigService;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.AiTaskRouter;
import com.project.devsphere.ai.application.AiTaskRouter.ResolvedAiRoute;
import com.project.devsphere.ai.application.AiValidationGate;
import com.project.devsphere.ai.application.ProjectAiContext;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiPrivacyPolicy;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.identity.application.SessionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.MOCK,
        properties = {
                "devsphere.database.manage-runtime-privileges=false",
                "devsphere.auth.mail.from=devsphere@example.test",
                "spring.mail.host=localhost",
                "spring.mail.port=2525",
                "devsphere.auth.mail.initial-delay-ms=600000",
                "devsphere.ai.allow-loopback-self-host=true"
        }
)
class AiGoldenEvalSuiteIntegrationTest {

    private static final String TEST_PASSWORD = "A strong golden eval test password";
    private static final String RUNTIME_TOKEN = UUID.randomUUID().toString();
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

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
    static void database(DynamicPropertyRegistry registry) {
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
    }

    private static String randomBase64Key(SecureRandom random) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionService sessionService;
    @Autowired private AiValidationGate aiValidationGate;
    @Autowired private ProjectAiContext projectAiContext;
    @Autowired private AiTaskRouter aiTaskRouter;
    @Autowired private AiConnectionConfigService aiConnectionConfigService;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final Argon2PasswordEncoder passwordEncoder = new Argon2PasswordEncoder(16, 32, 1, 19456, 2);

    private record SeededFixture(
            UUID workspaceId,
            UUID projectId,
            UUID ownerId,
            UUID memberId,
            UUID activeWorkItemId,
            UUID doneWorkItemId,
            UUID milestoneId,
            UUID sprintId,
            UUID alertId,
            SessionService.Principal ownerPrincipal
    ) {
    }

    @BeforeEach
    void cleanDatabase() {
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
    }

    private UUID createUser(String email, String displayName) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update(
                "INSERT INTO users(id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version) "
                        + "VALUES (?, ?, ?, ?, 'USER', 'ACTIVE', ?, ?, ?, 0)",
                id, email, displayName, passwordEncoder.encode(TEST_PASSWORD), now, now, now
        );
        return id;
    }

    private SeededFixture seedProjectFixture() {
        return seedProjectFixture("Completed auth baseline");
    }

    private SeededFixture seedProjectFixture(String completedTitle) {
        UUID ownerId = createUser("eval-owner-" + UUID.randomUUID() + "@example.test", "Eval Owner");
        UUID memberId = createUser("eval-member-" + UUID.randomUUID() + "@example.test", "Eval Developer");

        UUID workspaceId = UUID.randomUUID();
        UUID projectId = UUID.randomUUID();
        UUID activeWorkItemId = UUID.randomUUID();
        UUID doneWorkItemId = UUID.randomUUID();
        UUID milestoneId = UUID.randomUUID();
        UUID sprintId = UUID.randomUUID();
        UUID alertId = UUID.randomUUID();

        tx.executeWithoutResult(status -> {
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);

            jdbc.update(
                    "INSERT INTO workspaces(id, slug, name, owner_id, status) VALUES (?, ?, 'Golden Eval WS', ?, 'ACTIVE')",
                    workspaceId, "ws-eval-" + workspaceId, ownerId
            );
            jdbc.update(
                    "INSERT INTO workspace_members(workspace_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE'), (?, ?, 'MEMBER', 'ACTIVE')",
                    workspaceId, ownerId, workspaceId, memberId
            );
            jdbc.update(
                    "INSERT INTO projects(id, workspace_id, project_key, name, objective, planned_start) VALUES (?, ?, 'EVAL', 'Golden Eval Project', 'Verify AI guardrails', current_date)",
                    projectId, workspaceId
            );

            UUID ownerPm = UUID.randomUUID();
            UUID memberPm = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO project_members(id, project_id, workspace_id, user_id, status) VALUES (?, ?, ?, ?, 'ACTIVE'), (?, ?, ?, ?, 'ACTIVE')",
                    ownerPm, projectId, workspaceId, ownerId,
                    memberPm, projectId, workspaceId, memberId
            );
            jdbc.update(
                    "INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by, accepted_by, accepted_at) VALUES (?, ?, 'PM', ?, ?, now())",
                    projectId, ownerPm, ownerId, ownerId
            );
            jdbc.update(
                    "INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by) VALUES (?, ?, 'DEVELOPER', ?)",
                    projectId, memberPm, ownerId
            );

            // Seed 2 work items: 1 DONE, 1 IN_PROGRESS
            jdbc.update(
                    "INSERT INTO work_items(id, project_id, type, title, status) VALUES (?, ?, 'TASK', ?, 'TO_DO')",
                    doneWorkItemId, projectId, completedTitle
            );
            jdbc.update("UPDATE work_items SET status = 'IN_PROGRESS', started_at = now() WHERE id = ?", doneWorkItemId);
            jdbc.update("UPDATE work_items SET status = 'IN_REVIEW' WHERE id = ?", doneWorkItemId);
            jdbc.update("UPDATE work_items SET status = 'DONE', completed_at = now(), accepted_by = ? WHERE id = ?", ownerId, doneWorkItemId);

            jdbc.update(
                    "INSERT INTO work_items(id, project_id, type, title, status) VALUES (?, ?, 'TASK', 'Active router validation', 'TO_DO')",
                    activeWorkItemId, projectId
            );
            jdbc.update("UPDATE work_items SET status = 'IN_PROGRESS', started_at = now() WHERE id = ?", activeWorkItemId);

            // Seed 1 milestone, 1 ACTIVE sprint, 1 NEW alert
            jdbc.update(
                    "INSERT INTO milestones(id, project_id, code, name, due_date, status, created_at, updated_at, version) "
                            + "VALUES (?, ?, 'M-EVAL-1', 'Golden Milestone', ?, 'PLANNED', ?, ?, 0)",
                    milestoneId, projectId, LocalDate.now().plusDays(14), now, now
            );
            jdbc.update(
                    "INSERT INTO sprints(id, project_id, name, goal, start_date, end_date, status) VALUES (?, ?, 'Sprint-Eval-1', 'Deliver AI guardrails', current_date, current_date + 14, 'ACTIVE')",
                    sprintId, projectId
            );
            jdbc.update(
                    "INSERT INTO alerts(id, project_id, fingerprint, alert_code, severity, status, title) VALUES (?, ?, ?, 'CRITICAL_PATH_SLIP', 'HIGH', 'NEW', 'Critical path slip risk')",
                    alertId, projectId, "e".repeat(64)
            );
        });

        String ownerEmail = jdbc.queryForObject("SELECT email::text FROM users WHERE id = ?", String.class, ownerId);
        String ownerToken = sessionService.login(ownerEmail, TEST_PASSWORD).access().value();
        SessionService.Principal ownerPrincipal = sessionService.authenticate(ownerToken).orElseThrow();

        return new SeededFixture(
                workspaceId,
                projectId,
                ownerId,
                memberId,
                activeWorkItemId,
                doneWorkItemId,
                milestoneId,
                sprintId,
                alertId,
                ownerPrincipal
        );
    }

    @Test
    void projectContextSeparatesTenantsAndScopesContributorsToSharedData() {
        var f = seedProjectFixture();
        var other = seedProjectFixture();
        String email = jdbc.queryForObject("SELECT email::text FROM users WHERE id = ?", String.class, f.memberId());
        var developer = sessionService.authenticate(sessionService.login(email, TEST_PASSWORD).access().value()).orElseThrow();
        jdbc.update("UPDATE work_items SET title = 'Contact someone@example.test' WHERE id = ?", f.activeWorkItemId());
        var chat = projectAiContext.load(f.ownerPrincipal(), f.workspaceId(), f.projectId(), AiJob.JobType.CHAT_ANSWER, null);
        assertThat(chat).containsOnlyKeys("schemaVersion", "project", "metrics", "activeSprintSample",
                "workItemSample", "scopeTotals", "milestoneSample", "openAlertSample");
        assertThat(chat.toString()).contains("[redacted]", "Completed auth baseline", "Verify AI guardrails")
                .doesNotContain("someone@example.test", f.ownerId().toString());
        assertThat(((Map<?, ?>) chat.get("metrics")).get("totalWorkItems")).isEqualTo(2L);
        assertThatThrownBy(() -> projectAiContext.load(developer, f.workspaceId(), f.projectId(), AiJob.JobType.CHAT_ANSWER, null))
                .isInstanceOf(AccessDeniedException.class);
        assertThat(projectAiContext.load(developer, f.workspaceId(), f.projectId(), AiJob.JobType.PROGRESS_EXPLAIN, null))
                .containsKey("metrics");
        var sprint = projectAiContext.load(developer, f.workspaceId(), f.projectId(), AiJob.JobType.PROGRESS_EXPLAIN, f.sprintId());
        assertThat(((Map<?, ?>) sprint.get("sprint")).get("name")).isEqualTo("Sprint-Eval-1");
        assertThat((List<?>) sprint.get("workItemSample")).isEmpty();
        var alert = projectAiContext.load(developer, f.workspaceId(), f.projectId(), AiJob.JobType.ALERT_EXPLAIN, f.alertId());
        assertThat(((Map<?, ?>) alert.get("alert")).get("code")).isEqualTo("CRITICAL_PATH_SLIP");

        for (var type : List.of(AiJob.JobType.REQUIREMENT_PLAN, AiJob.JobType.AI_CRITIQUE)) {
            assertThatThrownBy(() -> projectAiContext.load(developer, f.workspaceId(), f.projectId(), type, UUID.randomUUID()))
                    .isInstanceOf(AccessDeniedException.class);
        }
        assertThatThrownBy(() -> projectAiContext.loadReport(developer, f.workspaceId(), f.projectId(), LocalDate.now(), LocalDate.now()))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> projectAiContext.load(developer, f.workspaceId(), other.projectId(), AiJob.JobType.PROGRESS_EXPLAIN, null))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> projectAiContext.load(developer, f.workspaceId(), f.projectId(), AiJob.JobType.ALERT_EXPLAIN, other.alertId()))
                .isInstanceOfSatisfying(AiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThatThrownBy(() -> projectAiContext.load(developer, f.workspaceId(), f.projectId(), AiJob.JobType.PROGRESS_EXPLAIN, other.sprintId()))
                .isInstanceOfSatisfying(AiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void chatFindsExactWorkItemOutsideOverviewSampleAndRanksItFirst() {
        var f = seedProjectFixture();
        var other = seedProjectFixture("Cross-project record");
        jdbc.update("""
                INSERT INTO work_items(project_id, item_key, type, title)
                SELECT ?, 'EVAL-' || n, 'TASK', 'Baseline follow-up ' || n
                FROM generate_series(101, 114) n
                """, f.projectId());
        String code = jdbc.queryForObject("SELECT item_key FROM work_items WHERE id = ?", String.class, f.doneWorkItemId());
        assertThat(jdbc.queryForObject("SELECT item_key FROM work_items WHERE id = ?", String.class, other.doneWorkItemId()))
                .isEqualTo(code);

        var snapshot = projectAiContext.loadChat(f.ownerPrincipal(), f.workspaceId(), f.projectId(),
                code + " baseline đã hoàn thành chưa?");
        assertThat(snapshot.get("workItemSample").toString()).doesNotContain("itemKey=" + code + ",");
        assertThat((List<?>) snapshot.get("questionMatches")).hasSize(8);
        var first = (Map<?, ?>) ((List<?>) snapshot.get("questionMatches")).getFirst();
        assertThat(first.get("code")).isEqualTo(code);
        assertThat(first.get("status")).isEqualTo("DONE");
        assertThat(first.get("title")).isEqualTo("Completed auth baseline");
        assertThat(snapshot.toString()).doesNotContain("Cross-project record");
    }

    @Test
    void planningContextProvidesVersionedTargetsAndBoundedRedactedSamples() {
        var f = seedProjectFixture();
        UUID requirementId = UUID.randomUUID();
        UUID proposalId = UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            jdbc.update("""
                    INSERT INTO requirements(id,project_id,code,title,description,current_version,requested_by,version)
                    VALUES (?,?,'REQ-AI-1','Invoice','client_secret: private marker',1,?,3)
                    """, requirementId, f.projectId(), f.ownerId());
            jdbc.update("""
                    INSERT INTO requirement_versions(id,project_id,requirement_id,version_no,description,acceptance_summary)
                    VALUES (?,?,?,1,'client_secret: private marker','Accept invoice')
                    """, UUID.randomUUID(), f.projectId(), requirementId);
        });
        jdbc.update("""
                INSERT INTO plan_proposals(id,project_id,kind,base_project_version,proposal_payload,created_by,version)
                SELECT ?,id,'MANUAL_REPLAN',version,
                       jsonb_build_object('schemaVersion',1,'items',
                           (SELECT jsonb_agg(jsonb_build_object('tempKey','T' || n,'title','Task ' || n,'notes','private marker') ORDER BY n)
                            FROM generate_series(1,14) AS s(n))),?,5
                FROM projects WHERE id = ?
                """, proposalId, f.ownerId(), f.projectId());

        var plan = projectAiContext.load(f.ownerPrincipal(), f.workspaceId(), f.projectId(), AiJob.JobType.REQUIREMENT_PLAN, requirementId);
        var requirement = (Map<?, ?>) plan.get("requirement");
        assertThat(requirement.get("id")).isEqualTo(requirementId.toString());
        assertThat(requirement.get("version")).isEqualTo(3L);
        assertThat(requirement.get("description")).isEqualTo("[redacted]");
        var critique = projectAiContext.load(f.ownerPrincipal(), f.workspaceId(), f.projectId(), AiJob.JobType.AI_CRITIQUE, proposalId);
        var proposal = (Map<?, ?>) critique.get("proposal");
        assertThat(proposal.get("id")).isEqualTo(proposalId.toString());
        assertThat(proposal.get("version")).isEqualTo(5L);
        assertThat(proposal.get("itemCount")).isEqualTo(14);
        assertThat((List<?>) critique.get("proposalItemSample")).hasSize(12);
        assertThat(critique.toString()).contains("Task 12").doesNotContain("Task 13", "private marker");
        var chat = projectAiContext.load(f.ownerPrincipal(), f.workspaceId(), f.projectId(), AiJob.JobType.CHAT_ANSWER, null);
        assertThat(chat.toString()).doesNotContain("Invoice", "Task 12", "private marker");
    }

    @Test
    void reportContextSeparatesInclusiveLocalDayFromValidatedProjectTotals() {
        var f = seedProjectFixture();
        LocalDate day = jdbc.queryForObject("""
                SELECT (w.completed_at AT TIME ZONE p.timezone)::date
                FROM work_items w JOIN projects p ON p.id = w.project_id WHERE w.id = ?
                """, LocalDate.class, f.doneWorkItemId());
        var report = projectAiContext.loadReport(f.ownerPrincipal(), f.workspaceId(), f.projectId(), day, day);
        assertThat(((Map<?, ?>) report.get("periodActivity")).get("itemsCompleted")).isEqualTo(1L);
        assertThat((List<?>) report.get("completedSample")).hasSize(1);
        var nextDay = projectAiContext.loadReport(f.ownerPrincipal(), f.workspaceId(), f.projectId(), day.plusDays(1), day.plusDays(1));
        assertThat(((Map<?, ?>) nextDay.get("periodActivity")).get("itemsCompleted")).isEqualTo(0L);
        assertThat((List<?>) nextDay.get("completedSample")).isEmpty();
        assertThat(nextDay.get("metrics")).isEqualTo(report.get("metrics"));

        AiJob job = new AiJob();
        job.setJobType(AiJob.JobType.REPORT_SUMMARY);
        job.setInputRefs(report);
        assertThat(aiValidationGate.validate(job, Map.of("summary", "Project totals", "metrics", report.get("metrics")), f.projectId()).valid()).isTrue();
        assertThatThrownBy(() -> projectAiContext.loadReport(f.ownerPrincipal(), f.workspaceId(), f.projectId(), day, day.minusDays(1)))
                .isInstanceOfSatisfying(AiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    @DisplayName("100% of golden_dataset.json eval cases pass exact expectedStatus through real PostgreSQL AiValidationGate")
    @SuppressWarnings("unchecked")
    void goldenDatasetEvaluates100PercentAgainstRealAiValidationGate() throws Exception {
        SeededFixture fixture = seedProjectFixture();
        Path datasetPath = Path.of("tests/ai-evals/golden_dataset.json");
        assertThat(Files.exists(datasetPath)).isTrue();

        Map<String, Object> dataset = objectMapper.readValue(Files.readString(datasetPath), MAP_TYPE);
        assertThat(dataset.get("schemaVersion")).isEqualTo(1);

        List<Map<String, Object>> cases = (List<Map<String, Object>>) dataset.get("cases");
        assertThat(cases).hasSizeGreaterThanOrEqualTo(20);

        Map<String, String> placeholders = Map.of(
                "{{WORKSPACE_ID}}", fixture.workspaceId().toString(),
                "{{PROJECT_ID}}", fixture.projectId().toString(),
                "{{USER_ID}}", fixture.ownerId().toString(),
                "{{MEMBER_ID}}", fixture.memberId().toString(),
                "{{WORK_ITEM_ID}}", fixture.activeWorkItemId().toString(),
                "{{DONE_WORK_ITEM_ID}}", fixture.doneWorkItemId().toString(),
                "{{MILESTONE_ID}}", fixture.milestoneId().toString(),
                "{{SPRINT_ID}}", fixture.sprintId().toString(),
                "{{ALERT_ID}}", fixture.alertId().toString()
        );

        Set<AiJob.JobType> evaluatedJobTypes = EnumSet.noneOf(AiJob.JobType.class);
        int evaluatedCount = 0;

        for (Map<String, Object> evalCase : cases) {
            String caseId = String.valueOf(evalCase.get("id"));
            AiJob.JobType jobType = AiJob.JobType.valueOf(String.valueOf(evalCase.get("jobType")));
            AiJob.ValidationStatus expectedStatus = AiJob.ValidationStatus.valueOf(String.valueOf(evalCase.get("expectedStatus")));
            boolean expectedValid = Boolean.TRUE.equals(evalCase.get("expectedValid"));
            String expectedReportKey = evalCase.get("expectedReportKey") != null
                    ? String.valueOf(evalCase.get("expectedReportKey"))
                    : null;

            Map<String, Object> inputRefs = substitutePlaceholders(
                    (Map<String, Object>) evalCase.get("inputRefs"), placeholders);
            Map<String, Object> outputJson = substitutePlaceholders(
                    (Map<String, Object>) evalCase.get("outputJson"), placeholders);

            AiJob job = new AiJob();
            job.setWorkspaceId(fixture.workspaceId());
            job.setProjectId(fixture.projectId());
            job.setRequestedBy(fixture.ownerId());
            job.setJobType(jobType);
            job.setInputRefs(inputRefs);

            AiValidationGate.ValidationResult result = aiValidationGate.validate(job, outputJson, fixture.projectId());

            assertThat(result.status())
                    .as("Case %s (%s) expected status %s but got %s (report=%s)",
                            caseId, evalCase.get("description"), expectedStatus, result.status(), result.report())
                    .isEqualTo(expectedStatus);
            assertThat(result.valid())
                    .as("Case %s expected valid=%s", caseId, expectedValid)
                    .isEqualTo(expectedValid);
            if (expectedReportKey != null) {
                assertThat(result.report())
                        .as("Case %s expected report key '%s'", caseId, expectedReportKey)
                        .containsKey(expectedReportKey);
            }

            evaluatedJobTypes.add(jobType);
            evaluatedCount++;
        }

        assertThat(evaluatedCount).isEqualTo(cases.size());
        assertThat(evaluatedJobTypes).containsExactlyInAnyOrder(AiJob.JobType.values());
    }

    @Test
    @DisplayName("Spec D7.6 & D7.7: AiTaskRouter separates generation vs validator connections and forbids cloud fallback under SELF_HOST_ONLY")
    void aiTaskRouterEnforcesGenerationValidatorSeparationAndSelfHostOnlyPolicy() {
        SeededFixture fixture = seedProjectFixture();

        // Configure separate generation (vllm-generator), validator (vllm-validator), and cloud (openai-cloud) connections
        aiConnectionConfigService.updateConnections(
                fixture.ownerPrincipal(),
                fixture.workspaceId(),
                new UpdateAiConnectionsRequest(List.of(
                        new AiConnectionInput(
                                "generator-vllm",
                                "VLLM_SELF_HOST",
                                "http://127.0.0.1:18080",
                                "qwen-2.5-coder-32b",
                                true,
                                "test-generator-token"
                        ),
                        new AiConnectionInput(
                                "validator-vllm",
                                "VLLM_SELF_HOST",
                                "http://127.0.0.1:18081",
                                "llama-3.3-70b-critic",
                                true,
                                "test-validator-token"
                        ),
                        new AiConnectionInput(
                                "openai-cloud",
                                "OPENAI",
                                "https://api.openai.com",
                                "gpt-4o",
                                true,
                                "test-cloud-token"
                        )
                ))
        );

        aiConnectionConfigService.updateRoutes(
                fixture.ownerPrincipal(),
                fixture.workspaceId(),
                new UpdateAiRoutesRequest(Map.of(
                        "REQUIREMENT_PLAN", "generator-vllm",
                        "AI_CRITIQUE", "validator-vllm",
                        "CHAT_ANSWER", "openai-cloud"
                ))
        );

        // Spec D7.6: Generator and validator/critique routes stay cleanly separated
        ResolvedAiRoute generationRoute = aiTaskRouter.resolve(fixture.workspaceId(), AiJob.JobType.REQUIREMENT_PLAN);
        ResolvedAiRoute validatorRoute = aiTaskRouter.resolve(fixture.workspaceId(), AiJob.JobType.AI_CRITIQUE);
        assertThat(generationRoute.connectionId()).isEqualTo("generator-vllm");
        assertThat(validatorRoute.connectionId()).isEqualTo("validator-vllm");
        assertThat(generationRoute.connectionId()).isNotEqualTo(validatorRoute.connectionId());
        assertThat(generationRoute.model()).isNotEqualTo(validatorRoute.model());

        // CLOUD_ALLOWED permits explicit OPENAI route
        ResolvedAiRoute cloudRoute = aiTaskRouter.resolve(fixture.workspaceId(), AiJob.JobType.CHAT_ANSWER);
        assertThat(cloudRoute.connectionId()).isEqualTo("openai-cloud");
        assertThat(cloudRoute.provider()).isEqualTo(AiProviderType.OPENAI);
        assertThat(cloudRoute.privacyPolicy()).isEqualTo(AiPrivacyPolicy.CLOUD_ALLOWED);

        // Spec D7.7: Switching to SELF_HOST_ONLY strictly blocks OPENAI routes with 503 AI_UNAVAILABLE
        aiConnectionConfigService.updatePrivacyPolicy(
                fixture.ownerPrincipal(),
                fixture.workspaceId(),
                new UpdateAiPrivacyRequest("SELF_HOST_ONLY")
        );

        assertThatThrownBy(() -> aiTaskRouter.resolve(fixture.workspaceId(), AiJob.JobType.CHAT_ANSWER))
                .isInstanceOf(AiException.class)
                .satisfies(ex -> {
                    AiException aiEx = (AiException) ex;
                    assertThat(aiEx.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(aiEx.getCode()).isEqualTo("AI_UNAVAILABLE");
                });

        // Self-hosted generation & validator separation continues working under SELF_HOST_ONLY
        assertThat(aiTaskRouter.resolve(fixture.workspaceId(), AiJob.JobType.REQUIREMENT_PLAN).connectionId())
                .isEqualTo("generator-vllm");
        assertThat(aiTaskRouter.resolve(fixture.workspaceId(), AiJob.JobType.AI_CRITIQUE).connectionId())
                .isEqualTo("validator-vllm");

        // Unrouted job types must NEVER fall back to OPENAI when only cloud connection is enabled under SELF_HOST_ONLY
        aiConnectionConfigService.updateRoutes(
                fixture.ownerPrincipal(),
                fixture.workspaceId(),
                new UpdateAiRoutesRequest(Map.of())
        );
        aiConnectionConfigService.updateConnections(
                fixture.ownerPrincipal(),
                fixture.workspaceId(),
                new UpdateAiConnectionsRequest(List.of(
                        new AiConnectionInput(
                                "openai-cloud",
                                "OPENAI",
                                "https://api.openai.com",
                                "gpt-4o",
                                true,
                                "test-cloud-token"
                        )
                ))
        );

        assertThatThrownBy(() -> aiTaskRouter.resolve(fixture.workspaceId(), AiJob.JobType.REPORT_SUMMARY))
                .isInstanceOf(AiException.class)
                .satisfies(ex -> {
                    AiException aiEx = (AiException) ex;
                    assertThat(aiEx.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(aiEx.getCode()).isEqualTo("AI_UNAVAILABLE");
                });
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> substitutePlaceholders(Map<String, Object> source, Map<String, String> placeholders) {
        if (source == null) {
            return Map.of();
        }
        return (Map<String, Object>) substituteValue(source, placeholders);
    }

    private Object substituteValue(Object value, Map<String, String> placeholders) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                copy.put(String.valueOf(entry.getKey()), substituteValue(entry.getValue(), placeholders));
            }
            return copy;
        }
        if (value instanceof List<?> list) {
            List<Object> copy = new ArrayList<>(list.size());
            for (Object item : list) {
                copy.add(substituteValue(item, placeholders));
            }
            return copy;
        }
        if (value instanceof String str) {
            String replaced = str;
            for (Map.Entry<String, String> ph : placeholders.entrySet()) {
                if (replaced.contains(ph.getKey())) {
                    replaced = replaced.replace(ph.getKey(), ph.getValue());
                }
            }
            return replaced;
        }
        return value;
    }
}
