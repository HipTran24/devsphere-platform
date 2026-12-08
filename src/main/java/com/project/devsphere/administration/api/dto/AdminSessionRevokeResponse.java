package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.UUID;

public record AdminSessionRevokeResponse(
        UUID userId,
        int revokedSessions,
        Instant revokedAt
) {
}
