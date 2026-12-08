package com.project.devsphere.administration.api.dto;

import java.time.Instant;
import java.util.Map;

public record AdminOverviewResponse(
        long totalUsers,
        Map<String, Long> usersByStatus,
        long totalWorkspaces,
        long activeWorkspaces,
        long totalProjects,
        Map<String, Long> projectsByStatus,
        long activeAuthSessions,
        int activeWebSocketSessions,
        int activeAuthenticatedWebSocketSessions,
        int activeRealtimeUsers,
        Map<String, Long> backgroundJobsByStatus,
        long deadLetteredJobs,
        Instant generatedAt
) {
}
