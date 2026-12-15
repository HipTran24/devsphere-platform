package com.project.devsphere.planning.application;

import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.ProjectScope;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.planning.api.dto.ProjectScheduleResponse;
import com.project.devsphere.planning.api.dto.ProjectScheduleResponse.Entry;
import com.project.devsphere.planning.api.dto.ProjectScheduleResponse.ScheduleVersion;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProjectScheduleService {

    private final AccessPolicy accessPolicy;
    private final JdbcTemplate jdbcTemplate;

    public ProjectScheduleService(AccessPolicy accessPolicy, JdbcTemplate jdbcTemplate) {
        this.accessPolicy = accessPolicy;
        this.jdbcTemplate = jdbcTemplate;
    }

    @Transactional(readOnly = true)
    public ProjectScheduleResponse getActiveSchedule(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId) {
        ProjectScope scope = accessPolicy.requireAnyProjectRole(
                principal, workspaceId, projectId, Set.of(ProjectRole.PM, ProjectRole.DEVELOPER));

        return jdbcTemplate.query("""
                SELECT p.timezone, v.id AS schedule_id, v.version_no,
                       w.id AS item_id, w.item_key, w.title, w.status,
                       e.start_at, e.finish_at, e.frozen
                FROM projects p
                LEFT JOIN schedule_versions v
                       ON v.project_id = p.id AND v.id = p.active_schedule_version_id
                LEFT JOIN (
                    schedule_entries e
                    JOIN work_items w ON w.id = e.work_item_id
                                     AND w.project_id = e.project_id
                                     AND w.deleted_at IS NULL
                ) ON e.project_id = p.id AND e.schedule_version_id = v.id
                 AND (? OR (e.assignee_id = ? AND w.assignee_id = ?))
                WHERE p.workspace_id = ? AND p.id = ?
                ORDER BY e.start_at, e.finish_at, w.item_key, w.id
                """, result -> {
                    if (!result.next()) {
                        throw new AccessDeniedException("Access denied");
                    }
                    String timeZone = result.getString("timezone");
                    UUID versionId = result.getObject("schedule_id", UUID.class);
                    if (versionId == null) {
                        return new ProjectScheduleResponse(timeZone, null, List.of());
                    }

                    var version = new ScheduleVersion(versionId, result.getInt("version_no"));
                    List<Entry> visibleEntries = new ArrayList<>();
                    do {
                        UUID workItemId = result.getObject("item_id", UUID.class);
                        if (workItemId != null) {
                            visibleEntries.add(new Entry(
                                    workItemId,
                                    result.getString("item_key"),
                                    result.getString("title"),
                                    result.getString("status"),
                                    result.getTimestamp("start_at").toInstant(),
                                    result.getTimestamp("finish_at").toInstant(),
                                    result.getBoolean("frozen")
                            ));
                        }
                    } while (result.next());
                    return new ProjectScheduleResponse(timeZone, version, List.copyOf(visibleEntries));
                }, scope.hasRole(ProjectRole.PM), scope.userId(), scope.userId(),
                   scope.workspaceId(), scope.projectId());
    }
}
