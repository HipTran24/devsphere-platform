package com.project.devsphere.operations.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.administration.api.dto.AdminPageResponse;
import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.operations.api.dto.BackgroundJobResponse;
import com.project.devsphere.operations.api.dto.BackupStatusResponse;
import com.project.devsphere.operations.api.dto.CacheEvictResponse;
import com.project.devsphere.operations.api.dto.CacheStatsResponse;
import com.project.devsphere.operations.api.dto.DispatchResultResponse;
import com.project.devsphere.operations.api.dto.JobQueueStatsResponse;
import com.project.devsphere.operations.api.dto.OperationsHealthResponse;
import com.project.devsphere.operations.api.dto.OperationsRealtimeResponse;
import com.project.devsphere.operations.api.dto.QuartzTriggerResponse;
import com.project.devsphere.operations.api.dto.ResilienceStatusResponse;
import com.project.devsphere.operations.api.dto.RetentionPurgeResponse;
import com.project.devsphere.operations.application.handlers.BackupCheckJobHandler;
import com.project.devsphere.operations.application.handlers.WebhookRetryJobHandler;
import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import com.project.devsphere.operations.infrastructure.persistence.BackgroundJobRepository;
import com.project.devsphere.operations.infrastructure.persistence.JobQueue;
import com.project.devsphere.operations.infrastructure.quartz.QuartzJobManagementService;
import com.project.devsphere.operations.infrastructure.quartz.QuartzSchedulerConfig;
import com.project.devsphere.realtime.application.RealtimeSessionRegistry;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreaker;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreakerRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cache.Cache;
import org.springframework.dao.DataAccessException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/** Use cases behind {@code /api/v1/admin/operations}; callers must already be verified system admins. */
@Service
public class OperationsAdminService {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Pattern BACKUP_FILENAME_PATTERN = Pattern.compile("^devsphere_backup_[A-Za-z0-9_.-]+\\.dump\\.enc$");
    private static final Pattern SHA256_HEX_PATTERN = Pattern.compile("^[0-9a-fA-F]{64}$");
    private static final int MAX_LISTED_BACKUP_ARTIFACTS = 20;
    private static final long MAX_SIDECAR_BYTES = 65_536L;
    private static final long DEFAULT_MAX_BACKUP_AGE_HOURS = 26L;
    private static final int DEFAULT_RETENTION_SESSIONS_DAYS = 30;
    private static final int DEFAULT_RETENTION_TOKENS_DAYS = 7;
    private static final int DEFAULT_RETENTION_JOBS_DAYS = 30;
    private static final int DEFAULT_RETENTION_GITHUB_EVENTS_DAYS = 90;
    private static final int DEFAULT_RETENTION_BATCH_LIMIT = 1000;

    private final JobQueue jobQueue;
    private final BackgroundJobRepository jobRepository;
    private final OutboxDispatcherService dispatcher;
    private final QuartzJobManagementService quartzJobs;
    private final AuditLogService auditLogService;
    private final JdbcTemplate jdbc;
    private final ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider;
    private final ObjectProvider<DevSphereCacheManager> cacheManagerProvider;
    private final ObjectProvider<IntegrationCircuitBreakerRegistry> circuitBreakerRegistryProvider;
    private final ObjectProvider<OutboxService> outboxServiceProvider;
    private final String backupDirectory;
    private final long maxBackupAgeHours;
    private final int retentionSessionsDays;
    private final int retentionTokensDays;
    private final int retentionJobsDays;
    private final int retentionGithubEventsDays;

    public OperationsAdminService(
            JobQueue jobQueue,
            BackgroundJobRepository jobRepository,
            OutboxDispatcherService dispatcher,
            QuartzJobManagementService quartzJobs,
            AuditLogService auditLogService,
            JdbcTemplate jdbc) {
        this(jobQueue, jobRepository, dispatcher, quartzJobs, auditLogService, jdbc, null, null, null);
    }

    public OperationsAdminService(
            JobQueue jobQueue,
            BackgroundJobRepository jobRepository,
            OutboxDispatcherService dispatcher,
            QuartzJobManagementService quartzJobs,
            AuditLogService auditLogService,
            JdbcTemplate jdbc,
            ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider) {
        this(jobQueue, jobRepository, dispatcher, quartzJobs, auditLogService, jdbc,
                realtimeSessionRegistryProvider, null, null);
    }

    public OperationsAdminService(
            JobQueue jobQueue,
            BackgroundJobRepository jobRepository,
            OutboxDispatcherService dispatcher,
            QuartzJobManagementService quartzJobs,
            AuditLogService auditLogService,
            JdbcTemplate jdbc,
            ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider,
            ObjectProvider<DevSphereCacheManager> cacheManagerProvider) {
        this(jobQueue, jobRepository, dispatcher, quartzJobs, auditLogService, jdbc,
                realtimeSessionRegistryProvider, cacheManagerProvider, null);
    }

    public OperationsAdminService(
            JobQueue jobQueue,
            BackgroundJobRepository jobRepository,
            OutboxDispatcherService dispatcher,
            QuartzJobManagementService quartzJobs,
            AuditLogService auditLogService,
            JdbcTemplate jdbc,
            ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider,
            ObjectProvider<DevSphereCacheManager> cacheManagerProvider,
            ObjectProvider<IntegrationCircuitBreakerRegistry> circuitBreakerRegistryProvider) {
        this(jobQueue, jobRepository, dispatcher, quartzJobs, auditLogService, jdbc,
                realtimeSessionRegistryProvider, cacheManagerProvider, circuitBreakerRegistryProvider,
                null, "", DEFAULT_MAX_BACKUP_AGE_HOURS,
                DEFAULT_RETENTION_SESSIONS_DAYS, DEFAULT_RETENTION_TOKENS_DAYS,
                DEFAULT_RETENTION_JOBS_DAYS, DEFAULT_RETENTION_GITHUB_EVENTS_DAYS);
    }

    @Autowired
    public OperationsAdminService(
            JobQueue jobQueue,
            BackgroundJobRepository jobRepository,
            OutboxDispatcherService dispatcher,
            QuartzJobManagementService quartzJobs,
            AuditLogService auditLogService,
            JdbcTemplate jdbc,
            ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider,
            ObjectProvider<DevSphereCacheManager> cacheManagerProvider,
            ObjectProvider<IntegrationCircuitBreakerRegistry> circuitBreakerRegistryProvider,
            ObjectProvider<OutboxService> outboxServiceProvider,
            @Value("${devsphere.backup.directory:}") String backupDirectory,
            @Value("${devsphere.backup.max-age-hours:26}") long maxBackupAgeHours,
            @Value("${devsphere.operations.retention.sessions-days:30}") int retentionSessionsDays,
            @Value("${devsphere.operations.retention.tokens-days:7}") int retentionTokensDays,
            @Value("${devsphere.operations.retention.jobs-days:30}") int retentionJobsDays,
            @Value("${devsphere.operations.retention.github-events-days:90}") int retentionGithubEventsDays) {
        if (maxBackupAgeHours <= 0) {
            throw new IllegalArgumentException("devsphere.backup.max-age-hours must be positive");
        }
        if (retentionSessionsDays <= 0 || retentionTokensDays <= 0 || retentionJobsDays <= 0 || retentionGithubEventsDays <= 0) {
            throw new IllegalArgumentException("Retention day thresholds must be positive");
        }
        this.jobQueue = jobQueue;
        this.jobRepository = jobRepository;
        this.dispatcher = dispatcher;
        this.quartzJobs = quartzJobs;
        this.auditLogService = auditLogService;
        this.jdbc = jdbc;
        this.realtimeSessionRegistryProvider = realtimeSessionRegistryProvider;
        this.cacheManagerProvider = cacheManagerProvider;
        this.circuitBreakerRegistryProvider = circuitBreakerRegistryProvider;
        this.outboxServiceProvider = outboxServiceProvider;
        this.backupDirectory = backupDirectory == null ? "" : backupDirectory.strip();
        this.maxBackupAgeHours = maxBackupAgeHours;
        this.retentionSessionsDays = retentionSessionsDays;
        this.retentionTokensDays = retentionTokensDays;
        this.retentionJobsDays = retentionJobsDays;
        this.retentionGithubEventsDays = retentionGithubEventsDays;
    }

    public OperationsHealthResponse health() {
        boolean databaseUp;
        JobQueue.Stats stats = null;
        try {
            Integer one = jdbc.queryForObject("select 1", Integer.class);
            databaseUp = one != null && one == 1;
            stats = jobQueue.stats();
        } catch (DataAccessException ex) {
            databaseUp = false;
        }
        QuartzJobManagementService.SchedulerStatus scheduler = quartzJobs.status();
        boolean schedulerRunning = scheduler.started() && !scheduler.inStandby() && !scheduler.shutdown();
        long queued = stats == null ? 0 : stats.total(BackgroundJob.Status.QUEUED);
        long running = stats == null ? 0 : stats.total(BackgroundJob.Status.RUNNING);
        long failed = stats == null ? 0 : stats.total(BackgroundJob.Status.FAILED);
        long dead = stats == null ? 0 : stats.deadLettered();
        long expired = stats == null ? 0 : stats.expiredLeases();
        String status = !databaseUp ? "DOWN"
                : (expired > 0 || dead > 0 || !schedulerRunning) ? "DEGRADED" : "UP";
        return new OperationsHealthResponse(status, databaseUp, scheduler.started(), scheduler.inStandby(),
                scheduler.jobCount(), queued, running, failed, dead, expired, Instant.now());
    }

    public AdminPageResponse<BackgroundJobResponse> listJobs(
            int page, int size, BackgroundJob.JobKind jobKind, BackgroundJob.Status status, UUID workspaceId, UUID projectId) {
        if (page < 0 || page > 10000) {
            throw OperationsException.validationFailed("Page index out of bounds (0..10000)");
        }
        if (size < 1 || size > 100) {
            throw OperationsException.validationFailed("Page size out of bounds (1..100)");
        }
        if (jobKind != null && JobQueue.NON_DISPATCHABLE_KINDS.contains(jobKind)) {
            throw OperationsException.validationFailed("Job kind is not visible to operators");
        }
        Page<BackgroundJob> jobs = jobRepository.searchForAdmin(jobKind, status, workspaceId, projectId,
                JobQueue.NON_DISPATCHABLE_KINDS,
                PageRequest.of(page, size, Sort.by(Sort.Order.desc("createdAt"), Sort.Order.asc("id"))));
        List<BackgroundJobResponse> items = jobs.getContent().stream()
                .map(job -> BackgroundJobResponse.from(job, JobQueue.MAX_ATTEMPTS))
                .toList();
        return new AdminPageResponse<>(items, page, size, jobs.getTotalElements(), jobs.getTotalPages(), null, null);
    }

    public BackgroundJobResponse retryJob(UUID jobId, SessionService.Principal actor) {
        BackgroundJob job = jobRepository.findById(jobId)
                .filter(found -> !JobQueue.NON_DISPATCHABLE_KINDS.contains(found.getJobKind()))
                .orElseThrow(() -> OperationsException.notFound("Background job not found"));
        if (job.getStatus() != BackgroundJob.Status.FAILED) {
            throw OperationsException.stateTransitionInvalid("Only FAILED jobs can be retried");
        }
        if (!jobQueue.retryFailed(jobId)) {
            throw OperationsException.stateTransitionInvalid("Job changed state concurrently; reload and retry");
        }
        auditLogService.record(actor.userId(), "BACKGROUND_JOB_RETRIED", "background_job", jobId,
                Map.of("jobKind", job.getJobKind().name(), "previousAttempts", job.getAttempts()));
        BackgroundJob reloaded = jobRepository.findById(jobId)
                .orElseThrow(() -> OperationsException.notFound("Background job not found"));
        return BackgroundJobResponse.from(reloaded, JobQueue.MAX_ATTEMPTS);
    }

    public OperationsRealtimeResponse realtime() {
        RealtimeSessionRegistry registry = realtimeSessionRegistryProvider == null
                ? null
                : realtimeSessionRegistryProvider.getIfAvailable();
        if (registry == null) {
            return new OperationsRealtimeResponse(0, 0, 0, 0, Instant.now());
        }
        return new OperationsRealtimeResponse(
                registry.activeWebSocketSessionCount(),
                registry.activeAuthenticatedSessionCount(),
                registry.activeUserCount(),
                registry.getMaxSessionsPerUser(),
                Instant.now()
        );
    }

    public CacheStatsResponse cacheStats() {
        DevSphereCacheManager cacheManager = cacheManagerProvider == null
                ? null
                : cacheManagerProvider.getIfAvailable();
        if (cacheManager == null) {
            return new CacheStatsResponse(false, "DISABLED", 0, 0, 0, 0, 0, List.of(), Instant.now());
        }
        return CacheStatsResponse.from(cacheManager.stats());
    }

    public CacheEvictResponse evictCaches(String cacheName, String key, SessionService.Principal actor) {
        if (actor == null) {
            throw OperationsException.validationFailed("Authentication required");
        }
        String targetCache = cacheName != null && !cacheName.isBlank() ? cacheName.strip() : null;
        String targetKey = key != null && !key.isBlank() ? key.strip() : null;
        if (targetKey != null && targetKey.length() > 256) {
            throw OperationsException.validationFailed("Cache key exceeds 256 characters");
        }

        DevSphereCacheManager cacheManager = cacheManagerProvider == null
                ? null
                : cacheManagerProvider.getIfAvailable();
        if (cacheManager == null) {
            throw OperationsException.validationFailed("Cache manager is not available");
        }

        String scope;
        List<String> evictedCaches;
        if (targetCache != null) {
            Cache cache = cacheManager.getCache(targetCache);
            if (cache == null) {
                throw OperationsException.validationFailed("Unknown cache: " + targetCache);
            }
            if (targetKey != null) {
                cache.evict(targetKey);
                scope = "ENTRY";
            } else {
                cache.clear();
                scope = "CACHE";
            }
            evictedCaches = List.of(targetCache);
        } else if (targetKey != null) {
            List<String> names = List.copyOf(cacheManager.getCacheNames());
            for (String name : names) {
                Cache cache = cacheManager.getCache(name);
                if (cache != null) {
                    cache.evict(targetKey);
                }
            }
            scope = "ENTRY";
            evictedCaches = names;
        } else {
            evictedCaches = List.copyOf(cacheManager.getCacheNames());
            cacheManager.evictAll();
            scope = "ALL";
        }

        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("scope", scope);
        metadata.put("evictedCaches", evictedCaches);
        if (targetCache != null) {
            metadata.put("cacheName", targetCache);
        }
        if (targetKey != null) {
            metadata.put("key", targetKey);
        }
        auditLogService.record(actor.userId(), "OPERATIONS_CACHE_EVICTED", "cache", null, metadata);
        return new CacheEvictResponse(scope, evictedCaches, targetKey, Instant.now());
    }

    public ResilienceStatusResponse resilienceStatus() {
        IntegrationCircuitBreakerRegistry registry = circuitBreakerRegistryProvider == null
                ? null
                : circuitBreakerRegistryProvider.getIfAvailable();
        if (registry == null) {
            return new ResilienceStatusResponse(List.of(), Instant.now());
        }
        return ResilienceStatusResponse.from(registry.listSnapshots());
    }

    public ResilienceStatusResponse.BreakerStatus resetCircuitBreaker(String name, SessionService.Principal actor) {
        if (actor == null) {
            throw OperationsException.validationFailed("Authentication required");
        }
        String normalized = IntegrationCircuitBreakerRegistry.normalize(name);
        if (normalized == null) {
            throw OperationsException.validationFailed("Integration name must not be blank");
        }
        IntegrationCircuitBreakerRegistry registry = circuitBreakerRegistryProvider == null
                ? null
                : circuitBreakerRegistryProvider.getIfAvailable();
        if (registry == null) {
            throw OperationsException.validationFailed("Circuit breaker registry is not available");
        }
        IntegrationCircuitBreaker breaker = registry.get(normalized);
        if (breaker == null) {
            throw OperationsException.notFound("Unknown resilience integration: " + normalized);
        }
        breaker.reset();
        auditLogService.record(actor.userId(), "CIRCUIT_BREAKER_RESET", "resilience_breaker", null,
                Map.of("integration", normalized));
        return ResilienceStatusResponse.BreakerStatus.from(breaker.snapshot());
    }

    @Transactional
    public BackgroundJobResponse requeueJob(UUID jobId, SessionService.Principal actor) {
        if (actor == null) {
            throw OperationsException.validationFailed("Authentication required");
        }
        List<LockedJobSnapshot> found = jdbc.query("""
                SELECT id, job_kind, status, workspace_id, project_id, attempts, payload::text AS payload_json
                FROM background_jobs
                WHERE id = ?
                FOR UPDATE
                """,
                (rs, rowNum) -> new LockedJobSnapshot(
                        rs.getObject("id", UUID.class),
                        BackgroundJob.JobKind.valueOf(rs.getString("job_kind")),
                        BackgroundJob.Status.valueOf(rs.getString("status")),
                        rs.getObject("workspace_id", UUID.class),
                        rs.getObject("project_id", UUID.class),
                        rs.getInt("attempts"),
                        rs.getString("payload_json")
                ),
                jobId
        );
        if (found.isEmpty() || JobQueue.NON_DISPATCHABLE_KINDS.contains(found.get(0).kind())) {
            throw OperationsException.notFound("Background job not found");
        }
        LockedJobSnapshot job = found.get(0);
        if (job.status() != BackgroundJob.Status.FAILED) {
            throw OperationsException.stateTransitionInvalid("Only FAILED jobs can be requeued");
        }
        if (!jobQueue.requeueFailed(jobId)) {
            throw OperationsException.stateTransitionInvalid("Job changed state concurrently; reload and retry");
        }

        if (job.kind() == BackgroundJob.JobKind.WEBHOOK_RETRY) {
            UUID githubEventId = extractGithubEventId(job.payloadJson());
            if (githubEventId != null) {
                jdbc.update("""
                        UPDATE github_events
                        SET process_status = 'RECEIVED',
                            attempts = 0,
                            processed_at = NULL,
                            updated_at = clock_timestamp(),
                            version = version + 1
                        WHERE id = ?
                          AND process_status <> 'DONE'
                          AND (process_status = 'FAILED' OR attempts >= ?)
                        """,
                        githubEventId,
                        WebhookRetryJobHandler.MAX_EVENT_ATTEMPTS
                );
            }
        }

        UUID auditWorkspaceId = job.workspaceId();
        UUID auditProjectId = auditWorkspaceId != null ? job.projectId() : null;
        auditLogService.record(new AuditLogService.AuditEvent(
                auditWorkspaceId,
                auditProjectId,
                actor.userId(),
                "BACKGROUND_JOB_REQUEUED",
                "background_job",
                jobId,
                Map.of("status", job.status().name(), "attempts", job.attempts()),
                Map.of("status", BackgroundJob.Status.QUEUED.name(), "attempts", 0),
                Map.of("jobKind", job.kind().name(), "previousAttempts", job.attempts())
        ));

        return jdbc.queryForObject("""
                SELECT id, job_kind, status, workspace_id, project_id, requested_by, idempotency_key,
                       attempts, scheduled_at, started_at, finished_at, locked_by, locked_until,
                       last_error, created_at, updated_at
                FROM background_jobs
                WHERE id = ?
                """,
                OperationsAdminService::mapBackgroundJobResponse,
                jobId
        );
    }

    private static UUID extractGithubEventId(String payloadJson) {
        if (payloadJson == null || payloadJson.isBlank()) {
            return null;
        }
        try {
            JsonNode root = JSON.readTree(payloadJson);
            JsonNode node = root.get("githubEventId");
            if (node != null && node.isTextual() && !node.asText().isBlank()) {
                return UUID.fromString(node.asText().trim());
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static BackgroundJobResponse mapBackgroundJobResponse(ResultSet rs, int rowNum) throws SQLException {
        return new BackgroundJobResponse(
                rs.getObject("id", UUID.class),
                rs.getString("job_kind"),
                rs.getString("status"),
                rs.getObject("workspace_id", UUID.class),
                rs.getObject("project_id", UUID.class),
                rs.getObject("requested_by", UUID.class),
                rs.getString("idempotency_key"),
                rs.getInt("attempts"),
                JobQueue.MAX_ATTEMPTS,
                toInstant(rs.getTimestamp("scheduled_at")),
                toInstant(rs.getTimestamp("started_at")),
                toInstant(rs.getTimestamp("finished_at")),
                rs.getString("locked_by"),
                toInstant(rs.getTimestamp("locked_until")),
                rs.getString("last_error"),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("updated_at"))
        );
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }

    private record LockedJobSnapshot(
            UUID id,
            BackgroundJob.JobKind kind,
            BackgroundJob.Status status,
            UUID workspaceId,
            UUID projectId,
            int attempts,
            String payloadJson
    ) {}

    public DispatchResultResponse dispatch(int maxJobs, BackgroundJob.JobKind jobKind, SessionService.Principal actor) {
        OutboxDispatcherService.DispatchSummary summary = jobKind == null
                ? dispatcher.dispatchBatch(maxJobs)
                : dispatcher.dispatchKind(jobKind, maxJobs);
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("maxJobs", maxJobs);
        metadata.put("jobKind", jobKind == null ? "ALL" : jobKind.name());
        metadata.put("claimed", summary.claimed());
        metadata.put("failed", summary.failed());
        auditLogService.record(actor.userId(), "BACKGROUND_JOBS_DISPATCHED", "background_job", null, metadata);
        return new DispatchResultResponse(summary.claimed(), summary.succeeded(), summary.failed(),
                summary.deadLettered(), summary.processedByKind(), summary.durationMillis());
    }

    public JobQueueStatsResponse stats() {
        JobQueue.Stats stats = jobQueue.stats();
        return new JobQueueStatsResponse(stats.countsByKindAndStatus(), stats.totalsByStatus(),
                stats.expiredLeases(), stats.deadLettered(), stats.oldestQueuedAt(), Instant.now());
    }

    public List<QuartzTriggerResponse> triggers() {
        return quartzJobs.listTriggers().stream().map(OperationsAdminService::toResponse).toList();
    }

    public QuartzTriggerResponse triggerJob(String jobName, SessionService.Principal actor) {
        return toResponse(quartzJobs.triggerJob(jobName, actor));
    }

    public static List<String> jobNames() {
        return QuartzSchedulerConfig.JOB_NAMES;
    }

    private static QuartzTriggerResponse toResponse(QuartzJobManagementService.TriggerInfo info) {
        return new QuartzTriggerResponse(info.jobName(), info.triggerName(), info.group(), info.description(),
                info.cronExpression(), info.timeZone(), info.state(), info.nextFireTime(), info.previousFireTime());
    }

    public BackupStatusResponse backupStatus() {
        Long databaseSizeBytes = jdbc.queryForObject("SELECT pg_database_size(current_database())", Long.class);
        Integer tableCount = jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'",
                Integer.class);
        List<BackgroundJobResponse> recentBackupJobs = jdbc.query("""
                SELECT id, job_kind, status, workspace_id, project_id, requested_by, idempotency_key,
                       attempts, scheduled_at, started_at, finished_at, locked_by, locked_until,
                       last_error, created_at, updated_at
                FROM background_jobs
                WHERE job_kind = 'BACKUP_CHECK'
                ORDER BY created_at DESC, id ASC
                LIMIT 10
                """,
                OperationsAdminService::mapBackgroundJobResponse
        );

        boolean configured = !backupDirectory.isEmpty();
        List<BackupStatusResponse.BackupArtifact> artifacts = configured
                ? inspectBackupDirectory(backupDirectory)
                : List.of();

        Instant now = Instant.now();
        Instant latestBackupAt = artifacts.isEmpty() ? null : artifacts.getFirst().lastModifiedAt();
        Long latestBackupAgeSeconds = latestBackupAt == null ? null : Math.max(0L, Duration.between(latestBackupAt, now).toSeconds());

        String status;
        if (!configured) {
            status = "UNCONFIGURED";
        } else if (artifacts.isEmpty()) {
            status = "MISSING";
        } else {
            BackupStatusResponse.BackupArtifact newest = artifacts.getFirst();
            Duration age = Duration.between(newest.lastModifiedAt(), now);
            boolean artifactValid = newest.sizeBytes() > 0 && (!newest.sha256Present() || newest.sha256() != null);
            BackgroundJobResponse latestJob = recentBackupJobs.isEmpty() ? null : recentBackupJobs.getFirst();
            boolean latestJobFailedAfterNewest = latestJob != null
                    && "FAILED".equals(latestJob.status())
                    && latestJob.finishedAt() != null
                    && !latestJob.finishedAt().isBefore(newest.lastModifiedAt());
            if (age.compareTo(Duration.ofHours(maxBackupAgeHours)) > 0) {
                status = "STALE";
            } else if (tableCount == null || tableCount < BackupCheckJobHandler.MIN_EXPECTED_TABLES
                    || !artifactValid || latestJobFailedAfterNewest) {
                status = "DEGRADED";
            } else {
                status = "HEALTHY";
            }
        }

        return new BackupStatusResponse(
                status,
                configured,
                maxBackupAgeHours,
                databaseSizeBytes,
                tableCount,
                latestBackupAt,
                latestBackupAgeSeconds,
                artifacts,
                recentBackupJobs,
                now
        );
    }

    public BackupStatusResponse verifyBackupNow(SessionService.Principal actor) {
        if (actor == null) {
            throw OperationsException.validationFailed("Authentication required");
        }
        OutboxService outbox = outboxServiceProvider == null ? null : outboxServiceProvider.getIfAvailable();
        if (outbox == null) {
            outbox = new OutboxService(jdbc);
        }
        String key = OutboxService.idempotencyKey("backup-check", "manual", UUID.randomUUID().toString());
        OutboxService.EnqueueResult enqueued = outbox.enqueueJob(new OutboxService.EnqueueRequest(
                BackgroundJob.JobKind.BACKUP_CHECK,
                null,
                null,
                actor.userId(),
                key,
                Map.of("trigger", "ADMIN_VERIFY", "requestedBy", actor.userId().toString()),
                null
        ));

        OutboxDispatcherService.DispatchSummary summary = null;
        String dispatchError = null;
        try {
            summary = dispatcher.dispatchKind(BackgroundJob.JobKind.BACKUP_CHECK, 1);
        } catch (RuntimeException ex) {
            dispatchError = ex.getClass().getSimpleName();
        }

        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("jobId", enqueued.jobId().toString());
        metadata.put("claimed", summary == null ? 0 : summary.claimed());
        metadata.put("succeeded", summary == null ? 0 : summary.succeeded());
        metadata.put("failed", summary == null ? 0 : summary.failed());
        if (dispatchError != null) {
            metadata.put("dispatchError", dispatchError);
        }
        auditLogService.record(actor.userId(), "BACKUP_CHECK_TRIGGERED", "background_job", enqueued.jobId(), metadata);

        return backupStatus();
    }

    @Transactional
    public RetentionPurgeResponse purgeExpiredOperationsData(SessionService.Principal actor) {
        if (actor == null) {
            throw OperationsException.validationFailed("Authentication required");
        }
        int batchLimit = DEFAULT_RETENTION_BATCH_LIMIT;
        int deletedSessions = jdbc.update("""
                DELETE FROM auth_sessions
                WHERE id IN (
                    SELECT id FROM auth_sessions
                    WHERE expires_at < now() - (? * interval '1 day')
                       OR (revoked_at IS NOT NULL AND revoked_at < now() - (? * interval '1 day'))
                    ORDER BY id
                    LIMIT ?
                )
                """, retentionSessionsDays, retentionSessionsDays, batchLimit);

        int deletedTokens = jdbc.update("""
                DELETE FROM auth_tokens
                WHERE id IN (
                    SELECT id FROM auth_tokens
                    WHERE expires_at < now() - (? * interval '1 day')
                       OR (used_at IS NOT NULL AND used_at < now() - (? * interval '1 day'))
                    ORDER BY id
                    LIMIT ?
                )
                """, retentionTokensDays, retentionTokensDays, batchLimit);

        int deletedJobs = jdbc.update("""
                DELETE FROM background_jobs
                WHERE id IN (
                    SELECT id FROM background_jobs
                    WHERE (status = 'SUCCESS' OR (status = 'FAILED' AND attempts >= ?))
                      AND coalesce(finished_at, updated_at, created_at) < now() - (? * interval '1 day')
                    ORDER BY id
                    LIMIT ?
                )
                """, JobQueue.MAX_ATTEMPTS, retentionJobsDays, batchLimit);

        int deletedGithubEvents = jdbc.update("""
                DELETE FROM github_events
                WHERE id IN (
                    SELECT id FROM github_events
                    WHERE process_status = 'DONE'
                      AND processed_at IS NOT NULL
                      AND processed_at < now() - (? * interval '1 day')
                    ORDER BY id
                    LIMIT ?
                )
                """, retentionGithubEventsDays, batchLimit);

        long totalDeleted = (long) deletedSessions + deletedTokens + deletedJobs + deletedGithubEvents;
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("deletedAuthSessions", deletedSessions);
        metadata.put("deletedAuthTokens", deletedTokens);
        metadata.put("deletedBackgroundJobs", deletedJobs);
        metadata.put("deletedGithubEvents", deletedGithubEvents);
        metadata.put("totalDeleted", totalDeleted);
        metadata.put("sessionsDays", retentionSessionsDays);
        metadata.put("tokensDays", retentionTokensDays);
        metadata.put("jobsDays", retentionJobsDays);
        metadata.put("githubEventsDays", retentionGithubEventsDays);
        metadata.put("batchLimit", batchLimit);

        auditLogService.record(actor.userId(), "OPERATIONS_RETENTION_PURGED", "operations_maintenance", null, metadata);

        return new RetentionPurgeResponse(
                deletedSessions,
                deletedTokens,
                deletedJobs,
                deletedGithubEvents,
                totalDeleted,
                retentionSessionsDays,
                retentionTokensDays,
                retentionJobsDays,
                retentionGithubEventsDays,
                batchLimit,
                Instant.now()
        );
    }

    private List<BackupStatusResponse.BackupArtifact> inspectBackupDirectory(String configuredDir) {
        try {
            Path realDir = Path.of(configuredDir).toRealPath();
            if (!Files.isDirectory(realDir)) {
                return List.of();
            }
            List<BackupCandidate> candidates;
            try (Stream<Path> stream = Files.list(realDir)) {
                candidates = stream
                        .filter(Files::isRegularFile)
                        .map(path -> toCandidate(realDir, path))
                        .filter(c -> c != null)
                        .sorted(Comparator.comparing(BackupCandidate::lastModifiedAt).reversed()
                                .thenComparing(BackupCandidate::filename, Comparator.reverseOrder()))
                        .limit(MAX_LISTED_BACKUP_ARTIFACTS)
                        .toList();
            }
            return candidates.stream()
                    .map(c -> buildArtifact(realDir, c.filename(), c.sizeBytes(), c.lastModifiedAt()))
                    .toList();
        } catch (IOException | RuntimeException ex) {
            return List.of();
        }
    }

    private static BackupCandidate toCandidate(Path realDir, Path path) {
        try {
            String filename = path.getFileName().toString();
            if (!BACKUP_FILENAME_PATTERN.matcher(filename).matches()) {
                return null;
            }
            Path realFile = path.toRealPath();
            if (realFile.getParent() == null || !realFile.getParent().equals(realDir) || !Files.isRegularFile(realFile)) {
                return null;
            }
            return new BackupCandidate(
                    realFile,
                    filename,
                    Files.size(realFile),
                    Files.getLastModifiedTime(realFile).toInstant()
            );
        } catch (IOException ex) {
            return null;
        }
    }

    private record BackupCandidate(Path path, String filename, long sizeBytes, Instant lastModifiedAt) {}

    private static BackupStatusResponse.BackupArtifact buildArtifact(
            Path realDir, String filename, long sizeBytes, Instant lastModifiedAt) {
        String shaContent = readSafeSibling(realDir, filename + ".sha256");
        boolean shaPresent = shaContent != null;
        String sha256 = parseSha256(shaContent);

        String base = filename.substring(0, filename.length() - ".dump.enc".length());
        String metaContent = readSafeSibling(realDir, base + ".meta.json");
        boolean metaPresent = metaContent != null;
        String encryption = null;
        String database = null;
        String timestamp = null;
        if (metaContent != null) {
            try {
                JsonNode root = JSON.readTree(metaContent);
                if (root != null && root.isObject()) {
                    encryption = safeText(root, "encryption");
                    database = safeText(root, "database");
                    timestamp = safeText(root, "timestamp");
                    if (sha256 == null) {
                        String metaSha = safeText(root, "sha256");
                        if (metaSha != null && SHA256_HEX_PATTERN.matcher(metaSha).matches()) {
                            sha256 = metaSha;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return new BackupStatusResponse.BackupArtifact(
                filename,
                sizeBytes,
                lastModifiedAt,
                sha256,
                shaPresent,
                metaPresent,
                encryption,
                database,
                timestamp
        );
    }

    private static String readSafeSibling(Path realDir, String siblingName) {
        if (siblingName == null || siblingName.contains("/") || siblingName.contains("\\") || siblingName.contains("..")) {
            return null;
        }
        try {
            Path candidate = realDir.resolve(siblingName).normalize();
            if (candidate.getParent() == null || !candidate.getParent().equals(realDir) || !Files.isRegularFile(candidate)) {
                return null;
            }
            Path realSibling = candidate.toRealPath();
            if (realSibling.getParent() == null || !realSibling.getParent().equals(realDir)) {
                return null;
            }
            if (Files.size(realSibling) > MAX_SIDECAR_BYTES) {
                return null;
            }
            return Files.readString(realSibling, StandardCharsets.UTF_8);
        } catch (IOException ex) {
            return null;
        }
    }

    private static String parseSha256(String shaContent) {
        if (shaContent == null || shaContent.isBlank()) {
            return null;
        }
        String firstToken = shaContent.strip().split("\\s+", 2)[0];
        return SHA256_HEX_PATTERN.matcher(firstToken).matches() ? firstToken : null;
    }

    private static String safeText(JsonNode root, String field) {
        JsonNode node = root.get(field);
        if (node == null || !node.isTextual()) {
            return null;
        }
        String value = node.asText().strip();
        return value.isEmpty() || value.length() > 120 ? null : value;
    }
}
