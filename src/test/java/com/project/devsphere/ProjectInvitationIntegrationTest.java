package com.project.devsphere;

import com.project.devsphere.identity.domain.SessionTokens;
import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.domain.BackgroundJob.JobKind;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.json.JsonMapper;

import java.util.Base64;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "devsphere.database.manage-runtime-privileges=false",
        "spring.quartz.auto-startup=false",
        "spring.mail.host=mail.example.test",
        "devsphere.auth.mail.from=devsphere@example.test",
        "devsphere.auth.mail.initial-delay-ms=600000",
        "devsphere.project.invitation.frontend-url=https://frontend.example.test"
})
@AutoConfigureMockMvc
class ProjectInvitationIntegrationTest {
    // Other Spring test contexts can retain running Quartz workers against the shared test database.
    private static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7");
    static { POSTGRES.start(); }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private SessionTokens sessionTokens;
    @Autowired private OutboxDispatcherService dispatcher;
    @MockitoBean private JavaMailSender mailSender;

    private final JsonMapper json = new JsonMapper();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        byte[] signingKey = new byte[32];
        java.util.Arrays.fill(signingKey, (byte) 17);
        registry.add("devsphere.auth.session.signing-key", () -> Base64.getEncoder().encodeToString(signingKey));
    }

    @Test
    void sendsTrustedEmailAndGrantsOnlyTheInvitedRoleToTheVerifiedRecipient() throws Exception {
        Account pm = account();
        Account recipient = account();
        Account other = account();
        Scope scope = project(pm);
        Scope otherProject = project(pm);
        UUID id = invite(scope, pm, recipient.email().toUpperCase(java.util.Locale.ROOT), "VIEWER");

        createInvite(scope, pm, recipient.email(), "VIEWER").andExpect(status().isConflict());
        createInvite(scope, pm, other.email(), "PM").andExpect(status().isBadRequest());
        mvc.perform(get(otherProject.path()).header("Authorization", pm.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(delete(otherProject.path() + "/" + id).header("Authorization", pm.bearer()))
                .andExpect(status().isNotFound());
        mvc.perform(get(recipientPath(id)).header("Authorization", other.bearer()))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("INVITATION_NOT_FOUND"));
        mvc.perform(post(recipientPath(id) + "/accept").header("Authorization", other.bearer()))
                .andExpect(status().isNotFound());

        assertThat(jdbc.queryForObject("""
                select payload=jsonb_build_object('schemaVersion',1,'invitationId',?::text)
                from background_jobs where id=(select mail_job_id from project_invitations where id=?)
                """, Boolean.class, id, id)).isTrue();
        dispatcher.dispatchKind(JobKind.PROJECT_INVITATION_EMAIL, 25);
        var mail = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mailSender).send(mail.capture());
        assertThat(mail.getValue().getTo()).containsExactly(recipient.email());
        assertThat(mail.getValue().getText()).contains("https://frontend.example.test/project-invitations/" + id);

        mvc.perform(get(recipientPath(id)).header("Authorization", recipient.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.deliveryStatus").value("SENT"));
        mvc.perform(post(recipientPath(id) + "/accept").header("Authorization", recipient.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ACCEPTED"));
        mvc.perform(post(recipientPath(id) + "/accept").header("Authorization", recipient.bearer()))
                .andExpect(status().isConflict());
        mvc.perform(get(scope.path()).header("Authorization", recipient.bearer())).andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("select role from workspace_members where workspace_id=? and user_id=?",
                String.class, scope.workspace(), recipient.id())).isEqualTo("MEMBER");
        assertThat(jdbc.queryForList("""
                select r.role from project_member_roles r join project_members m on m.id=r.project_member_id
                where r.project_id=? and m.user_id=? and r.granted_by=? and r.accepted_by=? and r.revoked_at is null
                """, String.class, scope.project(), recipient.id(), pm.id(), recipient.id())).containsExactly("VIEWER");
        createInvite(scope, pm, recipient.email(), "DEVELOPER").andExpect(status().isConflict());
    }

    @Test
    void decliningAndRevokingPreventSendAndAcceptanceDoesNotDependOnMail() throws Exception {
        Account pm = account();
        Account declined = account();
        Account revoked = account();
        Account accepted = account();
        Account expired = account();
        Scope scope = project(pm);
        UUID declinedId = invite(scope, pm, declined.email(), "CLIENT");
        UUID revokedId = invite(scope, pm, revoked.email(), "DEVELOPER");
        UUID acceptedId = invite(scope, pm, accepted.email(), "DEVELOPER");
        UUID expiredId = invite(scope, pm, expired.email(), "CLIENT");
        jdbc.update("""
                update project_invitations set created_at=clock_timestamp()-interval '2 days',
                    expires_at=clock_timestamp()-interval '1 day' where id=?
                """, expiredId);

        mvc.perform(post(recipientPath(declinedId) + "/decline").header("Authorization", declined.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("DECLINED"));
        mvc.perform(delete(scope.path() + "/" + revokedId).header("Authorization", pm.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REVOKED"));
        mvc.perform(post(recipientPath(acceptedId) + "/accept").header("Authorization", accepted.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ACCEPTED"));
        mvc.perform(get(recipientPath(expiredId)).header("Authorization", expired.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("EXPIRED"));
        mvc.perform(post(recipientPath(expiredId) + "/accept").header("Authorization", expired.bearer()))
                .andExpect(status().isGone());

        dispatcher.dispatchKind(JobKind.PROJECT_INVITATION_EMAIL, 25);
        verify(mailSender, never()).send(any(SimpleMailMessage.class));
        createInvite(scope, accepted, account().email(), "VIEWER").andExpect(status().isForbidden());
        assertThat(jdbc.queryForList("""
                select r.role from project_member_roles r join project_members m on m.id=r.project_member_id
                where r.project_id=? and m.user_id=?
                """, String.class, scope.project(), accepted.id())).containsExactly("DEVELOPER");
        assertThat(jdbc.queryForObject("select role from workspace_members where workspace_id=? and user_id=?",
                String.class, scope.workspace(), pm.id())).isEqualTo("OWNER");
        assertThat(jdbc.queryForObject("select count(*) from workspace_members where workspace_id=? and user_id=?",
                Integer.class, scope.workspace(), expired.id())).isZero();
    }

    @Test
    void failedDeliveryCanBeExplicitlyRequeuedWithoutExtendingTheInvitation() throws Exception {
        Account pm = account();
        Scope scope = project(pm);
        UUID id = invite(scope, pm, account().email(), "CLIENT");
        var expires = jdbc.queryForObject("select expires_at from project_invitations where id=?", java.time.OffsetDateTime.class, id);
        var oldJob = jdbc.queryForObject("select mail_job_id from project_invitations where id=?", UUID.class, id);
        mvc.perform(post(scope.path() + "/" + id + "/resend").header("Authorization", pm.bearer()))
                .andExpect(status().isTooManyRequests()).andExpect(header().exists("Retry-After"));

        doThrow(new MailSendException("synthetic transport error")).doNothing().when(mailSender).send(any(SimpleMailMessage.class));
        jdbc.update("update background_jobs set attempts=4 where id=?", oldJob);
        assertThat(dispatcher.dispatchKind(JobKind.PROJECT_INVITATION_EMAIL, 25).deadLettered()).isEqualTo(1);
        mvc.perform(get(scope.path()).header("Authorization", pm.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].deliveryStatus").value("FAILED"));

        jdbc.update("update project_invitations set resend_at=clock_timestamp()-interval '1 second' where id=?", id);
        mvc.perform(post(scope.path() + "/" + id + "/resend").header("Authorization", pm.bearer()))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.deliveryStatus").value("QUEUED"));
        assertThat(jdbc.queryForObject("select expires_at from project_invitations where id=?", java.time.OffsetDateTime.class, id))
                .isEqualTo(expires);
        assertThat(jdbc.queryForObject("select mail_job_id from project_invitations where id=?", UUID.class, id))
                .isNotEqualTo(oldJob);
        assertThat(dispatcher.dispatchKind(JobKind.PROJECT_INVITATION_EMAIL, 25).succeeded()).isEqualTo(1);
    }

    @Test
    void namedQaPositionKeepsItsProfileThroughAcceptance() throws Exception {
        Account pm = account();
        Account qa = account();
        Scope scope = project(pm);
        var receipt = mvc.perform(post(scope.path()).header("Authorization", pm.bearer())
                        .contentType("application/json").content(json.writeValueAsString(Map.of(
                                "email", qa.email(), "role", "QA", "position", " Release Test Lead "))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.position").value("Release Test Lead"))
                .andReturn().getResponse().getContentAsString();
        UUID inviteId = UUID.fromString(json.readTree(receipt).get("id").asText());

        mvc.perform(post(recipientPath(inviteId) + "/accept").header("Authorization", qa.bearer()))
                .andExpect(status().isOk());
        mvc.perform(get(scope.path().replace("/invitations", "/members")).header("Authorization", qa.bearer()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.userId=='" + qa.id() + "')].positions.QA").value("Release Test Lead"));
    }

    @Test
    void projectCreatorWithoutPmCanInviteANamedPosition() throws Exception {
        Account owner = account();
        Account recipient = account();
        Scope scope = project(owner, false);
        createInvite(scope, owner, recipient.email(), "QA").andExpect(status().isForbidden());

        var body = mvc.perform(post(scope.path()).header("Authorization", owner.bearer())
                        .contentType("application/json").content(json.writeValueAsString(Map.of(
                                "email", recipient.email(), "role", "BA", "position", "Implementation Analyst"))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        UUID id = UUID.fromString(json.readTree(body).get("id").asText());

        mvc.perform(get(scope.path()).header("Authorization", owner.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].position").value("Implementation Analyst"));
        mvc.perform(post(recipientPath(id) + "/accept").header("Authorization", recipient.bearer()))
                .andExpect(status().isOk());
    }

    @Test
    void invitedSpecialistsCanUseOnlyTheirAssignedWorkflow() throws Exception {
        Account pm = account();
        Account qa = account();
        Account ba = account();
        Account po = account();
        Account scrumMaster = account();
        Scope scope = project(pm);
        acceptInvite(scope, pm, qa, "QA");
        acceptInvite(scope, pm, ba, "BA");
        acceptInvite(scope, pm, po, "PO");
        acceptInvite(scope, pm, scrumMaster, "SCRUM_MASTER");

        String base = scope.path().replace("/invitations", "");
        mvc.perform(post(base + "/work-items").header("Authorization", qa.bearer())
                        .contentType("application/json").content("""
                                {"type":"BUG","title":"Verify release blocker"}
                                """))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.type").value("BUG"));
        mvc.perform(post(base + "/work-items").header("Authorization", qa.bearer())
                        .contentType("application/json").content("""
                                {"type":"TASK","title":"Plan an internal task"}
                                """))
                .andExpect(status().isForbidden());

        var requirement = mvc.perform(post(base + "/requirements").header("Authorization", ba.bearer())
                        .contentType("application/json").content("""
                                {"title":"Define the release scope"}
                                """))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String approvePath = base + "/requirements/" + json.readTree(requirement).get("id").asText() + "/approve";
        mvc.perform(post(approvePath).header("Authorization", ba.bearer())).andExpect(status().isForbidden());
        mvc.perform(post(approvePath).header("Authorization", po.bearer())).andExpect(status().isOk());

        var start = java.time.LocalDate.now().plusDays(1);
        var sprint = json.writeValueAsString(Map.of("name", "Release Sprint", "startDate", start,
                "endDate", start.plusDays(14)));
        mvc.perform(post(base + "/sprints").header("Authorization", qa.bearer())
                        .contentType("application/json").content(sprint)).andExpect(status().isForbidden());
        mvc.perform(post(base + "/sprints").header("Authorization", scrumMaster.bearer())
                        .contentType("application/json").content(sprint)).andExpect(status().isCreated());
    }

    @Test
    void lastClientGrantEndsOnlyProjectDerivedWorkspaceAccess() throws Exception {
        Account pm = account();
        Account guest = account();
        Account existing = account();
        Scope scope = project(pm);
        jdbc.update("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES (?,?,'MEMBER')",
                scope.workspace(), existing.id());
        String roster = "/api/v1/workspaces/" + scope.workspace() + "/members";
        String projectPath = scope.path().replace("/invitations", "");
        for (Account user : java.util.List.of(guest, existing)) {
            acceptInvite(scope, pm, user, "CLIENT");
            mvc.perform(get(roster).header("Authorization", user.bearer()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));
            mvc.perform(delete(projectPath + "/members/" + user.id() + "/roles/CLIENT")
                            .header("Authorization", pm.bearer()))
                    .andExpect(status().isNoContent());
        }
        mvc.perform(get(roster).header("Authorization", guest.bearer())).andExpect(status().isForbidden());
        mvc.perform(get(projectPath).header("Authorization", guest.bearer())).andExpect(status().isForbidden());
        mvc.perform(get(roster).header("Authorization", existing.bearer())).andExpect(status().isOk());

        // A separate internal project grant survives CLIENT revocation.
        acceptInvite(scope, pm, guest, "CLIENT");
        mvc.perform(post(projectPath + "/members").header("Authorization", pm.bearer())
                        .contentType("application/json").content(json.writeValueAsString(Map.of(
                                "userId", guest.id(), "role", "VIEWER"))))
                .andExpect(status().is2xxSuccessful());
        mvc.perform(delete(projectPath + "/members/" + guest.id() + "/roles/CLIENT")
                        .header("Authorization", pm.bearer())).andExpect(status().isNoContent());
        mvc.perform(get(projectPath + "/work-items").header("Authorization", guest.bearer()))
                .andExpect(status().isOk());
        mvc.perform(delete(projectPath + "/members/" + guest.id()).header("Authorization", pm.bearer()))
                .andExpect(status().isNoContent());
        mvc.perform(get(roster).header("Authorization", guest.bearer())).andExpect(status().isForbidden());
    }

    @Test
    void listsReceivedInvitationsOnlyForVerifiedRecipient() throws Exception {
        Account pm = account();
        Account recipient = account();
        Account bystander = account();
        Scope scope = project(pm);
        UUID inviteId = invite(scope, pm, recipient.email().toUpperCase(java.util.Locale.ROOT), "DEVELOPER");

        mvc.perform(get("/api/v1/project-invitations/received").header("Authorization", recipient.bearer()))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(inviteId.toString()))
                .andExpect(jsonPath("$[0].projectName").value("Project"))
                .andExpect(jsonPath("$[0].workspaceName").value("Invitation Test"))
                .andExpect(jsonPath("$[0].role").value("DEVELOPER"))
                .andExpect(jsonPath("$[0].status").value("PENDING"));

        mvc.perform(get("/api/v1/project-invitations/received").header("Authorization", bystander.bearer()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        dispatcher.dispatchKind(JobKind.PROJECT_INVITATION_EMAIL, 25);
    }

    private void acceptInvite(Scope scope, Account pm, Account recipient, String role) throws Exception {
        UUID id = invite(scope, pm, recipient.email(), role);
        mvc.perform(post(recipientPath(id) + "/accept").header("Authorization", recipient.bearer()))
                .andExpect(status().isOk());
    }

    private record Account(UUID id, String email, String bearer) {}
    private record Scope(UUID workspace, UUID project) {
        String path() { return "/api/v1/workspaces/" + workspace + "/projects/" + project + "/invitations"; }
    }

    private Account account() {
        UUID id = UUID.randomUUID();
        UUID session = UUID.randomUUID();
        String email = id + "@example.test";
        jdbc.update("""
                insert into users(id,email,display_name,password_hash,status,email_verified_at)
                values (?,?,'Test Account','unused-test-hash','ACTIVE',now())
                """, id, email);
        jdbc.update("""
                insert into auth_sessions(id,user_id,refresh_hash,issued_at,expires_at,session_family_id)
                values (?,?,?,now(),now()+interval '1 hour',?)
                """, session, id, UUID.randomUUID().toString(), UUID.randomUUID());
        return new Account(id, email, "Bearer " + sessionTokens.issueAccess(id, session).value());
    }

    private Scope project(Account pm) throws Exception {
        return project(pm, true);
    }

    private Scope project(Account pm, boolean selfAssignPm) throws Exception {
        String slug = "invite-" + UUID.randomUUID();
        var ws = mvc.perform(post("/api/v1/workspaces").header("Authorization", pm.bearer())
                        .contentType("application/json").content(json.writeValueAsString(Map.of("name", "Invitation Test", "slug", slug))))
                .andExpect(status().isCreated()).andReturn().getResponse();
        UUID workspaceId = UUID.fromString(json.readTree(ws.getContentAsString()).get("id").asText());
        var project = mvc.perform(post("/api/v1/workspaces/" + workspaceId + "/projects").header("Authorization", pm.bearer())
                        .contentType("application/json").content(json.writeValueAsString(Map.of("name", "Project", "projectKey", "INV", "selfAssignPm", selfAssignPm))))
                .andExpect(status().isCreated()).andReturn().getResponse();
        return new Scope(workspaceId, UUID.fromString(json.readTree(project.getContentAsString()).get("id").asText()));
    }

    private ResultActions createInvite(Scope scope, Account pm, String email, String role) throws Exception {
        return mvc.perform(post(scope.path()).header("Authorization", pm.bearer()).contentType("application/json")
                .content(json.writeValueAsString(Map.of("email", email, "role", role))));
    }

    private UUID invite(Scope scope, Account pm, String email, String role) throws Exception {
        var body = createInvite(scope, pm, email, role).andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.deliveryStatus").value("QUEUED")).andReturn().getResponse().getContentAsString();
        return UUID.fromString(json.readTree(body).get("id").asText());
    }

    private static String recipientPath(UUID id) { return "/api/v1/project-invitations/" + id; }
}
