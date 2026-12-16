package com.project.devsphere;

import com.project.devsphere.identity.domain.SessionTokens;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;

import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "devsphere.database.manage-runtime-privileges=false")
@AutoConfigureMockMvc
class ScheduleReadIntegrationTest {

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired TransactionTemplate tx;
    @Autowired SessionTokens tokens;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) {
        DevsphereApplicationTests.database(properties);
    }

    @Test
    void reportsMissingScheduleAndDeniesAnonymousAndOutOfScopeUsers() throws Exception {
        Fixture project = fixture();

        mvc.perform(get(url(project))).andExpect(status().isUnauthorized());
        request(project, project.viewer()).andExpect(status().isForbidden());
        request(project, project.client()).andExpect(status().isForbidden());
        request(project, user()).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/workspaces/{workspaceId}/projects/{projectId}/schedule",
                        UUID.randomUUID(), project.projectId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(project.manager())))
                .andExpect(status().isForbidden());

        request(project, project.manager())
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.timeZone").value("Asia/Ho_Chi_Minh"))
                .andExpect(jsonPath("$.scheduleVersion").value(nullValue()))
                .andExpect(jsonPath("$.entries").isEmpty());
    }

    @Test
    void returnsOnlyVisibleEntriesFromTheActiveVersion() throws Exception {
        Fixture project = fixture();
        UUID historicalItem = item(project, "Historical", project.developer());
        UUID assignedItem = item(project, "Assigned", project.developer());
        UUID transferredItem = item(project, "Transferred", project.developer());
        UUID recentlyAssignedItem = item(project, "Recently assigned", null);
        UUID deletedItem = item(project, "Deleted", project.developer());
        UUID legacyVersion = version(project, 1);
        UUID activeVersion = version(project, 2);
        insertEntry(project, legacyVersion, historicalItem, project.developer(), 1, false);
        insertEntry(project, activeVersion, assignedItem, project.developer(), 2, true);
        insertEntry(project, activeVersion, transferredItem, project.developer(), 3, false);
        insertEntry(project, activeVersion, recentlyAssignedItem, null, 4, false);
        insertEntry(project, activeVersion, deletedItem, project.developer(), 5, false);

        jdbc.update("UPDATE work_items SET assignee_id = NULL WHERE id = ?", transferredItem);
        jdbc.update("UPDATE work_items SET assignee_id = ? WHERE id = ?", project.developer(), recentlyAssignedItem);
        jdbc.update("UPDATE work_items SET deleted_at = now() WHERE id = ?", deletedItem);
        jdbc.update("UPDATE projects SET active_schedule_version_id = ? WHERE id = ?", activeVersion, project.projectId());

        request(project, project.manager())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scheduleVersion.id").value(activeVersion.toString()))
                .andExpect(jsonPath("$.scheduleVersion.number").value(2))
                .andExpect(jsonPath("$.entries.length()").value(3))
                .andExpect(jsonPath("$.entries[0].title").value("Assigned"))
                .andExpect(jsonPath("$.entries[0].startAt").value("2026-12-02T07:00:00Z"))
                .andExpect(jsonPath("$.entries[0].finishAt").value("2026-12-02T09:00:00Z"))
                .andExpect(jsonPath("$.entries[0].status").value("TO_DO"))
                .andExpect(jsonPath("$.entries[0].frozen").value(true))
                .andExpect(jsonPath("$.entries[1].title").value("Transferred"))
                .andExpect(jsonPath("$.entries[2].title").value("Recently assigned"));

        request(project, project.developer())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scheduleVersion.id").value(activeVersion.toString()))
                .andExpect(jsonPath("$.entries.length()").value(1))
                .andExpect(jsonPath("$.entries[0].workItemId").value(assignedItem.toString()))
                .andExpect(jsonPath("$.entries[0].assigneeId").doesNotExist());

        String historyUrl = url(project) + "/versions";
        mvc.perform(get(historyUrl).header(HttpHeaders.AUTHORIZATION, "Bearer " + token(project.manager())))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.baselineVersion").value(2))
                .andExpect(jsonPath("$.versions.length()").value(2))
                .andExpect(jsonPath("$.versions[0].number").value(1))
                .andExpect(jsonPath("$.versions[0].forecastFinish").value("2026-12-10"))
                .andExpect(jsonPath("$.versions[0].entries[0].workItemId").value(historicalItem.toString()))
                .andExpect(jsonPath("$.versions[1].entries.length()").value(3));
        for (UUID member : new UUID[]{project.developer(), project.viewer(), project.client()}) {
            mvc.perform(get(historyUrl).header(HttpHeaders.AUTHORIZATION, "Bearer " + token(member)))
                    .andExpect(status().isForbidden());
        }
    }

    @Test
    void distinguishesAnActiveVersionWithoutVisibleEntries() throws Exception {
        Fixture project = fixture();
        UUID version = version(project, 1);
        jdbc.update("UPDATE projects SET active_schedule_version_id = ? WHERE id = ?", version, project.projectId());

        request(project, project.developer())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scheduleVersion.id").value(version.toString()))
                .andExpect(jsonPath("$.entries").isEmpty());
    }

    private Fixture fixture() {
        return tx.execute(transaction -> {
            UUID manager = user();
            UUID developer = user();
            UUID viewer = user();
            UUID client = user();
            UUID workspaceId = UUID.randomUUID();
            UUID projectId = UUID.randomUUID();
            jdbc.update("INSERT INTO workspaces (id, slug, name, owner_id) VALUES (?, ?, 'Schedule workspace', ?)",
                    workspaceId, "schedule-" + workspaceId, manager);
            jdbc.update("""
                    INSERT INTO projects (id, workspace_id, project_key, name, timezone)
                    VALUES (?, ?, 'SCHED', 'Schedule project', 'Asia/Ho_Chi_Minh')
                    """, projectId, workspaceId);
            var fixture = new Fixture(workspaceId, projectId, manager, developer, viewer, client);
            member(fixture, manager, "OWNER", "PM");
            member(fixture, developer, "MEMBER", "DEVELOPER");
            member(fixture, viewer, "MEMBER", "VIEWER");
            member(fixture, client, "MEMBER", "CLIENT");
            return fixture;
        });
    }

    private UUID user() {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, status, email_verified_at)
                VALUES (?, ?, 'Schedule tester', 'ACTIVE', now())
                """, id, id + "@example.test");
        return id;
    }

    private void member(Fixture fixture, UUID userId, String workspaceRole, String role) {
        UUID memberId = UUID.randomUUID();
        jdbc.update("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)",
                fixture.workspaceId(), userId, workspaceRole);
        jdbc.update("INSERT INTO project_members (id, project_id, workspace_id, user_id) VALUES (?, ?, ?, ?)",
                memberId, fixture.projectId(), fixture.workspaceId(), userId);
        jdbc.update("""
                INSERT INTO project_member_roles
                    (project_id, project_member_id, role, granted_by, accepted_by, accepted_at)
                VALUES (?, ?, ?, ?, ?, now())
                """, fixture.projectId(), memberId, role, fixture.manager(), userId);
    }

    private UUID version(Fixture fixture, int version) {
        return jdbc.queryForObject("""
                INSERT INTO schedule_versions (project_id, version_no, source, approved_by, approved_at, forecast_finish)
                VALUES (?, ?, 'MANUAL', ?, now(), DATE '2026-12-10') RETURNING id
                """, UUID.class, fixture.projectId(), version, fixture.manager());
    }

    private UUID item(Fixture fixture, String title, UUID assignee) {
        return jdbc.queryForObject("""
                INSERT INTO work_items (project_id, title, type, assignee_id)
                VALUES (?, ?, 'TASK', ?) RETURNING id
                """, UUID.class, fixture.projectId(), title, assignee);
    }

    private void insertEntry(Fixture fixture, UUID version, UUID item, UUID assignee, int day, boolean frozen) {
        OffsetDateTime start = OffsetDateTime.parse("2026-12-01T07:00:00Z").plusDays(day - 1);
        jdbc.update("""
                INSERT INTO schedule_entries
                    (project_id, schedule_version_id, work_item_id, assignee_id, start_at, finish_at, remaining_minutes_snapshot, frozen)
                VALUES (?, ?, ?, ?, ?, ?, 120, ?)
                """, fixture.projectId(), version, item, assignee, start, start.plusHours(2), frozen);
    }

    private String token(UUID userId) {
        UUID session = jdbc.queryForObject("""
                INSERT INTO auth_sessions (user_id, refresh_hash, expires_at, session_family_id)
                VALUES (?, ?, now() + interval '1 day', ?) RETURNING id
                """, UUID.class, userId, UUID.randomUUID().toString(), UUID.randomUUID());
        return tokens.issueAccess(userId, session).value();
    }

    private String url(Fixture fixture) {
        return "/api/v1/workspaces/" + fixture.workspaceId() + "/projects/" + fixture.projectId() + "/schedule";
    }

    private ResultActions request(Fixture fixture, UUID userId) throws Exception {
        return mvc.perform(get(url(fixture)).header(HttpHeaders.AUTHORIZATION, "Bearer " + token(userId)));
    }

    private record Fixture(UUID workspaceId, UUID projectId, UUID manager, UUID developer, UUID viewer, UUID client) {}
}
