package com.project.devsphere.project.api.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record HoldProjectRequest(
        @NotBlank(message = "Reason is required")
        @Size(max = 500, message = "Reason must not exceed 500 characters")
        String reason,

        @Min(value = 0, message = "Expected version must be non-negative")
        Long expectedVersion
) {
}
