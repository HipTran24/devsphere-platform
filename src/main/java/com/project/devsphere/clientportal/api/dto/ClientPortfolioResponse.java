package com.project.devsphere.clientportal.api.dto;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record ClientPortfolioResponse(
        boolean clientOnlyAccount,
        List<ClientContractSummary> contracts
) {
    public record ClientContractSummary(
            UUID workspaceId,
            String workspaceSlug,
            String workspaceName,
            UUID projectId,
            String projectKey,
            String projectName,
            String objective,
            String status,
            LocalDate committedDeadline,
            int publishedMilestonesCount,
            int acceptedMilestonesCount,
            int pendingReviewCount,
            int publishedReportsCount,
            int contractCompletionPercent
    ) {
    }
}
