package com.project.devsphere.sharedkernel.resilience;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Thread-safe, zero-dependency circuit breaker and semaphore bulkhead for external integrations.
 *
 * <p>State transitions follow {@code CLOSED -> OPEN -> HALF_OPEN -> CLOSED}. While {@code HALF_OPEN},
 * an {@link AtomicBoolean} single-probe gate ensures only one probe request runs against a recovering
 * provider while concurrent callers fail fast.</p>
 */
public class IntegrationCircuitBreaker {

    public enum State {
        CLOSED(0),
        HALF_OPEN(1),
        OPEN(2);

        private final int code;

        State(int code) {
            this.code = code;
        }

        public int code() {
            return code;
        }
    }

    public enum AcquireOutcome {
        ALLOWED,
        SHORT_CIRCUITED,
        BULKHEAD_REJECTED
    }

    @FunctionalInterface
    public interface CallListener {
        void onCall(String integration, String outcome, long durationNanos);
    }

    public record Snapshot(
            String name,
            State state,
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
    }

    public static final class AcquireResult {

        private static final AcquireResult SHORT_CIRCUITED_RESULT =
                new AcquireResult(AcquireOutcome.SHORT_CIRCUITED, false, false, 0L);
        private static final AcquireResult BULKHEAD_REJECTED_RESULT =
                new AcquireResult(AcquireOutcome.BULKHEAD_REJECTED, false, false, 0L);

        private final AcquireOutcome outcome;
        private final boolean probe;
        private final boolean semaphoreAcquired;
        private final long generation;
        private final AtomicBoolean released = new AtomicBoolean(false);

        private AcquireResult(AcquireOutcome outcome, boolean probe, boolean semaphoreAcquired, long generation) {
            this.outcome = outcome;
            this.probe = probe;
            this.semaphoreAcquired = semaphoreAcquired;
            this.generation = generation;
        }

        static AcquireResult allowed(boolean probe, boolean semaphoreAcquired, long generation) {
            return new AcquireResult(AcquireOutcome.ALLOWED, probe, semaphoreAcquired, generation);
        }

        static AcquireResult shortCircuited() {
            return SHORT_CIRCUITED_RESULT;
        }

        static AcquireResult bulkheadRejected() {
            return BULKHEAD_REJECTED_RESULT;
        }

        public AcquireOutcome outcome() {
            return outcome;
        }

        public boolean isAllowed() {
            return outcome == AcquireOutcome.ALLOWED;
        }

        public boolean isProbe() {
            return probe;
        }

        boolean semaphoreAcquired() {
            return semaphoreAcquired;
        }

        long generation() {
            return generation;
        }

        boolean markReleased() {
            return released.compareAndSet(false, true);
        }
    }

    private final String name;
    private final boolean enabled;
    private final int failureThreshold;
    private final long openCooldownMs;
    private final int maxConcurrentCalls;
    private final Clock clock;
    private final Semaphore bulkhead;
    private final AtomicBoolean halfOpenProbeInFlight = new AtomicBoolean(false);
    private final AtomicInteger activeCalls = new AtomicInteger(0);
    private final List<CallListener> listeners = new CopyOnWriteArrayList<>();
    private final Object stateLock = new Object();

    private State state = State.CLOSED;
    private int consecutiveFailures = 0;
    private long totalSuccesses = 0L;
    private long totalFailures = 0L;
    private long totalShortCircuited = 0L;
    private long totalBulkheadRejected = 0L;
    private Instant openedAt = null;
    private long generation = 0L;

    public IntegrationCircuitBreaker(String name, ResilienceProperties.Policy policy) {
        this(name, policy, Clock.systemUTC());
    }

    public IntegrationCircuitBreaker(String name, ResilienceProperties.Policy policy, Clock clock) {
        this(
                name,
                policy == null || policy.isEnabled(),
                policy != null ? policy.getFailureThreshold() : 5,
                policy != null ? policy.getOpenCooldownMs() : 30000L,
                policy != null ? policy.getMaxConcurrentCalls() : 16,
                clock
        );
    }

    public IntegrationCircuitBreaker(
            String name,
            boolean enabled,
            int failureThreshold,
            long openCooldownMs,
            int maxConcurrentCalls,
            Clock clock) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("Circuit breaker name must not be blank");
        }
        this.name = name.strip();
        this.enabled = enabled;
        this.failureThreshold = Math.max(1, failureThreshold);
        this.openCooldownMs = Math.max(0L, openCooldownMs);
        this.maxConcurrentCalls = Math.max(1, maxConcurrentCalls);
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.bulkhead = new Semaphore(this.maxConcurrentCalls);
    }

    public String name() {
        return name;
    }

    public boolean isEnabled() {
        return enabled;
    }

    public void addListener(CallListener listener) {
        if (listener != null) {
            listeners.add(listener);
        }
    }

    public AcquireResult tryAcquire() {
        if (!enabled) {
            activeCalls.incrementAndGet();
            synchronized (stateLock) {
                return AcquireResult.allowed(false, false, generation);
            }
        }

        String rejectedOutcome = null;
        AcquireResult result;
        synchronized (stateLock) {
            if (state == State.OPEN) {
                Instant now = clock.instant();
                if (openedAt != null && now.isBefore(openedAt.plusMillis(openCooldownMs))) {
                    totalShortCircuited++;
                    rejectedOutcome = "short_circuited";
                    result = AcquireResult.shortCircuited();
                } else {
                    state = State.HALF_OPEN;
                    result = acquireHalfOpenLocked();
                    if (result.outcome() == AcquireOutcome.SHORT_CIRCUITED) {
                        rejectedOutcome = "short_circuited";
                    } else if (result.outcome() == AcquireOutcome.BULKHEAD_REJECTED) {
                        rejectedOutcome = "bulkhead_rejected";
                    }
                }
            } else if (state == State.HALF_OPEN) {
                result = acquireHalfOpenLocked();
                if (result.outcome() == AcquireOutcome.SHORT_CIRCUITED) {
                    rejectedOutcome = "short_circuited";
                } else if (result.outcome() == AcquireOutcome.BULKHEAD_REJECTED) {
                    rejectedOutcome = "bulkhead_rejected";
                }
            } else {
                if (!bulkhead.tryAcquire()) {
                    totalBulkheadRejected++;
                    rejectedOutcome = "bulkhead_rejected";
                    result = AcquireResult.bulkheadRejected();
                } else {
                    activeCalls.incrementAndGet();
                    result = AcquireResult.allowed(false, true, generation);
                }
            }
        }

        if (rejectedOutcome != null) {
            notifyListeners(rejectedOutcome, 0L);
        }
        return result;
    }

    private AcquireResult acquireHalfOpenLocked() {
        if (!halfOpenProbeInFlight.compareAndSet(false, true)) {
            totalShortCircuited++;
            return AcquireResult.shortCircuited();
        }
        if (!bulkhead.tryAcquire()) {
            halfOpenProbeInFlight.set(false);
            totalBulkheadRejected++;
            return AcquireResult.bulkheadRejected();
        }
        activeCalls.incrementAndGet();
        return AcquireResult.allowed(true, true, generation);
    }

    public void recordSuccess(AcquireResult permit, long durationNanos) {
        if (permit == null || !permit.isAllowed() || !permit.markReleased()) {
            return;
        }
        releasePermit(permit);
        synchronized (stateLock) {
            totalSuccesses++;
            if (permit.generation() == generation) {
                if (permit.isProbe()) {
                    halfOpenProbeInFlight.set(false);
                }
                if (state == State.HALF_OPEN) {
                    state = State.CLOSED;
                    consecutiveFailures = 0;
                    openedAt = null;
                    generation++;
                } else if (state == State.CLOSED) {
                    consecutiveFailures = 0;
                }
            }
        }
        notifyListeners("success", Math.max(0L, durationNanos));
    }

    public void recordFailure(AcquireResult permit, long durationNanos) {
        if (permit == null || !permit.isAllowed() || !permit.markReleased()) {
            return;
        }
        releasePermit(permit);
        synchronized (stateLock) {
            totalFailures++;
            if (enabled && permit.generation() == generation) {
                if (permit.isProbe()) {
                    halfOpenProbeInFlight.set(false);
                }
                if (state == State.HALF_OPEN) {
                    state = State.OPEN;
                    consecutiveFailures++;
                    openedAt = clock.instant();
                    generation++;
                } else if (state == State.CLOSED) {
                    consecutiveFailures++;
                    if (consecutiveFailures >= failureThreshold) {
                        state = State.OPEN;
                        openedAt = clock.instant();
                        generation++;
                    }
                }
            }
        }
        notifyListeners("failure", Math.max(0L, durationNanos));
    }

    public void recordNeutral(AcquireResult permit, long durationNanos) {
        if (permit == null || !permit.isAllowed() || !permit.markReleased()) {
            return;
        }
        releasePermit(permit);
        synchronized (stateLock) {
            if (permit.isProbe() && permit.generation() == generation) {
                halfOpenProbeInFlight.set(false);
            }
        }
        notifyListeners("neutral", Math.max(0L, durationNanos));
    }

    public void reset() {
        synchronized (stateLock) {
            state = State.CLOSED;
            consecutiveFailures = 0;
            openedAt = null;
            halfOpenProbeInFlight.set(false);
            generation++;
        }
    }

    public Snapshot snapshot() {
        synchronized (stateLock) {
            State currentState = state;
            return new Snapshot(
                    name,
                    currentState,
                    currentState.code(),
                    consecutiveFailures,
                    failureThreshold,
                    openCooldownMs,
                    maxConcurrentCalls,
                    activeCalls.get(),
                    totalSuccesses,
                    totalFailures,
                    totalShortCircuited,
                    totalBulkheadRejected,
                    openedAt
            );
        }
    }

    private void releasePermit(AcquireResult permit) {
        if (permit.semaphoreAcquired()) {
            bulkhead.release();
        }
        activeCalls.updateAndGet(cur -> Math.max(0, cur - 1));
    }

    private void notifyListeners(String outcome, long durationNanos) {
        for (CallListener listener : listeners) {
            try {
                listener.onCall(name, outcome, durationNanos);
            } catch (RuntimeException ignored) {
                // Telemetry listeners must never disrupt integration call handling.
            }
        }
    }
}
