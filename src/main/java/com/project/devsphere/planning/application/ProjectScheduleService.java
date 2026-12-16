package com.project.devsphere.planning.application;

import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.ProjectScope;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.planning.api.dto.ProjectScheduleHistoryResponse;
import com.project.devsphere.planning.api.dto.ProjectScheduleResponse;
import com.project.devsphere.planning.api.dto.ProjectScheduleResponse.Entry;
import com.project.devsphere.planning.api.dto.ProjectScheduleResponse.ScheduleVersion;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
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
                        if (result.getObject("item_id") != null) visibleEntries.add(entry(result));
                    } while (result.next());
                    return new ProjectScheduleResponse(timeZone, version, List.copyOf(visibleEntries));
                }, scope.hasRole(ProjectRole.PM), scope.userId(), scope.userId(),
                   scope.workspaceId(), scope.projectId());
    }

    @Transactional(readOnly = true)
    public ProjectScheduleHistoryResponse getScheduleHistory(
            SessionService.Principal principal, UUID workspaceId, UUID projectId) {
        ProjectScope scope = accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        return jdbcTemplate.query("""
                SELECT p.timezone, active.version_no AS baseline_version, v.version_no,
                       v.approved_at, v.planned_finish, v.forecast_finish,
                       w.id AS item_id, w.item_key, w.title, w.status,
                       e.start_at, e.finish_at, e.frozen
                FROM projects p
                LEFT JOIN schedule_versions active
                       ON active.project_id = p.id AND active.id = p.active_schedule_version_id
                LEFT JOIN LATERAL (
                    SELECT id, version_no, approved_at, planned_finish, forecast_finish
                    FROM schedule_versions
                    WHERE project_id = p.id
                    ORDER BY (id IS NOT DISTINCT FROM p.active_schedule_version_id) DESC, version_no DESC
                    LIMIT 20
                ) v ON true
                LEFT JOIN schedule_entries e ON e.project_id = p.id AND e.schedule_version_id = v.id
                LEFT JOIN work_items w ON w.project_id = p.id AND w.id = e.work_item_id AND w.deleted_at IS NULL
                WHERE p.workspace_id = ? AND p.id = ?
                ORDER BY v.version_no, e.start_at, w.item_key, w.id
                """, result -> {
                    if (!result.next()) throw new AccessDeniedException("Access denied");
                    String timeZone = result.getString("timezone");
                    Integer baseline = result.getObject("baseline_version", Integer.class);
                    var versions = new LinkedHashMap<Integer, ProjectScheduleHistoryResponse.Version>();
                    do {
                        Integer number = result.getObject("version_no", Integer.class);
                        if (number == null) continue;
                        var version = versions.get(number);
                        if (version == null) {
                            version = new ProjectScheduleHistoryResponse.Version(number,
                                    result.getTimestamp("approved_at").toInstant(),
                                    result.getObject("planned_finish", LocalDate.class),
                                    result.getObject("forecast_finish", LocalDate.class), new ArrayList<>());
                            versions.put(number, version);
                        }
                        if (result.getObject("item_id") != null) version.entries().add(entry(result));
                    } while (result.next());
                    return new ProjectScheduleHistoryResponse(timeZone, baseline, List.copyOf(versions.values()));
                }, scope.workspaceId(), scope.projectId());
    }

    private Entry entry(ResultSet result) throws SQLException {
        return new Entry(
                result.getObject("item_id", UUID.class), result.getString("item_key"),
                result.getString("title"), result.getString("status"),
                result.getTimestamp("start_at").toInstant(), result.getTimestamp("finish_at").toInstant(),
                result.getBoolean("frozen"));
    }
}
