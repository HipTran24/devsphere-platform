package com.project.devsphere.ai.application;

import com.project.devsphere.ai.domain.AiJob.JobType;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Short read-only snapshots for the AI provider. Only explicitly selected fields may leave
 * the project. No user profiles, conversation history, comments, attachments or raw JSON.
 */
@Service
@Transactional(readOnly = true)
public class ProjectAiContext {
    private static final Set<ProjectRole> CONTRIBUTORS = Set.of(ProjectRole.PM, ProjectRole.DEVELOPER);
    private static final Set<ProjectRole> MANAGERS = Set.of(ProjectRole.PM);
    // Omit the entire field on detecting credential material rather than leaving a partial secret.
    private static final Pattern SENSITIVE = Pattern.compile(
            "(?i)(?:\\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{8,}|-----BEGIN [^-]*PRIVATE KEY"
            + "|\\bbearer\\s+\\S+|(?:api[_ -]?key|password|secret|token|authorization|cookie)[\"']?\\s*[:=]"
            + "|\\S@\\S|[a-z][a-z0-9+.-]{1,20}://|eyJ[a-zA-Z0-9_-]+\\.eyJ)");

    private final AccessPolicy access;
    private final JdbcTemplate jdbc;

    public ProjectAiContext(AccessPolicy access, JdbcTemplate jdbc) {
        this.access = access;
        this.jdbc = jdbc;
    }

    public void requireProjectCreator(SessionService.Principal principal, UUID workspaceId, UUID projectId) {
        if (principal == null || principal.userId() == null) {
            throw new AccessDeniedException("Authentication required");
        }
        access.requireWorkspaceMember(principal, workspaceId);
        List<UUID> creators = jdbc.queryForList("""
                SELECT COALESCE(
                    CASE WHEN (p.settings->>'createdBy') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                         THEN (p.settings->>'createdBy')::uuid END,
                    (SELECT al.actor_id FROM audit_logs al
                     WHERE al.entity_type = 'projects' AND al.entity_id = p.id AND al.action = 'INSERT' AND al.actor_id IS NOT NULL
                     ORDER BY al.occurred_at ASC, al.id ASC LIMIT 1),
                    w.owner_id
                )
                FROM projects p JOIN workspaces w ON w.id = p.workspace_id
                WHERE p.workspace_id = ? AND p.id = ?
                """, UUID.class, workspaceId, projectId);
        if (creators.isEmpty()) {
            throw AiException.notFound("AI context target unavailable in this project");
        }
        if (!principal.userId().equals(creators.getFirst())) {
            throw new AccessDeniedException("Only the project creator can access the AI Assistant");
        }
    }

    public static String redactSensitive(String text) {
        if (text == null) return "";
        return SENSITIVE.matcher(text).find() ? "[redacted]" : text;
    }

    public Map<String, Object> load(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                    JobType type, UUID targetId) {
        if (type == null) throw AiException.invalidInput("Missing task type");
        if (type == JobType.CHAT_ANSWER) {
            requireProjectCreator(principal, workspaceId, projectId);
        } else {
            Set<ProjectRole> roles = switch (type) {
                case REQUIREMENT_PLAN, AI_CRITIQUE, REPORT_SUMMARY -> MANAGERS;
                case PROGRESS_EXPLAIN, ALERT_EXPLAIN -> CONTRIBUTORS;
                default -> throw AiException.invalidInput("This task requires Git context");
            };
            access.requireAnyProjectRole(principal, workspaceId, projectId, roles);
        }
        if (targetId == null && (type == JobType.REQUIREMENT_PLAN || type == JobType.AI_CRITIQUE
                || type == JobType.ALERT_EXPLAIN)) throw AiException.invalidInput("This task requires a target");
        if (targetId != null && (type == JobType.REPORT_SUMMARY || type == JobType.CHAT_ANSWER)) {
            throw AiException.invalidInput("Unexpected target for project-wide task");
        }

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("schemaVersion", 1);
        data.put("project", one("""
                SELECT project_key AS "projectKey", name, status, timezone, planned_start::text AS "plannedStart",
                       committed_deadline::text AS "committedDeadline", sprint_length_days AS "sprintLengthDays",
                       version
                FROM projects WHERE workspace_id = ? AND id = ?
                """, workspaceId, projectId));

        switch (type) {
            case REQUIREMENT_PLAN -> data.put("requirement", one("""
                    SELECT r.id::text AS id, r.version, r.current_version AS "currentVersion", r.code, r.kind, r.title,
                           r.status, left(r.description, 2400) AS description,
                           length(r.description) > 2400 AS "descriptionTruncated",
                           left(v.acceptance_summary, 800) AS "acceptanceSummary"
                    FROM requirements r LEFT JOIN requirement_versions v
                      ON v.project_id = r.project_id AND v.requirement_id = r.id AND v.version_no = r.current_version
                    WHERE r.project_id = ? AND r.id = ? AND r.kind = 'REQUIREMENT'
                      AND r.status NOT IN ('ARCHIVED','REJECTED')
                    """, projectId, targetId));
            case AI_CRITIQUE -> proposal(data, projectId, targetId);
            case ALERT_EXPLAIN -> alert(data, projectId, targetId);
            case PROGRESS_EXPLAIN, CHAT_ANSWER -> {
                if (targetId == null) {
                    data.put("metrics", metrics(projectId));
                    data.put("activeSprintSample", rows("""
                            SELECT name, start_date::text AS "startDate", end_date::text AS "endDate",
                                   committed_points AS "committedPoints"
                            FROM sprints WHERE project_id = ? AND status = 'ACTIVE' ORDER BY start_date, id LIMIT 3
                            """, projectId));
                } else {
                    data.put("sprint", one("""
                            SELECT s.name, s.status, s.start_date::text AS "startDate", s.end_date::text AS "endDate",
                                   left(s.goal, 360) AS goal, s.committed_points AS "committedPoints",
                                   CASE WHEN s.status = 'CLOSED' THEN s.completed_points
                                       ELSE coalesce(sum(w.story_points) FILTER (WHERE w.status = 'DONE'),0) END AS "completedPoints",
                                   count(w.id) AS "totalWorkItems",
                                   count(*) FILTER (WHERE w.status = 'DONE') AS "completedWorkItems",
                                   count(*) FILTER (WHERE w.status = 'IN_PROGRESS') AS "inProgressWorkItems",
                                   count(*) FILTER (WHERE w.status = 'IN_REVIEW') AS "inReviewWorkItems",
                                   count(*) FILTER (WHERE w.is_blocked) AS "blockedWorkItems"
                            FROM sprints s LEFT JOIN work_items w
                              ON w.project_id = s.project_id AND w.sprint_id = s.id AND w.deleted_at IS NULL
                            WHERE s.project_id = ? AND s.id = ? GROUP BY s.id
                            """, projectId, targetId));
                }
                data.put("workItemSample", workItems(projectId, targetId));
            }
            case REPORT_SUMMARY -> {
                data.put("metrics", metrics(projectId));
                data.put("metricsScope", "Current project totals, not period activity");
            }
            default -> throw AiException.invalidInput("Unsupported task type");
        }
        return data;
    }

    public Map<String, Object> loadReport(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                          LocalDate periodStart, LocalDate periodEnd) {
        if (periodStart == null || periodEnd == null || periodEnd.isBefore(periodStart)) {
            throw AiException.invalidInput("Report requires a valid date range");
        }
        var data = load(principal, workspaceId, projectId, JobType.REPORT_SUMMARY, null);
        var project = (Map<?, ?>) data.get("project");
        try {
            ZoneId zone = ZoneId.of(project.get("timezone").toString());
            var start = periodStart.atStartOfDay(zone).toOffsetDateTime();
            var end = periodEnd.plusDays(1).atStartOfDay(zone).toOffsetDateTime();
            data.put("periodStart", periodStart.toString());
            data.put("periodEnd", periodEnd.toString());
            data.put("periodActivity", one("""
                    SELECT count(*) FILTER (WHERE created_at >= ? AND created_at < ?) AS "itemsCreated",
                           count(*) FILTER (WHERE completed_at >= ? AND completed_at < ? AND status='DONE') AS "itemsCompleted",
                           (SELECT count(*) FROM alerts WHERE project_id = ? AND detected_at >= ? AND detected_at < ?) AS "alertsRaised",
                           (SELECT count(*) FROM alerts WHERE project_id = ? AND resolved_at >= ? AND resolved_at < ?) AS "alertsResolved"
                    FROM work_items WHERE project_id = ? AND deleted_at IS NULL
                    """, start, end, start, end, projectId, start, end, projectId, start, end, projectId));
            data.put("completedSample", rows("""
                    SELECT item_key AS "itemKey", left(title, 150) AS title
                    FROM work_items WHERE project_id = ? AND deleted_at IS NULL AND status = 'DONE'
                      AND completed_at >= ? AND completed_at < ?
                    ORDER BY completed_at DESC, id LIMIT 12
                    """, projectId, start, end));
        } catch (DateTimeException ex) {
            throw AiException.invalidInput("Invalid report dates or project time zone");
        }
        return data;
    }

    // Keep names and filters aligned with AiValidationGate.REPORT_METRIC_QUERIES.
    private Map<String, Object> metrics(UUID projectId) {
        return one("""
                SELECT count(*) AS "totalWorkItems", count(*) FILTER (WHERE status='DONE') AS "completedWorkItems",
                       count(*) FILTER (WHERE status='IN_PROGRESS') AS "inProgressWorkItems",
                       count(*) FILTER (WHERE is_blocked) AS "blockedWorkItems",
                       (SELECT count(*) FROM alerts WHERE project_id = ? AND status <> 'RESOLVED') AS "openAlerts",
                       (SELECT count(*) FROM alerts WHERE project_id = ? AND status = 'RESOLVED') AS "resolvedAlerts",
                       (SELECT count(*) FROM sprints WHERE project_id = ? AND status='ACTIVE') AS "activeSprints",
                       (SELECT count(*) FROM sprints WHERE project_id = ?) AS "totalSprints",
                       (SELECT count(*) FROM milestones WHERE project_id = ?) AS "totalMilestones",
                       (SELECT count(*) FROM milestones WHERE project_id = ? AND acceptance_status='ACCEPTED') AS "acceptedMilestones"
                FROM work_items WHERE project_id = ? AND deleted_at IS NULL
                """, projectId, projectId, projectId, projectId, projectId, projectId, projectId);
    }

    private List<Map<String, Object>> workItems(UUID projectId, UUID sprintId) {
        return rows("""
                SELECT item_key AS "itemKey", left(title,150) AS title, priority, status, is_blocked AS blocked,
                       due_at::text AS "dueAt", remaining_minutes AS "remainingMinutes"
                FROM work_items WHERE project_id = ? AND deleted_at IS NULL AND (?::uuid IS NULL OR sprint_id = ?)
                ORDER BY is_blocked DESC, (status='DONE'), due_at NULLS LAST, updated_at DESC, id LIMIT 12
                """, projectId, sprintId, sprintId);
    }

    private void proposal(Map<String, Object> data, UUID projectId, UUID targetId) {
        data.put("proposal", one("""
                SELECT id::text AS id, version, kind, status, solver_status AS "solverStatus",
                       base_project_version AS "baseProjectVersion",
                       proposed_committed_deadline::text AS "proposedDeadline",
                       left(solver_details->>'makespanMinutes',24) AS "makespanMinutes",
                       left(solver_details->>'totalLatenessMinutes',24) AS "totalLatenessMinutes",
                       CASE WHEN jsonb_typeof(proposal_payload->'items') = 'array'
                            THEN jsonb_array_length(proposal_payload->'items') ELSE 0 END AS "itemCount"
                FROM plan_proposals WHERE project_id = ? AND id = ?
                """, projectId, targetId));
        data.put("proposalItemSample", rows("""
                SELECT w.item_key AS "itemKey", left(coalesce(item->>'title', w.title),150) AS title,
                       left(coalesce(item->>'estimateMinutes', w.estimate_minutes::text),20) AS "estimateMinutes",
                       left(item->>'startAt',40) AS "startAt", left(item->>'finishAt',40) AS "finishAt"
                FROM plan_proposals p
                CROSS JOIN LATERAL generate_series(0, CASE WHEN jsonb_typeof(proposal_payload->'items') = 'array'
                    THEN least(12,jsonb_array_length(proposal_payload->'items')) - 1 ELSE -1 END) AS idx(n)
                CROSS JOIN LATERAL (SELECT proposal_payload->'items'->idx.n AS item) AS sample
                LEFT JOIN work_items w ON w.project_id = p.project_id
                    AND w.id = CASE WHEN (item->>'targetId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (item->>'targetId')::uuid END
                    AND w.deleted_at IS NULL
                WHERE p.project_id = ? AND p.id = ? ORDER BY idx.n
                """, projectId, targetId));
        data.put("metrics", metrics(projectId));
    }

    private void alert(Map<String, Object> data, UUID projectId, UUID targetId) {
        data.put("alert", one("""
                SELECT a.alert_code AS code, a.severity, a.status, a.title, a.detected_at::text AS "detectedAt",
                       left(a.evidence->>'forecastFinish',40) AS "forecastFinish",
                       left(a.evidence->>'scheduledFinishAt',40) AS "scheduledFinishAt",
                       w.item_key AS "itemKey", w.title AS "itemTitle", w.status AS "itemStatus",
                       w.is_blocked AS blocked, left(w.blocked_reason,300) AS "blockedReason", w.due_at::text AS "dueAt"
                FROM alerts a LEFT JOIN work_items w
                  ON w.id = a.work_item_id AND w.project_id = a.project_id AND w.deleted_at IS NULL
                WHERE a.project_id = ? AND a.id = ?
                """, projectId, targetId));
        data.put("downstreamSample", rows("""
                SELECT w.item_key AS "itemKey", left(w.title,150) AS title, w.status, w.due_at::text AS "dueAt"
                FROM alerts a JOIN work_items parent
                  ON parent.project_id = a.project_id AND parent.id = a.work_item_id AND parent.deleted_at IS NULL
                JOIN work_item_dependencies d ON d.project_id = a.project_id AND d.predecessor_id = parent.id
                JOIN work_items w ON w.project_id = d.project_id AND w.id = d.successor_id AND w.deleted_at IS NULL
                WHERE a.project_id = ? AND a.id = ? ORDER BY w.due_at NULLS LAST, w.id LIMIT 8
                """, projectId, targetId));
    }

    private Map<String, Object> one(String sql, Object... args) {
        var results = rows(sql, args);
        if (results.isEmpty()) throw AiException.notFound("AI context target unavailable in this project");
        return results.getFirst();
    }

    private List<Map<String, Object>> rows(String sql, Object... args) {
        var results = jdbc.queryForList(sql, args);
        for (var row : results) {
            row.replaceAll((key, value) -> value instanceof String text && SENSITIVE.matcher(text).find()
                    ? "[redacted]" : value);
        }
        return results;
    }
}
