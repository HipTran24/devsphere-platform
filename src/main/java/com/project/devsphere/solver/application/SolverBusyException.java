package com.project.devsphere.solver.application;

/**
 * Thrown by {@link SolverConcurrencyGuard} when a solve request cannot acquire a per-project
 * or global solver permit within the configured timeout.
 */
public class SolverBusyException extends RuntimeException {

    private final String reason;

    public SolverBusyException(String reason, String message) {
        super(message);
        this.reason = reason;
    }

    public String getReason() {
        return reason;
    }
}
