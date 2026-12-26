package com.project.devsphere.ai.application;

import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService.Principal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Service
public class ProjectAiPreferences {
    public enum Mode { AUTO, WORKSPACE, OFF }
    private final JdbcTemplate jdbc;
    private final AccessPolicy access;

    public ProjectAiPreferences(JdbcTemplate jdbc, AccessPolicy access) {
        this.jdbc = jdbc;
        this.access = access;
    }

    Mode mode(UUID userId, UUID workspaceId, UUID projectId) {
        return jdbc.query("""
                SELECT mode FROM project_ai_preferences WHERE workspace_id=? AND project_id=? AND user_id=?
                """, (rs, row) -> Mode.valueOf(rs.getString("mode")), workspaceId, projectId, userId)
                .stream().findFirst().orElse(Mode.AUTO);
    }

    Mode requireEnabled(UUID userId, UUID workspaceId, UUID projectId) {
        Mode selected = mode(userId, workspaceId, projectId);
        if (selected == Mode.OFF) throw new AiException(org.springframework.http.HttpStatus.FORBIDDEN, "AI_PROJECT_DISABLED",
                "AI is turned off in your project policy.");
        return selected;
    }

    @Transactional
    public void change(Principal actor, UUID workspaceId, UUID projectId, Mode mode) {
        access.requireInternalProjectMember(actor, workspaceId, projectId);
        if (mode == null) throw AiException.invalidInput("Select a policy.");
        var previous = mode(actor.userId(), workspaceId, projectId);
        jdbc.update("""
                INSERT INTO project_ai_preferences(workspace_id,project_id,user_id,mode) VALUES (?,?,?,?)
                ON CONFLICT (project_id,user_id) DO UPDATE SET mode=excluded.mode
                """, workspaceId, projectId, actor.userId(), mode.name());
        if (mode != previous) {
            jdbc.update("""
                    UPDATE project_ai_access SET status='REVOKED'
                    WHERE workspace_id=? AND project_id=? AND requester_id=? AND status IN ('PENDING','APPROVED')
                      AND (capability='REPOSITORY_CONTEXT' OR ?)
                    """, workspaceId, projectId, actor.userId(), mode == Mode.OFF);
        }
    }
}
