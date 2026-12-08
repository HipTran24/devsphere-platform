package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.UUID;

/**
 * Redacted GitHub webhook delivery summary for system-admin operations.
 * Raw webhook payloads and signatures are never exposed.
 */
public record AdminWebhookEventResponse(
        UUID id,
        UUID workspaceId,
        UUID projectId,
        UUID repositoryId,
        String repositoryFullName,
        String deliveryId,
        String eventType,
        String action,
        String processStatus,
        int attempts,
        int maxAttempts,
        Instant receivedAt,
        Instant processedAt,
        Instant createdAt,
        Instant updatedAt
) {
}
