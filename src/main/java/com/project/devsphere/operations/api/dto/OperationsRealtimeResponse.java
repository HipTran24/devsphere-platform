package com.project.devsphere.operations.api.dto;

import java.time.Instant;

/** Live WebSocket and authenticated STOMP session telemetry for system-admin operations. */
public record OperationsRealtimeResponse(
        int activeWebSocketSessions,
        int activeAuthenticatedSessions,
        int activeUsers,
        int maxSessionsPerUser,
        Instant generatedAt
) {
}
