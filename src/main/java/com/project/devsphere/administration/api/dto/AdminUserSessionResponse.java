package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.UUID;

/**
 * Redacted active session metadata for system-admin inspection.
 * Refresh token digests and raw tokens are never exposed.
 */
public record AdminUserSessionResponse(
        UUID sessionId,
        UUID sessionFamilyId,
        Instant issuedAt,
        Instant expiresAt,
        Instant createdAt,
        String userAgent,
        String ipAddress
) {
}
