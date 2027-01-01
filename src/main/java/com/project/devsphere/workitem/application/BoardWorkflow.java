package com.project.devsphere.workitem.application;

import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.ai.application.ProjectAiPreferences;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService.Principal;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.workspace.application.WorkspaceProjectException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class BoardWorkflow {
    public record Settings(boolean doneLocked, boolean aiGranted, boolean automatic, long version,
                           boolean owner, boolean manager, boolean fullAccess,
                           OffsetDateTime lastScanAt, String lastResult) {}
    public record Grant(UUID projectId, String workspace, String project, boolean granted, boolean automatic, long version) {}

    private final JdbcTemplate db;
    private final AccessPolicy access;
    private final ProjectAiPreferences preferences;
    private final AuditLogService audit;

    public BoardWorkflow(JdbcTemplate db, AccessPolicy access, ProjectAiPreferences preferences, AuditLogService audit) {
        this.db = db;
        this.access = access;
        this.preferences = preferences;
        this.audit = audit;
    }

    public List<Grant> grants(Principal actor) {
        access.requireSystemAdmin(actor);
        return db.query("""
                SELECT p.id,w.name,p.name,b.granted_by,b.enabled_by,coalesce(b.version,0)
                FROM projects p JOIN workspaces w ON w.id=p.workspace_id
                LEFT JOIN board_workflows b ON b.project_id=p.id ORDER BY w.name,p.name,p.id
                """, (rs,i) -> new Grant(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),
                rs.getObject(4)!=null,rs.getObject(5)!=null,rs.getLong(6)));
    }

    @Transactional
    public void grant(Principal actor, UUID project, boolean allow, long version) {
        access.requireSystemAdmin(actor);
        var ids = db.queryForList("SELECT workspace_id FROM projects WHERE id=? FOR UPDATE",UUID.class,project);
        if (ids.isEmpty()) throw WorkspaceProjectException.notFound("Project unavailable");
        UUID workspace = ids.getFirst();
        ensureRow(workspace,project);
        // A fresh grant never resurrects an earlier owner's consent.
        checkVersion(db.update("""
                UPDATE board_workflows SET granted_by=?,enabled_by=NULL,version=version+1,
                last_result=NULL,last_scan_at=NULL WHERE project_id=? AND version=?
                """,allow ? actor.userId() : null,project,version));
        log(workspace,project,actor.userId(),"BOARD_AI_GRANT",Map.of("allowed",allow));
    }

    public Settings read(Principal actor, UUID workspace, UUID project) {
        var member = access.requireInternalProjectMember(actor,workspace,project);
        var pref = preferences.state(actor.userId(),workspace,project);
        return db.queryForObject("""
                SELECT coalesce(b.done_locked,false),b.granted_by,b.enabled_by,coalesce(b.version,0),
                       w.owner_id,b.last_scan_at,b.last_result
                FROM projects p JOIN workspaces w ON w.id=p.workspace_id
                LEFT JOIN board_workflows b ON b.project_id=p.id WHERE p.workspace_id=? AND p.id=?
                """, (rs,i) -> new Settings(rs.getBoolean(1),rs.getObject(2)!=null,rs.getObject(3)!=null,
                rs.getLong(4),actor.userId().equals(rs.getObject(5)),member.hasRole(ProjectRole.PM),
                full(pref),rs.getObject(6,OffsetDateTime.class),rs.getString(7)),workspace,project);
    }

    static boolean full(ProjectAiPreferences.State pref) {
        return pref.mode()!=ProjectAiPreferences.Mode.OFF
                && pref.accessLevel()==ProjectAiPreferences.AccessLevel.FULL_WORKSPACE;
    }

    @Transactional
    public Settings save(Principal actor, UUID workspace, UUID project, boolean lock, boolean automatic, long version) {
        access.requireWorkspaceOwner(actor,workspace);
        db.queryForObject("SELECT id FROM workspaces WHERE id=? AND owner_id=? FOR SHARE",UUID.class,workspace,actor.userId());
        var current = read(actor,workspace,project);
        if (automatic && (!lock || !current.aiGranted() || !current.fullAccess() || !current.manager())) {
            throw WorkspaceProjectException.accessDenied("AI requires a locked board, Admin approval and an owner with PM and Full Access.");
        }
        db.queryForObject("SELECT id FROM projects WHERE id=? AND workspace_id=? FOR UPDATE",UUID.class,project,workspace);
        ensureRow(workspace,project);
        checkVersion(db.update("""
                UPDATE board_workflows SET done_locked=?,enabled_by=?,version=version+1,
                last_result=NULL,last_scan_at=NULL WHERE project_id=? AND workspace_id=? AND version=?
                """,lock,automatic ? actor.userId() : null,project,workspace,version));
        log(workspace,project,actor.userId(),"BOARD_RULES_CHANGED",Map.of("locked",lock,"automatic",automatic));
        return read(actor,workspace,project);
    }

    private void ensureRow(UUID workspace, UUID project) {
        db.update("INSERT INTO board_workflows(workspace_id,project_id) VALUES (?,?) ON CONFLICT DO NOTHING",workspace,project);
    }

    private void checkVersion(int count) {
        if (count!=1) throw WorkspaceProjectException.planStale("Board rules changed. Reload and try again.");
    }

    private void log(UUID workspace, UUID project, UUID actor, String action, Map<String,Object> details) {
        audit.record(new AuditLogService.AuditEvent(workspace,project,actor,action,"project",project,null,null,details));
    }

    // Serialize with the very first policy insert too. Called inside the work item transaction.
    static boolean locked(JdbcTemplate db, UUID project) {
        db.queryForObject("SELECT id FROM projects WHERE id=? FOR SHARE",UUID.class,project);
        return Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM board_workflows WHERE project_id=? AND done_locked)
                """,Boolean.class,project));
    }

    static boolean clearForReview(JdbcTemplate db, UUID project, UUID item) {
        return Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM acceptance_criteria WHERE project_id=? AND work_item_id=?)
                AND NOT EXISTS (SELECT 1 FROM work_items WHERE project_id=? AND parent_id=?
                    AND deleted_at IS NULL AND status<>'DONE')
                AND NOT EXISTS (SELECT 1 FROM work_item_dependencies d
                    JOIN work_items p ON p.project_id=d.project_id AND p.id=d.predecessor_id
                    WHERE d.project_id=? AND d.successor_id=? AND p.deleted_at IS NULL
                    AND (p.status<>'DONE' OR p.completed_at IS NULL OR p.completed_at+d.lag_minutes*interval '1 minute'>now()))
                """,Boolean.class,project,item,project,item,project,item));
    }
}
