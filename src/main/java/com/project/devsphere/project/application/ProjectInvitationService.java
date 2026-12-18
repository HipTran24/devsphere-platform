package com.project.devsphere.project.application;

import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService.Principal;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.operations.application.OutboxService;
import com.project.devsphere.operations.domain.BackgroundJob.JobKind;
import com.project.devsphere.workspace.application.WorkspaceProjectException;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

@Service
@Transactional
public class ProjectInvitationService {

    private static final String INVITATIONS = """
            select i.*, w.slug as workspace_slug,p.name as project_name,
                case when i.status='PENDING' and i.expires_at<=clock_timestamp()
                    then 'EXPIRED' else i.status end as effective_status,
                case when j.result->>'outcome'='SENT' then 'SENT'
                    when j.status='FAILED' and j.finished_at is not null then 'FAILED'
                    when i.status<>'PENDING' or i.expires_at<=clock_timestamp() or j.status='SUCCESS' then 'CANCELLED'
                    else 'QUEUED' end as delivery_status
            from project_invitations i
            join projects p on p.id=i.project_id and p.workspace_id=i.workspace_id
            join workspaces w on w.id=i.workspace_id
            left join background_jobs j on j.id=i.mail_job_id
            """;
    private static final String RECIPIENT = """
            join users u on u.id=? and u.email=i.email and u.status='ACTIVE' and u.email_verified_at is not null
            where i.id=?
            """;

    private final JdbcTemplate jdbc;
    private final AccessPolicy access;
    private final OutboxService outbox;
    private final ProjectRoleService roles;
    private final AuditLogService audit;

    public ProjectInvitationService(JdbcTemplate jdbc, AccessPolicy access, OutboxService outbox,
                                    ProjectRoleService roles, AuditLogService audit) {
        this.jdbc = jdbc;
        this.access = access;
        this.outbox = outbox;
        this.roles = roles;
        this.audit = audit;
    }

    public record Invitation(UUID id, UUID workspaceId, String workspaceSlug, UUID projectId, String projectName,
                             String email, ProjectRole role, String position, String status, String deliveryStatus,
                             Instant expiresAt, Instant resendAt) {}

    public record ReceivedInvitation(UUID id, UUID workspaceId, String workspaceSlug, String workspaceName,
                                     UUID projectId, String projectName, String inviterName, String email,
                                     ProjectRole role, String position, String status, Instant expiresAt) {}

    private record Row(Invitation invitation, UUID invitedBy, int generation) {}

    public static final class ResendLimited extends RuntimeException {
        private final long retryAfter;
        ResendLimited(long retryAfter) {
            super("Wait before resending this invitation.");
            this.retryAfter = retryAfter;
        }
        public long retryAfter() { return retryAfter; }
    }

    @Transactional(readOnly = true)
    public List<Invitation> list(Principal principal, UUID workspaceId, UUID projectId) {
        boolean all = access.requireProjectManagerOrWorkspaceOwner(principal, workspaceId, projectId);
        return jdbc.query(INVITATIONS + """
                where i.workspace_id=? and i.project_id=? and (? or (i.invited_by=? and i.position_name is not null))
                order by i.created_at desc,i.id
                """, this::row, workspaceId, projectId, all, principal.userId()).stream().map(Row::invitation).toList();
    }

    @Transactional(readOnly = true)
    public List<ReceivedInvitation> listReceived(Principal principal) {
        access.requireAuthenticatedUser(principal);
        return jdbc.query("""
                select i.id, i.workspace_id, w.slug as workspace_slug, w.name as workspace_name,
                    i.project_id, p.name as project_name, coalesce(inviter.display_name, 'Project Manager') as inviter_name,
                    i.email, i.role, i.position_name,
                    case when i.status='PENDING' and i.expires_at<=clock_timestamp()
                        then 'EXPIRED' else i.status end as effective_status,
                    i.expires_at
                from project_invitations i
                join projects p on p.id=i.project_id and p.workspace_id=i.workspace_id
                join workspaces w on w.id=i.workspace_id
                join users u on u.id=? and u.email=i.email and u.status='ACTIVE' and u.email_verified_at is not null
                left join users inviter on inviter.id=i.invited_by
                where p.status in ('PLANNING','ACTIVE','ON_HOLD')
                order by (i.status='PENDING' and i.expires_at>clock_timestamp()) desc, i.created_at desc, i.id
                """, (rs, n) -> new ReceivedInvitation(
                rs.getObject("id", UUID.class),
                rs.getObject("workspace_id", UUID.class),
                rs.getString("workspace_slug"),
                rs.getString("workspace_name"),
                rs.getObject("project_id", UUID.class),
                rs.getString("project_name"),
                rs.getString("inviter_name"),
                rs.getString("email"),
                ProjectRole.valueOf(rs.getString("role")),
                rs.getString("position_name"),
                rs.getString("effective_status"),
                rs.getObject("expires_at", OffsetDateTime.class).toInstant()
        ), principal.userId());
    }

    public Invitation create(Principal principal, UUID workspaceId, UUID projectId, String email, ProjectRole role, String position) {
        String label = position == null ? null : position.strip();
        if (label != null && (label.isEmpty() || label.length() > 80 || label.codePoints().anyMatch(Character::isISOControl))) {
            throw WorkspaceProjectException.validationFailed("Enter a position name of 1 to 80 characters.");
        }
        if (!access.requireProjectManagerOrWorkspaceOwner(principal, workspaceId, projectId) && label == null) throw new AccessDeniedException("Access denied");
        lockProject(workspaceId, projectId, true);
        if (!access.requireProjectManagerOrWorkspaceOwner(principal, workspaceId, projectId) && label == null) throw new AccessDeniedException("Access denied");
        if (role == null || role == ProjectRole.PM) {
            throw WorkspaceProjectException.validationFailed("Choose an invitable project role.");
        }
        String canonicalEmail = email.strip().toLowerCase(Locale.ROOT);
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from project_members m join users u on u.id=m.user_id
                  where m.project_id=? and m.status='ACTIVE' and u.email=?::citext)
                """, Boolean.class, projectId, canonicalEmail))) {
            throw WorkspaceProjectException.duplicate("This email already belongs to an active project member.");
        }
        jdbc.update("""
                update project_invitations set status='EXPIRED'
                where project_id=? and email=?::citext and status='PENDING' and expires_at<=clock_timestamp()
                """, projectId, canonicalEmail);
        UUID id = jdbc.query("""
                insert into project_invitations(workspace_id,project_id,email,role,invited_by,position_name,expires_at,resend_at)
                values (?,?,?::citext,?,?,?,clock_timestamp()+interval '7 days',clock_timestamp()+interval '60 seconds')
                on conflict (project_id,email) where status='PENDING' do nothing returning id
                """, (rs, n) -> rs.getObject(1, UUID.class), workspaceId, projectId, canonicalEmail, role.name(), principal.userId(), label)
                .stream().findFirst().orElseThrow(() -> WorkspaceProjectException.duplicate("A pending invitation already exists."));
        queue(id, workspaceId, projectId, principal.userId(), 1);
        record("PROJECT_INVITATION_CREATED", principal, workspaceId, projectId, id);
        return scoped(workspaceId, projectId, id).invitation();
    }

    public Invitation resend(Principal principal, UUID workspaceId, UUID projectId, UUID id) {
        Row row = lockManagedInvitation(principal, workspaceId, projectId, id, true);
        requirePending(row.invitation());
        long remaining = jdbc.queryForObject("""
                select greatest(0,ceil(extract(epoch from resend_at-clock_timestamp())))::bigint
                from project_invitations where id=?
                """, Long.class, id);
        if (remaining > 0) throw new ResendLimited(remaining);
        if ("QUEUED".equals(row.invitation().deliveryStatus())) {
            throw WorkspaceProjectException.stateTransitionInvalid("Delivery is already queued.");
        }
        queue(id, workspaceId, projectId, principal.userId(), row.generation() + 1);
        record("PROJECT_INVITATION_RESENT", principal, workspaceId, projectId, id);
        return scoped(workspaceId, projectId, id).invitation();
    }

    public Invitation revoke(Principal principal, UUID workspaceId, UUID projectId, UUID id) {
        requirePending(lockManagedInvitation(principal, workspaceId, projectId, id, false).invitation());
        transition(id, "REVOKED", null);
        record("PROJECT_INVITATION_REVOKED", principal, workspaceId, projectId, id);
        return scoped(workspaceId, projectId, id).invitation();
    }

    @Transactional(readOnly = true)
    public Invitation view(Principal principal, UUID id) {
        access.requireAuthenticatedUser(principal);
        return recipient(principal, id, false).invitation();
    }

    public Invitation respond(Principal principal, UUID id, boolean accept) {
        return respond(principal, id, accept, null);
    }

    public Invitation respond(Principal principal, UUID id, boolean accept, String chosenPosition) {
        if (accept) {
            if (principal != null && "ADMIN".equalsIgnoreCase(principal.systemRole())) {
                throw new AccessDeniedException("Access denied");
            }
            access.requireStandardUser(principal);
        } else {
            access.requireAuthenticatedUser(principal);
        }
        String customPosition = chosenPosition == null ? null : chosenPosition.strip();
        if (customPosition != null && !customPosition.isEmpty()) {
            if (customPosition.length() > 80 || customPosition.codePoints().anyMatch(Character::isISOControl)) {
                throw WorkspaceProjectException.validationFailed("Enter a position name of 1 to 80 characters.");
            }
        } else {
            customPosition = null;
        }
        Invitation authorized = recipient(principal, id, false).invitation();
        lockProject(authorized.workspaceId(), authorized.projectId(), accept);
        Row row = recipient(principal, id, true);
        Invitation invite = row.invitation();
        requirePending(invite);
        if (accept) {
            String effectivePosition = (invite.role() != ProjectRole.PM && invite.role() != ProjectRole.CLIENT && customPosition != null)
                    ? customPosition
                    : invite.position();
            jdbc.queryForObject("select set_config('devsphere.actor_id', ?, true)", String.class, principal.userId().toString());
            jdbc.update("""
                    insert into workspace_members(workspace_id,user_id,role,status,project_only) values (?,?,'MEMBER','ACTIVE',true)
                    on conflict (workspace_id,user_id) do update set status='ACTIVE',project_only=true,joined_at=now(),updated_at=clock_timestamp()
                    where workspace_members.status<>'ACTIVE'
                    """, invite.workspaceId(), principal.userId());
            if (effectivePosition != null && !Objects.equals(effectivePosition, invite.position())) {
                jdbc.update("update project_invitations set position_name=? where id=?", effectivePosition, id);
            }
            roles.applyNonPmRole(invite.workspaceId(), invite.projectId(), principal.userId(), invite.role(), row.invitedBy(), effectivePosition);
        }
        transition(id, accept ? "ACCEPTED" : "DECLINED", accept ? principal.userId() : null);
        record(accept ? "PROJECT_INVITATION_ACCEPTED" : "PROJECT_INVITATION_DECLINED",
                principal, invite.workspaceId(), invite.projectId(), id);
        return recipient(principal, id, false).invitation();
    }

    private Row lockManagedInvitation(Principal principal, UUID workspaceId, UUID projectId, UUID id, boolean requireEligible) {
        access.requireProjectManagerOrWorkspaceOwner(principal, workspaceId, projectId);
        lockProject(workspaceId, projectId, requireEligible);
        boolean all = access.requireProjectManagerOrWorkspaceOwner(principal, workspaceId, projectId);
        Row row = scoped(workspaceId, projectId, id);
        if (!all && (!principal.userId().equals(row.invitedBy()) || row.invitation().position() == null)) {
            throw new AccessDeniedException("Access denied");
        }
        return row;
    }

    private void lockProject(UUID workspaceId, UUID projectId, boolean requireEligible) {
        String status = jdbc.query("select status from projects where workspace_id=? and id=? for no key update",
                (rs, n) -> rs.getString(1), workspaceId, projectId).stream().findFirst().orElseThrow(ProjectInvitationService::missing);
        if (requireEligible && !"PLANNING".equals(status) && !"ACTIVE".equals(status) && !"ON_HOLD".equals(status)) {
            throw WorkspaceProjectException.scopeLocked("Project membership changes are disabled for this project.");
        }
    }

    private void queue(UUID id, UUID workspaceId, UUID projectId, UUID actor, int generation) {
        enforceSendLimit(actor);
        UUID jobId = outbox.enqueueJob(new OutboxService.EnqueueRequest(JobKind.PROJECT_INVITATION_EMAIL,
                workspaceId, projectId, actor, OutboxService.idempotencyKey("project-invitation-email", id.toString(), Integer.toString(generation)),
                Map.of("invitationId", id.toString()), null)).jobId();
        jdbc.update("""
                update project_invitations set mail_job_id=?,mail_generation=?,resend_at=clock_timestamp()+interval '60 seconds'
                where id=?
                """, jobId, generation, id);
    }

    private void enforceSendLimit(UUID actor) {
        jdbc.query("select pg_advisory_xact_lock(hashtextextended(?::text, 41723))", rs -> {},
                "project-invitation:" + actor);
        Long remaining = jdbc.query("""
                select greatest(1,ceil(extract(epoch from created_at+interval '1 hour'-clock_timestamp())))::bigint
                from background_jobs where requested_by=? and job_kind='PROJECT_INVITATION_EMAIL'
                  and created_at>clock_timestamp()-interval '1 hour'
                order by created_at desc offset 14 limit 1
                """, (rs, n) -> rs.getLong(1), actor).stream().findFirst().orElse(0L);
        if (remaining > 0) throw new ResendLimited(remaining);
    }

    private void transition(UUID id, String status, UUID acceptedBy) {
        int updated = jdbc.update("""
                update project_invitations set status=?,accepted_by=?
                where id=? and status='PENDING' and expires_at>clock_timestamp()
                """, status, acceptedBy, id);
        if (updated != 1) throw WorkspaceProjectException.invitationExpired("This invitation has expired.");
    }

    private Row scoped(UUID workspaceId, UUID projectId, UUID id) {
        return jdbc.query(INVITATIONS + """
                where i.workspace_id=? and i.project_id=? and i.id=? for update of i
                """, this::row, workspaceId, projectId, id).stream().findFirst().orElseThrow(ProjectInvitationService::missing);
    }

    private Row recipient(Principal principal, UUID id, boolean lock) {
        return jdbc.query(INVITATIONS + RECIPIENT + (lock ? " for update of i,u" : ""),
                this::row, principal.userId(), id).stream().findFirst().orElseThrow(ProjectInvitationService::missing);
    }

    private Row row(ResultSet rs, int n) throws SQLException {
        return new Row(new Invitation(rs.getObject("id", UUID.class), rs.getObject("workspace_id", UUID.class),
                rs.getString("workspace_slug"), rs.getObject("project_id", UUID.class), rs.getString("project_name"),
                rs.getString("email"), ProjectRole.valueOf(rs.getString("role")), rs.getString("position_name"), rs.getString("effective_status"),
                rs.getString("delivery_status"), rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
                rs.getObject("resend_at", OffsetDateTime.class).toInstant()), rs.getObject("invited_by", UUID.class),
                rs.getInt("mail_generation"));
    }

    private static void requirePending(Invitation invitation) {
        if ("EXPIRED".equals(invitation.status())) throw WorkspaceProjectException.invitationExpired("This invitation has expired.");
        if (!"PENDING".equals(invitation.status())) throw WorkspaceProjectException.stateTransitionInvalid("This invitation is no longer pending.");
    }

    private static WorkspaceProjectException missing() {
        return new WorkspaceProjectException(HttpStatus.NOT_FOUND, "INVITATION_NOT_FOUND", "Project invitation not found.");
    }

    private void record(String action, Principal principal, UUID workspaceId, UUID projectId, UUID id) {
        audit.record(new AuditLogService.AuditEvent(workspaceId, projectId, principal.userId(), action,
                "project_invitation", id, null, null, Map.of()));
    }
}
