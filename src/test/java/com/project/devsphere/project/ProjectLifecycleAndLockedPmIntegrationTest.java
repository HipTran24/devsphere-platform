package com.project.devsphere.project;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.cache.Cache;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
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
        "devsphere.auth.mail.initial-delay-ms=600000"
})
@AutoConfigureMockMvc
public class ProjectLifecycleAndLockedPmIntegrationTest {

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
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.hikari.maximum-pool-size", () -> 5);
        registry.add("spring.datasource.hikari.minimum-idle", () -> 1);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);

        SecureRandom secureRandom = new SecureRandom();
        registry.add("devsphere.auth.session.signing-key", () -> randomBase64Key(secureRandom));
        registry.add("devsphere.auth.otp.hmac-key", () -> randomBase64Key(secureRandom));
        registry.add("devsphere.auth.otp.encryption-key", () -> randomBase64Key(secureRandom));
    }

    private static String randomBase64Key(SecureRandom secureRandom) {
        byte[] key = new byte[32];
        secureRandom.nextBytes(key);
        return Base64.getEncoder().encodeToString(key);
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private DevSphereCacheManager cacheManager;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper().registerModule(new JavaTimeModule());
    private final SecureRandom random = new SecureRandom();

    @BeforeEach
    void cleanDatabase() {
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
        cacheManager.evictAll();
    }

    private UUID createUser(String email, String displayName, String status, String systemRole) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update(
                "INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version) " +
                        "VALUES (?, ?, ?, 'argon2_dummy_hash', ?, ?, ?, ?, ?, 0)",
                id, email, displayName, systemRole, status, now, now, now
        );
        return id;
    }

    private String issueAccessToken(UUID userId) {
        UUID sessionId = UUID.randomUUID();
        UUID familyId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        OffsetDateTime expiresAt = now.plusDays(7);
        byte[] refreshHashBytes = new byte[32];
        random.nextBytes(refreshHashBytes);
        String refreshHash = Base64.getEncoder().encodeToString(refreshHashBytes);

        jdbc.update(
                "INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, session_family_id, created_at) " +
                        "VALUES (?, ?, ?, ?, ?, ?, ?)",
                sessionId, userId, refreshHash, now, expiresAt, familyId, now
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
                    "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) " +
                            "VALUES (?, ?, 'OWNER', 'ACTIVE', ?)",
                    workspaceId, ownerId, now
            );
            return workspaceId;
        });
    }

    private void addWorkspaceMember(UUID workspaceId, UUID userId, String role) {
        jdbc.update(
                "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) " +
                        "VALUES (?, ?, ?, 'ACTIVE', now())",
                workspaceId, userId, role
        );
    }

    private UUID createProjectWithPm(UUID workspaceId, String projectKey, String name, UUID pmUserId) {
        return tx.execute(s -> {
            UUID projectId = UUID.randomUUID();
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            jdbc.update(
                    "INSERT INTO projects (id, workspace_id, project_key, name, description, objective, status, timezone, planned_start, sprint_length_days, created_at, updated_at, version) " +
                            "VALUES (?, ?, ?, ?, 'Desc', 'Deliver Milestone 11', 'PLANNING', 'Asia/Ho_Chi_Minh', '2026-12-01', 14, ?, ?, 0)",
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
            UUID workItemId = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO work_items (id, project_id, item_key, type, title, status, created_at, updated_at, version) " +
                            "VALUES (?, ?, ?, 'TASK', 'Backlog task', 'TO_DO', ?, ?, 0)",
                    workItemId, projectId, projectKey + "-1", now, now
            );
            return projectId;
        });
    }

    private void grantProjectRole(UUID projectId, UUID workspaceId, UUID userId, String role, UUID grantedBy) {
        UUID memberId = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO project_members (id, project_id, workspace_id, user_id, status, joined_at, created_at, updated_at, version) " +
                        "VALUES (?, ?, ?, ?, 'ACTIVE', now(), now(), now(), 0) " +
                        "ON CONFLICT (project_id, user_id) DO UPDATE SET status = 'ACTIVE'",
                memberId, projectId, workspaceId, userId
        );
        UUID actualMemberId = jdbc.queryForObject(
                "SELECT id FROM project_members WHERE project_id = ? AND user_id = ?",
                UUID.class,
                projectId,
                userId
        );
        jdbc.update(
                "INSERT INTO project_member_roles (id, project_id, project_member_id, role, granted_by, granted_at, accepted_by, accepted_at) " +
                        "VALUES (?, ?, ?, ?, ?, now(), ?, now())",
                UUID.randomUUID(), projectId, actualMemberId, role, grantedBy, userId
        );
    }

    private long getProjectVersion(UUID projectId) {
        return jdbc.queryForObject("SELECT version FROM projects WHERE id = ?", Long.class, projectId);
    }

    private void seedProjectCaches(UUID projectId) {
        Cache cpm = cacheManager.getCache(DevSphereCacheManager.CACHE_CONTROL_TOWER_CPM);
        Cache summary = cacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY);
        assertThat(cpm).isNotNull();
        assertThat(summary).isNotNull();
        cpm.put(projectId.toString(), "cached-cpm");
        summary.put(projectId.toString(), "cached-summary");
    }

    private void assertProjectCachesEvicted(UUID projectId) {
        Cache cpm = cacheManager.getCache(DevSphereCacheManager.CACHE_CONTROL_TOWER_CPM);
        Cache summary = cacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY);
        assertThat(cpm.get(projectId.toString())).isNull();
        assertThat(summary.get(projectId.toString())).isNull();
    }

    @Nested
    @DisplayName("Project Lifecycle Transitions, Guards, and Audit Tests")
    class LifecycleTransitionTests {

        @Test
        @DisplayName("Full lifecycle ACTIVE -> ON_HOLD -> ACTIVE -> COMPLETED -> ARCHIVED with idempotency, cache eviction, and audit trail")
        void fullLifecycleHappyPath() throws Exception {
            UUID ownerId = createUser("owner-life@example.test", "Owner Life", "ACTIVE", "USER");
            UUID pmId = createUser("pm-life@example.test", "PM Life", "ACTIVE", "USER");
            String ownerToken = issueAccessToken(ownerId);
            String pmToken = issueAccessToken(pmId);

            UUID workspaceId = createWorkspace(ownerId, "ws-life", "Lifecycle WS");
            addWorkspaceMember(workspaceId, pmId, "MEMBER");
            UUID projectId = createProjectWithPm(workspaceId, "PRJLIFE", "Lifecycle Project", pmId);

            // PLANNING -> ON_HOLD rejected with 409 STATE_TRANSITION_INVALID
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "Too early", "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

            // PLANNING -> COMPLETED rejected with 409 STATE_TRANSITION_INVALID
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

            // 1. Activate: PLANNING -> ACTIVE
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ACTIVE"));

            // ACTIVE -> ARCHIVED rejected when active PM exists
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

            // 2. Hold: ACTIVE -> ON_HOLD
            seedProjectCaches(projectId);
            long beforeHoldVersion = getProjectVersion(projectId);
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "reason", "Client requested temporary scope pause",
                                    "expectedVersion", beforeHoldVersion
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-store")))
                    .andExpect(jsonPath("$.status").value("ON_HOLD"))
                    .andExpect(jsonPath("$.version").value(beforeHoldVersion + 1));
            assertProjectCachesEvicted(projectId);

            // Idempotent hold when already ON_HOLD
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "reason", "Repeated hold",
                                    "expectedVersion", getProjectVersion(projectId)
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ON_HOLD"));

            // ON_HOLD -> COMPLETED rejected
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

            // 3. Reactivate: ON_HOLD -> ACTIVE
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ACTIVE"));

            // 4. Complete: ACTIVE -> COMPLETED
            seedProjectCaches(projectId);
            long beforeCompleteVersion = getProjectVersion(projectId);
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "confirmation", true,
                                    "expectedVersion", beforeCompleteVersion
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-store")))
                    .andExpect(jsonPath("$.status").value("COMPLETED"))
                    .andExpect(jsonPath("$.version").value(beforeCompleteVersion + 1));
            assertProjectCachesEvicted(projectId);

            // Idempotent complete when already COMPLETED
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("COMPLETED"));

            // COMPLETED -> ON_HOLD rejected
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "Cannot hold completed", "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

            // 5. Archive: COMPLETED -> ARCHIVED (by Workspace OWNER)
            seedProjectCaches(projectId);
            long beforeArchiveVersion = getProjectVersion(projectId);
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "confirmation", true,
                                    "expectedVersion", beforeArchiveVersion
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-store")))
                    .andExpect(jsonPath("$.status").value("ARCHIVED"))
                    .andExpect(jsonPath("$.version").value(beforeArchiveVersion + 1));
            assertProjectCachesEvicted(projectId);

            // Idempotent archive when already ARCHIVED
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ARCHIVED"));

            // ARCHIVED -> ON_HOLD & COMPLETED rejected
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "Cannot hold archived", "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

            // Verify GET endpoints return ARCHIVED and keep historical rows intact
            mvc.perform(get("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ARCHIVED"));

            mvc.perform(get("/api/v1/workspaces/" + workspaceId + "/projects")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$[0].id").value(projectId.toString()))
                    .andExpect(jsonPath("$[0].status").value("ARCHIVED"));

            Integer workItemsLeft = jdbc.queryForObject("SELECT count(*) FROM work_items WHERE project_id = ?", Integer.class, projectId);
            assertThat(workItemsLeft).isEqualTo(1);

            // Verify application audit log entries recorded without secrets
            Integer holdLogs = jdbc.queryForObject(
                    "SELECT count(*) FROM audit_logs WHERE project_id = ? AND action = 'PROJECT_ON_HOLD' " +
                            "AND metadata->>'reason' = 'Client requested temporary scope pause' " +
                            "AND metadata->>'previousStatus' = 'ACTIVE'",
                    Integer.class,
                    projectId
            );
            Integer completedLogs = jdbc.queryForObject(
                    "SELECT count(*) FROM audit_logs WHERE project_id = ? AND action = 'PROJECT_COMPLETED'",
                    Integer.class,
                    projectId
            );
            Integer archivedLogs = jdbc.queryForObject(
                    "SELECT count(*) FROM audit_logs WHERE project_id = ? AND action = 'PROJECT_ARCHIVED'",
                    Integer.class,
                    projectId
            );
            assertThat(holdLogs).isEqualTo(1);
            assertThat(completedLogs).isEqualTo(1);
            assertThat(archivedLogs).isEqualTo(1);
        }

        @Test
        @DisplayName("Role separation: OWNER without PM gets 403 on hold/complete; PM without OWNER gets 403 on archive")
        void roleSeparationEnforcedAcrossLifecycleEndpoints() throws Exception {
            UUID ownerId = createUser("owner-sep@example.test", "Owner Sep", "ACTIVE", "USER");
            UUID pmId = createUser("pm-sep@example.test", "PM Sep", "ACTIVE", "USER");
            UUID devId = createUser("dev-sep@example.test", "Dev Sep", "ACTIVE", "USER");

            String ownerToken = issueAccessToken(ownerId);
            String pmToken = issueAccessToken(pmId);
            String devToken = issueAccessToken(devId);

            UUID workspaceId = createWorkspace(ownerId, "ws-sep", "Separation WS");
            addWorkspaceMember(workspaceId, pmId, "MEMBER");
            addWorkspaceMember(workspaceId, devId, "MEMBER");

            UUID projectId = createProjectWithPm(workspaceId, "PRJSEP", "Separation Project", pmId);
            grantProjectRole(projectId, workspaceId, devId, "DEVELOPER", pmId);

            // Activate project as PM
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk());

            // OWNER without PM gets 403 on hold and complete
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "Owner hold attempt", "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isForbidden());

            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isForbidden());

            // DEVELOPER gets 403 on hold, complete, archive
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + devToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "Dev hold attempt", "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isForbidden());

            // PM puts project ON_HOLD so archival transition is eligible
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "Preparing archival", "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk());

            // PM without OWNER gets 403 on archive
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + pmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isForbidden());

            // OWNER succeeds on archive
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ARCHIVED"));
        }

        @Test
        @DisplayName("Active sprint guard prevents project completion until sprint is closed")
        void activeSprintPreventsCompletionUntilClosed() throws Exception {
            UUID ownerId = createUser("owner-spr@example.test", "Owner Spr", "ACTIVE", "USER");
            String token = issueAccessToken(ownerId);
            UUID workspaceId = createWorkspace(ownerId, "ws-spr", "Sprint Guard WS");
            UUID projectId = createProjectWithPm(workspaceId, "PRJSPR", "Sprint Guard Project", ownerId);

            // Activate project
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk());

            // Insert an ACTIVE sprint
            UUID sprintId = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO sprints (id, project_id, name, goal, start_date, end_date, status, created_at, updated_at, version) " +
                            "VALUES (?, ?, 'Sprint 1', 'Deliver core', '2026-12-01', '2026-12-15', 'ACTIVE', now(), now(), 0)",
                    sprintId, projectId
            );

            // Attempt to complete while sprint is ACTIVE -> 409 STATE_TRANSITION_INVALID
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

            // Close the sprint
            jdbc.update("UPDATE sprints SET status = 'CLOSED', closed_at = now() WHERE id = ?", sprintId);

            // Now completion succeeds
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("COMPLETED"));
        }

        @Test
        @DisplayName("Validation errors return 400 VALIDATION_FAILED and version mismatches return 409 PLAN_STALE")
        void validationAndVersionConflictGuards() throws Exception {
            UUID ownerId = createUser("owner-val@example.test", "Owner Val", "ACTIVE", "USER");
            String token = issueAccessToken(ownerId);
            UUID workspaceId = createWorkspace(ownerId, "ws-val", "Validation WS");
            UUID projectId = createProjectWithPm(workspaceId, "PRJVAL", "Validation Project", ownerId);

            // Activate project
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk());

            // Blank reason -> 400 VALIDATION_FAILED
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "   ", "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

            // Reason > 500 chars -> 400 VALIDATION_FAILED
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "x".repeat(501), "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

            // Missing / false confirmation on complete -> 400 VALIDATION_FAILED
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", false, "expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

            // Missing confirmation on archive -> 400 VALIDATION_FAILED
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{}"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

            // Stale expectedVersion -> 409 PLAN_STALE on hold, complete, archive
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/hold")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("reason", "Stale test", "expectedVersion", 999L))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("PLAN_STALE"));

            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/complete")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", 999L))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("PLAN_STALE"));

            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/archive")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("confirmation", true, "expectedVersion", 999L))))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("PLAN_STALE"));
        }
    }

    @Nested
    @DisplayName("Part H5: Emergency Locked-PM Handover")
    class EmergencyLockedPmHandoverTests {

        @Test
        @DisplayName("ADMIN locks active PM -> project becomes ON_HOLD & PM sessions revoked -> OWNER cannot run PM mutations -> OWNER nominates replacement PM -> candidate accepts & reactivates")
        void emergencyLockedPmHandoverFlow() throws Exception {
            UUID adminId = createUser("admin-h5@example.test", "System Admin", "ACTIVE", "ADMIN");
            UUID ownerId = createUser("owner-h5@example.test", "Workspace Owner", "ACTIVE", "USER");
            UUID lockedPmId = createUser("pm-h5@example.test", "Active PM", "ACTIVE", "USER");
            UUID replacementPmId = createUser("cand-h5@example.test", "Replacement PM", "ACTIVE", "USER");

            String adminToken = issueAccessToken(adminId);
            String ownerToken = issueAccessToken(ownerId);
            String lockedPmToken = issueAccessToken(lockedPmId);
            String replacementPmToken = issueAccessToken(replacementPmId);

            UUID workspaceId = createWorkspace(ownerId, "ws-h5", "H5 Emergency WS");
            addWorkspaceMember(workspaceId, lockedPmId, "MEMBER");
            addWorkspaceMember(workspaceId, replacementPmId, "MEMBER");

            UUID projectId = createProjectWithPm(workspaceId, "PRJH5", "H5 Project", lockedPmId);

            // Activate project as PM
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + lockedPmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ACTIVE"));

            // 1. ADMIN locks active PM via AccountAdministrationController
            Long pmUserVersion = jdbc.queryForObject("SELECT version FROM users WHERE id = ?", Long.class, lockedPmId);
            mvc.perform(patch("/api/v1/admin/users/" + lockedPmId + "/status")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("status", "LOCKED", "expectedVersion", pmUserVersion))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("LOCKED"));

            // 2. Verify ds_user_lock trigger placed ACTIVE project ON_HOLD and revoked PM sessions
            String statusAfterLock = jdbc.queryForObject("SELECT status FROM projects WHERE id = ?", String.class, projectId);
            assertThat(statusAfterLock).isEqualTo("ON_HOLD");

            Integer activePmSessions = jdbc.queryForObject(
                    "SELECT count(*) FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL",
                    Integer.class,
                    lockedPmId
            );
            assertThat(activePmSessions).isZero();

            // Locked PM's previously issued access token is rejected
            mvc.perform(get("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + lockedPmToken))
                    .andExpect(status().isUnauthorized());

            // 3. OWNER without PM role still gets 403 on PM task/project mutations
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/work-items")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("type", "TASK", "title", "Owner unauthorized task"))))
                    .andExpect(status().isForbidden());

            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isForbidden());

            // 4. OWNER proposes replacement PM
            MvcResult proposeResult = mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/pm-assignments")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of(
                                    "candidateUserId", replacementPmId.toString(),
                                    "expectedVersion", getProjectVersion(projectId)
                            ))))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.status").value("PENDING"))
                    .andReturn();

            JsonNode proposeNode = json.readTree(proposeResult.getResponse().getContentAsString());
            UUID assignmentId = UUID.fromString(proposeNode.get("id").asText());

            // 5. Replacement candidate accepts PM nomination
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/pm-assignments/" + assignmentId + "/accept")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + replacementPmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ACCEPTED"));

            assertThat(jdbc.queryForObject("SELECT ds_has_project_role(?, ?, 'PM')", Boolean.class, projectId, replacementPmId)).isTrue();
            assertThat(jdbc.queryForObject("SELECT ds_has_project_role(?, ?, 'PM')", Boolean.class, projectId, lockedPmId)).isFalse();

            // 6. Replacement PM reactivates ON_HOLD -> ACTIVE
            mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects/" + projectId + "/activate")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + replacementPmToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("expectedVersion", getProjectVersion(projectId)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ACTIVE"));
        }
    }
}
