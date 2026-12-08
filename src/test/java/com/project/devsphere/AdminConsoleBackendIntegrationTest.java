package com.project.devsphere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.identity.domain.SessionTokens;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.messaging.converter.JacksonJsonMessageConverter;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.WebSocketClient;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;
import org.springframework.web.socket.messaging.WebSocketStompClient;

import java.net.URI;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "devsphere.database.manage-runtime-privileges=false",
                "devsphere.auth.mail.from=devsphere@example.test",
                "spring.mail.host=localhost",
                "spring.mail.port=2525",
                "devsphere.auth.mail.initial-delay-ms=600000"
        }
)
@AutoConfigureMockMvc
class AdminConsoleBackendIntegrationTest {

    @LocalServerPort
    private int port;

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private SessionTokens sessionTokens;
    @MockitoBean private JavaMailSender mailSender;

    private final ObjectMapper json = new ObjectMapper();
    private final SecureRandom random = new SecureRandom();

    private UUID adminId;
    private UUID userId;
    private String adminToken;
    private String userToken;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);
        byte[] hmac = new byte[32];
        byte[] encryption = new byte[32];
        hmac[0] = 5;
        encryption[0] = 6;
        registry.add("devsphere.auth.otp.hmac-key", () -> Base64.getEncoder().encodeToString(hmac));
        registry.add("devsphere.auth.otp.encryption-key", () -> Base64.getEncoder().encodeToString(encryption));
    }

    @BeforeEach
    void cleanDatabase() {
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
        adminId = createUser("m9-admin@example.test", "M9 Admin", "ADMIN", "ACTIVE");
        userId = createUser("m9-user@example.test", "M9 User", "USER", "ACTIVE");
        adminToken = issueAccessToken(adminId, "Admin-Agent/1.0", "10.0.0.10");
        userToken = issueAccessToken(userId, "User-Agent/2.0", "10.0.0.20");
    }

    private UUID createUser(String email, String displayName, String role, String status) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update(
                "INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version) " +
                        "VALUES (?, ?, ?, 'argon2_dummy_hash', ?, ?, ?, ?, ?, 0)",
                id, email, displayName, role, status, "PENDING".equals(status) ? null : now, now, now
        );
        return id;
    }

    private String issueAccessToken(UUID uid, String userAgent, String ip) {
        UUID sessionId = UUID.randomUUID();
        UUID familyId = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC).minusSeconds(1);
        byte[] refresh = new byte[32];
        random.nextBytes(refresh);
        jdbc.update(
                "INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, user_agent, ip, session_family_id, created_at) " +
                        "VALUES (?, ?, ?, ?, ?, ?, ?::inet, ?, ?)",
                sessionId, uid, Base64.getEncoder().encodeToString(refresh), now, now.plusDays(7), userAgent, ip, familyId, now
        );
        return sessionTokens.issueAccess(uid, sessionId).value();
    }

    private record WorkspaceProject(UUID workspaceId, UUID projectId) {}

    private WorkspaceProject createWorkspaceAndProject(UUID ownerId, String slug, String key) {
        return tx.execute(s -> {
            UUID w = UUID.randomUUID();
            UUID p = UUID.randomUUID();
            UUID pmMemberId = UUID.randomUUID();
            jdbc.update("INSERT INTO workspaces(id, slug, name, owner_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    w, slug, "WS " + key, ownerId);
            jdbc.update("INSERT INTO workspace_members(workspace_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')",
                    w, ownerId);
            jdbc.update("INSERT INTO projects(id, workspace_id, project_key, name, objective, planned_start, status) " +
                            "VALUES (?, ?, ?, ?, 'Goal', current_date, 'PLANNING')",
                    p, w, key, "Project " + key);
            jdbc.update("INSERT INTO project_members(id, project_id, workspace_id, user_id, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
                    pmMemberId, p, w, ownerId);
            jdbc.update("INSERT INTO project_member_roles(project_id, project_member_id, role, granted_by, accepted_by, accepted_at) " +
                            "VALUES (?, ?, 'PM', ?, ?, now())",
                    p, pmMemberId, ownerId, ownerId);
            return new WorkspaceProject(w, p);
        });
    }

    private String bearer(String token) {
        return "Bearer " + token;
    }

    private String wsUrl() {
        return "ws://localhost:" + port + "/ws";
    }

    @Test
    @DisplayName("All new M9 admin endpoints enforce ROLE_ADMIN (403 for non-admin, 401 anonymous) and Cache-Control: no-store")
    void enforcesAdminAccessAndNoStoreAcrossAllEndpoints() throws Exception {
        UUID anyId = UUID.randomUUID();

        // Anonymous -> 401
        mvc.perform(get("/api/v1/admin/users/" + userId)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/users/" + userId + "/sessions")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/users/" + userId + "/sessions/revoke")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/overview")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/webhooks")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/webhooks/stats")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/webhooks/" + anyId + "/retry")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/ai/usage")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/operations/realtime")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/operations/jobs/" + anyId + "/requeue")).andExpect(status().isUnauthorized());

        // Non-admin -> 403 + Cache-Control: no-store
        for (String path : new String[]{
                "/api/v1/admin/users/" + userId,
                "/api/v1/admin/users/" + userId + "/sessions",
                "/api/v1/admin/overview",
                "/api/v1/admin/webhooks",
                "/api/v1/admin/webhooks/stats",
                "/api/v1/admin/ai/usage",
                "/api/v1/admin/operations/realtime"
        }) {
            mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                    .andExpect(status().isForbidden())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        }

        for (String postPath : new String[]{
                "/api/v1/admin/users/" + userId + "/sessions/revoke",
                "/api/v1/admin/webhooks/" + anyId + "/retry",
                "/api/v1/admin/operations/jobs/" + anyId + "/requeue"
        }) {
            mvc.perform(post(postPath).header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                    .andExpect(status().isForbidden())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        }
    }

    @Test
    @DisplayName("User detail, redacted sessions, forced session revoke, and overview return accurate live state")
    void userDetailSessionsRevokeAndOverview() throws Exception {
        WorkspaceProject wp = createWorkspaceAndProject(userId, "ws-m9-detail", "M9D");
        String secondUserToken = issueAccessToken(userId, "Second-Device/1.0", "10.0.0.21");

        // 1. User detail
        mvc.perform(get("/api/v1/admin/users/" + userId).header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(userId.toString()))
                .andExpect(jsonPath("$.email").value("m9-user@example.test"))
                .andExpect(jsonPath("$.activeSessionCount").value(2))
                .andExpect(jsonPath("$.activeWorkspaceCount").value(1))
                .andExpect(jsonPath("$.ownedWorkspaceCount").value(1))
                .andExpect(jsonPath("$.activeProjectCount").value(1));

        mvc.perform(get("/api/v1/admin/users/" + UUID.randomUUID()).header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

        // 2. Sessions metadata without refresh hashes
        MvcResult sessionsRes = mvc.perform(get("/api/v1/admin/users/" + userId + "/sessions")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].sessionId").exists())
                .andExpect(jsonPath("$[0].sessionFamilyId").exists())
                .andReturn();
        String sessionsBody = sessionsRes.getResponse().getContentAsString();
        assertThat(sessionsBody).doesNotContain("refreshHash").doesNotContain("refresh_hash");

        // 3. Connect live STOMP WS client for userId -> check realtime metrics & overview -> revoke sessions
        CompletableFuture<CloseStatus> closeFuture = new CompletableFuture<>();
        WebSocketStompClient wsClient = new WebSocketStompClient(
                new CloseStatusCapturingWebSocketClient(new StandardWebSocketClient(), closeFuture));
        wsClient.setMessageConverter(new JacksonJsonMessageConverter());

        try {
            StompHeaders stompHeaders = new StompHeaders();
            stompHeaders.add("Authorization", bearer(secondUserToken));
            StompSession stompSession = wsClient.connectAsync(
                    wsUrl(), new WebSocketHttpHeaders(), stompHeaders, new StompSessionHandlerAdapter() {}
            ).get(5, TimeUnit.SECONDS);
            Thread.sleep(150);

            mvc.perform(get("/api/v1/admin/operations/realtime").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.activeWebSocketSessions").value(1))
                    .andExpect(jsonPath("$.activeAuthenticatedSessions").value(1))
                    .andExpect(jsonPath("$.activeUsers").value(1));

            mvc.perform(get("/api/v1/admin/overview").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.totalUsers").value(2))
                    .andExpect(jsonPath("$.usersByStatus.ACTIVE").value(2))
                    .andExpect(jsonPath("$.totalWorkspaces").value(1))
                    .andExpect(jsonPath("$.totalProjects").value(1))
                    .andExpect(jsonPath("$.activeWebSocketSessions").value(1))
                    .andExpect(jsonPath("$.activeRealtimeUsers").value(1));

            // 4. Revoke sessions -> revokes DB sessions, disconnects WS with POLICY_VIOLATION (1008), records audit log
            mvc.perform(post("/api/v1/admin/users/" + userId + "/sessions/revoke")
                            .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.userId").value(userId.toString()))
                    .andExpect(jsonPath("$.revokedSessions").value(2))
                    .andExpect(jsonPath("$.revokedAt").exists());

            CloseStatus closed = closeFuture.get(5, TimeUnit.SECONDS);
            assertThat(closed.getCode()).isEqualTo(CloseStatus.POLICY_VIOLATION.getCode());
            assertThat(stompSession.isConnected()).isFalse();

            Integer unrevoked = jdbc.queryForObject(
                    "SELECT count(*) FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL",
                    Integer.class, userId);
            assertThat(unrevoked).isZero();

            Integer auditCount = jdbc.queryForObject(
                    "SELECT count(*) FROM audit_logs WHERE action = 'ADMIN_USER_SESSIONS_REVOKED' AND entity_id = ? AND actor_id = ?",
                    Integer.class, userId, adminId);
            assertThat(auditCount).isEqualTo(1);
        } finally {
            wsClient.stop();
        }
    }

    @Test
    @DisplayName("TC-37: Locking an active user revokes auth_sessions and disconnects live WebSocket with POLICY_VIOLATION post-commit")
    void tc37LockingUserRevokesSessionsAndDisconnectsWebSocket() throws Exception {
        CompletableFuture<CloseStatus> closeFuture = new CompletableFuture<>();
        WebSocketStompClient wsClient = new WebSocketStompClient(
                new CloseStatusCapturingWebSocketClient(new StandardWebSocketClient(), closeFuture));
        wsClient.setMessageConverter(new JacksonJsonMessageConverter());

        try {
            StompHeaders stompHeaders = new StompHeaders();
            stompHeaders.add("Authorization", bearer(userToken));
            StompSession stompSession = wsClient.connectAsync(
                    wsUrl(), new WebSocketHttpHeaders(), stompHeaders, new StompSessionHandlerAdapter() {}
            ).get(5, TimeUnit.SECONDS);
            Thread.sleep(150);

            mvc.perform(patch("/api/v1/admin/users/" + userId + "/status")
                            .header(HttpHeaders.AUTHORIZATION, bearer(adminToken))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"status\":\"LOCKED\",\"expectedVersion\":0}"))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.status").value("LOCKED"));

            CloseStatus closed = closeFuture.get(5, TimeUnit.SECONDS);
            assertThat(closed.getCode()).isEqualTo(CloseStatus.POLICY_VIOLATION.getCode());
            assertThat(stompSession.isConnected()).isFalse();

            Integer activeSessions = jdbc.queryForObject(
                    "SELECT count(*) FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL",
                    Integer.class, userId);
            assertThat(activeSessions).isZero();

            // Locked user's old bearer token is rejected on REST calls
            mvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                    .andExpect(status().isUnauthorized());
        } finally {
            wsClient.stop();
        }
    }

    @Test
    @DisplayName("GitHub Webhooks console lists redacted events, computes stats, and retries FAILED event through WebhookRetryJobHandler")
    void webhookAdminConsoleListStatsAndRetryFlow() throws Exception {
        WorkspaceProject wp = createWorkspaceAndProject(userId, "ws-m9-wh", "M9W");
        UUID activeRepoId = UUID.randomUUID();
        UUID staleRepoId = UUID.randomUUID();

        jdbc.update("""
                INSERT INTO github_repositories(id, workspace_id, project_id, github_installation_id, github_repo_id, full_name, default_branch, active, last_synced_at)
                VALUES (?, ?, ?, 1001, 2001, 'org/active-repo', 'main', true, clock_timestamp()),
                       (?, ?, ?, 1002, 2002, 'org/stale-repo', 'main', true, clock_timestamp() - interval '48 hours')
                """, activeRepoId, wp.workspaceId(), wp.projectId(), staleRepoId, wp.workspaceId(), wp.projectId());

        UUID failedEventId = UUID.randomUUID();
        UUID doneEventId = UUID.randomUUID();
        String secretPayload = "{\"secretMarker\":\"test-webhook-secret-value\",\"commits\":[]}";

        jdbc.update("""
                INSERT INTO github_events(id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at)
                VALUES (?, ?, ?, 'deliv-failed-1', 'push', null, ?::jsonb, 'FAILED', 5, clock_timestamp() - interval '2 hours'),
                       (?, ?, ?, 'deliv-done-1', 'pull_request', 'opened', '{"ref":"refs/heads/main"}'::jsonb, 'DONE', 1, clock_timestamp() - interval '1 hour')
                """, failedEventId, wp.projectId(), activeRepoId, secretPayload, doneEventId, wp.projectId(), staleRepoId);

        // 1. List with filters -> redacts payload
        MvcResult listRes = mvc.perform(get("/api/v1/admin/webhooks")
                        .param("status", "FAILED")
                        .param("workspaceId", wp.workspaceId().toString())
                        .param("projectId", wp.projectId().toString())
                        .param("repositoryId", activeRepoId.toString())
                        .param("eventType", "push")
                        .param("deliveryId", "deliv-failed-1")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].id").value(failedEventId.toString()))
                .andExpect(jsonPath("$.content[0].repositoryFullName").value("org/active-repo"))
                .andExpect(jsonPath("$.content[0].processStatus").value("FAILED"))
                .andExpect(jsonPath("$.content[0].attempts").value(5))
                .andReturn();
        assertThat(listRes.getResponse().getContentAsString())
                .doesNotContain("test-webhook-secret-value")
                .doesNotContain("secretMarker");

        // 2. Stats
        mvc.perform(get("/api/v1/admin/webhooks/stats").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.totalEvents").value(2))
                .andExpect(jsonPath("$.failedEvents").value(1))
                .andExpect(jsonPath("$.countsByStatus.FAILED").value(1))
                .andExpect(jsonPath("$.countsByStatus.DONE").value(1))
                .andExpect(jsonPath("$.activeRepositories").value(2))
                .andExpect(jsonPath("$.staleRepositories").value(1))
                .andExpect(jsonPath("$.oldestFailedAt").exists());

        // 3. Reject retrying DONE event (409)
        mvc.perform(post("/api/v1/admin/webhooks/" + doneEventId + "/retry")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

        // 4. Retry FAILED event -> resets to RECEIVED & attempts=0, enqueues WEBHOOK_RETRY, logs audit
        mvc.perform(post("/api/v1/admin/webhooks/" + failedEventId + "/retry")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(failedEventId.toString()))
                .andExpect(jsonPath("$.processStatus").value("RECEIVED"))
                .andExpect(jsonPath("$.attempts").value(0));

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action = 'WEBHOOK_EVENT_RETRIED' AND entity_id = ? AND actor_id = ?",
                Integer.class, failedEventId, adminId)).isEqualTo(1);

        // 5. Dispatch WEBHOOK_RETRY -> WebhookRetryJobHandler processes event cleanly to DONE
        mvc.perform(post("/api/v1/admin/operations/jobs/dispatch")
                        .param("jobKind", "WEBHOOK_RETRY")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.claimed").value(1))
                .andExpect(jsonPath("$.succeeded").value(1));

        assertThat(jdbc.queryForObject(
                "SELECT process_status FROM github_events WHERE id = ?", String.class, failedEventId))
                .isEqualTo("DONE");
    }

    @Test
    @DisplayName("AI Usage governance aggregates jobs and workspace configs without exposing encrypted credentials")
    void aiUsageGovernanceAggregatesAndRedactsCredentials() throws Exception {
        WorkspaceProject wp = createWorkspaceAndProject(userId, "ws-m9-ai", "M9A");
        String fakeEncrypted = "test-mock-passphrase-ciphertext";
        jdbc.update("""
                UPDATE workspaces
                SET settings = '{"schemaVersion":1,"aiPrivacyPolicy":"SELF_HOST_ONLY"}'::jsonb,
                    ai_connections = ?::jsonb
                WHERE id = ?
                """,
                "[{\"id\":\"conn-1\",\"provider\":\"OPENAI_COMPATIBLE\",\"baseUrl\":\"http://localhost:11434/v1\",\"model\":\"llama3\",\"enabled\":true,\"encryptedCredential\":\"" + fakeEncrypted + "\"}," +
                        "{\"id\":\"conn-2\",\"provider\":\"OPENAI_COMPATIBLE\",\"baseUrl\":\"http://localhost:11435/v1\",\"model\":\"qwen\",\"enabled\":false,\"encryptedCredential\":\"" + fakeEncrypted + "\"}]",
                wp.workspaceId()
        );

        jdbc.update("""
                INSERT INTO ai_jobs(id, workspace_id, project_id, requested_by, job_type, status, model_name, connection_id,
                                    route_snapshot, prompt_version, output_json, validation_status, tokens_in, tokens_out, error_code)
                VALUES (gen_random_uuid(), ?, ?, ?, 'REQUIREMENT_PLAN', 'SUCCESS', 'llama3', 'conn-1',
                        '{"schemaVersion":1}'::jsonb, 'v1', '{"ok":true}'::jsonb, 'VALID', 120, 80, null),
                       (gen_random_uuid(), ?, ?, ?, 'PR_REVIEW', 'FAILED', 'llama3', 'conn-1',
                        '{"schemaVersion":1}'::jsonb, 'v1', null, 'PENDING', 50, 0, 'PROVIDER_TIMEOUT')
                """, wp.workspaceId(), wp.projectId(), userId, wp.workspaceId(), wp.projectId(), userId);

        MvcResult result = mvc.perform(get("/api/v1/admin/ai/usage")
                        .param("workspaceId", wp.workspaceId().toString())
                        .param("projectId", wp.projectId().toString())
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.totalJobs").value(2))
                .andExpect(jsonPath("$.countsByJobType.REQUIREMENT_PLAN").value(1))
                .andExpect(jsonPath("$.countsByJobType.PR_REVIEW").value(1))
                .andExpect(jsonPath("$.countsByStatus.SUCCESS").value(1))
                .andExpect(jsonPath("$.countsByStatus.FAILED").value(1))
                .andExpect(jsonPath("$.countsByValidationStatus.VALID").value(1))
                .andExpect(jsonPath("$.totalTokensIn").value(170))
                .andExpect(jsonPath("$.totalTokensOut").value(80))
                .andExpect(jsonPath("$.countsByErrorCode.PROVIDER_TIMEOUT").value(1))
                .andExpect(jsonPath("$.workspacesByPrivacyPolicy.SELF_HOST_ONLY").value(1))
                .andExpect(jsonPath("$.configuredConnectionsCount").value(2))
                .andExpect(jsonPath("$.enabledConnectionsCount").value(1))
                .andReturn();

        assertThat(result.getResponse().getContentAsString())
                .doesNotContain(fakeEncrypted)
                .doesNotContain("encryptedCredential");
    }

    @Test
    @DisplayName("Operations requeue restores dead-lettered WEBHOOK_RETRY job and enforces seed-demo compatibility")
    void operationsRequeueDeadLetteredWebhookJobAndSeedDemoCompatibility() throws Exception {
        WorkspaceProject wp = createWorkspaceAndProject(userId, "ws-m9-ops", "M9O");
        UUID repoId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO github_repositories(id, workspace_id, project_id, github_installation_id, github_repo_id, full_name, default_branch, active)
                VALUES (?, ?, ?, 3001, 4001, 'org/ops-repo', 'main', true)
                """, repoId, wp.workspaceId(), wp.projectId());

        UUID eventId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO github_events(id, project_id, repository_id, delivery_id, event_type, payload, process_status, attempts)
                VALUES (?, ?, ?, 'deliv-dead-1', 'push', '{"commits":[]}'::jsonb, 'FAILED', 5)
                """, eventId, wp.projectId(), repoId);

        UUID deadJobId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO background_jobs(id, workspace_id, project_id, job_kind, idempotency_key, payload, status, attempts, locked_by, locked_until, last_error)
                VALUES (?, ?, ?, 'WEBHOOK_RETRY', 'dead-wh-1', ?::jsonb, 'FAILED', 5, null, null, 'exhausted')
                """, deadJobId, wp.workspaceId(), wp.projectId(), "{\"schemaVersion\":1,\"githubEventId\":\"" + eventId + "\"}");

        UUID hiddenJobId = UUID.randomUUID();
        jdbc.update("INSERT INTO background_jobs(id, job_kind, status, attempts) VALUES (?, 'AUTH_VERIFY_EMAIL', 'FAILED', 5)",
                hiddenJobId);

        // Non-dispatchable hidden job -> 404
        mvc.perform(post("/api/v1/admin/operations/jobs/" + hiddenJobId + "/requeue")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isNotFound());

        // Requeue dead-lettered WEBHOOK_RETRY job -> QUEUED, attempts=0, event budget reset
        mvc.perform(post("/api/v1/admin/operations/jobs/" + deadJobId + "/requeue")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(deadJobId.toString()))
                .andExpect(jsonPath("$.status").value("QUEUED"))
                .andExpect(jsonPath("$.attempts").value(0))
                .andExpect(jsonPath("$.lockedBy").doesNotExist())
                .andExpect(jsonPath("$.lockedUntil").doesNotExist());

        // Re-requeuing an already QUEUED job -> 409
        mvc.perform(post("/api/v1/admin/operations/jobs/" + deadJobId + "/requeue")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STATE_TRANSITION_INVALID"));

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action = 'BACKGROUND_JOB_REQUEUED' AND entity_id = ? AND actor_id = ?",
                Integer.class, deadJobId, adminId)).isEqualTo(1);

        // Dispatch requeued job -> WebhookRetryJobHandler processes event to DONE
        mvc.perform(post("/api/v1/admin/operations/jobs/dispatch")
                        .param("jobKind", "WEBHOOK_RETRY")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.succeeded").value(1));

        assertThat(jdbc.queryForObject(
                "SELECT process_status FROM github_events WHERE id = ?", String.class, eventId))
                .isEqualTo("DONE");

        // Existing seed-demo compatibility untouched (disabled by default -> 403 DEMO_SEED_DISABLED)
        mvc.perform(post("/api/v1/admin/operations/seed-demo")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isForbidden())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("DEMO_SEED_DISABLED"));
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
        public CompletableFuture<WebSocketSession> execute(
                WebSocketHandler webSocketHandler, String uriTemplate, Object... uriVariables) {
            return delegate.execute(wrap(webSocketHandler), uriTemplate, uriVariables);
        }

        @Override
        public CompletableFuture<WebSocketSession> execute(
                WebSocketHandler webSocketHandler, WebSocketHttpHeaders headers, URI uri) {
            return delegate.execute(wrap(webSocketHandler), headers, uri);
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
