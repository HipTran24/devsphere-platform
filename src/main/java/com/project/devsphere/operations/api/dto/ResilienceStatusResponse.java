package com.project.devsphere.operations.api.dto;

import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreaker;

import java.time.Instant;
import java.util.List;

/** Snapshot of integration circuit breakers and concurrency bulkheads for operations administrators. */
public record ResilienceStatusResponse(
        List<BreakerStatus> breakers,
        Instant capturedAt
) {

    public record BreakerStatus(
            String name,
            String state,
            int stateCode,
            int consecutiveFailures,
            int failureThreshold,
            long openCooldownMs,
            int maxConcurrentCalls,
            int activeCalls,
            long totalSuccesses,
            long totalFailures,
            long totalShortCircuited,
            long totalBulkheadRejected,
            Instant openedAt
    ) {
        public static BreakerStatus from(IntegrationCircuitBreaker.Snapshot snapshot) {
            return new BreakerStatus(
                    snapshot.name(),
                    snapshot.state().name(),
                    snapshot.stateCode(),
                    snapshot.consecutiveFailures(),
                    snapshot.failureThreshold(),
                    snapshot.openCooldownMs(),
                    snapshot.maxConcurrentCalls(),
                    snapshot.activeCalls(),
                    snapshot.totalSuccesses(),
                    snapshot.totalFailures(),
                    snapshot.totalShortCircuited(),
                    snapshot.totalBulkheadRejected(),
                    snapshot.openedAt()
            );
        }
    }

    public static ResilienceStatusResponse from(List<IntegrationCircuitBreaker.Snapshot> snapshots) {
        List<BreakerStatus> items = snapshots == null
                ? List.of()
                : snapshots.stream().map(BreakerStatus::from).toList();
        return new ResilienceStatusResponse(items, Instant.now());
    }
}
