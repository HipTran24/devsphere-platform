package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.Map;

/**
 * Aggregated AI job telemetry and workspace AI governance overview.
 * Encrypted credentials and secret fields are never included.
 */
public record AdminAiUsageResponse(
        long totalJobs,
        Map<String, Long> countsByJobType,
        Map<String, Long> countsByStatus,
        Map<String, Long> countsByValidationStatus,
        long totalTokensIn,
        long totalTokensOut,
        Map<String, Long> countsByErrorCode,
        Map<String, Long> workspacesByPrivacyPolicy,
        long configuredConnectionsCount,
        long enabledConnectionsCount,
        Instant generatedAt
) {
}
