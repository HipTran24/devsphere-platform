package com.project.devsphere.clientportal.api.dto;

import jakarta.validation.constraints.Min;

public record PublishMilestoneRequest(
        boolean publishedToClient,
        @Min(0) Long expectedVersion
) {
    public PublishMilestoneRequest(boolean publishedToClient) {
        this(publishedToClient, null);
    }
}
