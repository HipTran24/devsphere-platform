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
import java.util.Locale;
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
    private static final Pattern SEARCH_TERM = Pattern.compile("[\\p{L}\\p{N}]+(?:-[\\p{L}\\p{N}]+)*");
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
                       left(objective, 600) AS objective,
                       version
                FROM projects WHERE workspace_id = ? AND id = ?
                """, workspaceId, projectId));

        switch (type) {
            case REQUIREMENT_PLAN -> {
                data.put("requirement", one("""
                    SELECT r.id::text AS id, r.version, r.current_version AS "currentVersion", r.code, r.kind, r.title,
                           r.status, left(coalesce(v.description, r.description), 3200) AS description,
                           length(coalesce(v.description, r.description)) > 3200 AS "descriptionTruncated",
                           left(v.acceptance_summary, 1200) AS "acceptanceSummary"
                    FROM requirements r LEFT JOIN requirement_versions v
                      ON v.project_id = r.project_id AND v.requirement_id = r.id AND v.version_no = r.current_version
                    WHERE r.project_id = ? AND r.id = ? AND r.kind = 'REQUIREMENT'
                      AND r.status NOT IN ('ARCHIVED','REJECTED')
                    """, projectId, targetId));
                data.put("existingWork", rows("""
                        SELECT item_key AS "itemKey", left(title, 160) AS title, status, work_kind AS "workKind",
                               estimate_minutes AS "estimateMinutes"
                        FROM work_items WHERE project_id = ? AND requirement_id = ? AND deleted_at IS NULL
                        ORDER BY backlog_rank, item_key LIMIT 16
                        """, projectId, targetId));
                data.put("milestoneSample", milestoneSample(projectId));
            }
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
                data.put("scopeTotals", deliveryTotals(projectId, targetId));
                data.put("milestoneSample", milestoneSample(projectId));
                data.put("openAlertSample", openAlerts(projectId, targetId));
            }
            case REPORT_SUMMARY -> {
                data.put("metrics", metrics(projectId));
                data.put("metricsScope", "Current project totals, not period activity");
            }
            default -> throw AiException.invalidInput("Unsupported task type");
        }
        return data;
    }

    public Map<String, Object> loadChat(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                        String question) {
        var data = load(principal, workspaceId, projectId, JobType.CHAT_ANSWER, null);
        var input = redactSensitive(question);
        var terms = SEARCH_TERM.matcher(input.toLowerCase(Locale.ROOT)).results()
                .map(match -> match.group()).filter(term -> term.length() >= 3 && term.length() <= 80)
                .distinct().limit(32).toList();
        if (terms.isEmpty()) return data;

        // Exact codes outrank title matches. Search across the project, not just the dashboard sample.
        data.put("questionMatches", rows("""
                WITH terms AS (SELECT unnest(string_to_array(?, ' ')) AS term),
                records AS (
                    SELECT 'WORK_ITEM' AS kind, w.item_key AS code, w.title, w.status,
                           left(w.description, 650) AS detail, w.due_at::text AS "dueAt",
                           w.is_blocked AS blocked, left(w.blocked_reason, 350) AS "blockedReason",
                           w.remaining_minutes AS "remainingMinutes", r.code AS "requirementCode",
                           s.name AS sprint, m.code AS "milestoneCode"
                    FROM work_items w
                    LEFT JOIN requirements r ON r.project_id = w.project_id AND r.id = w.requirement_id
                    LEFT JOIN sprints s ON s.project_id = w.project_id AND s.id = w.sprint_id
                    LEFT JOIN milestones m ON m.project_id = w.project_id AND m.id = w.milestone_id
                    WHERE w.project_id = ? AND w.deleted_at IS NULL
                    UNION ALL
                    SELECT 'REQUIREMENT', code, title, status, left(description, 650), NULL, NULL,
                           NULL, NULL, NULL, NULL, NULL
                    FROM requirements WHERE project_id = ? AND status NOT IN ('ARCHIVED','REJECTED')
                    UNION ALL
                    SELECT 'MILESTONE', code, name, status, left(description, 650), due_date::text, NULL,
                           NULL, NULL, NULL, NULL, NULL
                    FROM milestones WHERE project_id = ?
                    UNION ALL
                    SELECT 'SPRINT', NULL, name, status, left(goal, 650), end_date::text, NULL,
                           NULL, NULL, NULL, NULL, NULL
                    FROM sprints WHERE project_id = ?
                )
                SELECT r.* FROM records r
                CROSS JOIN LATERAL (
                    SELECT count(*) FILTER (WHERE lower(r.code) = t.term) AS exact,
                           count(*) FILTER (WHERE strpos(lower(r.title), t.term) > 0) AS matches
                    FROM terms t
                ) rank
                WHERE rank.exact > 0 OR rank.matches > 0
                ORDER BY rank.exact DESC, rank.matches DESC, r.kind, r.code NULLS LAST, r.title
                LIMIT 8
                """, String.join(" ", terms), projectId, projectId, projectId, projectId));
        return data;
    }

    public boolean hasActiveRepository(UUID workspaceId, UUID projectId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM github_repositories
                    WHERE workspace_id = ? AND project_id = ? AND active
                )
                """, Boolean.class, workspaceId, projectId));
    }

    /**
     * Limited basic snapshot used in {@code LIMITED_ASK} mode when the user keeps AI in the
     * basic scope (or declines broader workspace/repository expansion).
     */
    public Map<String, Object> loadLimitedChat(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                               String question) {
        requireProjectCreator(principal, workspaceId, projectId);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("schemaVersion", 1);
        data.put("dataScope", "LIMITED");
        data.put("project", one("""
                SELECT project_key AS "projectKey", name, status, timezone,
                       planned_start::text AS "plannedStart", committed_deadline::text AS "committedDeadline"
                FROM projects WHERE workspace_id = ? AND id = ?
                """, workspaceId, projectId));
        data.put("metrics", metrics(projectId));
        data.put("workItemSample", rows("""
                SELECT item_key AS "itemKey", left(title, 120) AS title, status, is_blocked AS blocked,
                       due_at::text AS "dueAt"
                FROM work_items WHERE project_id = ? AND deleted_at IS NULL
                ORDER BY is_blocked DESC, (status = 'DONE'), due_at NULLS LAST, updated_at DESC, id
                LIMIT 5
                """, projectId));
        data.put("openAlertSample", rows("""
                SELECT alert_code AS code, severity, status, left(title, 120) AS title
                FROM alerts WHERE project_id = ? AND status <> 'RESOLVED'
                ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, detected_at DESC, id
                LIMIT 3
                """, projectId));
        return data;
    }

    /**
     * Full workspace-scoped snapshot strictly isolated to {@code workspaceId}.
     * Used in default {@code FULL_WORKSPACE} mode or when the user grants expanded access in {@code LIMITED_ASK}.
     */
    public Map<String, Object> loadFullWorkspaceChat(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                                     String question) {
        var data = loadChat(principal, workspaceId, projectId, question);
        data.put("dataScope", "FULL_WORKSPACE");

        Map<String, Object> workspaceInfo = new LinkedHashMap<>();
        workspaceInfo.put("workspace", one("""
                SELECT name, slug, status FROM workspaces WHERE id = ?
                """, workspaceId));
        workspaceInfo.put("projects", rows("""
                SELECT p.project_key AS "projectKey", p.name, p.status,
                       p.planned_start::text AS "plannedStart",
                       p.committed_deadline::text AS "committedDeadline",
                       (SELECT count(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL) AS "totalWorkItems",
                       (SELECT count(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.status = 'DONE') AS "completedWorkItems",
                       (SELECT count(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.is_blocked) AS "blockedWorkItems",
                       (SELECT count(*) FROM alerts a WHERE a.project_id = p.id AND a.status <> 'RESOLVED') AS "openAlerts"
                FROM projects p
                WHERE p.workspace_id = ?
                ORDER BY (p.id = ?) DESC, p.updated_at DESC, p.project_key
                LIMIT 20
                """, workspaceId, projectId));
        data.put("workspaceOverview", workspaceInfo);

        data.put("projectRequirements", rows("""
                SELECT r.code, r.kind, r.title, r.status,
                       left(coalesce(v.description, r.description), 320) AS description
                FROM requirements r
                LEFT JOIN requirement_versions v
                  ON v.project_id = r.project_id AND v.requirement_id = r.id AND v.version_no = r.current_version
                WHERE r.project_id = ? AND r.status NOT IN ('ARCHIVED', 'REJECTED')
                ORDER BY r.code LIMIT 25
                """, projectId));

        data.put("projectWorkItems", rows("""
                SELECT w.item_key AS "itemKey", w.type, left(w.title, 150) AS title, w.status, w.priority,
                       w.is_blocked AS blocked, left(w.blocked_reason, 220) AS "blockedReason",
                       w.due_at::text AS "dueAt", w.remaining_minutes AS "remainingMinutes",
                       s.name AS sprint, m.code AS "milestoneCode", r.code AS "requirementCode"
                FROM work_items w
                LEFT JOIN sprints s ON s.project_id = w.project_id AND s.id = w.sprint_id
                LEFT JOIN milestones m ON m.project_id = w.project_id AND m.id = w.milestone_id
                LEFT JOIN requirements r ON r.project_id = w.project_id AND r.id = w.requirement_id
                WHERE w.project_id = ? AND w.deleted_at IS NULL
                ORDER BY w.is_blocked DESC, (w.status = 'DONE'), w.due_at NULLS LAST, w.item_key
                LIMIT 40
                """, projectId));

        data.put("projectSprints", rows("""
                SELECT name, status, start_date::text AS "startDate", end_date::text AS "endDate",
                       left(goal, 240) AS goal, committed_points AS "committedPoints", completed_points AS "completedPoints"
                FROM sprints WHERE project_id = ?
                ORDER BY (status = 'ACTIVE') DESC, start_date DESC, id LIMIT 10
                """, projectId));

        data.put("recentGitActivity", rows("""
                SELECT kind, state, left(title, 160) AS title, pr_number AS "prNumber",
                       left(commit_sha, 12) AS "commitSha", github_object_id AS "objectId",
                       happened_at::text AS "happenedAt"
                FROM github_activities WHERE project_id = ?
                ORDER BY happened_at DESC, id LIMIT 15
                """, projectId));

        data.put("teamCapacitySummary", rows("""
                SELECT pr.role, count(DISTINCT pm.user_id) AS "memberCount"
                FROM project_members pm
                JOIN project_member_roles pr ON pr.project_member_id = pm.id AND pr.project_id = pm.project_id
                WHERE pm.workspace_id = ? AND pm.project_id = ? AND pm.status = 'ACTIVE' AND pr.revoked_at IS NULL
                GROUP BY pr.role
                ORDER BY pr.role
                """, workspaceId, projectId));

        var input = redactSensitive(question);
        var terms = SEARCH_TERM.matcher(input.toLowerCase(Locale.ROOT)).results()
                .map(match -> match.group()).filter(term -> term.length() >= 3 && term.length() <= 80)
                .distinct().limit(24).toList();
        if (!terms.isEmpty()) {
            data.put("workspaceQuestionMatches", rows("""
                    WITH terms AS (SELECT unnest(string_to_array(?, ' ')) AS term),
                    records AS (
                        SELECT p.project_key AS "projectKey", 'WORK_ITEM' AS kind, w.item_key AS code,
                               left(w.title, 150) AS title, w.status, left(w.description, 320) AS detail,
                               w.due_at::text AS "dueAt", w.is_blocked AS blocked
                        FROM work_items w JOIN projects p ON p.id = w.project_id
                        WHERE p.workspace_id = ? AND w.deleted_at IS NULL
                        UNION ALL
                        SELECT p.project_key, 'REQUIREMENT', r.code, left(r.title, 150), r.status,
                               left(r.description, 320), NULL, NULL
                        FROM requirements r JOIN projects p ON p.id = r.project_id
                        WHERE p.workspace_id = ? AND r.status NOT IN ('ARCHIVED', 'REJECTED')
                        UNION ALL
                        SELECT p.project_key, 'MILESTONE', m.code, left(m.name, 150), m.status,
                               left(m.description, 320), m.due_date::text, NULL
                        FROM milestones m JOIN projects p ON p.id = m.project_id
                        WHERE p.workspace_id = ?
                    )
                    SELECT r.* FROM records r
                    CROSS JOIN LATERAL (
                        SELECT count(*) FILTER (WHERE lower(r.code) = t.term) AS exact,
                               count(*) FILTER (WHERE strpos(lower(r.title), t.term) > 0) AS matches
                        FROM terms t
                    ) rank
                    WHERE rank.exact > 0 OR rank.matches > 0
                    ORDER BY rank.exact DESC, rank.matches DESC, r."projectKey", r.code NULLS LAST
                    LIMIT 10
                    """, String.join(" ", terms), workspaceId, workspaceId, workspaceId));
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
                           (SELECT count(*) FROM alerts WHERE project_id = ? AND resolved_at >= ? AND resolved_at < ?) AS "alertsResolved",
                           (SELECT count(*) FROM milestones WHERE project_id = ? AND accepted_at >= ? AND accepted_at < ?) AS "milestonesAccepted"
                    FROM work_items WHERE project_id = ? AND deleted_at IS NULL
                    """, start, end, start, end, projectId, start, end, projectId, start, end, projectId, start, end, projectId));
            data.put("completedSample", rows("""
                    SELECT item_key AS "itemKey", left(title, 150) AS title
                    FROM work_items WHERE project_id = ? AND deleted_at IS NULL AND status = 'DONE'
                      AND completed_at >= ? AND completed_at < ?
                    ORDER BY completed_at DESC, id LIMIT 12
                    """, projectId, start, end));
            data.put("periodAlertSample", rows("""
                    SELECT a.alert_code AS code, left(a.title, 160) AS title, a.severity, a.status,
                           a.detected_at::text AS "detectedAt", a.resolved_at::text AS "resolvedAt", w.item_key AS "itemKey"
                    FROM alerts a LEFT JOIN work_items w
                      ON w.project_id = a.project_id AND w.id = a.work_item_id AND w.deleted_at IS NULL
                    WHERE a.project_id = ? AND ((a.detected_at >= ? AND a.detected_at < ?)
                       OR (a.resolved_at >= ? AND a.resolved_at < ?))
                    ORDER BY greatest(a.detected_at, a.resolved_at) DESC, a.id LIMIT 8
                    """, projectId, start, end, start, end));
            data.put("acceptedMilestoneSample", rows("""
                    SELECT code, name, due_date::text AS "dueDate", accepted_at::text AS "acceptedAt"
                    FROM milestones WHERE project_id = ? AND accepted_at >= ? AND accepted_at < ?
                    ORDER BY accepted_at DESC, code LIMIT 8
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
                       due_at::text AS "dueAt", remaining_minutes AS "remainingMinutes",
                       left(blocked_reason,300) AS "blockedReason", verified_progress AS "verifiedProgress",
                       assignee_id IS NOT NULL AS assigned
                FROM work_items WHERE project_id = ? AND deleted_at IS NULL AND (?::uuid IS NULL OR sprint_id = ?)
                ORDER BY is_blocked DESC, (status='DONE'), due_at NULLS LAST, updated_at DESC, id LIMIT 12
                """, projectId, sprintId, sprintId);
    }

    private Map<String, Object> deliveryTotals(UUID projectId, UUID sprintId) {
        return one("""
                SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::text AS "observedAtUtc",
                       count(*) FILTER (WHERE status='TO_DO') AS "toDo",
                       count(*) FILTER (WHERE status='IN_PROGRESS') AS "inProgress",
                       count(*) FILTER (WHERE status='IN_REVIEW') AS "inReview",
                       count(*) FILTER (WHERE status='DONE') AS done,
                       count(*) FILTER (WHERE is_blocked) AS blocked,
                       count(*) FILTER (WHERE status <> 'DONE' AND due_at < CURRENT_TIMESTAMP) AS overdue,
                       count(*) FILTER (WHERE status <> 'DONE' AND assignee_id IS NULL) AS unassigned,
                       count(*) FILTER (WHERE status <> 'DONE' AND remaining_minutes IS NULL) AS "unknownRemainingEstimate",
                       sum(remaining_minutes) FILTER (WHERE status <> 'DONE') AS "knownRemainingMinutes"
                FROM work_items WHERE project_id = ? AND deleted_at IS NULL AND (?::uuid IS NULL OR sprint_id = ?)
                """, projectId, sprintId, sprintId);
    }

    private List<Map<String, Object>> milestoneSample(UUID projectId) {
        return rows("""
                SELECT code, name, status, acceptance_status AS "acceptanceStatus",
                       due_date::text AS "dueDate", forecast_date::text AS "forecastDate"
                FROM milestones WHERE project_id = ?
                ORDER BY (status = 'ACCEPTED'), due_date, code LIMIT 8
                """, projectId);
    }

    private List<Map<String, Object>> openAlerts(UUID projectId, UUID sprintId) {
        return rows("""
                SELECT a.alert_code AS code, left(a.title, 160) AS title, a.severity, a.status,
                       w.item_key AS "itemKey", a.detected_at::text AS "detectedAt"
                FROM alerts a LEFT JOIN work_items w
                  ON w.project_id = a.project_id AND w.id = a.work_item_id AND w.deleted_at IS NULL
                WHERE a.project_id = ? AND a.status <> 'RESOLVED' AND (?::uuid IS NULL OR w.sprint_id = ?)
                ORDER BY CASE a.severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, a.detected_at DESC, a.id
                LIMIT 8
                """, projectId, sprintId, sprintId);
    }

    private void proposal(Map<String, Object> data, UUID projectId, UUID targetId) {
        data.put("proposal", one("""
                SELECT p.id::text AS id, p.version, p.kind, p.status, p.solver_status AS "solverStatus",
                       p.base_project_version AS "baseProjectVersion", pr.version AS "currentProjectVersion",
                       pr.committed_deadline::text AS "currentDeadline", changes_committed_deadline AS "changesDeadline",
                       proposed_committed_deadline::text AS "proposedDeadline",
                       left(solver_details->>'makespanMinutes',24) AS "makespanMinutes",
                       left(solver_details->>'totalLatenessMinutes',24) AS "totalLatenessMinutes",
                       CASE WHEN jsonb_typeof(proposal_payload->'items') = 'array'
                            THEN jsonb_array_length(proposal_payload->'items') ELSE 0 END AS "itemCount"
                FROM plan_proposals p JOIN projects pr ON pr.id = p.project_id
                WHERE p.project_id = ? AND p.id = ?
                """, projectId, targetId));
        data.put("proposalItemSample", rows("""
                SELECT w.item_key AS "itemKey", left(coalesce(item->>'title', w.title),150) AS title,
                       left(coalesce(item->>'estimateMinutes', w.estimate_minutes::text),20) AS "estimateMinutes",
                       w.status AS "currentStatus", w.due_at::text AS "currentDueAt",
                       w.is_blocked AS blocked,
                       left(item->>'dueAt',40) AS "proposedDueAt",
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
        data.put("scopeTotals", deliveryTotals(projectId, null));
        data.put("milestoneSample", milestoneSample(projectId));
        data.put("openAlertSample", openAlerts(projectId, null));
    }

    private void alert(Map<String, Object> data, UUID projectId, UUID targetId) {
        data.put("alert", one("""
                SELECT a.alert_code AS code, a.severity, a.status, a.title, a.detected_at::text AS "detectedAt",
                       left(a.evidence->>'forecastFinish',40) AS "forecastFinish",
                       left(a.evidence->>'scheduledFinishAt',40) AS "scheduledFinishAt",
                       w.item_key AS "itemKey", w.title AS "itemTitle", w.status AS "itemStatus",
                       w.is_blocked AS blocked, left(w.blocked_reason,300) AS "blockedReason", w.due_at::text AS "dueAt",
                       m.code AS "milestoneCode", m.due_date::text AS "milestoneDue",
                       m.forecast_date::text AS "milestoneForecast", s.name AS sprint, s.end_date::text AS "sprintEnd"
                FROM alerts a LEFT JOIN work_items w
                  ON w.id = a.work_item_id AND w.project_id = a.project_id AND w.deleted_at IS NULL
                LEFT JOIN milestones m ON m.project_id = w.project_id AND m.id = w.milestone_id
                LEFT JOIN sprints s ON s.project_id = w.project_id AND s.id = w.sprint_id
                WHERE a.project_id = ? AND a.id = ?
                """, projectId, targetId));
        data.put("upstreamSample", rows("""
                SELECT w.item_key AS "itemKey", left(w.title,150) AS title, w.status,
                       w.is_blocked AS blocked, left(w.blocked_reason,300) AS "blockedReason",
                       d.lag_minutes AS "lagMinutes"
                FROM alerts a
                JOIN work_item_dependencies d ON d.project_id = a.project_id AND d.successor_id = a.work_item_id
                JOIN work_items w ON w.project_id = d.project_id AND w.id = d.predecessor_id AND w.deleted_at IS NULL
                WHERE a.project_id = ? AND a.id = ?
                ORDER BY w.is_blocked DESC, w.due_at NULLS LAST, w.item_key LIMIT 8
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
