package com.project.devsphere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.application.AiEndpointValidator;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.AiProperties;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient;
import com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException;
import com.project.devsphere.gitintegration.infrastructure.GitHubAppJwtSigner;
import com.project.devsphere.gitintegration.infrastructure.GitHubAppProperties;
import com.project.devsphere.gitintegration.infrastructure.GitHubInstallationTokenService;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient;
import com.project.devsphere.identity.application.DistributedRateLimiter;
import com.project.devsphere.identity.application.LoginAttemptLimiter;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.infrastructure.redis.EmbeddedResp2RedisServer;
import com.project.devsphere.operations.infrastructure.redis.RedisProperties;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import com.project.devsphere.storage.application.StorageException;
import com.project.devsphere.storage.infrastructure.HttpPresignedObjectClient;
import com.project.devsphere.storage.infrastructure.S3StorageProperties;
import com.sun.net.httpserver.HttpServer;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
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
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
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
        "devsphere.security.rate-limit.auth-per-ip-5m=4",
        "devsphere.security.rate-limit.webhook-per-ip-5m=3"
})
@AutoConfigureMockMvc
class MultiTenantSecurityAndBruteForceIntegrationTest {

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
    static void stopRedis() {
        REDIS_SERVER.stop();
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);
        registry.add("devsphere.redis.enabled", () -> "true");
        registry.add("devsphere.redis.host", () -> "127.0.0.1");
        registry.add("devsphere.redis.port", REDIS_SERVER::getPort);
        registry.add("devsphere.redis.password", () -> TEST_REDIS_AUTH);
        registry.add("devsphere.redis.connect-timeout-ms", () -> 500);
        registry.add("devsphere.redis.read-timeout-ms", () -> 500);
        registry.add("devsphere.redis.circuit-breaker-cooldown-ms", () -> 500);
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private RedisRespClient redisClient;
    @Autowired private DistributedRateLimiter distributedRateLimiter;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper();
    private final SecureRandom random = new SecureRandom();

    @BeforeEach
    void setUp() throws Exception {
        if (!REDIS_SERVER.isRunning()) {
            REDIS_SERVER.start();
        }
        REDIS_SERVER.clearAll();
        if (redisClient.isCircuitOpen()) {
            Thread.sleep(550);
        }
        redisClient.ping();

        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class);
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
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
        UUID sessionId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC).minusSeconds(1);
        byte[] refresh = new byte[32];
        random.nextBytes(refresh);
        jdbc.update("""
                INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, sessionId, userId, Base64.getEncoder().encodeToString(refresh), now, now.plusDays(7), UUID.randomUUID(), now);
        return sessionTokens.issueAccess(userId, sessionId).value();
    }

    private UUID createWorkspace(UUID ownerId, String slug, String name) {
        UUID workspaceId = UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO workspaces (id, slug, name, owner_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    workspaceId, slug, name, ownerId);
            jdbc.update("INSERT INTO workspace_members (workspace_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')",
                    workspaceId, ownerId);
        });
        return workspaceId;
    }

    private void addWorkspaceMember(UUID workspaceId, UUID userId, String role) {
        jdbc.update("INSERT INTO workspace_members (workspace_id, user_id, role, status) VALUES (?, ?, ?, 'ACTIVE')",
                workspaceId, userId, role);
    }

    private UUID createProject(UUID workspaceId, String key, String name, UUID pmUserId) {
        UUID projectId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO projects (id, workspace_id, project_key, name, objective, planned_start, status, version)
                VALUES (?, ?, ?, ?, 'Ship securely', ?, 'PLANNING', 0)
                """, projectId, workspaceId, key, name, LocalDate.of(2026, 12, 1));
        addProjectMemberRole(workspaceId, projectId, pmUserId, "PM", pmUserId);
        return projectId;
    }

    private void addProjectMemberRole(UUID workspaceId, UUID projectId, UUID userId, String role, UUID grantedBy) {
        List<UUID> existing = jdbc.query(
                "SELECT id FROM project_members WHERE project_id = ? AND user_id = ?",
                (rs, rowNum) -> UUID.fromString(rs.getString("id")),
                projectId, userId);
        UUID pmId = existing.isEmpty() ? UUID.randomUUID() : existing.get(0);
        if (existing.isEmpty()) {
            jdbc.update("INSERT INTO project_members (id, project_id, workspace_id, user_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    pmId, projectId, workspaceId, userId);
        }
        if ("PM".equals(role)) {
            jdbc.update("""
                    INSERT INTO project_member_roles (project_id, project_member_id, role, granted_by, accepted_by, accepted_at)
                    VALUES (?, ?, ?, ?, ?, now())
                    """, projectId, pmId, role, grantedBy, userId);
        } else {
            jdbc.update("INSERT INTO project_member_roles (project_id, project_member_id, role, granted_by) VALUES (?, ?, ?, ?)",
                    projectId, pmId, role, grantedBy);
        }
    }

    private ProjectResources seedProjectResources(UUID workspaceId, UUID projectId, UUID pmUserId, String projectKey) {
        return tx.execute(status -> {
        UUID workItemId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO work_items (id, project_id, item_key, type, work_kind, title, description, status, priority,
                                        required_skills, progress_evidence, created_at, updated_at, version)
                VALUES (?, ?, ?, 'TASK', 'NON_CODE', ?, 'Secret tenant task', 'TO_DO', 'MEDIUM',
                        '[]'::jsonb, '{"schemaVersion":1}'::jsonb, now(), now(), 0)
                """, workItemId, projectId, projectKey + "-1", projectKey + " Secret Task");

        UUID requirementId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO requirements (id, project_id, code, kind, title, description, status, current_version,
                                          requested_by, created_at, updated_at, version)
                VALUES (?, ?, ?, 'REQUIREMENT', ?, 'Confidential requirement', 'DRAFT', 1, ?, now(), now(), 0)
                """, requirementId, projectId, projectKey + "-REQ-1", projectKey + " Secret Req", pmUserId);
        jdbc.update("""
                INSERT INTO requirement_versions (id, project_id, requirement_id, version_no, description, acceptance_summary, created_at)
                VALUES (?, ?, ?, 1, 'Confidential requirement', 'Summary', now())
                """, UUID.randomUUID(), projectId, requirementId);

        UUID sprintId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO sprints (id, project_id, name, goal, start_date, end_date, status, version, created_at, updated_at)
                VALUES (?, ?, ?, 'Secret Goal', ?, ?, 'PLANNED', 0, now(), now())
                """, sprintId, projectId, projectKey + " Sprint", LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 15));

        UUID milestoneId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO milestones (id, project_id, code, name, description, due_date, status, acceptance_status, published_to_client, version)
                VALUES (?, ?, ?, ?, 'Secret milestone', ?, 'PLANNED', 'NOT_SUBMITTED', false, 0)
                """, milestoneId, projectId, projectKey + "-M1", projectKey + " Milestone", LocalDate.of(2026, 12, 20));

        UUID proposalId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO plan_proposals (id, project_id, kind, base_project_version, status, proposal_payload,
                                            solver_status, solver_details, assumptions, created_by, created_at, updated_at, version)
                VALUES (?, ?, 'MANUAL_REPLAN', 0, 'DRAFT', '{"schemaVersion":1,"items":[]}'::jsonb,
                        'NOT_RUN', '{"schemaVersion":1}'::jsonb, '[]'::jsonb, ?, now(), now(), 0)
                """, proposalId, projectId, pmUserId);

        UUID channelId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO chat_channels (id, workspace_id, project_id, type, name, created_by, created_at, updated_at, version)
                VALUES (?, ?, ?, 'TEAM', ?, ?, now(), now(), 0)
                """, channelId, workspaceId, projectId, projectKey + "-internal", pmUserId);
        jdbc.update("""
                INSERT INTO chat_channel_members (id, workspace_id, project_id, channel_id, user_id, joined_at, muted, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, now(), false, now(), now(), 0)
                """, UUID.randomUUID(), workspaceId, projectId, channelId, pmUserId);
        jdbc.update("""
                INSERT INTO chat_messages (id, workspace_id, project_id, channel_id, sender_id, sender_kind, body, provenance, sent_at, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, 'USER', ?, '{"schemaVersion":1}'::jsonb, now(), now(), now(), 0)
                """, UUID.randomUUID(), workspaceId, projectId, channelId, pmUserId, projectKey + " Confidential Chat");

        UUID attachmentId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO attachments (id, workspace_id, project_id, work_item_id, uploaded_by, kind, storage_key,
                                         filename, content_type, file_size, sha256, visibility, scan_status, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, 'TASK_FILE', ?, 'secret.pdf', 'application/pdf', 1024, ?, 'INTERNAL', 'CLEAN', now(), now(), 0)
                """, attachmentId, workspaceId, projectId, workItemId, pmUserId,
                "workspaces/" + workspaceId + "/projects/" + projectId + "/attachments/" + attachmentId + "/secret.pdf",
                "a".repeat(64));

        UUID reportId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO reports (id, project_id, type, period_start, period_end, status, content, visible_to_client,
                                     generated_by, created_at, updated_at, version)
                VALUES (?, ?, 'WEEKLY', ?, ?, 'DRAFT', '{"schemaVersion":1,"summary":"internal report"}'::jsonb, false, ?, now(), now(), 0)
                """, reportId, projectId, LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 7), pmUserId);

        UUID aiJobId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO ai_jobs (id, workspace_id, project_id, requested_by, job_type, status, model_name, connection_id,
                                     route_snapshot, prompt_version, output_schema_version, input_refs, validation_status,
                                     validation_attempts, started_at, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, 'REQUIREMENT_PLAN', 'QUEUED', 'gemini-3.8-flash-high', 'conn-1',
                        '{"schemaVersion":1}'::jsonb, '1.0.0', '1', '{"schemaVersion":1}'::jsonb, 'PENDING', 0, now(), now(), now(), 0)
                """, aiJobId, workspaceId, projectId, pmUserId);

        UUID alertId = UUID.randomUUID();
        String fp = (projectKey + "0".repeat(64)).toLowerCase().replaceAll("[^0-9a-f]", "a").substring(0, 64);
        jdbc.update("""
                INSERT INTO alerts (id, project_id, work_item_id, fingerprint, alert_code, severity, status, title,
                                    evidence, impact_snapshot, detected_at, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, 'TASK_BLOCKED', 'HIGH', 'NEW', ?, '{"schemaVersion":1}'::jsonb, '{"schemaVersion":1}'::jsonb, now(), now(), now(), 0)
                """, alertId, projectId, workItemId, fp, projectKey + " Secret Alert");

        UUID repoId = UUID.randomUUID();
        long repoNum = Math.abs(random.nextLong() % 900_000L) + 10_000L;
        jdbc.update("""
                INSERT INTO github_repositories (id, workspace_id, project_id, github_installation_id, github_repo_id,
                                                 full_name, default_branch, private, active, created_at, updated_at, version)
                VALUES (?, ?, ?, 9001, ?, ?, 'main', true, true, now(), now(), 0)
                """, repoId, workspaceId, projectId, repoNum, "org/" + projectKey.toLowerCase() + "-secret-repo");

        return new ProjectResources(workItemId, requirementId, sprintId, milestoneId, proposalId,
                channelId, attachmentId, reportId, aiJobId, alertId, repoId);
        });
    }

    private record ProjectResources(
            UUID workItemId,
            UUID requirementId,
            UUID sprintId,
            UUID milestoneId,
            UUID proposalId,
            UUID channelId,
            UUID attachmentId,
            UUID reportId,
            UUID aiJobId,
            UUID alertId,
            UUID repoId
    ) {}

    private static RequestPostProcessor peerIp(String ip) {
        return request -> {
            request.setRemoteAddr(ip);
            return request;
        };
    }

    // =========================================================================
    // 1. Cross-Workspace & Cross-Project IDOR Matrix
    // =========================================================================

    @Nested
    @DisplayName("1. Cross-Workspace & Cross-Project IDOR Matrix")
    class CrossTenantIdorMatrixTests {

        @Test
        @DisplayName("Blocks cross-workspace and same-workspace cross-project ID tampering across all 10 resource families")
        void blocksCrossWorkspaceAndCrossProjectIdorAcrossAllResources() throws Exception {
            UUID ownerA = createUser("owner-a@example.test", "Owner A", "USER");
            UUID pmA1 = createUser("pm-a1@example.test", "PM A1", "USER");
            UUID pmA2 = createUser("pm-a2@example.test", "PM A2", "USER");
            UUID pmB1 = createUser("pm-b1@example.test", "PM B1", "USER");

            UUID wsA = createWorkspace(ownerA, "ws-a-idor", "Workspace A");
            addWorkspaceMember(wsA, pmA1, "MEMBER");
            UUID projA1 = createProject(wsA, "PA1", "Project A1", pmA1);

            UUID wsB = createWorkspace(pmA2, "ws-b-idor", "Workspace B");
            addWorkspaceMember(wsB, pmA1, "MEMBER"); // Member of wsB, but NOT member of projB1
            UUID projA2 = createProject(wsB, "PA2", "Project A2", pmA2);

            UUID wsC = createWorkspace(pmB1, "ws-c-idor", "Workspace C");
            UUID projB1 = createProject(wsC, "PB1", "Project B1", pmB1);

            ProjectResources resA2 = seedProjectResources(wsB, projA2, pmA2, "PA2");
            ProjectResources resB1 = seedProjectResources(wsC, projB1, pmB1, "PB1");

            String pmA1Token = issueAccessToken(pmA1);

            // A) Cross-workspace & cross-project child ID tampering through caller's own (wsA, projA1) URL
            for (ProjectResources target : List.of(resA2, resB1)) {
                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/work-items/{id}", wsA, projA1, target.workItemId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(patch("/api/v1/workspaces/{w}/projects/{p}/work-items/{id}", wsA, projA1, target.workItemId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Tampered\",\"expectedVersion\":0}")).andReturn());
                assertNotFoundOrForbidden(mvc.perform(delete("/api/v1/workspaces/{w}/projects/{p}/work-items/{id}", wsA, projA1, target.workItemId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/requirements/{id}", wsA, projA1, target.requirementId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(patch("/api/v1/workspaces/{w}/projects/{p}/requirements/{id}", wsA, projA1, target.requirementId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Tampered\",\"expectedVersion\":0}")).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/sprints/{id}", wsA, projA1, target.sprintId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/sprints/{id}/start", wsA, projA1, target.sprintId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedVersion\":0}")).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/plan-proposals/{id}", wsA, projA1, target.proposalId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/plan-proposals/{id}/preview", wsA, projA1, target.proposalId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/chat/channels/{c}/messages", wsA, projA1, target.channelId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/chat/channels/{c}/messages", wsA, projA1, target.channelId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Tampered\"}")).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/attachments/{id}/download", wsA, projA1, target.attachmentId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/attachments/{id}/confirm", wsA, projA1, target.attachmentId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/reports/{id}", wsA, projA1, target.reportId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/reports/{id}/approve", wsA, projA1, target.reportId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/ai/jobs/{id}", wsA, projA1, target.aiJobId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/ai/jobs/{id}/complete", wsA, projA1, target.aiJobId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"outputJson\":{\"summary\":\"tamper\"}}")).andReturn());

                assertNotFoundOrForbidden(mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/alerts/{id}", wsA, projA1, target.alertId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(patch("/api/v1/workspaces/{w}/projects/{p}/alerts/{id}/status", wsA, projA1, target.alertId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"ACKNOWLEDGED\",\"expectedVersion\":0}")).andReturn());

                assertNotFoundOrForbidden(mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/github/repositories/{id}/disconnect", wsA, projA1, target.repoId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
                assertNotFoundOrForbidden(mvc.perform(delete("/api/v1/workspaces/{w}/projects/{p}/github/repositories/{id}", wsA, projA1, target.repoId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)).andReturn());
            }

            // B) Cross-workspace & cross-project path tampering directly against (wsC, projB1) and (wsB, projA2)
            for (UUID[] scope : List.of(new UUID[]{wsC, projB1, resB1.workItemId()}, new UUID[]{wsB, projA2, resA2.workItemId()})) {
                mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/work-items/{id}", scope[0], scope[1], scope[2])
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token))
                        .andExpect(status().isForbidden());
            }

            // C) Mismatched workspaceId/projectId pairing (projB1 under wsA!)
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/work-items", wsA, projB1)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token))
                    .andExpect(status().isForbidden());

            // D) Cross-project foreign reference tampering on create
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/work-items", wsA, projA1)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "type", "TASK",
                                    "title", "Injected sprint task",
                                    "sprintId", resA2.sprintId().toString()))))
                    .andExpect(status().isNotFound());

            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/reports", wsA, projA1)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "type", "WEEKLY",
                                    "periodStart", "2026-12-01",
                                    "periodEnd", "2026-12-07",
                                    "milestoneId", resB1.milestoneId().toString()))))
                    .andExpect(status().isNotFound());

            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/chat/channels", wsA, projA1)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmA1Token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "type", "TASK",
                                    "name", "tampered-task-chan",
                                    "workItemId", resB1.workItemId().toString()))))
                    .andExpect(status().isBadRequest());

            // Verify 0 rows mutated in target projects (versions untouched, repos still active, statuses unchanged)
            assertThat(jdbc.queryForObject("SELECT title FROM work_items WHERE id = ?", String.class, resB1.workItemId()))
                    .isEqualTo("PB1 Secret Task");
            assertThat(jdbc.queryForObject("SELECT status FROM sprints WHERE id = ?", String.class, resB1.sprintId()))
                    .isEqualTo("PLANNED");
            assertThat(jdbc.queryForObject("SELECT status FROM reports WHERE id = ?", String.class, resB1.reportId()))
                    .isEqualTo("DRAFT");
            assertThat(jdbc.queryForObject("SELECT status FROM alerts WHERE id = ?", String.class, resB1.alertId()))
                    .isEqualTo("NEW");
            assertThat(jdbc.queryForObject("SELECT active FROM github_repositories WHERE id = ?", Boolean.class, resB1.repoId()))
                    .isTrue();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM work_items WHERE project_id = ?", Integer.class, projA1))
                    .isZero();
        }

        private void assertNotFoundOrForbidden(MvcResult result) throws Exception {
            int status = result.getResponse().getStatus();
            assertThat(status).isIn(403, 404);
            String body = result.getResponse().getContentAsString();
            assertThat(body).doesNotContain("Secret");
            assertThat(body).doesNotContain("Confidential");
        }
    }

    // =========================================================================
    // 2. Role Boundary Matrix
    // =========================================================================

    @Nested
    @DisplayName("2. Role Boundary Matrix (OWNER-without-PM, CLIENT, VIEWER)")
    class RoleBoundaryMatrixTests {

        @Test
        @DisplayName("Enforces OWNER without PM blocked (TC-28), CLIENT blocked from internal/control-tower/diffs (TC-20/TC-36), VIEWER blocked from mutations")
        void enforcesRoleBoundaryMatrix() throws Exception {
            UUID owner = createUser("rb-owner@example.test", "WS Owner", "USER");
            UUID pm = createUser("rb-pm@example.test", "PM", "USER");
            UUID dev = createUser("rb-dev@example.test", "Dev", "USER");
            UUID viewer = createUser("rb-viewer@example.test", "Viewer", "USER");
            UUID client = createUser("rb-client@example.test", "Client", "USER");

            UUID ws = createWorkspace(owner, "ws-rb", "Workspace RB");
            addWorkspaceMember(ws, pm, "MEMBER");
            addWorkspaceMember(ws, dev, "MEMBER");
            addWorkspaceMember(ws, viewer, "MEMBER");
            addWorkspaceMember(ws, client, "MEMBER");

            UUID proj = createProject(ws, "RB1", "Project RB1", pm);
            addProjectMemberRole(ws, proj, dev, "DEVELOPER", pm);
            addProjectMemberRole(ws, proj, viewer, "VIEWER", pm);
            addProjectMemberRole(ws, proj, client, "CLIENT", pm);
            ProjectResources res = seedProjectResources(ws, proj, pm, "RB1");

            String ownerToken = issueAccessToken(owner);
            String clientToken = issueAccessToken(client);
            String viewerToken = issueAccessToken(viewer);

            // 1. Workspace OWNER without PM role is blocked (TC-28)
            mvc.perform(patch("/api/v1/workspaces/{w}/projects/{p}", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"name\":\"Hijacked\",\"expectedVersion\":0}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/work-items", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"type\":\"TASK\",\"title\":\"Owner Bypass\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/sprints", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"name\":\"S2\",\"startDate\":\"2026-12-16\",\"endDate\":\"2026-12-30\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/control-tower/graph", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken))
                    .andExpect(status().isForbidden());

            // 2. CLIENT blocked from internal channels (TC-20), control tower, alerts, plan previews/diffs, code-reviews/CI/GitHub (TC-36), AI jobs, internal reports
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/chat/channels", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"type\":\"TEAM\",\"name\":\"internal-leak\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/chat/channels/{c}/messages", ws, proj, res.channelId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());

            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/control-tower/graph", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/alert-rules", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/alerts", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());

            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/plan-proposals", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/plan-proposals/{id}/preview", ws, proj, res.proposalId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());

            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/code-reviews", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/ci-runs", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/work-items/{id}/quality-gate", ws, proj, res.workItemId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/github/repositories", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/github/activities", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());

            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/ai/jobs", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/reports/{id}", ws, proj, res.reportId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/attachments/{id}/download", ws, proj, res.attachmentId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + clientToken))
                    .andExpect(status().isForbidden());

            // 3. VIEWER allowed internal reads, blocked from ALL mutations
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/work-items", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken))
                    .andExpect(status().isOk());
            mvc.perform(get("/api/v1/workspaces/{w}/projects/{p}/control-tower/graph", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken))
                    .andExpect(status().isOk());

            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/work-items", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"type\":\"TASK\",\"title\":\"Viewer Write\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(patch("/api/v1/workspaces/{w}/projects/{p}/work-items/{id}", ws, proj, res.workItemId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"title\":\"Viewer Edit\",\"expectedVersion\":0}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/requirements", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"title\":\"Viewer Req\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/sprints", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"name\":\"Viewer Sprint\",\"startDate\":\"2026-12-16\",\"endDate\":\"2026-12-30\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/plan-proposals", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"expectedProjectVersion\":0}"))
                    .andExpect(status().isForbidden());
            mvc.perform(patch("/api/v1/workspaces/{w}/projects/{p}/alerts/{id}/status", ws, proj, res.alertId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"status\":\"ACKNOWLEDGED\",\"expectedVersion\":0}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/work-items/{id}/evaluate-progress", ws, proj, res.workItemId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/ci-runs", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"githubRunId\":1,\"headSha\":\"" + "a".repeat(40) + "\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/code-reviews", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"prNumber\":1,\"headSha\":\"" + "a".repeat(40) + "\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/ai/jobs", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"jobType\":\"REQUIREMENT_PLAN\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/workspaces/{w}/projects/{p}/reports", ws, proj)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + viewerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"type\":\"WEEKLY\",\"periodStart\":\"2026-12-01\",\"periodEnd\":\"2026-12-07\"}"))
                    .andExpect(status().isForbidden());
        }
    }

    // =========================================================================
    // 3. Distributed Rate Limiter & Security Headers
    // =========================================================================

    @Nested
    @DisplayName("3. Distributed Rate Limiter over EmbeddedResp2RedisServer & Security Headers")
    class DistributedRateLimiterAndHeadersTests {

        @Test
        @DisplayName("DistributedRateLimiter uses INCR/PEXPIRE with SHA-256 hashed keys and falls back when Redis stops")
        void distributedRateLimiterUsesHashedRedisKeysAndFallsBackOnFailure() {
            String secretEmail = "sensitive-user@example.test";
            String secretIp = "198.51.100.77";

            @SuppressWarnings("unchecked")
            ObjectProvider<DistributedRateLimiter> provider = mock(ObjectProvider.class);
            when(provider.getIfAvailable()).thenReturn(distributedRateLimiter);

            LoginAttemptLimiter instanceA = new LoginAttemptLimiter(provider);
            LoginAttemptLimiter instanceB = new LoginAttemptLimiter(provider);

            for (int i = 0; i < 4; i++) {
                assertThat(instanceA.retryAfter(secretEmail, secretIp)).isZero();
                assertThat(instanceB.retryAfter(secretEmail, secretIp)).isZero();
            }

            // 9th attempt across distributed instances is blocked with positive retryAfter
            Duration wait = instanceB.retryAfter(secretEmail, secretIp);
            assertThat(wait).isGreaterThan(Duration.ZERO);
            assertThat(wait).isLessThanOrEqualTo(Duration.ofMinutes(5));

            // Confirm Redis stored INCR counter + PEXPIRE TTL under SHA-256 key, without raw email/IP
            assertThat(REDIS_SERVER.keyCount()).isGreaterThanOrEqualTo(2);
            assertThat(REDIS_SERVER.getRaw("devsphere:rl:login-acct:" + secretEmail)).isNull();
            assertThat(REDIS_SERVER.getRaw("devsphere:rl:login-peer:" + secretIp)).isNull();

            // Verify fail-open in-memory fallback when Redis goes down
            REDIS_SERVER.stop();
            assertThat(distributedRateLimiter.retryAfter("fallback-bucket", "203.0.113.9", 2, Duration.ofMinutes(5))).isZero();
            assertThat(distributedRateLimiter.retryAfter("fallback-bucket", "203.0.113.9", 2, Duration.ofMinutes(5))).isZero();
            assertThat(distributedRateLimiter.retryAfter("fallback-bucket", "203.0.113.9", 2, Duration.ofMinutes(5)))
                    .isGreaterThan(Duration.ZERO);
        }

        @Test
        @DisplayName("Burst on /api/v1/auth/login returns HTTP 429 + Retry-After + Cache-Control: no-store + security headers, ignoring spoofed X-Forwarded-For")
        void authLoginBurstReturns429AndSecurityHeaders() throws Exception {
            MvcResult csrfRes = mvc.perform(get("/api/v1/auth/csrf"))
                    .andExpect(status().isOk())
                    .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                    .andExpect(header().string("X-Frame-Options", "DENY"))
                    .andExpect(header().string("Referrer-Policy", "no-referrer"))
                    .andExpect(header().string("Permissions-Policy", "geolocation=(), microphone=(), camera=()"))
                    .andReturn();

            Cookie csrfCookie = csrfRes.getResponse().getCookie("__Host-devsphere-csrf");
            JsonNode csrfJson = json.readTree(csrfRes.getResponse().getContentAsString());
            String csrfHeader = csrfJson.get("headerName").asText();
            String csrfToken = csrfJson.get("token").asText();

            String burstIp = "203.0.113.55";
            for (int i = 0; i < 4; i++) {
                // Attempt spoofing X-Forwarded-For with a different IP on each request — must NOT bypass rate limit
                mvc.perform(post("/api/v1/auth/login")
                                .with(peerIp(burstIp))
                                .header("X-Forwarded-For", "198.51.100." + (i + 1))
                                .cookie(csrfCookie)
                                .header(csrfHeader, csrfToken)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"email\":\"burst-" + i + "@example.test\",\"password\":\"non-matching-login-check\"}"))
                        .andExpect(status().isUnauthorized());
            }

            // 5th request from same peer IP exceeds auth-per-ip-5m=4 -> HTTP 429 RATE_LIMITED
            MvcResult limited = mvc.perform(post("/api/v1/auth/login")
                            .with(peerIp(burstIp))
                            .header("X-Forwarded-For", "192.0.2.250")
                            .cookie(csrfCookie)
                            .header(csrfHeader, csrfToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"burst-5@example.test\",\"password\":\"non-matching-login-check\"}"))
                    .andExpect(status().isTooManyRequests())
                    .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                    .andExpect(header().string("X-Frame-Options", "DENY"))
                    .andExpect(header().string("Referrer-Policy", "no-referrer"))
                    .andExpect(header().string("Permissions-Policy", "geolocation=(), microphone=(), camera=()"))
                    .andExpect(jsonPath("$.code").value("RATE_LIMITED"))
                    .andReturn();

            long retryAfter = Long.parseLong(limited.getResponse().getHeader(HttpHeaders.RETRY_AFTER));
            assertThat(retryAfter).isPositive();

            // Webhook burst threshold (webhook-per-ip-5m=3)
            String webhookIp = "203.0.113.66";
            for (int i = 0; i < 3; i++) {
                int code = mvc.perform(post("/api/v1/github/webhook")
                                .with(peerIp(webhookIp))
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{}"))
                        .andReturn().getResponse().getStatus();
                assertThat(code).isNotEqualTo(429);
            }
            mvc.perform(post("/api/v1/github/webhook")
                            .with(peerIp(webhookIp))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{}"))
                    .andExpect(status().isTooManyRequests())
                    .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.code").value("RATE_LIMITED"));
        }
    }

    // =========================================================================
    // 4. SSRF & Redirect Hardening Tests
    // =========================================================================

    @Nested
    @DisplayName("4. SSRF Blocking & Redirect.NEVER Verification")
    class SsrfAndRedirectHardeningTests {

        @Test
        @DisplayName("Blocks CGNAT 100.64.0.1, benchmark 198.18.0.1, IPv6-mapped ::ffff:127.0.0.1, fd00:ec2::254, and metadata.google.internal")
        void blocksAllForbiddenSsrfTargetsAcrossValidators() {
            List<String> forbiddenUrls = List.of(
                    "https://100.64.0.1/v1",
                    "https://198.18.0.1/v1",
                    "https://[::ffff:127.0.0.1]/v1",
                    "http://[::ffff:127.0.0.1]:8000/v1",
                    "https://[::ffff:169.254.169.254]/latest",
                    "https://[fd00:ec2::254]/latest",
                    "https://metadata.google.internal/computeMetadata/v1/",
                    "https://224.0.0.1/v1",
                    "https://0.0.0.0/v1",
                    "https://[::]/v1"
            );

            for (String url : forbiddenUrls) {
                assertThatThrownBy(() -> AiEndpointValidator.validate(url, AiProviderType.OPENAI, true))
                        .as("AiEndpointValidator(OPENAI) should block %s", url)
                        .isInstanceOf(AiException.class);
                assertThatThrownBy(() -> AiEndpointValidator.validate(url, AiProviderType.VLLM_SELF_HOST, true))
                        .as("AiEndpointValidator(VLLM_SELF_HOST) should block %s", url)
                        .isInstanceOf(AiException.class);
                assertThatThrownBy(() -> GitHubRestClient.validateApiBaseUrl(url, true))
                        .as("GitHubRestClient should block %s", url)
                        .isInstanceOf(GitHubApiUnavailableException.class);
                assertThatThrownBy(() -> HttpPresignedObjectClient.validatePresignedUrl(url, true))
                        .as("HttpPresignedObjectClient should block %s", url)
                        .isInstanceOf(StorageException.class);
            }
        }

        @Test
        @DisplayName("All outbound HttpClients enforce Redirect.NEVER and do not follow HTTP 302 redirects")
        void allOutboundHttpClientsEnforceRedirectNever() throws Exception {
            AiProperties aiProps = new AiProperties();
            aiProps.setAllowLoopbackSelfHost(true);
            OpenAiCompatibleClient aiClient = new OpenAiCompatibleClient(aiProps, new AiEndpointValidator(aiProps));
            assertThat(aiClient.redirectPolicy()).isEqualTo(HttpClient.Redirect.NEVER);

            KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
            kpg.initialize(2048);
            KeyPair kp = kpg.generateKeyPair();
            String pem = "-----BEGIN PRIVATE KEY-----\n"
                    + Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(kp.getPrivate().getEncoded())
                    + "\n-----END PRIVATE KEY-----";

            GitHubAppProperties ghProps = new GitHubAppProperties();
            ghProps.setEnabled(true);
            ghProps.setAppId("42");
            ghProps.setPrivateKeyPem(pem);
            ghProps.setAllowLoopbackApi(true);
            GitHubInstallationTokenService tokenService = new GitHubInstallationTokenService(
                    ghProps, new GitHubAppJwtSigner(ghProps, java.time.Clock.systemUTC()), null);
            GitHubRestClient ghClient = new GitHubRestClient(ghProps, tokenService, null);
            assertThat(tokenService.redirectPolicy()).isEqualTo(HttpClient.Redirect.NEVER);
            assertThat(ghClient.redirectPolicy()).isEqualTo(HttpClient.Redirect.NEVER);

            S3StorageProperties s3Props = new S3StorageProperties();
            s3Props.setAllowInsecureEndpoint(true);
            HttpPresignedObjectClient s3Client = new HttpPresignedObjectClient(s3Props);
            assertThat(s3Client.redirectPolicy()).isEqualTo(HttpClient.Redirect.NEVER);

            // Runtime verification: 302 redirect target must NEVER be followed
            HttpServer redirectServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            try {
                java.util.concurrent.atomic.AtomicInteger targetHits = new java.util.concurrent.atomic.AtomicInteger(0);
                redirectServer.createContext("/redirect", exchange -> {
                    exchange.getResponseHeaders().add("Location",
                            "http://127.0.0.1:" + redirectServer.getAddress().getPort() + "/target");
                    exchange.sendResponseHeaders(302, -1);
                    exchange.close();
                });
                redirectServer.createContext("/target", exchange -> {
                    targetHits.incrementAndGet();
                    byte[] ok = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(200, ok.length);
                    try (OutputStream os = exchange.getResponseBody()) {
                        os.write(ok);
                    }
                });
                redirectServer.start();

                String redirectUrl = "http://127.0.0.1:" + redirectServer.getAddress().getPort() + "/redirect";
                assertThatThrownBy(() -> s3Client.verifyObjectExists(redirectUrl))
                        .isInstanceOf(StorageException.class)
                        .hasMessageContaining("302");
                assertThat(targetHits.get()).isZero();
            } finally {
                redirectServer.stop(0);
            }
        }
    }
}
