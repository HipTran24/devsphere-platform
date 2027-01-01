package com.project.devsphere.ai.application;

import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService.Principal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Service
public class ProjectAiPreferences {
    public enum Mode { AUTO, WORKSPACE, OFF }

    /**
     * Simplified 3-level AI data access policy per user/project:
     * <ul>
     *   <li>{@code NONE}: AI has no access to project, workspace, or repository data.</li>
     *   <li>{@code LIMITED_ASK}: AI uses limited project overview data by default and asks the user
     *       inline before expanding to workspace or repository data (with an optional "don't ask again"
     *       per-chat override via {@code chat_auto_expand}).</li>
     *   <li>{@code FULL_WORKSPACE} (default): AI automatically accesses all data within the current
     *       workspace and scans the connected repository without manual approval queues.</li>
     * </ul>
     */
    public enum AccessLevel { NONE, LIMITED_ASK, FULL_WORKSPACE }

    public record State(Mode mode, AccessLevel accessLevel, boolean chatAutoExpand) {}

    private final JdbcTemplate jdbc;
    private final AccessPolicy access;

    public ProjectAiPreferences(JdbcTemplate jdbc, AccessPolicy access) {
        this.jdbc = jdbc;
        this.access = access;
    }

    public State state(UUID userId, UUID workspaceId, UUID projectId) {
        return jdbc.query("""
                SELECT mode, access_level, chat_auto_expand
                FROM project_ai_preferences
                WHERE workspace_id = ? AND project_id = ? AND user_id = ?
                """, (rs, row) -> new State(
                        Mode.valueOf(rs.getString("mode")),
                        AccessLevel.valueOf(rs.getString("access_level")),
                        rs.getBoolean("chat_auto_expand")),
                workspaceId, projectId, userId)
                .stream().findFirst()
                .orElse(new State(Mode.AUTO, AccessLevel.FULL_WORKSPACE, false));
    }

    Mode mode(UUID userId, UUID workspaceId, UUID projectId) {
        return state(userId, workspaceId, projectId).mode();
    }

    public AccessLevel accessLevel(UUID userId, UUID workspaceId, UUID projectId) {
        return state(userId, workspaceId, projectId).accessLevel();
    }

    public boolean chatAutoExpand(UUID userId, UUID workspaceId, UUID projectId) {
        return state(userId, workspaceId, projectId).chatAutoExpand();
    }

    Mode requireEnabled(UUID userId, UUID workspaceId, UUID projectId) {
        State current = state(userId, workspaceId, projectId);
        if (current.mode() == Mode.OFF) {
            throw new AiException(HttpStatus.FORBIDDEN, "AI_PROJECT_DISABLED",
                    "AI is turned off in your project policy.");
        }
        if (current.accessLevel() == AccessLevel.NONE) {
            throw new AiException(HttpStatus.FORBIDDEN, "AI_ACCESS_NONE",
                    "AI data access is disabled in AI permissions. Choose Limited or Full workspace access to use Mi.");
        }
        return current.mode();
    }

    @Transactional
    public void change(Principal actor, UUID workspaceId, UUID projectId, Mode mode) {
        requirePolicyMember(actor, workspaceId, projectId);
        if (mode == null) throw AiException.invalidInput("Select a policy.");
        var previous = mode(actor.userId(), workspaceId, projectId);
        jdbc.update("""
                INSERT INTO project_ai_preferences(workspace_id, project_id, user_id, mode, access_level, chat_auto_expand)
                VALUES (?, ?, ?, ?, 'FULL_WORKSPACE', false)
                ON CONFLICT (project_id, user_id) DO UPDATE SET mode = excluded.mode
                """, workspaceId, projectId, actor.userId(), mode.name());
        if (mode != previous) {
            jdbc.update("""
                    UPDATE project_ai_access SET status = 'REVOKED'
                    WHERE workspace_id = ? AND project_id = ? AND requester_id = ? AND status IN ('PENDING', 'APPROVED')
                      AND (capability = 'REPOSITORY_CONTEXT' OR ?)
                    """, workspaceId, projectId, actor.userId(), mode == Mode.OFF);
        }
    }

    @Transactional
    public State changeAccessLevel(Principal actor, UUID workspaceId, UUID projectId, AccessLevel level) {
        requirePolicyMember(actor, workspaceId, projectId);
        if (level == null) throw AiException.invalidInput("Select an AI access level.");
        jdbc.update("""
                INSERT INTO project_ai_preferences(workspace_id, project_id, user_id, mode, access_level, chat_auto_expand)
                VALUES (?, ?, ?, 'AUTO', ?, false)
                ON CONFLICT (project_id, user_id)
                DO UPDATE SET access_level = excluded.access_level, chat_auto_expand = false
                """, workspaceId, projectId, actor.userId(), level.name());
        if (level == AccessLevel.NONE) {
            jdbc.update("""
                    UPDATE project_ai_access SET status = 'REVOKED'
                    WHERE workspace_id = ? AND project_id = ? AND requester_id = ? AND status IN ('PENDING', 'APPROVED')
                    """, workspaceId, projectId, actor.userId());
        }
        return state(actor.userId(), workspaceId, projectId);
    }

    @Transactional
    public State changeChatAutoExpand(Principal actor, UUID workspaceId, UUID projectId, boolean enabled) {
        requirePolicyMember(actor, workspaceId, projectId);
        jdbc.update("""
                INSERT INTO project_ai_preferences(workspace_id, project_id, user_id, mode, access_level, chat_auto_expand)
                VALUES (?, ?, ?, 'AUTO', 'FULL_WORKSPACE', ?)
                ON CONFLICT (project_id, user_id)
                DO UPDATE SET chat_auto_expand = excluded.chat_auto_expand
                """, workspaceId, projectId, actor.userId(), enabled);
        return state(actor.userId(), workspaceId, projectId);
    }

    private void requirePolicyMember(Principal actor, UUID workspaceId, UUID projectId) {
        try {
            access.requireInternalProjectMember(actor, workspaceId, projectId);
        } catch (AccessDeniedException ex) {
            access.requireProjectManagerOrWorkspaceOwner(actor, workspaceId, projectId);
        }
    }
}
