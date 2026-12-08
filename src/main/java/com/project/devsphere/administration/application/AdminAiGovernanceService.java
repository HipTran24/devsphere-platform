package com.project.devsphere.administration.application;

import com.project.devsphere.administration.api.dto.AdminAiUsageResponse;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiPrivacyPolicy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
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
}
