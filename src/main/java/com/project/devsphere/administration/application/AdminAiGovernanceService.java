package com.project.devsphere.administration.application;

import com.project.devsphere.administration.api.dto.AdminAiUsageLogResponse;
import com.project.devsphere.administration.api.dto.AdminAiUsageResponse;
import com.project.devsphere.administration.api.dto.AdminPageResponse;
import com.project.devsphere.administration.api.dto.AdminWorkspaceAiUsageResponse;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiPrivacyPolicy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Read-only system-admin aggregation over {@code ai_jobs} and {@code workspaces} AI governance
 * settings. Never selects or exposes {@code encryptedCredential} or secret material.
 */
@Service
public class AdminAiGovernanceService {

    private static final int MAX_ERROR_CODE_GROUPS = 200;

    private final JdbcTemplate jdbcTemplate;

    public AdminAiGovernanceService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
    }

    public AdminAiUsageResponse getUsage(UUID workspaceId, UUID projectId, Instant from, Instant to) {
        if (from != null && to != null && from.isAfter(to)) {
            throw AdminException.validationFailed("'from' timestamp must not be after 'to' timestamp");
        }

        List<String> whereClauses = new ArrayList<>();
        List<Object> params = new ArrayList<>();

        if (workspaceId != null) {
            whereClauses.add("workspace_id = ?");
            params.add(workspaceId);
        }
        if (projectId != null) {
            whereClauses.add("project_id = ?");
            params.add(projectId);
        }
        if (from != null) {
            whereClauses.add("created_at >= ?");
            params.add(from.atOffset(ZoneOffset.UTC));
        }
        if (to != null) {
            whereClauses.add("created_at <= ?");
            params.add(to.atOffset(ZoneOffset.UTC));
        }

        String whereSql = whereClauses.isEmpty() ? "" : " WHERE " + String.join(" AND ", whereClauses);

        Map<String, Object> totals = jdbcTemplate.queryForMap(
                "SELECT count(*) AS total_jobs, coalesce(sum(tokens_in), 0) AS total_tokens_in, " +
                        "coalesce(sum(tokens_out), 0) AS total_tokens_out FROM ai_jobs" + whereSql,
                params.toArray()
        );
        long totalJobs = ((Number) totals.get("total_jobs")).longValue();
        long totalTokensIn = ((Number) totals.get("total_tokens_in")).longValue();
        long totalTokensOut = ((Number) totals.get("total_tokens_out")).longValue();

        Map<String, Long> countsByJobType = new LinkedHashMap<>();
        for (AiJob.JobType jobType : AiJob.JobType.values()) {
            countsByJobType.put(jobType.name(), 0L);
        }
        jdbcTemplate.query(
                "SELECT job_type, count(*) AS cnt FROM ai_jobs" + whereSql + " GROUP BY job_type",
                (RowCallbackHandler) rs -> countsByJobType.put(rs.getString("job_type"), rs.getLong("cnt")),
                params.toArray()
        );

        Map<String, Long> countsByStatus = new LinkedHashMap<>();
        for (AiJob.Status status : AiJob.Status.values()) {
            countsByStatus.put(status.name(), 0L);
        }
        jdbcTemplate.query(
                "SELECT status, count(*) AS cnt FROM ai_jobs" + whereSql + " GROUP BY status",
                (RowCallbackHandler) rs -> countsByStatus.put(rs.getString("status"), rs.getLong("cnt")),
                params.toArray()
        );

        Map<String, Long> countsByValidationStatus = new LinkedHashMap<>();
        for (AiJob.ValidationStatus validationStatus : AiJob.ValidationStatus.values()) {
            countsByValidationStatus.put(validationStatus.name(), 0L);
        }
        jdbcTemplate.query(
                "SELECT validation_status, count(*) AS cnt FROM ai_jobs" + whereSql + " GROUP BY validation_status",
                (RowCallbackHandler) rs -> countsByValidationStatus.put(rs.getString("validation_status"), rs.getLong("cnt")),
                params.toArray()
        );

        String errorWhere = whereSql.isEmpty() ? " WHERE error_code IS NOT NULL" : whereSql + " AND error_code IS NOT NULL";
        Map<String, Long> countsByErrorCode = new LinkedHashMap<>();
        jdbcTemplate.query(
                "SELECT error_code, count(*) AS cnt FROM ai_jobs" + errorWhere +
                        " GROUP BY error_code ORDER BY cnt DESC, error_code ASC LIMIT " + MAX_ERROR_CODE_GROUPS,
                (RowCallbackHandler) rs -> countsByErrorCode.put(rs.getString("error_code"), rs.getLong("cnt")),
                params.toArray()
        );

        Map<String, Long> workspacesByPrivacyPolicy = new LinkedHashMap<>();
        for (AiPrivacyPolicy policy : AiPrivacyPolicy.values()) {
            workspacesByPrivacyPolicy.put(policy.name(), 0L);
        }

        List<String> wsWhere = new ArrayList<>();
        List<Object> wsParams = new ArrayList<>();
        if (workspaceId != null) {
            wsWhere.add("id = ?");
            wsParams.add(workspaceId);
        }
        if (projectId != null) {
            wsWhere.add("EXISTS (SELECT 1 FROM projects p WHERE p.id = ? AND p.workspace_id = workspaces.id)");
            wsParams.add(projectId);
        }
        String wsWhereSql = wsWhere.isEmpty() ? "" : " WHERE " + String.join(" AND ", wsWhere);

        // Compute connection counts inside PostgreSQL so encryptedCredential never leaves the DB
        final long[] connectionTotals = {0L, 0L};
        jdbcTemplate.query(
                "SELECT coalesce(settings->>'aiPrivacyPolicy', 'CLOUD_ALLOWED') AS policy, " +
                        "jsonb_array_length(coalesce(ai_connections, '[]'::jsonb)) AS total_conns, " +
                        "(SELECT count(*) FROM jsonb_array_elements(coalesce(ai_connections, '[]'::jsonb)) elem " +
                        " WHERE coalesce((elem->>'enabled')::boolean, true) = true) AS enabled_conns " +
                        "FROM workspaces" + wsWhereSql,
                rs -> {
                    String policyName = AiPrivacyPolicy.parseOrDefault(
                            rs.getString("policy"), AiPrivacyPolicy.CLOUD_ALLOWED).name();
                    workspacesByPrivacyPolicy.merge(policyName, 1L, Long::sum);
                    connectionTotals[0] += rs.getLong("total_conns");
                    connectionTotals[1] += rs.getLong("enabled_conns");
                },
                wsParams.toArray()
        );

        return new AdminAiUsageResponse(
                totalJobs,
                countsByJobType,
                countsByStatus,
                countsByValidationStatus,
                totalTokensIn,
                totalTokensOut,
                countsByErrorCode,
                workspacesByPrivacyPolicy,
                connectionTotals[0],
                connectionTotals[1],
                Instant.now()
        );
    }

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

    public List<AdminWorkspaceAiUsageResponse> getWorkspaceUsage(Instant from, Instant to) {
        if (from != null && to != null && from.isAfter(to)) {
            throw AdminException.validationFailed("'from' timestamp must not be after 'to' timestamp");
        }
        List<String> joinConds = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        joinConds.add("j.workspace_id = w.id");
        if (from != null) {
            joinConds.add("j.created_at >= ?");
            params.add(from.atOffset(ZoneOffset.UTC));
        }
        if (to != null) {
            joinConds.add("j.created_at <= ?");
            params.add(to.atOffset(ZoneOffset.UTC));
        }
        String onClause = String.join(" AND ", joinConds);

        return jdbcTemplate.query("""
                SELECT w.id AS workspace_id,
                       w.name AS workspace_name,
                       count(j.id) AS total_jobs,
                       count(j.id) FILTER (WHERE (%s) = 'SYSTEM') AS system_jobs,
                       count(j.id) FILTER (WHERE (%s) = 'PERSONAL') AS personal_jobs,
                       count(j.id) FILTER (WHERE (%s) = 'WORKSPACE') AS workspace_jobs,
                       coalesce(sum(j.tokens_in), 0) AS tokens_in,
                       coalesce(sum(j.tokens_out), 0) AS tokens_out,
                       max(j.created_at) AS last_used_at
                FROM workspaces w
                LEFT JOIN ai_jobs j ON %s
                GROUP BY w.id, w.name
                ORDER BY (coalesce(sum(j.tokens_in), 0) + coalesce(sum(j.tokens_out), 0)) DESC,
                         count(j.id) DESC, w.name ASC
                LIMIT 200
                """.formatted(SOURCE_TYPE_EXPR, SOURCE_TYPE_EXPR, SOURCE_TYPE_EXPR, onClause), (rs, r) -> {
            long inTok = rs.getLong("tokens_in");
            long outTok = rs.getLong("tokens_out");
            return new AdminWorkspaceAiUsageResponse(
                    (UUID) rs.getObject("workspace_id"),
                    rs.getString("workspace_name"),
                    rs.getLong("total_jobs"),
                    rs.getLong("system_jobs"),
                    rs.getLong("personal_jobs"),
                    rs.getLong("workspace_jobs"),
                    inTok,
                    outTok,
                    inTok + outTok,
                    toInstant(rs.getObject("last_used_at"))
            );
        }, params.toArray());
    }

    public AdminPageResponse<AdminAiUsageLogResponse> getUsageLogs(
            UUID workspaceId, String sourceType, Instant from, Instant to, int page, int size) {
        if (from != null && to != null && from.isAfter(to)) {
            throw AdminException.validationFailed("'from' timestamp must not be after 'to' timestamp");
        }
        int safePage = Math.max(0, page);
        int safeSize = Math.min(100, Math.max(1, size));

        List<String> where = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        if (workspaceId != null) {
            where.add("j.workspace_id = ?");
            params.add(workspaceId);
        }
        if (sourceType != null && !sourceType.isBlank()) {
            String normalized = sourceType.trim().toUpperCase(Locale.ROOT);
            if (!List.of("SYSTEM", "PERSONAL", "WORKSPACE").contains(normalized)) {
                throw AdminException.validationFailed("Invalid sourceType. Allowed: SYSTEM, PERSONAL, WORKSPACE");
            }
            where.add("(" + SOURCE_TYPE_EXPR + ") = ?");
            params.add(normalized);
        }
        if (from != null) {
            where.add("j.created_at >= ?");
            params.add(from.atOffset(ZoneOffset.UTC));
        }
        if (to != null) {
            where.add("j.created_at <= ?");
            params.add(to.atOffset(ZoneOffset.UTC));
        }

        String whereSql = where.isEmpty() ? "" : " WHERE " + String.join(" AND ", where);
        Long total = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM ai_jobs j" + whereSql, Long.class, params.toArray());
        long totalElements = total != null ? total : 0L;

        List<Object> pageParams = new ArrayList<>(params);
        pageParams.add(safeSize);
        pageParams.add((long) safePage * safeSize);

        List<AdminAiUsageLogResponse> items = jdbcTemplate.query("""
                SELECT j.id,
                       j.workspace_id,
                       w.name AS workspace_name,
                       j.project_id,
                       p.name AS project_name,
                       j.requested_by AS user_id,
                       u.email AS user_email,
                       u.display_name AS user_display_name,
                       j.job_type,
                       j.status,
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
                LEFT JOIN users u ON u.id = j.requested_by
                %s
                ORDER BY j.created_at DESC, j.id DESC
                LIMIT ? OFFSET ?
                """.formatted(SOURCE_TYPE_EXPR, SOURCE_NAME_EXPR, whereSql), (rs, r) -> {
            long inTok = rs.getLong("tokens_in");
            long outTok = rs.getLong("tokens_out");
            return new AdminAiUsageLogResponse(
                    (UUID) rs.getObject("id"),
                    (UUID) rs.getObject("workspace_id"),
                    rs.getString("workspace_name"),
                    (UUID) rs.getObject("project_id"),
                    rs.getString("project_name"),
                    (UUID) rs.getObject("user_id"),
                    rs.getString("user_email"),
                    rs.getString("user_display_name"),
                    rs.getString("job_type"),
                    rs.getString("status"),
                    rs.getString("source_type"),
                    rs.getString("source_name"),
                    rs.getString("provider"),
                    rs.getString("model"),
                    inTok,
                    outTok,
                    inTok + outTok,
                    rs.getString("error_code"),
                    toInstant(rs.getObject("created_at"))
            );
        }, pageParams.toArray());

        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / safeSize);
        return new AdminPageResponse<>(items, safePage, safeSize, totalElements, totalPages, from, to);
    }

    private static Instant toInstant(Object value) {
        if (value == null) return null;
        if (value instanceof Instant i) return i;
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof OffsetDateTime odt) return odt.toInstant();
        return null;
    }
}
