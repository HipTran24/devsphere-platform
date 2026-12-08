package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.Map;

public record AdminWebhookStatsResponse(
        Map<String, Long> countsByStatus,
        long totalEvents,
        long failedEvents,
        long activeRepositories,
        long staleRepositories,
        Instant oldestFailedAt,
        Instant generatedAt
) {
}
