package com.project.devsphere.project.api.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;

public record GrantRoleRequest(
        @NotNull(message = "userId is required")
        UUID userId,

        @NotBlank(message = "role is required")
        String role,

        @Size(max = 80, message = "position must be at most 80 characters")
        String position
) {
    public GrantRoleRequest(UUID userId, String role) {
        this(userId, role, null);
    }
}
