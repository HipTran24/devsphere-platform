package com.project.devsphere.requirement.api.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;

public record CreateChangeRequest(
        @NotBlank(message = "Title is required")
        @Size(max = 220, message = "Title must not exceed 220 characters")
        String title,

        @Size(max = 2000, message = "Description must not exceed 2000 characters") String description,

        UUID targetRequirementId
) {
}
