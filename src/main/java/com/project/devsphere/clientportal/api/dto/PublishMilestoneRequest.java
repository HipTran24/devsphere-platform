package com.project.devsphere.clientportal.api.dto;

import jakarta.validation.constraints.Min;

public record PublishMilestoneRequest(
        boolean publishedToClient,
        @Min(0) Long expectedVersion,
        Boolean submitForReview
) {
    public PublishMilestoneRequest(boolean publishedToClient) {
        this(publishedToClient, null, false);
    }

    public PublishMilestoneRequest(boolean publishedToClient, Long expectedVersion) {
        this(publishedToClient, expectedVersion, false);
    }
}
