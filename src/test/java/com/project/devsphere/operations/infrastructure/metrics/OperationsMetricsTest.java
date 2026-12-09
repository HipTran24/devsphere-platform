package com.project.devsphere.operations.infrastructure.metrics;

import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.persistence.JobQueue;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreakerRegistry;
import com.project.devsphere.sharedkernel.resilience.ResilienceProperties;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class OperationsMetricsTest {

    private SimpleMeterRegistry registry;
    private JobQueue queue;
    private MutableClock clock;
    private OperationsMetrics metrics;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        registry = new SimpleMeterRegistry();
        queue = mock(JobQueue.class);
        ObjectProvider<JobQueue> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(queue);
        clock = new MutableClock(Instant.parse("2026-11-23T00:00:00Z"));
        metrics = new OperationsMetrics(registry, provider, clock);
    }

    private static JobQueue.Stats stats(long queued, long running, long failed) {
        return stats(queued, running, failed, 0, 0);
    }

    private static JobQueue.Stats stats(long queued, long running, long failed, long expiredLeases, long deadLettered) {
        return new JobQueue.Stats(
                Map.of(),
                Map.of("QUEUED", queued, "RUNNING", running, "FAILED", failed, "SUCCESS", 0L),
                expiredLeases,
                deadLettered,
                null);
    }

    @Test
    void quartzExecutionsAreCountedPerJobAndOutcomeWithDuration() {
        metrics.recordQuartzJob("nightlyBackupCheck", true, TimeUnit.MILLISECONDS.toNanos(250));
        metrics.recordQuartzJob("nightlyBackupCheck", true, TimeUnit.MILLISECONDS.toNanos(150));
        metrics.recordQuartzJob("nightlyBackupCheck", false, 1_000);

        assertThat(registry.get(OperationsMetrics.QUARTZ_JOB_EXECUTIONS)
                .tags("job", "nightlyBackupCheck", "quartz_job", "nightlyBackupCheck", "outcome", "success")
                .counter().count())
                .isEqualTo(2.0);
        assertThat(registry.get(OperationsMetrics.QUARTZ_JOB_EXECUTIONS)
                .tags("quartz_job", "nightlyBackupCheck", "outcome", "failure")
                .counter().count())
                .isEqualTo(1.0);
        var timer = registry.get(OperationsMetrics.QUARTZ_JOB_DURATION)
                .tags("job", "nightlyBackupCheck", "quartz_job", "nightlyBackupCheck").timer();
        assertThat(timer.count()).isEqualTo(3);
        assertThat(timer.totalTime(TimeUnit.MILLISECONDS)).isGreaterThanOrEqualTo(400.0);
    }

    @Test
    void outboxWebhookAuditAndSolverMetersUseBoundedTags() {
        metrics.recordOutboxDispatch(BackgroundJob.JobKind.OUTBOX_EVENT, "success");
        metrics.recordOutboxDispatch(BackgroundJob.JobKind.OUTBOX_EVENT, "retry");
        metrics.recordOutboxDispatch(null, null);
        metrics.recordWebhookFailure("invalid signature!");
        metrics.recordAuditEvent("quartz_job");
        metrics.recordSolverRun("cp-sat", "OPTIMAL", TimeUnit.SECONDS.toNanos(2));

        assertThat(registry.get(OperationsMetrics.OUTBOX_DISPATCHED).tags("kind", "OUTBOX_EVENT", "outcome", "success").counter().count()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.OUTBOX_DISPATCHED).tags("kind", "unknown", "outcome", "unknown").counter().count()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.WEBHOOK_FAILURES).tag("reason", "invalid_signature_").counter().count()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.AUDIT_EVENTS).tag("entity_type", "quartz_job").counter().count()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.SOLVER_DURATION).tags("solver", "cp-sat", "status", "OPTIMAL").timer().totalTime(TimeUnit.SECONDS))
                .isEqualTo(2.0);
    }

    @Test
    void queueGaugesAreCachedAndRefreshedAfterTtl() {
        when(queue.stats()).thenReturn(stats(4, 2, 1, 3, 5), stats(10, 0, 3, 1, 2));

        assertThat(registry.get(OperationsMetrics.JOBS_QUEUED).gauge().value()).isEqualTo(4.0);
        assertThat(registry.get(OperationsMetrics.JOBS_RUNNING).gauge().value()).isEqualTo(2.0);
        assertThat(registry.get(OperationsMetrics.JOBS_FAILED).gauge().value()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.JOBS_EXPIRED_LEASES).gauge().value()).isEqualTo(3.0);
        assertThat(registry.get(OperationsMetrics.JOBS_DEAD_LETTERED).gauge().value()).isEqualTo(5.0);
        verify(queue, times(1)).stats();

        clock.advanceSeconds(OperationsMetrics.QUEUE_SNAPSHOT_TTL.toSeconds() + 1);
        assertThat(registry.get(OperationsMetrics.JOBS_QUEUED).gauge().value()).isEqualTo(10.0);
        assertThat(registry.get(OperationsMetrics.JOBS_FAILED).gauge().value()).isEqualTo(3.0);
        assertThat(registry.get(OperationsMetrics.JOBS_EXPIRED_LEASES).gauge().value()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.JOBS_DEAD_LETTERED).gauge().value()).isEqualTo(2.0);
        verify(queue, times(2)).stats();
    }

    @Test
    void queueGaugesKeepLastValuesWhenDatabaseFails() {
        metrics.updateQueue(stats(7, 1, 0, 2, 4));
        clock.advanceSeconds(60);
        when(queue.stats()).thenThrow(new IllegalStateException("database down"));

        assertThat(registry.get(OperationsMetrics.JOBS_QUEUED).gauge().value()).isEqualTo(7.0);
        assertThat(registry.get(OperationsMetrics.JOBS_EXPIRED_LEASES).gauge().value()).isEqualTo(2.0);
        assertThat(registry.get(OperationsMetrics.JOBS_DEAD_LETTERED).gauge().value()).isEqualTo(4.0);
    }

    @Test
    void externalCallAndCircuitBreakerMetersTrackBoundedTagsAndStates() {
        metrics.recordExternalCall("ai", "success", TimeUnit.MILLISECONDS.toNanos(120));
        metrics.recordExternalCall("github", "failure", TimeUnit.MILLISECONDS.toNanos(40));
        metrics.recordExternalCall("slack", "timeout", 5_000L);

        assertThat(registry.get(OperationsMetrics.EXTERNAL_REQUESTS)
                .tags("integration", "ai", "outcome", "success").counter().count()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.EXTERNAL_REQUESTS)
                .tags("integration", "github", "outcome", "failure").counter().count()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.EXTERNAL_REQUESTS)
                .tags("integration", "unknown", "outcome", "unknown").counter().count()).isEqualTo(1.0);
        assertThat(registry.get(OperationsMetrics.EXTERNAL_DURATION)
                .tags("integration", "ai", "outcome", "success").timer().totalTime(TimeUnit.MILLISECONDS))
                .isEqualTo(120.0);

        ResilienceProperties props = new ResilienceProperties();
        props.setAi(new ResilienceProperties.Policy(true, 1, 5_000L, 2));
        props.setGithub(new ResilienceProperties.Policy(true, 2, 5_000L, 2));
        IntegrationCircuitBreakerRegistry resilienceRegistry = new IntegrationCircuitBreakerRegistry(props, clock);

        metrics.bindCircuitBreakers(null);
        metrics.bindCircuitBreakers(resilienceRegistry);

        assertThat(registry.get(OperationsMetrics.CIRCUIT_BREAKER_STATE).tag("integration", "ai").gauge().value()).isZero();
        assertThat(registry.get(OperationsMetrics.CIRCUIT_BREAKER_STATE).tag("integration", "github").gauge().value()).isZero();

        var aiBreaker = resilienceRegistry.get(IntegrationCircuitBreakerRegistry.AI);
        var p1 = aiBreaker.tryAcquire();
        aiBreaker.recordFailure(p1, TimeUnit.MILLISECONDS.toNanos(30));
        assertThat(registry.get(OperationsMetrics.CIRCUIT_BREAKER_STATE).tag("integration", "ai").gauge().value())
                .isEqualTo(2.0);
        assertThat(registry.get(OperationsMetrics.EXTERNAL_REQUESTS)
                .tags("integration", "ai", "outcome", "failure").counter().count()).isEqualTo(1.0);

        // Short-circuited while OPEN
        assertThat(aiBreaker.tryAcquire().isAllowed()).isFalse();
        assertThat(registry.get(OperationsMetrics.EXTERNAL_REQUESTS)
                .tags("integration", "ai", "outcome", "short_circuited").counter().count()).isEqualTo(1.0);

        // Advance past cooldown -> HALF_OPEN (1) on probe acquire -> CLOSED (0) on success
        clock.advanceSeconds(6);
        var probe = aiBreaker.tryAcquire();
        assertThat(probe.isAllowed()).isTrue();
        assertThat(registry.get(OperationsMetrics.CIRCUIT_BREAKER_STATE).tag("integration", "ai").gauge().value())
                .isEqualTo(1.0);
        aiBreaker.recordSuccess(probe, TimeUnit.MILLISECONDS.toNanos(25));
        assertThat(registry.get(OperationsMetrics.CIRCUIT_BREAKER_STATE).tag("integration", "ai").gauge().value())
                .isZero();
    }

    @Test
    void backupTimestampGaugeReportsEpochSeconds() {
        assertThat(registry.get(OperationsMetrics.BACKUP_LAST_SUCCESS).gauge().value()).isZero();
        metrics.recordBackupSuccess(Instant.parse("2026-11-23T02:00:05Z"));
        assertThat(registry.get(OperationsMetrics.BACKUP_LAST_SUCCESS).gauge().value())
                .isEqualTo((double) Instant.parse("2026-11-23T02:00:05Z").getEpochSecond());
    }

    @Test
    @SuppressWarnings("unchecked")
    void prometheusExpositionUsesTheDocumentedMetricNames() {
        PrometheusMeterRegistry prometheus = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        ObjectProvider<JobQueue> provider = mock(ObjectProvider.class);
        OperationsMetrics exported = new OperationsMetrics(prometheus, provider, Clock.systemUTC());
        exported.recordQuartzJob("outboxDispatch", true, 1_000_000);
        exported.recordOutboxDispatch(BackgroundJob.JobKind.BACKUP_CHECK, "success");
        exported.recordWebhookFailure("invalid_signature");
        exported.recordAuditEvent("background_job");
        exported.recordSolverRun("greedy", "FEASIBLE", 5_000_000);
        exported.recordBackupSuccess(Instant.now());
        exported.recordExternalCall("ai", "success", 2_000_000);
        exported.bindCircuitBreakers(new IntegrationCircuitBreakerRegistry(new ResilienceProperties(), Clock.systemUTC()));

        String scrape = prometheus.scrape();
        assertThat(scrape).contains(
                OperationsMetrics.PROMETHEUS_QUARTZ_JOB_EXECUTIONS + "{",
                "quartz_job=\"outboxDispatch\"",
                OperationsMetrics.PROMETHEUS_OUTBOX_DISPATCHED + "{",
                OperationsMetrics.PROMETHEUS_WEBHOOK_FAILURES + "{",
                OperationsMetrics.PROMETHEUS_AUDIT_EVENTS + "{",
                OperationsMetrics.PROMETHEUS_QUARTZ_JOB_DURATION + "_count{",
                OperationsMetrics.PROMETHEUS_SOLVER_DURATION + "_count{",
                OperationsMetrics.PROMETHEUS_JOBS_QUEUED + " ",
                OperationsMetrics.PROMETHEUS_JOBS_RUNNING + " ",
                OperationsMetrics.PROMETHEUS_JOBS_FAILED + " ",
                OperationsMetrics.PROMETHEUS_JOBS_DEAD_LETTERED + " ",
                OperationsMetrics.PROMETHEUS_JOBS_EXPIRED_LEASES + " ",
                OperationsMetrics.PROMETHEUS_BACKUP_LAST_SUCCESS + " ",
                OperationsMetrics.PROMETHEUS_EXTERNAL_REQUESTS + "{",
                OperationsMetrics.PROMETHEUS_EXTERNAL_DURATION + "_bucket{",
                OperationsMetrics.PROMETHEUS_CIRCUIT_BREAKER_STATE + "{");
    }

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advanceSeconds(long seconds) {
            now = now.plusSeconds(seconds);
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
