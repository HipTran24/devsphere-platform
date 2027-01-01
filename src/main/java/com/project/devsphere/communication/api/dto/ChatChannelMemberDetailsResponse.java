package com.project.devsphere.communication.api.dto;

import java.time.Instant;
import java.util.UUID;

public record ChatChannelMemberDetailsResponse(
        UUID userId,
        String displayName,
        String email,
        String avatarKey,
        String role,
        String position,
        Instant joinedAt,
        boolean creator
) {
}
