package com.project.devsphere.operations.infrastructure.metrics;

import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.persistence.JobQueue;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Operations telemetry published through Micrometer (and therefore {@code /actuator/prometheus}).
 *
 * <p>Meter names use Micrometer dot notation; the Prometheus registry renders them as the names in
 * the {@code PROMETHEUS_*} constants. Tags are restricted to small, bounded vocabularies.</p>
 */
@Component
public class OperationsMetrics {

    public static final String QUARTZ_JOB_EXECUTIONS = "devsphere.quartz.job.executions";
    public static final String OUTBOX_DISPATCHED = "devsphere.outbox.dispatched";
    public static final String WEBHOOK_FAILURES = "devsphere.webhook.failures";
    public static final String AUDIT_EVENTS = "devsphere.audit.events";
    public static final String QUARTZ_JOB_DURATION = "devsphere.quartz.job.duration";
    public static final String SOLVER_DURATION = "devsphere.solver.duration";
    public static final String JOBS_QUEUED = "devsphere.jobs.queued";
    public static final String JOBS_RUNNING = "devsphere.jobs.running";
    public static final String JOBS_FAILED = "devsphere.jobs.failed";
    public static final String BACKUP_LAST_SUCCESS = "devsphere.backup.last.success.timestamp";
    public static final String CACHE_REQUESTS = "devsphere.cache.requests";
    public static final String CACHE_EVICTIONS = "devsphere.cache.evictions";
    public static final String SOLVER_ACTIVE_RUNS = "devsphere.solver.active.runs";
    public static final String SOLVER_REJECTED = "devsphere.solver.rejected";

    public static final String PROMETHEUS_QUARTZ_JOB_EXECUTIONS = "devsphere_quartz_job_executions_total";
    public static final String PROMETHEUS_OUTBOX_DISPATCHED = "devsphere_outbox_dispatched_total";
    public static final String PROMETHEUS_WEBHOOK_FAILURES = "devsphere_webhook_failures_total";
    public static final String PROMETHEUS_AUDIT_EVENTS = "devsphere_audit_events_total";
    public static final String PROMETHEUS_QUARTZ_JOB_DURATION = "devsphere_quartz_job_duration_seconds";
    public static final String PROMETHEUS_SOLVER_DURATION = "devsphere_solver_duration_seconds";
    public static final String PROMETHEUS_JOBS_QUEUED = "devsphere_jobs_queued";
    public static final String PROMETHEUS_JOBS_RUNNING = "devsphere_jobs_running";
    public static final String PROMETHEUS_JOBS_FAILED = "devsphere_jobs_failed";
    public static final String PROMETHEUS_BACKUP_LAST_SUCCESS = "devsphere_backup_last_success_timestamp_seconds";
    public static final String PROMETHEUS_CACHE_REQUESTS = "devsphere_cache_requests_total";
    public static final String PROMETHEUS_CACHE_EVICTIONS = "devsphere_cache_evictions_total";
    public static final String PROMETHEUS_SOLVER_ACTIVE_RUNS = "devsphere_solver_active_runs";
    public static final String PROMETHEUS_SOLVER_REJECTED = "devsphere_solver_rejected_total";

    static final Duration QUEUE_SNAPSHOT_TTL = Duration.ofSeconds(15);

    private final MeterRegistry registry;
    private final ObjectProvider<JobQueue> jobQueue;
    private final Clock clock;
    private final AtomicReference<QueueSnapshot> queueSnapshot = new AtomicReference<>(QueueSnapshot.EMPTY);
    private final AtomicLong backupLastSuccessEpochSeconds = new AtomicLong();
    private final AtomicInteger activeSolverRuns = new AtomicInteger();

    @Autowired
    public OperationsMetrics(MeterRegistry registry, ObjectProvider<JobQueue> jobQueue) {
        this(registry, jobQueue, Clock.systemUTC());
    }

    OperationsMetrics(MeterRegistry registry, ObjectProvider<JobQueue> jobQueue, Clock clock) {
        this.registry = registry;
        this.jobQueue = jobQueue;
        this.clock = clock;
        Gauge.builder(JOBS_QUEUED, this, metrics -> metrics.currentQueue().queued())
                .description("Background jobs waiting to be claimed").register(registry);
        Gauge.builder(JOBS_RUNNING, this, metrics -> metrics.currentQueue().running())
                .description("Background jobs currently leased by a worker").register(registry);
        Gauge.builder(JOBS_FAILED, this, metrics -> metrics.currentQueue().failed())
                .description("Background jobs in FAILED state (retrying or dead-lettered)").register(registry);
        Gauge.builder(BACKUP_LAST_SUCCESS, backupLastSuccessEpochSeconds, AtomicLong::doubleValue)
                .description("Unix time of the last successful backup check")
                .baseUnit("seconds")
                .register(registry);
        Gauge.builder(SOLVER_ACTIVE_RUNS, activeSolverRuns, AtomicInteger::doubleValue)
                .description("Number of active CP-SAT solver runs currently holding concurrency permits")
                .register(registry);
    }

    public void recordQuartzJob(String jobName, boolean success, long durationNanos) {
        String job = boundedTag(jobName);
        Counter.builder(QUARTZ_JOB_EXECUTIONS)
                .description("Scheduled operations job runs")
                .tag("job", job)
                .tag("outcome", success ? "success" : "failure")
                .register(registry)
                .increment();
        Timer.builder(QUARTZ_JOB_DURATION)
                .description("Scheduled operations job duration")
                .tag("job", job)
                .register(registry)
                .record(Math.max(durationNanos, 0), TimeUnit.NANOSECONDS);
    }

    /** {@code outcome} is one of success, retry or dead_letter. */
    public void recordOutboxDispatch(BackgroundJob.JobKind kind, String outcome) {
        Counter.builder(OUTBOX_DISPATCHED)
                .description("Background jobs processed by the outbox dispatcher")
                .tag("kind", kind == null ? "unknown" : kind.name())
                .tag("outcome", boundedTag(outcome))
                .register(registry)
                .increment();
    }

    public void recordWebhookFailure(String reason) {
        Counter.builder(WEBHOOK_FAILURES)
                .description("Rejected or failed GitHub webhook deliveries")
                .tag("reason", boundedTag(reason))
                .register(registry)
                .increment();
    }

    public void recordAuditEvent(String entityType) {
        Counter.builder(AUDIT_EVENTS)
                .description("Application audit events recorded")
                .tag("entity_type", boundedTag(entityType))
                .register(registry)
                .increment();
    }

    public void recordSolverRun(String solver, String status, long durationNanos) {
        Timer.builder(SOLVER_DURATION)
                .description("Scheduling solver wall time")
                .tag("solver", boundedTag(solver))
                .tag("status", boundedTag(status))
                .register(registry)
                .record(Math.max(durationNanos, 0), TimeUnit.NANOSECONDS);
    }

    public void incrementActiveSolverRuns() {
        activeSolverRuns.incrementAndGet();
    }

    public void decrementActiveSolverRuns() {
        activeSolverRuns.updateAndGet(cur -> Math.max(0, cur - 1));
    }

    /** Records a solver concurrency rejection using strictly bounded reason tags. */
    public void recordSolverRejected(String reason) {
        Counter.builder(SOLVER_REJECTED)
                .description("Scheduling solver requests rejected due to concurrency guardrails")
                .tag("reason", boundedSolverRejectReason(reason))
                .register(registry)
                .increment();
    }

    private static String boundedSolverRejectReason(String reason) {
        if ("project_busy".equals(reason) || "global_busy".equals(reason)) {
            return reason;
        }
        return "unknown";
    }

    public void recordBackupSuccess(Instant checkedAt) {
        backupLastSuccessEpochSeconds.set((checkedAt == null ? clock.instant() : checkedAt).getEpochSecond());
    }

    /** Records a cache lookup outcome using strictly bounded tag values. */
    public void recordCacheRequest(String cacheName, String outcome) {
        Counter.builder(CACHE_REQUESTS)
                .description("Tiered cache lookup requests")
                .tag("cache", boundedCacheTag(cacheName))
                .tag("outcome", boundedOutcomeTag(outcome))
                .register(registry)
                .increment();
    }

    /** Records a cache eviction using strictly bounded tag values. */
    public void recordCacheEviction(String cacheName) {
        Counter.builder(CACHE_EVICTIONS)
                .description("Tiered cache evictions")
                .tag("cache", boundedCacheTag(cacheName))
                .register(registry)
                .increment();
    }

    private static String boundedCacheTag(String cacheName) {
        if (cacheName == null) {
            return "unknown";
        }
        return switch (cacheName.strip()) {
            case "control-tower-cpm", "project-summary", "workspace-ai-config" -> cacheName.strip();
            default -> "unknown";
        };
    }

    private static String boundedOutcomeTag(String outcome) {
        if (outcome == null) {
            return "unknown";
        }
        return switch (outcome.strip()) {
            case "hit", "miss", "fallback_hit", "error" -> outcome.strip();
            default -> "unknown";
        };
    }

    /** Pushes a fresh queue snapshot (e.g. after a dispatch run) so gauges do not wait for the TTL. */
    public void updateQueue(JobQueue.Stats stats) {
        if (stats != null) {
            queueSnapshot.set(new QueueSnapshot(
                    stats.total(BackgroundJob.Status.QUEUED),
                    stats.total(BackgroundJob.Status.RUNNING),
                    stats.total(BackgroundJob.Status.FAILED),
                    clock.instant()));
        }
    }

    QueueSnapshot currentQueue() {
        QueueSnapshot snapshot = queueSnapshot.get();
        if (snapshot.capturedAt() == null || snapshot.capturedAt().plus(QUEUE_SNAPSHOT_TTL).isBefore(clock.instant())) {
            JobQueue queue = jobQueue.getIfAvailable();
            if (queue != null) {
                try {
                    updateQueue(queue.stats());
                } catch (RuntimeException ex) {
                    // Keep the last known values when the database is briefly unavailable.
                    queueSnapshot.compareAndSet(snapshot, new QueueSnapshot(snapshot.queued(), snapshot.running(),
                            snapshot.failed(), clock.instant()));
                }
            }
            snapshot = queueSnapshot.get();
        }
        return snapshot;
    }

    private static String boundedTag(String value) {
        if (value == null || value.isBlank()) {
            return "unknown";
        }
        String normalized = value.strip();
        normalized = normalized.length() > 64 ? normalized.substring(0, 64) : normalized;
        return normalized.replaceAll("[^A-Za-z0-9_.-]", "_");
    }

    record QueueSnapshot(long queued, long running, long failed, Instant capturedAt) {
        static final QueueSnapshot EMPTY = new QueueSnapshot(0, 0, 0, null);
    }
}
