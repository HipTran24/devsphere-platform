package com.project.devsphere.operations.application.handlers;

import com.project.devsphere.operations.application.ClaimedJob;
import com.project.devsphere.operations.application.JobHandler;
import com.project.devsphere.operations.application.JobResult;
import com.project.devsphere.operations.application.NonRetryableJobException;
import com.project.devsphere.operations.domain.BackgroundJob.JobKind;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Component
public class ProjectInvitationEmailJobHandler implements JobHandler {
    private final JdbcTemplate jdbc;
    private final ObjectProvider<JavaMailSender> senderProvider;
    private final String smtpHost;
    private final String from;
    private final String frontendUrl;

    public ProjectInvitationEmailJobHandler(JdbcTemplate jdbc, ObjectProvider<JavaMailSender> senderProvider,
            @Value("${spring.mail.host:}") String smtpHost, @Value("${devsphere.auth.mail.from:}") String from,
            @Value("${devsphere.project.invitation.frontend-url:}") String frontendUrl) {
        this.jdbc = jdbc;
        this.senderProvider = senderProvider;
        this.smtpHost = smtpHost;
        this.from = from;
        this.frontendUrl = frontendUrl;
    }

    @Override
    public JobKind kind() { return JobKind.PROJECT_INVITATION_EMAIL; }

    @Override
    public boolean requiresOuterTransaction() { return false; }

    @Override
    public JobResult handle(ClaimedJob job) {
        UUID id = job.requireUuid("invitationId");
        if (!id.toString().equalsIgnoreCase(job.requireString("invitationId"))) {
            throw new NonRetryableJobException("INVALID_INVITATION_ID");
        }
        var recipient = jdbc.query("""
                select i.email
                from project_invitations i join projects p on p.id=i.project_id and p.workspace_id=i.workspace_id
                join background_jobs j on j.id=i.mail_job_id
                where i.id=? and i.mail_job_id=? and i.workspace_id=? and i.project_id=?
                  and i.status='PENDING' and i.expires_at>clock_timestamp()
                  and p.status in ('PLANNING','ACTIVE','ON_HOLD')
                  and j.status='RUNNING' and j.attempts=? and j.locked_until>clock_timestamp()
                """, (rs, n) -> rs.getString("email"),
                id, job.id(), job.workspaceId(), job.projectId(), job.attempts()).stream().findFirst();
        if (recipient.isEmpty()) return JobResult.skipped("INVITATION_NOT_ELIGIBLE");

        URI frontend;
        try {
            frontend = URI.create(frontendUrl);
        } catch (IllegalArgumentException ex) {
            throw new NonRetryableJobException("INVALID_INVITATION_FRONTEND_URL");
        }
        String host = frontend.getHost();
        boolean localHttp = "http".equals(frontend.getScheme()) && host != null
                && Set.of("localhost","127.0.0.1","[::1]").contains(host);
        if (host == null || (!"https".equals(frontend.getScheme()) && !localHttp)
                || frontend.getRawUserInfo() != null || frontend.getRawQuery() != null || frontend.getRawFragment() != null
                || (!frontend.getPath().isEmpty() && !"/".equals(frontend.getPath()))) {
            throw new NonRetryableJobException("INVALID_INVITATION_FRONTEND_URL");
        }
        JavaMailSender sender = senderProvider.getIfAvailable();
        if (sender == null || from.isBlank() || smtpHost.isBlank()) {
            throw new IllegalStateException("MAIL_NOT_CONFIGURED");
        }
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom(from);
        message.setTo(recipient.get());
        message.setSubject("DevSphere project invitation");
        message.setText("You have been invited to a DevSphere project. Sign in with this email address to view the invitation.\n\n"
                + frontend.resolve("/project-invitations/" + id));
        try {
            sender.send(message);
        } catch (MailException ex) {
            throw new IllegalStateException("MAIL_SEND_ERROR");
        }
        return JobResult.of(Map.of("outcome", "SENT"));
    }
}
