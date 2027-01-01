package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.UUID;

/** Individual AI job usage log entry visible to System Admins across workspaces. */
public record AdminAiUsageLogResponse(
        UUID id,
        UUID workspaceId,
        String workspaceName,
        UUID projectId,
        String projectName,
        UUID userId,
        String userEmail,
        String userDisplayName,
        String jobType,
        String status,
        String sourceType,
        String sourceName,
        String provider,
        String model,
        long tokensIn,
        long tokensOut,
        long totalTokens,
        String errorCode,
        Instant createdAt
) {}
