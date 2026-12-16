package com.project.devsphere.clientportal.api.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.Min;

public record ReviewMilestoneRequest(
        @NotBlank(message = "decision must not be blank; expected ACCEPTED or CHANGES_REQUESTED")
        String decision,

        @Size(max = 1500) String comments,
        @Min(0) Long expectedVersion
) {
    public ReviewMilestoneRequest(String decision, String comments) {
        this(decision, comments, null);
    }
}
