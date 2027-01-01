package com.project.devsphere.ai.application;

import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.notification.application.NotificationService;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;

@Service
public class ProjectAiAccess {
    public enum Capability { REPOSITORY_CONTEXT, FULL_ACCESS }
    public enum Decision { APPROVE_ONCE, APPROVE_UNTIL, DENY, REVOKE }
    public record Request(UUID id, UUID requesterId, String requesterName, Capability capability, String reason,
                          String status, boolean oneRun, OffsetDateTime expiresAt, OffsetDateTime usedAt) {}
    public record AccessView(
            boolean canDecide,
            UUID userId,
            ProjectAiPreferences.Mode mode,
            ProjectAiPreferences.AccessLevel accessLevel,
            boolean chatAutoExpand,
            List<Request> requests
    ) {}

    private final JdbcTemplate jdbc;
    private final AccessPolicy access;
    private final NotificationService notifications;
    private final ProjectAiPreferences preferences;

    public ProjectAiAccess(JdbcTemplate jdbc, AccessPolicy access, NotificationService notifications,
                           ProjectAiPreferences preferences) {
        this.preferences = preferences;
        this.jdbc = jdbc;
        this.access = access;
        this.notifications = notifications;
    }

    // Manager and member checks run in separate transactions so a denied manager check
    // cannot mark a valid member read rollback-only.
    public AccessView list(SessionService.Principal principal, UUID workspaceId, UUID projectId) {
        boolean manager;
        try {
            access.requireProjectManagerOrWorkspaceOwner(principal, workspaceId, projectId);
            manager = true;
        } catch (AccessDeniedException ex) {
            access.requireInternalProjectMember(principal, workspaceId, projectId);
            manager = false;
        }
        ProjectAiPreferences.State pref = preferences.state(principal.userId(), workspaceId, projectId);
        List<Request> requests = jdbc.query("""
                SELECT a.id, a.requester_id, u.display_name, a.capability, a.reason,
                       CASE WHEN a.status='APPROVED' AND a.expires_at<=now() THEN 'EXPIRED' ELSE a.status END AS status,
                       a.one_run,
                       a.expires_at, a.used_at
                FROM project_ai_access a JOIN users u ON u.id = a.requester_id
                WHERE a.workspace_id = ? AND a.project_id = ? AND (? OR a.requester_id = ?)
                ORDER BY (a.status = 'PENDING') DESC, a.created_at DESC LIMIT 80
                """, (rs, row) -> new Request(rs.getObject("id", UUID.class), rs.getObject("requester_id", UUID.class),
                rs.getString("display_name"), Capability.valueOf(rs.getString("capability")), rs.getString("reason"),
                rs.getString("status"), rs.getBoolean("one_run"), rs.getObject("expires_at", OffsetDateTime.class),
                rs.getObject("used_at", OffsetDateTime.class)), workspaceId, projectId, manager, principal.userId());
        return new AccessView(manager, principal.userId(), pref.mode(), pref.accessLevel(), pref.chatAutoExpand(), requests);
    }

    @Transactional
    public UUID request(SessionService.Principal principal, UUID workspaceId, UUID projectId, Capability capability, String reason) {
        requireRole(principal, workspaceId, projectId, capability);
        if (reason == null || reason.isBlank() || reason.strip().length() > 500) {
            throw AiException.invalidInput("A request reason is required.");
        }
        UUID id = jdbc.queryForObject("""
                INSERT INTO project_ai_access(workspace_id, project_id, requester_id, capability, reason)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (project_id, requester_id, capability) WHERE status = 'PENDING'
                DO UPDATE SET reason = EXCLUDED.reason
                RETURNING id
                """, UUID.class, workspaceId, projectId, principal.userId(), capability.name(),
                ProjectAiContext.redactSensitive(reason.strip()));
        record Reviewer(UUID id, boolean owner, String slug) {}
        var reviewers = jdbc.query("""
                SELECT m.user_id, (m.user_id=w.owner_id) AS owner, w.slug
                FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id
                WHERE w.id=? AND m.status='ACTIVE' AND m.user_id<>?
                  AND (m.user_id=w.owner_id OR ds_has_project_role(?,m.user_id,'PM'))
                """, (rs, row) -> new Reviewer(rs.getObject("user_id", UUID.class), rs.getBoolean("owner"),
                rs.getString("slug")), workspaceId, principal.userId(), projectId);
        for (var reviewer : reviewers) {
            notifications.createNotification(workspaceId, reviewer.id(), projectId, "AI_ACCESS_REQUEST", "ai-access:" + id,
                    "Mi access requested", "Review the requested permission in AI permissions.",
                    "/w/" + reviewer.slug() + "/projects?section=ai-policy");
        }
        return id;
    }

    @Transactional
    public void decide(SessionService.Principal principal, UUID workspaceId, UUID projectId, UUID requestId,
                       Decision decision, OffsetDateTime expiresAt) {
        boolean own = decision == Decision.REVOKE && Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM project_ai_access WHERE workspace_id=? AND project_id=? AND id=? AND requester_id=?)
                """, Boolean.class, workspaceId, projectId, requestId, principal.userId()));
        if (own) access.requireInternalProjectMember(principal, workspaceId, projectId);
        else access.requireProjectManagerOrWorkspaceOwner(principal, workspaceId, projectId);
        if (decision == null) throw AiException.invalidInput("A decision is required.");
        boolean approve = decision == Decision.APPROVE_ONCE || decision == Decision.APPROVE_UNTIL;
        if (decision == Decision.APPROVE_UNTIL && (expiresAt == null || !expiresAt.isAfter(OffsetDateTime.now()))) {
            throw AiException.invalidInput("Choose a future expiration time.");
        }
        int count = jdbc.update("""
                UPDATE project_ai_access
                SET status = ?, decided_by = ?, decided_at = now(),
                    one_run = CASE WHEN ? THEN ? ELSE one_run END,
                    expires_at = CASE WHEN ? THEN coalesce(?::timestamptz, now() + interval '24 hours') ELSE expires_at END
                WHERE workspace_id = ? AND project_id = ? AND id = ? AND status = ?
                """, approve ? "APPROVED" : decision == Decision.REVOKE ? "REVOKED" : "DENIED", principal.userId(),
                approve, decision == Decision.APPROVE_ONCE, approve,
                decision == Decision.APPROVE_UNTIL ? expiresAt : null,
                workspaceId, projectId, requestId, decision == Decision.REVOKE ? "APPROVED" : "PENDING");
        if (count != 1) throw AiException.conflict("AI_ACCESS_STATE_CHANGED", "The request state changed. Refresh and try again.");
    }

    /** Checks the access level or active grant before doing potentially costly reads. */
    @Transactional(readOnly = true)
    public void check(SessionService.Principal principal, UUID workspaceId, UUID projectId, Capability capability) {
        ProjectAiPreferences.State pref = requireRole(principal, workspaceId, projectId, capability);
        if (isStandingAllowed(pref, capability)) {
            return;
        }
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM project_ai_access
                WHERE workspace_id = ? AND project_id = ? AND requester_id = ? AND capability = ?
                  AND status = 'APPROVED' AND expires_at > clock_timestamp() AND (NOT one_run OR used_at IS NULL))
                """, Boolean.class, workspaceId, projectId, principal.userId(), capability.name()))) {
            throw missing(capability);
        }
    }

    /** Claim a single-use approval when in LIMITED_ASK mode, or return null when authorized by FULL_WORKSPACE policy. */
    @Transactional
    public UUID begin(SessionService.Principal principal, UUID workspaceId, UUID projectId, Capability capability) {
        ProjectAiPreferences.State pref = requireRole(principal, workspaceId, projectId, capability);
        if (isStandingAllowed(pref, capability)) {
            return null;
        }
        var grants = jdbc.queryForList("""
                UPDATE project_ai_access SET used_at = clock_timestamp()
                WHERE id = (
                    SELECT id FROM project_ai_access
                    WHERE workspace_id = ? AND project_id = ? AND requester_id = ? AND capability = ?
                      AND status = 'APPROVED' AND expires_at > clock_timestamp() AND (NOT one_run OR used_at IS NULL)
                    ORDER BY one_run, expires_at DESC, id LIMIT 1 FOR UPDATE
                ) RETURNING id
                """, UUID.class, workspaceId, projectId, principal.userId(), capability.name());
        if (grants.isEmpty()) throw missing(capability);
        return grants.getFirst();
    }

    @Transactional(readOnly = true)
    public void requireStillValid(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                  Capability capability, UUID grantId) {
        ProjectAiPreferences.State pref = requireRole(principal, workspaceId, projectId, capability);
        if (isStandingAllowed(pref, capability)) {
            return;
        }
        if (grantId == null || !Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM project_ai_access
                WHERE id = ? AND workspace_id = ? AND project_id = ? AND requester_id = ? AND capability = ?
                  AND status = 'APPROVED' AND expires_at > clock_timestamp())
                """, Boolean.class, grantId, workspaceId, projectId, principal.userId(), capability.name()))) {
            throw missing(capability);
        }
    }

    private static boolean isStandingAllowed(ProjectAiPreferences.State pref, Capability capability) {
        if (pref.accessLevel() == ProjectAiPreferences.AccessLevel.FULL_WORKSPACE) {
            return true;
        }
        return pref.accessLevel() == ProjectAiPreferences.AccessLevel.LIMITED_ASK
                && capability == Capability.REPOSITORY_CONTEXT
                && pref.chatAutoExpand();
    }

    private ProjectAiPreferences.State requireRole(SessionService.Principal principal, UUID workspaceId, UUID projectId, Capability capability) {
        preferences.requireEnabled(principal.userId(), workspaceId, projectId);
        access.requireAnyProjectRole(principal, workspaceId, projectId, capability == Capability.FULL_ACCESS
                ? Set.of(ProjectRole.PM) : Set.of(ProjectRole.PM, ProjectRole.DEVELOPER));
        return preferences.state(principal.userId(), workspaceId, projectId);
    }

    private static AiException missing(Capability capability) {
        return new AiException(HttpStatus.FORBIDDEN, "AI_ACCESS_REQUIRED",
                capability == Capability.FULL_ACCESS ? "Enable Full workspace access in AI permissions to apply an AI plan."
                        : "Allow repository access or switch to Full workspace access in AI permissions to scan source code.");
    }
}
