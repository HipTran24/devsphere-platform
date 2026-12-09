package com.project.devsphere.project.api.dto;

import jakarta.validation.constraints.Min;

public record CompleteProjectRequest(
        Boolean confirmation,

        @Min(value = 0, message = "Expected version must be non-negative")
        Long expectedVersion
) {
}
