package com.project.devsphere.administration.api;

import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;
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
    public record WorkspaceInventory(UUID id, String name, String status, String projectKey,
                                     String projectStatus, long activeMembers, Instant updatedAt) {}
    public record Inventory(List<ResourceCount> counts, List<WorkspaceInventory> workspaces,
                            int page, long totalWorkspaces) {}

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
                UNION ALL SELECT 'workItems', count(*) FROM work_items
                UNION ALL SELECT 'sprints', count(*) FROM sprints
                UNION ALL SELECT 'milestones', count(*) FROM milestones
                UNION ALL SELECT 'reports', count(*) FROM reports
                UNION ALL SELECT 'files', count(*) FROM attachments WHERE deleted_at IS NULL
                UNION ALL SELECT 'repositories', count(*) FROM github_repositories
                UNION ALL SELECT 'channels', count(*) FROM chat_channels
                UNION ALL SELECT 'aiJobs', count(*) FROM ai_jobs
                UNION ALL SELECT 'backgroundJobs', count(*) FROM background_jobs
                """, (rs, row) -> new ResourceCount(rs.getString("key"), rs.getLong("total")));
        List<WorkspaceInventory> workspaces = filtered
                ? jdbc.query("""
                        SELECT w.id, w.name, w.status, p.project_key, p.status AS project_status, w.updated_at,
                               COALESCE(mc.active_members, 0) AS active_members
                        FROM workspaces w
                        LEFT JOIN projects p ON p.workspace_id = w.id
                        LEFT JOIN (
                            SELECT workspace_id, count(*) AS active_members
                            FROM workspace_members
                            WHERE status = 'ACTIVE'
                            GROUP BY workspace_id
                        ) mc ON mc.workspace_id = w.id
                        WHERE LOWER(w.name) LIKE ? ESCAPE '\\' OR LOWER(w.slug) LIKE ? ESCAPE '\\'
                        ORDER BY w.updated_at DESC, w.id
                        LIMIT 20 OFFSET ?
                        """, (rs, row) -> new WorkspaceInventory(rs.getObject("id", UUID.class), rs.getString("name"),
                        rs.getString("status"), rs.getString("project_key"), rs.getString("project_status"),
                        rs.getLong("active_members"), rs.getTimestamp("updated_at").toInstant()),
                        likePattern, likePattern, currentPage * 20L)
                : jdbc.query("""
                        SELECT w.id, w.name, w.status, p.project_key, p.status AS project_status, w.updated_at,
                               COALESCE(mc.active_members, 0) AS active_members
                        FROM workspaces w
                        LEFT JOIN projects p ON p.workspace_id = w.id
                        LEFT JOIN (
                            SELECT workspace_id, count(*) AS active_members
                            FROM workspace_members
                            WHERE status = 'ACTIVE'
                            GROUP BY workspace_id
                        ) mc ON mc.workspace_id = w.id
                        ORDER BY w.updated_at DESC, w.id
                        LIMIT 20 OFFSET ?
                        """, (rs, row) -> new WorkspaceInventory(rs.getObject("id", UUID.class), rs.getString("name"),
                        rs.getString("status"), rs.getString("project_key"), rs.getString("project_status"),
                        rs.getLong("active_members"), rs.getTimestamp("updated_at").toInstant()), currentPage * 20L);
        long totalWorkspaces = filtered
                ? jdbc.queryForObject("""
                        SELECT count(*) FROM workspaces w
                        WHERE LOWER(w.name) LIKE ? ESCAPE '\\' OR LOWER(w.slug) LIKE ? ESCAPE '\\'
                        """, Long.class, likePattern, likePattern)
                : totals.stream().filter(total -> total.key().equals("workspaces"))
                        .findFirst().orElseThrow().count();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new Inventory(totals, workspaces, currentPage, totalWorkspaces));
    }
}
