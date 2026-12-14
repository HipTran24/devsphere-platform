package com.project.devsphere.solver.application;

import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Enforces bounded concurrency for CP-SAT scheduling solver runs:
 * at most {@code maxConcurrentPerProject} solves per project and {@code maxConcurrentGlobal}
 * solves globally across the JVM. Permits are always acquired in a fixed
 * {@code project -> global} order to remain deadlock-free, and any acquired permit is
 * released immediately if the subsequent acquisition times out or is interrupted.
 */
@Component
public class SolverConcurrencyGuard {

    public static final String REASON_PROJECT_BUSY = "project_busy";
    public static final String REASON_GLOBAL_BUSY = "global_busy";

    private final int maxConcurrentGlobal;
    private final int maxConcurrentPerProject;
    private final long acquireTimeoutMs;
    private final Semaphore globalSemaphore;
    private final ConcurrentHashMap<UUID, Semaphore> projectSemaphores = new ConcurrentHashMap<>();
    private final AtomicInteger activeRuns = new AtomicInteger();
    private final OperationsMetrics metrics;

    public SolverConcurrencyGuard(
            int maxConcurrentGlobal,
            int maxConcurrentPerProject,
            long acquireTimeoutMs,
            OperationsMetrics metrics) {
        this.maxConcurrentGlobal = Math.max(1, maxConcurrentGlobal);
        this.maxConcurrentPerProject = Math.max(1, maxConcurrentPerProject);
        this.acquireTimeoutMs = Math.max(0L, acquireTimeoutMs);
        this.globalSemaphore = new Semaphore(this.maxConcurrentGlobal, true);
        this.metrics = metrics;
    }

    @Autowired
    public SolverConcurrencyGuard(
            @Value("${devsphere.solver.max-concurrent-global:2}") int maxConcurrentGlobal,
            @Value("${devsphere.solver.max-concurrent-per-project:1}") int maxConcurrentPerProject,
            @Value("${devsphere.solver.acquire-timeout-ms:2000}") long acquireTimeoutMs,
            ObjectProvider<OperationsMetrics> metricsProvider) {
        this(
                maxConcurrentGlobal,
                maxConcurrentPerProject,
                acquireTimeoutMs,
                metricsProvider != null ? metricsProvider.getIfAvailable() : null
        );
    }

    /**
     * Acquires both the per-project and global solver permits for {@code projectId}.
     * Callers MUST close the returned {@link Permit} inside a {@code try-with-resources} or {@code finally} block.
     */
    public Permit acquire(UUID projectId) {
        Objects.requireNonNull(projectId, "projectId must not be null");
        Semaphore projectSemaphore = projectSemaphores.computeIfAbsent(
                projectId, id -> new Semaphore(maxConcurrentPerProject, true));

        boolean projectAcquired = false;
        boolean globalAcquired = false;
        try {
            projectAcquired = projectSemaphore.tryAcquire(acquireTimeoutMs, TimeUnit.MILLISECONDS);
            if (!projectAcquired) {
                recordRejection(REASON_PROJECT_BUSY);
                throw new SolverBusyException(
                        REASON_PROJECT_BUSY,
                        "Another scheduling solver run is already active for project " + projectId
                );
            }

            globalAcquired = globalSemaphore.tryAcquire(acquireTimeoutMs, TimeUnit.MILLISECONDS);
            if (!globalAcquired) {
                projectSemaphore.release();
                projectAcquired = false;
                recordRejection(REASON_GLOBAL_BUSY);
                throw new SolverBusyException(
                        REASON_GLOBAL_BUSY,
                        "Global scheduling solver concurrency limit reached; please retry shortly"
                );
            }

            activeRuns.incrementAndGet();
            if (metrics != null) {
                metrics.incrementActiveSolverRuns();
            }
            return new Permit(projectSemaphore);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            if (globalAcquired) {
                globalSemaphore.release();
            }
            if (projectAcquired) {
                projectSemaphore.release();
            }
            recordRejection(projectAcquired ? REASON_GLOBAL_BUSY : REASON_PROJECT_BUSY);
            throw new SolverBusyException(
                    projectAcquired ? REASON_GLOBAL_BUSY : REASON_PROJECT_BUSY,
                    "Interrupted while waiting for scheduling solver capacity"
            );
        }
    }

    public int getActiveRuns() {
        return activeRuns.get();
    }

    private void recordRejection(String reason) {
        if (metrics != null) {
            metrics.recordSolverRejected(reason);
        }
    }

    public final class Permit implements AutoCloseable {
        private final Semaphore projectSemaphore;
        private final AtomicBoolean released = new AtomicBoolean(false);

        private Permit(Semaphore projectSemaphore) {
            this.projectSemaphore = projectSemaphore;
        }

        @Override
        public void close() {
            if (released.compareAndSet(false, true)) {
                activeRuns.updateAndGet(cur -> Math.max(0, cur - 1));
                if (metrics != null) {
                    metrics.decrementActiveSolverRuns();
                }
                globalSemaphore.release();
                projectSemaphore.release();
            }
        }
    }
}
