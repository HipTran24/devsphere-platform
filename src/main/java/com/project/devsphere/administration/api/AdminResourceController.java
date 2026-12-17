package com.project.devsphere.administration.api;

import com.project.devsphere.administration.application.AdminException;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/admin/resources")
public class AdminResourceController {
    private final AccessPolicy accessPolicy;
    private final JdbcTemplate jdbc;

    public AdminResourceController(AccessPolicy accessPolicy, JdbcTemplate jdbc) {
        this.accessPolicy = accessPolicy;
        this.jdbc = jdbc;
    }

    public record ResourceCount(String key, long count) {}

    public record WorkspaceInventory(
            UUID id,
            String slug,
            String name,
            String status,
            String ownerDisplayName,
            String ownerEmail,
            String projectKey,
            String projectName,
            String projectStatus,
            long activeMembers,
            long workItemCount,
            long sprintCount,
            long channelCount,
            long messageCount,
            long reportCount,
            long storageBytes,
            Instant updatedAt
    ) {}

    public record Inventory(
            List<ResourceCount> counts,
            List<WorkspaceInventory> workspaces,
            int page,
            long totalWorkspaces,
            long totalStorageBytes,
            long totalMessages,
            long totalAlerts,
            Map<String, Long> workItemsByStatus,
            Map<String, Long> workItemsByType,
            Map<String, Long> sprintsByStatus,
            Map<String, Long> alertsBySeverity,
            Map<String, Long> filesByKind
    ) {}

    public record WorkspaceMemberInspection(
            UUID userId,
            String displayName,
            String email,
            String workspaceRole,
            String status,
            List<String> projectRoles
    ) {}

    public record WorkspaceDeepInspection(
            UUID id,
            String slug,
            String name,
            String description,
            String status,
            String ownerDisplayName,
            String ownerEmail,
            Instant createdAt,
            Instant updatedAt,
            UUID projectId,
            String projectKey,
            String projectName,
            String projectStatus,
            LocalDate committedDeadline,
            long activeMembers,
            long requirementCount,
            long milestoneCount,
            long workItemCount,
            long sprintCount,
            long channelCount,
            long messageCount,
            long reportCount,
            long alertCount,
            long aiJobCount,
            long storageBytes,
            Map<String, Long> workItemsByStatus,
            Map<String, Long> workItemsByType,
            List<WorkspaceMemberInspection> members
    ) {}

    private static final String WORKSPACE_INVENTORY_SELECT = """
            SELECT w.id, w.slug, w.name, w.status, w.updated_at,
                   owner_u.display_name AS owner_display_name,
                   owner_u.email::text AS owner_email,
                   p.project_key, p.name AS project_name, p.status AS project_status,
                   COALESCE(mc.active_members, 0) AS active_members,
                   COALESCE(wi.work_item_count, 0) AS work_item_count,
                   COALESCE(sp.sprint_count, 0) AS sprint_count,
                   COALESCE(ch.channel_count, 0) AS channel_count,
                   COALESCE(cm.message_count, 0) AS message_count,
                   COALESCE(rp.report_count, 0) AS report_count,
                   COALESCE(at.storage_bytes, 0) AS storage_bytes
            FROM workspaces w
            LEFT JOIN users owner_u ON owner_u.id = w.owner_id
            LEFT JOIN projects p ON p.workspace_id = w.id
            LEFT JOIN (
                SELECT workspace_id, count(*) AS active_members
                FROM workspace_members WHERE status = 'ACTIVE' GROUP BY workspace_id
            ) mc ON mc.workspace_id = w.id
            LEFT JOIN (
                SELECT pr.workspace_id, count(*) AS work_item_count
                FROM work_items w_it JOIN projects pr ON pr.id = w_it.project_id
                WHERE w_it.deleted_at IS NULL GROUP BY pr.workspace_id
            ) wi ON wi.workspace_id = w.id
            LEFT JOIN (
                SELECT pr.workspace_id, count(*) AS sprint_count
                FROM sprints s JOIN projects pr ON pr.id = s.project_id GROUP BY pr.workspace_id
            ) sp ON sp.workspace_id = w.id
            LEFT JOIN (
                SELECT workspace_id, count(*) AS channel_count
                FROM chat_channels GROUP BY workspace_id
            ) ch ON ch.workspace_id = w.id
            LEFT JOIN (
                SELECT workspace_id, count(*) AS message_count
                FROM chat_messages WHERE deleted_at IS NULL GROUP BY workspace_id
            ) cm ON cm.workspace_id = w.id
            LEFT JOIN (
                SELECT pr.workspace_id, count(*) AS report_count
                FROM reports r JOIN projects pr ON pr.id = r.project_id GROUP BY pr.workspace_id
            ) rp ON rp.workspace_id = w.id
            LEFT JOIN (
                SELECT workspace_id, COALESCE(sum(file_size), 0)::bigint AS storage_bytes
                FROM attachments WHERE deleted_at IS NULL GROUP BY workspace_id
            ) at ON at.workspace_id = w.id
            """;

    @GetMapping
    public ResponseEntity<Inventory> inventory(
            @AuthenticationPrincipal SessionService.Principal principal,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(required = false) String search) {
        accessPolicy.requireSystemAdmin(principal);
        int currentPage = Math.max(0, page);
        String term = search == null ? "" : search.trim().toLowerCase(java.util.Locale.ROOT);
        boolean filtered = !term.isEmpty();
        String likePattern = "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";

        List<ResourceCount> totals = jdbc.query("""
                SELECT 'workspaces' AS key, count(*) AS total FROM workspaces
                UNION ALL SELECT 'projects', count(*) FROM projects
                UNION ALL SELECT 'requirements', count(*) FROM requirements
                UNION ALL SELECT 'workItems', count(*) FROM work_items WHERE deleted_at IS NULL
                UNION ALL SELECT 'sprints', count(*) FROM sprints
                UNION ALL SELECT 'milestones', count(*) FROM milestones
                UNION ALL SELECT 'reports', count(*) FROM reports
                UNION ALL SELECT 'files', count(*) FROM attachments WHERE deleted_at IS NULL
                UNION ALL SELECT 'repositories', count(*) FROM github_repositories
                UNION ALL SELECT 'channels', count(*) FROM chat_channels
                UNION ALL SELECT 'aiJobs', count(*) FROM ai_jobs
                UNION ALL SELECT 'backgroundJobs', count(*) FROM background_jobs
                """, (rs, row) -> new ResourceCount(rs.getString("key"), rs.getLong("total")));

        long totalStorageBytes = nonNull(jdbc.queryForObject(
                "SELECT COALESCE(sum(file_size), 0)::bigint FROM attachments WHERE deleted_at IS NULL", Long.class));
        long totalMessages = nonNull(jdbc.queryForObject(
                "SELECT count(*) FROM chat_messages WHERE deleted_at IS NULL", Long.class));
        long totalAlerts = nonNull(jdbc.queryForObject(
                "SELECT count(*) FROM alerts", Long.class));

        Map<String, Long> workItemsByStatus = groupedCounts(
                "SELECT status AS k, count(*) AS c FROM work_items WHERE deleted_at IS NULL GROUP BY status ORDER BY c DESC");
        Map<String, Long> workItemsByType = groupedCounts(
                "SELECT type AS k, count(*) AS c FROM work_items WHERE deleted_at IS NULL GROUP BY type ORDER BY c DESC");
        Map<String, Long> sprintsByStatus = groupedCounts(
                "SELECT status AS k, count(*) AS c FROM sprints GROUP BY status ORDER BY c DESC");
        Map<String, Long> alertsBySeverity = groupedCounts(
                "SELECT severity AS k, count(*) AS c FROM alerts WHERE status <> 'RESOLVED' GROUP BY severity ORDER BY c DESC");
        Map<String, Long> filesByKind = groupedCounts(
                "SELECT kind AS k, count(*) AS c FROM attachments WHERE deleted_at IS NULL GROUP BY kind ORDER BY c DESC");

        List<WorkspaceInventory> workspaces = filtered
                ? jdbc.query(WORKSPACE_INVENTORY_SELECT + """
                        WHERE LOWER(w.name) LIKE ? ESCAPE '\\'
                           OR LOWER(w.slug) LIKE ? ESCAPE '\\'
                           OR LOWER(COALESCE(p.project_key, '')) LIKE ? ESCAPE '\\'
                           OR LOWER(COALESCE(p.name, '')) LIKE ? ESCAPE '\\'
                        ORDER BY w.updated_at DESC, w.id
                        LIMIT 20 OFFSET ?
                        """, (rs, row) -> mapWorkspaceInventory(rs),
                        likePattern, likePattern, likePattern, likePattern, currentPage * 20L)
                : jdbc.query(WORKSPACE_INVENTORY_SELECT + """
                        ORDER BY w.updated_at DESC, w.id
                        LIMIT 20 OFFSET ?
                        """, (rs, row) -> mapWorkspaceInventory(rs), currentPage * 20L);

        long totalWorkspaces = filtered
                ? nonNull(jdbc.queryForObject("""
                        SELECT count(*) FROM workspaces w
                        LEFT JOIN projects p ON p.workspace_id = w.id
                        WHERE LOWER(w.name) LIKE ? ESCAPE '\\'
                           OR LOWER(w.slug) LIKE ? ESCAPE '\\'
                           OR LOWER(COALESCE(p.project_key, '')) LIKE ? ESCAPE '\\'
                           OR LOWER(COALESCE(p.name, '')) LIKE ? ESCAPE '\\'
                        """, Long.class, likePattern, likePattern, likePattern, likePattern))
                : totals.stream().filter(total -> total.key().equals("workspaces"))
                        .findFirst().orElseThrow().count();

        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new Inventory(
                        totals,
                        workspaces,
                        currentPage,
                        totalWorkspaces,
                        totalStorageBytes,
                        totalMessages,
                        totalAlerts,
                        workItemsByStatus,
                        workItemsByType,
                        sprintsByStatus,
                        alertsBySeverity,
                        filesByKind
                ));
    }

    @GetMapping("/workspaces/{workspaceId}")
    public ResponseEntity<WorkspaceDeepInspection> inspectWorkspace(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId) {
        accessPolicy.requireSystemAdmin(principal);

        List<WorkspaceDeepInspection> rows = jdbc.query("""
                SELECT w.id, w.slug, w.name, w.description, w.status, w.created_at, w.updated_at,
                       ou.display_name AS owner_display_name, ou.email::text AS owner_email,
                       p.id AS project_id, p.project_key, p.name AS project_name, p.status AS project_status,
                       p.committed_deadline
                FROM workspaces w
                LEFT JOIN users ou ON ou.id = w.owner_id
                LEFT JOIN projects p ON p.workspace_id = w.id
                WHERE w.id = ?
                """, (rs, row) -> {
            UUID wid = rs.getObject("id", UUID.class);
            UUID pid = rs.getObject("project_id", UUID.class);
            java.sql.Date deadlineDate = rs.getDate("committed_deadline");

            long activeMembers = nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM workspace_members WHERE workspace_id = ? AND status = 'ACTIVE'", Long.class, wid));
            long reqCount = pid == null ? 0L : nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM requirements WHERE project_id = ?", Long.class, pid));
            long milestoneCount = pid == null ? 0L : nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM milestones WHERE project_id = ?", Long.class, pid));
            long workItemCount = pid == null ? 0L : nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM work_items WHERE project_id = ? AND deleted_at IS NULL", Long.class, pid));
            long sprintCount = pid == null ? 0L : nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM sprints WHERE project_id = ?", Long.class, pid));
            long channelCount = nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM chat_channels WHERE workspace_id = ?", Long.class, wid));
            long messageCount = nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM chat_messages WHERE workspace_id = ? AND deleted_at IS NULL", Long.class, wid));
            long reportCount = pid == null ? 0L : nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM reports WHERE project_id = ?", Long.class, pid));
            long alertCount = pid == null ? 0L : nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM alerts WHERE project_id = ? AND status <> 'RESOLVED'", Long.class, pid));
            long aiJobCount = nonNull(jdbc.queryForObject(
                    "SELECT count(*) FROM ai_jobs WHERE workspace_id = ?", Long.class, wid));
            long storageBytes = nonNull(jdbc.queryForObject(
                    "SELECT COALESCE(sum(file_size), 0)::bigint FROM attachments WHERE workspace_id = ? AND deleted_at IS NULL",
                    Long.class, wid));

            Map<String, Long> wiStatus = pid == null ? Map.of() : groupedCounts(
                    "SELECT status AS k, count(*) AS c FROM work_items WHERE project_id = ? AND deleted_at IS NULL GROUP BY status ORDER BY c DESC",
                    pid);
            Map<String, Long> wiType = pid == null ? Map.of() : groupedCounts(
                    "SELECT type AS k, count(*) AS c FROM work_items WHERE project_id = ? AND deleted_at IS NULL GROUP BY type ORDER BY c DESC",
                    pid);

            List<WorkspaceMemberInspection> members = jdbc.query("""
                    SELECT wm.user_id, u.display_name, u.email::text AS email, wm.role AS workspace_role, wm.status,
                           COALESCE(array_agg(pmr.role ORDER BY pmr.role) FILTER (WHERE pmr.role IS NOT NULL), '{}') AS project_roles
                    FROM workspace_members wm
                    JOIN users u ON u.id = wm.user_id
                    LEFT JOIN project_members pm ON pm.workspace_id = wm.workspace_id AND pm.user_id = wm.user_id AND pm.status = 'ACTIVE'
                    LEFT JOIN project_member_roles pmr ON pmr.project_member_id = pm.id AND pmr.revoked_at IS NULL
                    WHERE wm.workspace_id = ?
                    GROUP BY wm.user_id, u.display_name, u.email, wm.role, wm.status, wm.joined_at
                    ORDER BY wm.joined_at ASC
                    """, (mrs, mrow) -> {
                java.sql.Array sqlArr = mrs.getArray("project_roles");
                String[] roleArr = sqlArr != null ? (String[]) sqlArr.getArray() : new String[0];
                return new WorkspaceMemberInspection(
                        mrs.getObject("user_id", UUID.class),
                        mrs.getString("display_name"),
                        mrs.getString("email"),
                        mrs.getString("workspace_role"),
                        mrs.getString("status"),
                        List.of(roleArr)
                );
            }, wid);

            return new WorkspaceDeepInspection(
                    wid,
                    rs.getString("slug"),
                    rs.getString("name"),
                    rs.getString("description"),
                    rs.getString("status"),
                    rs.getString("owner_display_name"),
                    rs.getString("owner_email"),
                    rs.getTimestamp("created_at").toInstant(),
                    rs.getTimestamp("updated_at").toInstant(),
                    pid,
                    rs.getString("project_key"),
                    rs.getString("project_name"),
                    rs.getString("project_status"),
                    deadlineDate != null ? deadlineDate.toLocalDate() : null,
                    activeMembers,
                    reqCount,
                    milestoneCount,
                    workItemCount,
                    sprintCount,
                    channelCount,
                    messageCount,
                    reportCount,
                    alertCount,
                    aiJobCount,
                    storageBytes,
                    wiStatus,
                    wiType,
                    members
            );
        }, workspaceId);

        if (rows.isEmpty()) {
            throw AdminException.notFound("Workspace not found: " + workspaceId);
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rows.getFirst());
    }

    private WorkspaceInventory mapWorkspaceInventory(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new WorkspaceInventory(
                rs.getObject("id", UUID.class),
                rs.getString("slug"),
                rs.getString("name"),
                rs.getString("status"),
                rs.getString("owner_display_name"),
                rs.getString("owner_email"),
                rs.getString("project_key"),
                rs.getString("project_name"),
                rs.getString("project_status"),
                rs.getLong("active_members"),
                rs.getLong("work_item_count"),
                rs.getLong("sprint_count"),
                rs.getLong("channel_count"),
                rs.getLong("message_count"),
                rs.getLong("report_count"),
                rs.getLong("storage_bytes"),
                rs.getTimestamp("updated_at").toInstant()
        );
    }

    private Map<String, Long> groupedCounts(String sql, Object... args) {
        Map<String, Long> result = new LinkedHashMap<>();
        jdbc.query(sql, rs -> {
            String key = rs.getString("k");
            if (key != null) {
                result.put(key, rs.getLong("c"));
            }
        }, args);
        return result;
    }

    private static long nonNull(Long value) {
        return value != null ? value : 0L;
    }

    @ExceptionHandler(AdminException.class)
    public ResponseEntity<ProblemDetail> handleAdminException(AdminException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setTitle(ex.getCode());
        problem.setProperty("code", ex.getCode());
        return ResponseEntity.status(ex.getStatus()).cacheControl(CacheControl.noStore()).body(problem);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleAccessDenied(AccessDeniedException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "Access denied");
        problem.setTitle("FORBIDDEN");
        problem.setProperty("code", "FORBIDDEN");
        return ResponseEntity.status(HttpStatus.FORBIDDEN).cacheControl(CacheControl.noStore()).body(problem);
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ProblemDetail> handleValidation(MethodArgumentTypeMismatchException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Validation failed");
        problem.setTitle("VALIDATION_FAILED");
        problem.setProperty("code", "VALIDATION_FAILED");
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).cacheControl(CacheControl.noStore()).body(problem);
    }
}
