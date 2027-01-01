package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.UUID;

/** Per-workspace aggregated AI usage metrics for System Admin governance. */
public record AdminWorkspaceAiUsageResponse(
        UUID workspaceId,
        String workspaceName,
        long totalJobs,
        long systemJobs,
        long personalJobs,
        long workspaceJobs,
        long tokensIn,
        long tokensOut,
        long totalTokens,
        Instant lastUsedAt
) {}
