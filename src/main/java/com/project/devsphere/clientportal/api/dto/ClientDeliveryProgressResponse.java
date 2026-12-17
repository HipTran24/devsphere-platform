package com.project.devsphere.clientportal.api.dto;

import java.util.List;
import java.util.UUID;

public record ClientDeliveryProgressResponse(
        int totalDeliverables,
        int completedDeliverables,
        int inVerificationDeliverables,
        int inProgressDeliverables,
        int plannedDeliverables,
        int deliveryCompletionPercent,
        int contractAcceptancePercent,
        List<MilestoneDeliveryBreakdown> milestoneBreakdowns
) {
    public record MilestoneDeliveryBreakdown(
            UUID milestoneId,
            String code,
            String name,
            String status,
            String acceptanceStatus,
            int totalDeliverables,
            int completedDeliverables,
            int inVerificationDeliverables,
            int inProgressDeliverables,
            int plannedDeliverables,
            int progressPercent
    ) {
    }
}
