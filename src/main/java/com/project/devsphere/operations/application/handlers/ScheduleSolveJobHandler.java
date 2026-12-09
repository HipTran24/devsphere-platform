package com.project.devsphere.operations.application.handlers;

import com.project.devsphere.operations.application.ClaimedJob;
import com.project.devsphere.operations.application.JobHandler;
import com.project.devsphere.operations.application.JobResult;
import com.project.devsphere.operations.application.NonRetryableJobException;
import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.planning.api.dto.PlanProposalResponse;
import com.project.devsphere.planning.api.dto.SolveProposalRequest;
import com.project.devsphere.planning.application.PlanProposalException;
import com.project.devsphere.planning.application.PlanProposalService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Executes asynchronous CP-SAT proposal solves enqueued via {@code POST .../solve-async}.
 *
 * <p>Verifies tenant ownership (workspace/project binding and active PM authorization for
 * {@code requestedBy}) before delegating to {@link PlanProposalService#solveProposalForJob}.</p>
 */
@Component
public class ScheduleSolveJobHandler implements JobHandler {

    private final PlanProposalService planProposalService;
    private final JdbcTemplate jdbc;

    public ScheduleSolveJobHandler(PlanProposalService planProposalService, JdbcTemplate jdbc) {
        this.planProposalService = Objects.requireNonNull(planProposalService, "planProposalService must not be null");
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc must not be null");
    }

    @Override
    public BackgroundJob.JobKind kind() {
        return BackgroundJob.JobKind.SCHEDULE_SOLVE;
    }

    @Override
    public boolean requiresOuterTransaction() {
        return false;
    }

    @Override
    public JobResult handle(ClaimedJob job) {
        UUID workspaceId = job.requireUuid("workspaceId");
        UUID projectId = job.requireUuid("projectId");
        UUID proposalId = job.requireUuid("proposalId");
        UUID requestedBy = job.requireUuid("requestedBy");

        if (job.workspaceId() != null && !job.workspaceId().equals(workspaceId)) {
            throw new NonRetryableJobException("Job workspaceId does not match payload workspaceId");
        }
        if (job.projectId() != null && !job.projectId().equals(projectId)) {
            throw new NonRetryableJobException("Job projectId does not match payload projectId");
        }
        if (job.requestedBy() != null && !job.requestedBy().equals(requestedBy)) {
            throw new NonRetryableJobException("Job requestedBy does not match payload requestedBy");
        }

        long expectedProjectVersion = requireLong(job.payload(), "expectedProjectVersion");
        long expectedProposalVersion = requireLong(job.payload(), "expectedProposalVersion");
        Integer solverLimitSeconds = optionalInt(job.payload(), "solverLimitSeconds");
        if (solverLimitSeconds != null) {
            solverLimitSeconds = Math.max(1, Math.min(30, solverLimitSeconds));
        }
        LocalDate horizonStart = optionalDate(job.payload(), "horizonStart");
        LocalDate horizonEnd = optionalDate(job.payload(), "horizonEnd");

        verifyTenantAndPmAuthority(workspaceId, projectId, requestedBy);

        SolveProposalRequest request = new SolveProposalRequest(
                expectedProjectVersion,
                expectedProposalVersion,
                solverLimitSeconds,
                horizonStart,
                horizonEnd
        );

        PlanProposalResponse solved;
        try {
            solved = planProposalService.solveProposalForJob(
                    requestedBy,
                    workspaceId,
                    projectId,
                    proposalId,
                    request
            );
        } catch (PlanProposalException ex) {
            throw new NonRetryableJobException(ex.getCode() + ": " + ex.getMessage(), ex);
        }

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("proposalId", solved.id().toString());
        details.put("projectId", solved.projectId().toString());
        details.put("solverStatus", solved.solverStatus().name());
        details.put("status", solved.status().name());
        details.put("version", solved.version());
        details.put("outcome", "SOLVED");
        return JobResult.of(details);
    }

    private void verifyTenantAndPmAuthority(UUID workspaceId, UUID projectId, UUID requestedBy) {
        List<Integer> matches = jdbc.query("""
                SELECT 1
                FROM projects p
                JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = ? AND wm.status = 'ACTIVE'
                JOIN project_members pm ON pm.project_id = p.id AND pm.workspace_id = p.workspace_id AND pm.user_id = ? AND pm.status = 'ACTIVE'
                JOIN project_member_roles pmr ON pmr.project_member_id = pm.id AND pmr.project_id = p.id AND pmr.role = 'PM' AND pmr.revoked_at IS NULL
                JOIN users u ON u.id = pm.user_id AND u.status = 'ACTIVE'
                WHERE p.id = ? AND p.workspace_id = ?
                LIMIT 1
                """,
                (rs, rowNum) -> rs.getInt(1),
                requestedBy,
                requestedBy,
                projectId,
                workspaceId
        );
        if (matches.isEmpty()) {
            throw new NonRetryableJobException("Tenant ownership or active PM authorization failed for SCHEDULE_SOLVE job");
        }
    }

    private static long requireLong(Map<String, Object> payload, String key) {
        Object val = payload.get(key);
        if (val instanceof Number n) {
            return n.longValue();
        }
        throw new NonRetryableJobException("Payload attribute '" + key + "' must be a number");
    }

    private static Integer optionalInt(Map<String, Object> payload, String key) {
        Object val = payload.get(key);
        if (val == null) {
            return null;
        }
        if (val instanceof Number n) {
            return n.intValue();
        }
        throw new NonRetryableJobException("Payload attribute '" + key + "' must be an integer");
    }

    private static LocalDate optionalDate(Map<String, Object> payload, String key) {
        Object val = payload.get(key);
        if (val == null) {
            return null;
        }
        if (val instanceof String s && !s.isBlank()) {
            try {
                return LocalDate.parse(s);
            } catch (DateTimeParseException ex) {
                throw new NonRetryableJobException("Payload attribute '" + key + "' must be an ISO date", ex);
            }
        }
        throw new NonRetryableJobException("Payload attribute '" + key + "' must be an ISO date string");
    }
}
