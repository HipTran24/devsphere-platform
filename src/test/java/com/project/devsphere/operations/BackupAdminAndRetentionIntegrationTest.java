package com.project.devsphere.operations;

import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.api.dto.BackupStatusResponse;
import com.project.devsphere.operations.application.OperationsAdminService;
import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.infrastructure.persistence.BackgroundJobRepository;
import com.project.devsphere.operations.infrastructure.persistence.JobQueue;
import com.project.devsphere.operations.infrastructure.quartz.QuartzJobManagementService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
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

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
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
class BackupAdminAndRetentionIntegrationTest {

    private static final String OPS = "/api/v1/admin/operations";
    private static final String RUNTIME_TOKEN = UUID.randomUUID().toString();

    @TempDir
    static Path backupDir;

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
    static void properties(DynamicPropertyRegistry registry) {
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
        registry.add("devsphere.backup.directory", () -> backupDir.toAbsolutePath().toString());
        registry.add("devsphere.backup.max-age-hours", () -> "26");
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
    @Autowired private JobQueue jobQueue;
    @Autowired private BackgroundJobRepository jobRepository;
    @Autowired private OutboxDispatcherService dispatcher;
    @Autowired private QuartzJobManagementService quartzJobs;
    @Autowired private AuditLogService auditLogService;
    @MockitoBean private JavaMailSender mailSender;

    private final SecureRandom random = new SecureRandom();
    private UUID adminId;
    private UUID userId;
    private String adminToken;
    private String userToken;

    @BeforeEach
    void resetState() throws Exception {
        var tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        jdbc.execute("TRUNCATE TABLE " + String.join(",", tables) + " CASCADE");
        try (Stream<Path> entries = Files.list(backupDir)) {
            for (Path entry : entries.toList()) {
                Files.deleteIfExists(entry);
            }
        }
        adminId = createUser("backup-admin@example.test", "Backup Admin", "ADMIN");
        userId = createUser("backup-user@example.test", "Backup User", "USER");
        adminToken = issueAccessToken(adminId);
        userToken = issueAccessToken(userId);
    }

    @Test
    void rbacAndNoStoreAreEnforcedAcrossBackupAndRetentionEndpoints() throws Exception {
        mvc.perform(get(OPS + "/backups")).andExpect(status().isUnauthorized());
        mvc.perform(post(OPS + "/backups/verify")).andExpect(status().isUnauthorized());
        mvc.perform(post(OPS + "/maintenance/purge-expired")).andExpect(status().isUnauthorized());

        mvc.perform(get(OPS + "/backups").header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        mvc.perform(post(OPS + "/backups/verify").header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        mvc.perform(post(OPS + "/maintenance/purge-expired").header(HttpHeaders.AUTHORIZATION, bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

        mvc.perform(get(OPS + "/backups").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
    }

    @Test
    void backupStatusTransitionsFromMissingToHealthyAndStaleWithoutLeakingSecrets() throws Exception {
        MvcResult missingRes = mvc.perform(get(OPS + "/backups").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.status").value("MISSING"))
                .andExpect(jsonPath("$.backupDirectoryConfigured").value(true))
                .andExpect(jsonPath("$.tableCount").value(org.hamcrest.Matchers.greaterThanOrEqualTo(36)))
                .andExpect(jsonPath("$.databaseSizeBytes").value(org.hamcrest.Matchers.greaterThan(0)))
                .andExpect(jsonPath("$.artifacts.length()").value(0))
                .andReturn();
        assertThat(missingRes.getResponse().getContentAsString())
                .doesNotContain(backupDir.toAbsolutePath().toString());

        // Write a valid encrypted backup artifact + .sha256 + .meta.json (with an extra secret-like field in meta that must never leak)
        String baseName = "devsphere_backup_20261209_100000Z";
        Path encFile = createBackupArtifact(baseName, "aes-256-cbc-pbkdf2-600k");
        // Write an unrelated non-backup file that must be ignored
        Files.writeString(backupDir.resolve("ignored-notes.txt"), "do-not-expose", StandardCharsets.UTF_8);

        MvcResult healthyRes = mvc.perform(get(OPS + "/backups").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.status").value("HEALTHY"))
                .andExpect(jsonPath("$.artifacts.length()").value(1))
                .andExpect(jsonPath("$.artifacts[0].filename").value(baseName + ".dump.enc"))
                .andExpect(jsonPath("$.artifacts[0].sha256Present").value(true))
                .andExpect(jsonPath("$.artifacts[0].metadataPresent").value(true))
                .andExpect(jsonPath("$.artifacts[0].encryption").value("aes-256-cbc-pbkdf2-600k"))
                .andExpect(jsonPath("$.artifacts[0].database").value("devsphere"))
                .andReturn();
        String healthyBody = healthyRes.getResponse().getContentAsString();
        assertThat(healthyBody)
                .doesNotContain(backupDir.toAbsolutePath().toString())
                .doesNotContain("ignored-notes.txt")
                .doesNotContain("top-secret-passphrase");

        // Mark artifact older than max-age-hours -> STALE
        Files.setLastModifiedTime(encFile, FileTime.from(Instant.now().minus(48, ChronoUnit.HOURS)));
        mvc.perform(get(OPS + "/backups").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("STALE"));

        // Verify UNCONFIGURED state when backup directory is blank
        OperationsAdminService unconfiguredService = new OperationsAdminService(
                jobQueue, jobRepository, dispatcher, quartzJobs, auditLogService, jdbc);
        BackupStatusResponse unconfigured = unconfiguredService.backupStatus();
        assertThat(unconfigured.status()).isEqualTo("UNCONFIGURED");
        assertThat(unconfigured.backupDirectoryConfigured()).isFalse();
        assertThat(unconfigured.artifacts()).isEmpty();
    }

    @Test
    void verifyBackupNowExecutesBackupCheckAndAudits() throws Exception {
        createBackupArtifact("devsphere_backup_20261209_103000Z", "aes-256-cbc-pbkdf2-600k");

        mvc.perform(post(OPS + "/backups/verify")
                        .header(HttpHeaders.AUTHORIZATION, bearer(adminToken))
                        .header("X-Trace-Id", "backup-verify-trace"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().string("X-Trace-Id", "backup-verify-trace"))
                .andExpect(jsonPath("$.status").value("HEALTHY"))
                .andExpect(jsonPath("$.recentBackupJobs.length()").value(1))
                .andExpect(jsonPath("$.recentBackupJobs[0].jobKind").value("BACKUP_CHECK"))
                .andExpect(jsonPath("$.recentBackupJobs[0].status").value("SUCCESS"));

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM background_jobs WHERE job_kind='BACKUP_CHECK' AND status='SUCCESS'",
                Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action='BACKUP_CHECK_TRIGGERED' AND actor_id=? AND trace_id='backup-verify-trace'",
                Integer.class, adminId)).isEqualTo(1);
    }

    @Test
    void purgeExpiredOperationsDataDeletesOldRowsAndPreservesActiveAndAuditLogs() throws Exception {
        // 1. auth_sessions: 1 expired (40d), 1 old revoked (35d), 1 active (+ admin/user active sessions from setup = 3 active)
        insertSession(userId, OffsetDateTime.now(ZoneOffset.UTC).minusDays(40), null);
        insertSession(userId, OffsetDateTime.now(ZoneOffset.UTC).plusDays(5), OffsetDateTime.now(ZoneOffset.UTC).minusDays(35));
        UUID activeSessionId = insertSession(userId, OffsetDateTime.now(ZoneOffset.UTC).plusDays(7), null);

        // 2. auth_tokens: 1 expired (10d), 1 fresh (+1d)
        UUID expiredTokenId = insertAuthToken(userId, "expired@example.test", OffsetDateTime.now(ZoneOffset.UTC).minusDays(10));
        UUID freshTokenId = insertAuthToken(userId, "fresh@example.test", OffsetDateTime.now(ZoneOffset.UTC).plusDays(1));

        // 3. background_jobs: 1 old SUCCESS (40d), 1 old dead-lettered FAILED (attempts=5, 40d), 1 recent SUCCESS (1d), 1 old QUEUED, 1 old retryable FAILED (attempts=2)
        UUID oldSuccessJob = insertJob("OUTBOX_EVENT", "SUCCESS", 1, OffsetDateTime.now(ZoneOffset.UTC).minusDays(40));
        UUID oldDeadJob = insertJob("BACKUP_CHECK", "FAILED", 5, OffsetDateTime.now(ZoneOffset.UTC).minusDays(40));
        UUID recentSuccessJob = insertJob("OUTBOX_EVENT", "SUCCESS", 1, OffsetDateTime.now(ZoneOffset.UTC).minusDays(1));
        UUID oldQueuedJob = insertJob("OUTBOX_EVENT", "QUEUED", 0, OffsetDateTime.now(ZoneOffset.UTC).minusDays(40));
        UUID oldRetryableJob = insertJob("WEBHOOK_RETRY", "FAILED", 2, OffsetDateTime.now(ZoneOffset.UTC).minusDays(40));

        // 4. github_events: 1 old DONE (100d), 1 recent DONE (5d), 1 old FAILED (100d)
        ProjectRepo projectRepo = createMinimalProject(userId);
        UUID projectId = projectRepo.projectId();
        UUID repoId = projectRepo.repoId();
        UUID oldDoneEvent = insertGithubEvent(projectId, repoId, "DONE", OffsetDateTime.now(ZoneOffset.UTC).minusDays(100));
        UUID recentDoneEvent = insertGithubEvent(projectId, repoId, "DONE", OffsetDateTime.now(ZoneOffset.UTC).minusDays(5));
        UUID oldFailedEvent = insertGithubEvent(projectId, repoId, "FAILED", null);

        // 5. audit_logs: 2 pre-existing records (including an old one) that must NEVER be deleted
        UUID oldAuditId = UUID.randomUUID();
        UUID recentAuditId = UUID.randomUUID();
        jdbc.update("INSERT INTO audit_logs(id, actor_id, action, entity_type, occurred_at) VALUES (?, ?, 'OLD_EVENT', 'test', now() - interval '365 days')",
                oldAuditId, adminId);
        jdbc.update("INSERT INTO audit_logs(id, actor_id, action, entity_type, occurred_at) VALUES (?, ?, 'RECENT_EVENT', 'test', now())",
                recentAuditId, adminId);

        mvc.perform(post(OPS + "/maintenance/purge-expired").header(HttpHeaders.AUTHORIZATION, bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.deletedAuthSessions").value(2))
                .andExpect(jsonPath("$.deletedAuthTokens").value(1))
                .andExpect(jsonPath("$.deletedBackgroundJobs").value(2))
                .andExpect(jsonPath("$.deletedGithubEvents").value(1))
                .andExpect(jsonPath("$.totalDeleted").value(6));

        // Active sessions & fresh rows preserved
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_sessions WHERE id=?", Integer.class, activeSessionId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_sessions", Integer.class)).isEqualTo(3);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_tokens WHERE id=?", Integer.class, expiredTokenId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_tokens WHERE id=?", Integer.class, freshTokenId)).isEqualTo(1);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM background_jobs WHERE id IN (?, ?)", Integer.class, oldSuccessJob, oldDeadJob)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM background_jobs WHERE id IN (?, ?, ?)", Integer.class,
                recentSuccessJob, oldQueuedJob, oldRetryableJob)).isEqualTo(3);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM github_events WHERE id=?", Integer.class, oldDoneEvent)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM github_events WHERE id IN (?, ?)", Integer.class,
                recentDoneEvent, oldFailedEvent)).isEqualTo(2);

        // ALL audit_logs preserved + 1 new OPERATIONS_RETENTION_PURGED audit row
        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE id IN (?, ?)", Integer.class, oldAuditId, recentAuditId)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE action='OPERATIONS_RETENTION_PURGED' AND actor_id=?",
                Integer.class, adminId)).isEqualTo(1);
    }

    // --- helpers -----------------------------------------------------------------------------

    private Path createBackupArtifact(String baseName, String encryption) throws Exception {
        byte[] payload = new byte[128];
        random.nextBytes(payload);
        Path encFile = backupDir.resolve(baseName + ".dump.enc");
        Files.write(encFile, payload);
        String sha256 = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(payload));
        Files.writeString(backupDir.resolve(baseName + ".dump.enc.sha256"),
                sha256 + "  " + baseName + ".dump.enc\n", StandardCharsets.UTF_8);
        Files.writeString(backupDir.resolve(baseName + ".meta.json"), """
                {
                  "timestamp": "20261209_100000Z",
                  "database": "devsphere",
                  "file": "%s.dump.enc",
                  "bytes": 128,
                  "sha256": "%s",
                  "encryption": "%s",
                  "secret": "top-secret-passphrase"
                }
                """.formatted(baseName, sha256, encryption), StandardCharsets.UTF_8);
        return encFile;
    }

    private UUID createUser(String email, String displayName, String systemRole) {
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("INSERT INTO users (id, email, display_name, password_hash, system_role, status, email_verified_at, created_at, updated_at, version) " +
                        "VALUES (?, ?, ?, 'argon2_dummy_hash', ?, 'ACTIVE', ?, ?, ?, 0)",
                id, email, displayName, systemRole, now, now, now);
        return id;
    }

    private String issueAccessToken(UUID uid) {
        UUID sessionId = insertSession(uid, OffsetDateTime.now(ZoneOffset.UTC).plusDays(7), null);
        return sessionTokens.issueAccess(uid, sessionId).value();
    }

    private UUID insertSession(UUID uid, OffsetDateTime expiresAt, OffsetDateTime revokedAt) {
        UUID sessionId = UUID.randomUUID();
        OffsetDateTime issuedAt = expiresAt.isBefore(OffsetDateTime.now(ZoneOffset.UTC))
                ? expiresAt.minusDays(7)
                : OffsetDateTime.now(ZoneOffset.UTC).minusDays(40);
        byte[] refresh = new byte[32];
        random.nextBytes(refresh);
        jdbc.update("INSERT INTO auth_sessions (id, user_id, refresh_hash, issued_at, expires_at, revoked_at, session_family_id, created_at) " +
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                sessionId, uid, Base64.getEncoder().encodeToString(refresh), issuedAt, expiresAt, revokedAt, UUID.randomUUID(), issuedAt);
        return sessionId;
    }

    private UUID insertAuthToken(UUID uid, String email, OffsetDateTime expiresAt) {
        UUID tokenId = UUID.randomUUID();
        OffsetDateTime createdAt = expiresAt.minusHours(1);
        jdbc.update("INSERT INTO auth_tokens (id, user_id, email, purpose, token_hash, expires_at, created_at) " +
                        "VALUES (?, ?, ?, 'VERIFY_EMAIL', ?, ?, ?)",
                tokenId, uid, email, "hash-" + tokenId, expiresAt, createdAt);
        return tokenId;
    }

    private UUID insertJob(String kind, String status, int attempts, OffsetDateTime finishedAt) {
        UUID jobId = UUID.randomUUID();
        OffsetDateTime createdAt = finishedAt != null ? finishedAt : OffsetDateTime.now(ZoneOffset.UTC).minusDays(40);
        jdbc.update("INSERT INTO background_jobs (id, job_kind, status, attempts, idempotency_key, finished_at, created_at, updated_at) " +
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                jobId, kind, status, attempts, "ret:" + jobId, finishedAt, createdAt, createdAt);
        return jobId;
    }

    private record ProjectRepo(UUID projectId, UUID repoId) {}

    private ProjectRepo createMinimalProject(UUID ownerId) {
        return tx.execute(status -> {
            UUID workspaceId = UUID.randomUUID();
            UUID projectId = UUID.randomUUID();
            UUID repoId = UUID.randomUUID();
            jdbc.update("INSERT INTO workspaces(id, slug, name, owner_id) VALUES (?, ?, 'Retention WS', ?)",
                    workspaceId, "w-" + workspaceId, ownerId);
            jdbc.update("INSERT INTO workspace_members(workspace_id, user_id, role) VALUES (?, ?, 'OWNER')",
                    workspaceId, ownerId);
            jdbc.update("INSERT INTO projects(id, workspace_id, project_key, name, objective, planned_start) VALUES (?, ?, 'RET', 'Retention Project', 'Purge test', current_date)",
                    projectId, workspaceId);
            jdbc.update("INSERT INTO github_repositories(id, workspace_id, project_id, github_installation_id, github_repo_id, full_name, default_branch) VALUES (?, ?, ?, 1, ?, 'example/devsphere-retention', 'main')",
                    repoId, workspaceId, projectId, Math.abs(repoId.getMostSignificantBits() % 1_000_000_000L) + 1);
            return new ProjectRepo(projectId, repoId);
        });
    }

    private UUID insertGithubEvent(UUID projectId, UUID repoId, String processStatus, OffsetDateTime processedAt) {
        UUID eventId = UUID.randomUUID();
        jdbc.update("INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, payload, process_status, processed_at, received_at) " +
                        "VALUES (?, ?, ?, ?, 'push', '{}'::jsonb, ?, ?, now() - interval '100 days')",
                eventId, projectId, repoId, "del-" + eventId, processStatus, processedAt);
        return eventId;
    }

    private static String bearer(String token) {
        return "Bearer " + token;
    }
}
