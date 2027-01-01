package com.project.devsphere.ai.application;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Provides detailed per-AI and total AI usage metrics and logs for the authenticated user.
 */
@Service
public class UserAiUsageService {

    public record Totals(
            long totalJobs,
            long successfulJobs,
            long failedJobs,
            long tokensIn,
            long tokensOut,
            long totalTokens
    ) {}

    public record ConnectionUsage(
            String sourceType,
            String connectionId,
            String connectionName,
            String provider,
            String model,
            long totalJobs,
            long tokensIn,
            long tokensOut,
            long totalTokens,
            Instant lastUsedAt
    ) {}

    public record UsageLogEntry(
            UUID id,
            UUID workspaceId,
            String workspaceName,
            UUID projectId,
            String projectName,
            String jobType,
            String status,
            String sourceType,
            String connectionName,
            String provider,
            String model,
            long tokensIn,
            long tokensOut,
            long totalTokens,
            String errorCode,
            Instant createdAt
    ) {}

    public record UserAiUsageResponse(
            SystemAiService.UserQuotaStatus quota,
            Totals total,
            Totals systemAi,
            List<ConnectionUsage> byConnection,
            List<UsageLogEntry> recentLogs
    ) {}

    private static final String SOURCE_TYPE_EXPR = """
            COALESCE(
                NULLIF(j.route_snapshot->>'sourceType', ''),
                CASE WHEN j.connection_id = 'personal' THEN 'PERSONAL'
                     WHEN j.connection_id = 'system' THEN 'SYSTEM'
                     ELSE 'WORKSPACE' END
            )
            """;

    private static final String SOURCE_NAME_EXPR = """
            COALESCE(
                NULLIF(j.route_snapshot->>'sourceName', ''),
                NULLIF(j.connection_id, ''),
                'default'
            )
            """;

    private final JdbcTemplate jdbc;
    private final SystemAiService systemAiService;

    public UserAiUsageService(JdbcTemplate jdbc, SystemAiService systemAiService) {
        this.jdbc = Objects.requireNonNull(jdbc);
        this.systemAiService = Objects.requireNonNull(systemAiService);
    }

    public UserAiUsageResponse getUsage(UUID userId, int limit) {
        int safeLimit = Math.min(100, Math.max(1, limit));
        SystemAiService.UserQuotaStatus quota = systemAiService.getUserQuotaStatus(userId);

        Totals total = queryTotals(userId, false);
        Totals systemTotals = queryTotals(userId, true);

        List<ConnectionUsage> byConnection = jdbc.query("""
                SELECT %s AS source_type,
                       COALESCE(NULLIF(j.route_snapshot->>'sourceConnectionId', ''), j.connection_id) AS source_conn_id,
                       %s AS source_name,
                       COALESCE(NULLIF(j.route_snapshot->>'provider', ''), 'UNKNOWN') AS provider,
                       j.model_name AS model,
                       count(*) AS total_jobs,
                       coalesce(sum(j.tokens_in), 0) AS tokens_in,
                       coalesce(sum(j.tokens_out), 0) AS tokens_out,
                       max(j.created_at) AS last_used_at
                FROM ai_jobs j
                WHERE j.requested_by = ?
                GROUP BY 1, 2, 3, 4, 5
                ORDER BY (coalesce(sum(j.tokens_in), 0) + coalesce(sum(j.tokens_out), 0)) DESC, max(j.created_at) DESC
                LIMIT 50
                """.formatted(SOURCE_TYPE_EXPR, SOURCE_NAME_EXPR), (rs, r) -> {
            long inTok = rs.getLong("tokens_in");
            long outTok = rs.getLong("tokens_out");
            return new ConnectionUsage(
                    rs.getString("source_type"),
                    "PERSONAL".equals(rs.getString("source_type")) ? rs.getString("source_conn_id") : null,
                    "PERSONAL".equals(rs.getString("source_type")) ? rs.getString("source_name") : null,
                    "PERSONAL".equals(rs.getString("source_type")) ? rs.getString("provider") : null,
                    "PERSONAL".equals(rs.getString("source_type")) ? rs.getString("model") : null,
                    rs.getLong("total_jobs"),
                    inTok,
                    outTok,
                    inTok + outTok,
                    toInstant(rs.getObject("last_used_at"))
            );
        }, userId);

        List<UsageLogEntry> recentLogs = jdbc.query("""
                SELECT j.id, j.workspace_id, w.name AS workspace_name,
                       j.project_id, p.name AS project_name,
                       j.job_type, j.status,
                       %s AS source_type,
                       %s AS source_name,
                       COALESCE(NULLIF(j.route_snapshot->>'provider', ''), 'UNKNOWN') AS provider,
                       j.model_name AS model,
                       coalesce(j.tokens_in, 0) AS tokens_in,
                       coalesce(j.tokens_out, 0) AS tokens_out,
                       j.error_code,
                       j.created_at
                FROM ai_jobs j
                LEFT JOIN workspaces w ON w.id = j.workspace_id
                LEFT JOIN projects p ON p.id = j.project_id
                WHERE j.requested_by = ?
                ORDER BY j.created_at DESC
                LIMIT ?
                """.formatted(SOURCE_TYPE_EXPR, SOURCE_NAME_EXPR), (rs, r) -> {
            long inTok = rs.getLong("tokens_in");
            long outTok = rs.getLong("tokens_out");
            return new UsageLogEntry(
                    (UUID) rs.getObject("id"),
                    (UUID) rs.getObject("workspace_id"),
                    rs.getString("workspace_name"),
                    (UUID) rs.getObject("project_id"),
                    rs.getString("project_name"),
                    rs.getString("job_type"),
                    rs.getString("status"),
                    rs.getString("source_type"),
                    "PERSONAL".equals(rs.getString("source_type")) ? rs.getString("source_name") : null,
                    "PERSONAL".equals(rs.getString("source_type")) ? rs.getString("provider") : null,
                    "PERSONAL".equals(rs.getString("source_type")) ? rs.getString("model") : null,
                    inTok,
                    outTok,
                    inTok + outTok,
                    rs.getString("error_code"),
                    toInstant(rs.getObject("created_at"))
            );
        }, userId, safeLimit);

        return new UserAiUsageResponse(quota, total, systemTotals, byConnection, recentLogs);
    }

    private Totals queryTotals(UUID userId, boolean systemOnly) {
        String filter = systemOnly
                ? " AND (" + SOURCE_TYPE_EXPR + ") = 'SYSTEM'"
                : "";
        return jdbc.queryForObject("""
                SELECT count(*) AS total_jobs,
                       count(*) FILTER (WHERE j.status = 'SUCCESS') AS success_jobs,
                       count(*) FILTER (WHERE j.status = 'FAILED') AS failed_jobs,
                       coalesce(sum(j.tokens_in), 0) AS tokens_in,
                       coalesce(sum(j.tokens_out), 0) AS tokens_out
                FROM ai_jobs j
                WHERE j.requested_by = ?
                """ + filter, (rs, r) -> {
            long inTok = rs.getLong("tokens_in");
            long outTok = rs.getLong("tokens_out");
            return new Totals(
                    rs.getLong("total_jobs"),
                    rs.getLong("success_jobs"),
                    rs.getLong("failed_jobs"),
                    inTok,
                    outTok,
                    inTok + outTok
            );
        }, userId);
    }

    private static Instant toInstant(Object value) {
        if (value == null) return null;
        if (value instanceof Instant i) return i;
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof OffsetDateTime odt) return odt.toInstant();
        return null;
    }
}
