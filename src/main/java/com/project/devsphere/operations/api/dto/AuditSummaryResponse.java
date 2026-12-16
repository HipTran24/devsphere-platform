package com.project.devsphere.operations.api.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** Audit event counts by action and UTC calendar day over a bounded time window. */
public record AuditSummaryResponse(
        Instant from,
        Instant to,
        long totalEvents,
        List<ActionCount> actions,
        List<DayCount> daily
) {
    public record ActionCount(String action, long count) {
    }

    public record DayCount(LocalDate date, long count) {
    }
}
