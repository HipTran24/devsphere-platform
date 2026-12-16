package com.project.devsphere.clientportal.api.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ReviewMilestoneRequest(
        @NotBlank(message = "decision must not be blank; expected ACCEPTED or CHANGES_REQUESTED")
        String decision,

        @Size(max = 1500) String comments
) {
}
