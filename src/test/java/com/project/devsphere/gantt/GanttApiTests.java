package com.project.devsphere.gantt;

import static org.junit.jupiter.api.Assertions.*;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.Base64;
import java.util.UUID;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@ActiveProfiles("gantt")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "devsphere.gantt.fixture-project=api-test",
        "devsphere.gantt.fixture-subject=test-pm",
        "devsphere.gantt.fixture-password=isolated-test-only",
        "devsphere.gantt.fixture-client-subject=test-client",
        "devsphere.gantt.fixture-client-password=isolated-client-only",
})
class GanttApiTests {
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7");
    static {
        POSTGRES.start();
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        fixtureDatabase(registry, "gantt_api");
    }

    static void fixtureDatabase(DynamicPropertyRegistry registry, String schema) {
        try (var connection = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
             var statement = connection.createStatement()) {
            statement.execute("CREATE SCHEMA IF NOT EXISTS " + schema);
        } catch (SQLException exception) {
            throw new IllegalStateException("Could not initialize the Gantt test schema", exception);
        }
        registry.add("spring.datasource.url", () -> POSTGRES.getJdbcUrl() + "&currentSchema=" + schema);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.hikari.maximum-pool-size", () -> 5);
        registry.add("spring.datasource.hikari.minimum-idle", () -> 1);
        registry.add("spring.flyway.enabled", () -> false);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "none");
        registry.add("devsphere.database.manage-runtime-privileges", () -> false);
        registry.add("spring.quartz.auto-startup", () -> false);
        registry.add("devsphere.quartz.auto-startup", () -> false);
        registry.add("devsphere.seed.demo.enabled", () -> false);
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        String sessionSigningKey = Base64.getEncoder().encodeToString(key);
        registry.add("devsphere.auth.session.signing-key", () -> sessionSigningKey);
    }
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper mapper;
    private final HttpClient client = HttpClient.newHttpClient();

    private void seed(Long baseline) {
        db.update("delete from project_reports");
        db.update("delete from gantt_alert_events");
        db.update("update gantt_alerts set previous_id = null");
        db.update("delete from gantt_alerts");
        db.update("delete from gantt_alert_inputs");
        db.update("delete from gantt_alert_settings");
        db.update("delete from gantt_milestone_review_keys");
        db.update("delete from gantt_milestone_reviews");
        db.update("delete from gantt_client_members");
        db.update("delete from gantt_proposal_audit");
        db.update("delete from gantt_proposal_apply_receipts");
        db.update("delete from gantt_schedule_drafts");
        db.update("delete from gantt_work_item_dependencies");
        db.update("delete from gantt_work_item_context");
        db.update("delete from gantt_milestone_tasks");
        db.update("delete from gantt_milestones");
        db.update("delete from gantt_control_audit");
        db.update("delete from gantt_audit");
        db.update("delete from gantt_work_item_audit");
        db.update("delete from gantt_version_forecasts");
        db.update("delete from gantt_archived_work_items");
        db.update("delete from schedule_entries");
        db.update("delete from schedule_versions");
        db.update("delete from gantt_tasks");
        db.update("delete from gantt_members");
        db.update("delete from gantt_projects");
        db.update("insert into gantt_projects values ('api-test', 1, ?)", baseline);
        db.update("insert into gantt_members values ('api-test', 'test-pm', 'PM', true)");
        db.update("""
                insert into gantt_tasks values
                ('api-test', 'task', 'GT-1', 'Prepare release', null, date '2026-12-16', date '2026-12-17', false, false),
                ('api-test', 'frozen', 'GT-2', 'Locked task', null, date '2026-12-18', date '2026-12-19', true, false)
                """);
        db.update("insert into schedule_versions values ('api-test', 1, 'MANUAL', 'test-pm', current_timestamp)");
        db.update("""
                insert into schedule_entries select project_id, 1, id, task_key, title, planned_start, planned_finish, frozen from gantt_tasks
                """);
    }

    @Test
    void publishesOnlyApprovedReportSummariesExplicitlySharedWithActiveClients() throws Exception {
        seed(1L);
        db.update("insert into gantt_client_members values ('api-test', 'test-client', true)");
        String reportId = UUID.randomUUID().toString();
        String reportPath = "/reports/" + reportId;
        var draft = client.send(request("/reports", true).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofString("""
                        {"id":"%s","expectedRevision":0,"content":{
                          "period":{"type":"daily","start":20804,"end":20804,"date":"2026-12-17","label":"17 Dec 2026"},
                          "facts":{"asOf":"2026-12-17T11:00:00Z","approved":[],"sprints":[],"alerts":null,"schedule":{"history":[]}},
                          "text":{"summary":"Private PM assessment","risks":"Confidential work","followUp":"Internal action"}}}
                        """.formatted(reportId))).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, draft.statusCode(), draft.body());
        assertEquals(0, mapper.readTree(sendClient("/client-reports", null).body()).size());
        assertEquals(403, sendClient("/reports", null).statusCode());
        assertEquals(409, postReport(reportPath + "/publish", "{\"expectedRevision\":1}").statusCode());
        assertEquals(200, postReport(reportPath + "/approve", "{\"expectedRevision\":1}").statusCode());
        assertEquals(0, mapper.readTree(sendClient("/client-reports", null).body()).size());
        assertEquals(409, postReport(reportPath + "/publish", "{\"expectedRevision\":1}").statusCode());
        assertEquals(400, postReport(reportPath + "/publish", "{\"expectedRevision\":2,\"visibleToClient\":true}").statusCode());
        var published = postReport(reportPath + "/publish",
                "{\"expectedRevision\":2,\"visibleToClient\":true,\"clientSummary\":\"Handoff is on track.\"}");
        assertEquals(200, published.statusCode(), published.body());
        var visible = mapper.readTree(sendClient("/client-reports", null).body());
        assertEquals(1, visible.size());
        assertEquals("Handoff is on track.", visible.get(0).path("summary").asString());
        assertFalse(visible.toString().contains("Confidential"));
        assertFalse(visible.get(0).has("content"));
        assertFalse(visible.get(0).has("approvedBy"));
        db.update("update gantt_client_members set active = false where project_id = 'api-test'");
        assertEquals(403, sendClient("/client-reports", null).statusCode());
    }

    private HttpResponse<String> postReport(String path, String body) throws Exception {
        return client.send(request(path, true).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void downloadsOnlyTheAuthorizedPublicationAndKeepsTheSharedForecastSnapshot() throws Exception {
        seed(1L);
        db.update("insert into gantt_client_members values ('api-test', 'test-client', true)");
        db.update("insert into schedule_versions values ('api-test', 2, 'MANUAL', 'test-pm', current_timestamp)");
        db.update("""
                insert into gantt_version_forecasts values
                ('api-test', 1, date '2026-12-21', date '2026-12-21', false),
                ('api-test', 2, date '2026-12-24', date '2026-12-24', true)
                """);
        String id = UUID.randomUUID().toString();
        String path = "/reports/" + id;
        String clientPath = "/client-reports/" + id;
        var draft = client.send(request("/reports", true).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofString("""
                        {"id":"%s","expectedRevision":0,"content":{
                          "period":{"type":"daily","start":20804,"end":20804,"date":"2026-12-17","label":"17 Dec 2026"},
                          "facts":{"asOf":"2026-12-17T11:00:00Z","approved":[{"key":"GT-SECRET","title":"Internal task"}],
                            "sprints":[],"alerts":[],"schedule":{"history":[{"number":1,"date":"2000-01-01"},{"number":2,"date":"2000-01-02"}]}},
                          "text":{"summary":"Private PM assessment","risks":"Confidential work","followUp":"=1+2"}}}
                        """.formatted(id))).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, draft.statusCode(), draft.body());
        assertEquals(403, export(path, "pdf", true).statusCode());
        assertEquals(403, export(clientPath, "xlsx", false).statusCode());
        assertEquals(200, postReport(path + "/approve", "{\"expectedRevision\":1}").statusCode());
        assertEquals(403, export(path, "xlsx", true).statusCode());
        assertEquals(403, export(clientPath, "pdf", false).statusCode());
        assertEquals(400, postReport(path + "/publish", """
                {"expectedRevision":2,"visibleToClient":true,"clientSummary":"Status",
                  "forecast":{"beforeVersion":2,"afterVersion":1}}
                """).statusCode());
        String publish = """
                {"expectedRevision":2,"visibleToClient":true,"clientSummary":"Tiến độ bàn giao",
                  "forecast":{"beforeVersion":1,"afterVersion":2}}
                """;
        assertEquals(200, postReport(path + "/publish", publish).statusCode());
        assertEquals(200, postReport(path + "/publish", publish).statusCode());
        db.update("update gantt_version_forecasts set forecast_finish = date '2026-12-26' where version_no = 2");
        var shared = mapper.readTree(sendClient("/client-reports", null).body()).get(0).path("forecast");
        assertEquals("2026-12-24", shared.path("after").path("date").asString());
        assertEquals(3, shared.path("differenceDays").asInt());
        assertEquals(403, export(path, "pdf", false).statusCode());
        assertEquals(403, export(clientPath, "xlsx", true).statusCode());
        for (boolean manager : new boolean[]{true, false}) {
            String scope = manager ? path : clientPath;
            var pdf = export(scope, "pdf", manager);
            assertEquals(200, pdf.statusCode());
            assertEquals("application/pdf", pdf.headers().firstValue("Content-Type").orElseThrow());
            assertTrue(pdf.headers().firstValue("Content-Disposition").orElseThrow().contains(".pdf"));
            try (var document = Loader.loadPDF(pdf.body())) {
                String content = new PDFTextStripper().getText(document);
                assertTrue(content.contains("Tiến độ bàn giao"));
                assertTrue(content.contains("2026-12-24 (partial Forecast)"));
                assertTrue(content.contains("Forecast difference (days): 3"));
                assertEquals(manager, content.contains("Confidential work"));
                assertEquals(manager, content.contains("GT-SECRET"));
            }
            var xlsx = export(scope, "xlsx", manager);
            assertEquals(200, xlsx.statusCode());
            assertTrue(xlsx.headers().firstValue("Content-Disposition").orElseThrow().contains(".xlsx"));
            try (var workbook = new XSSFWorkbook(new ByteArrayInputStream(xlsx.body()))) {
                var fields = new java.util.HashMap<String, org.apache.poi.ss.usermodel.Cell>();
                workbook.getSheetAt(0).forEach(row -> {
                    if (row.getCell(1) != null) fields.put(row.getCell(0).getStringCellValue(), row.getCell(1));
                });
                assertEquals("Tiến độ bàn giao", fields.get("Client summary").getStringCellValue());
                assertEquals("2026-12-24 (partial Forecast)", fields.get("After (v2)").getStringCellValue());
                assertEquals(3, fields.get("Forecast difference (days)").getNumericCellValue());
                assertEquals(manager, fields.containsKey("GT-SECRET"));
                assertEquals(manager, fields.containsKey("Risks and blockers"));
                if (manager) {
                    assertEquals(CellType.STRING, fields.get("Follow-up").getCellType());
                    assertEquals("=1+2", fields.get("Follow-up").getStringCellValue());
                }
            }
        }
        db.update("update gantt_client_members set active = false where project_id = 'api-test'");
        assertEquals(403, export(clientPath, "pdf", false).statusCode());
        assertEquals(403, export(clientPath, "xlsx", false).statusCode());
    }

    private HttpResponse<byte[]> export(String path, String format, boolean manager) throws Exception {
        String target = path + "/exports/" + format;
        var request = request(target, manager);
        if (!manager) request.header("Authorization", "Basic " + Base64.getEncoder()
                .encodeToString("test-client:isolated-client-only".getBytes(StandardCharsets.UTF_8)));
        return client.send(request.GET().build(), HttpResponse.BodyHandlers.ofByteArray());
    }

    @Test
    void keepsBaselineAndAuditsManualEditsWhileRejectingStaleAndLockedWrites() throws Exception {
        seed(1L);
        assertEquals(401, client.send(request("", false).GET().build(), HttpResponse.BodyHandlers.discarding()).statusCode());
        var initial = client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, initial.statusCode());
        assertEquals(1, mapper.readTree(initial.body()).path("scheduleHistory").path("baselineVersion").asInt());

        var first = client.sendAsync(edit("task", 1, "2026-12-17", "2026-12-18"), HttpResponse.BodyHandlers.ofString());
        var second = client.sendAsync(edit("task", 1, "2026-12-19", "2026-12-20"), HttpResponse.BodyHandlers.ofString());
        var a = first.get();
        var b = second.get();
        var success = a.statusCode() == 200 ? a : b;
        var stale = a.statusCode() == 409 ? a : b;
        assertEquals(200, success.statusCode());
        assertEquals(409, stale.statusCode());
        var snapshot = mapper.readTree(success.body());
        assertEquals(snapshot, mapper.readTree(stale.body()).path("latest"));
        assertEquals(1, snapshot.path("scheduleHistory").path("baselineVersion").asInt());
        assertEquals(2, snapshot.path("scheduleHistory").path("versions").size());
        assertEquals(409, client.send(edit("frozen", 2, "2026-12-20", "2026-12-21"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(1, db.queryForObject("select count(*) from gantt_audit", Integer.class));
        assertEquals(LocalDate.parse("2026-12-16"), db.queryForObject("select old_start from gantt_audit", LocalDate.class));
        assertEquals("test-pm", db.queryForObject("select actor from gantt_audit", String.class));
        assertEquals(LocalDate.parse("2026-12-16"), db.queryForObject(
                "select start_on from schedule_entries where version_no=1 and work_item_id='task'", LocalDate.class));

        db.update("update gantt_members set role='DEVELOPER' where project_id='api-test' and subject='test-pm'");
        assertEquals(403, client.send(edit("task", 2, "2026-12-20", "2026-12-21"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(1, db.queryForObject("select count(*) from gantt_audit", Integer.class));
    }

    @Test
    void freezeInvalidatesOpenEditsAndBaselineStaysPinnedToItsVersion() throws Exception {
        seed(null);
        var baseline = client.send(patch("/baseline", """
                {"expectedRevision":1,"version":1}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, baseline.statusCode());
        assertEquals(2, mapper.readTree(baseline.body()).path("revision").asLong());
        assertEquals(1, mapper.readTree(baseline.body()).path("scheduleHistory").path("versions").size());

        var freeze = client.send(patch("/tasks/task/freeze", """
                {"expectedRevision":2,"frozen":true}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, freeze.statusCode());
        var locked = mapper.readTree(freeze.body());
        assertEquals(3, locked.path("revision").asLong());
        assertEquals(2, locked.path("scheduleHistory").path("versions").size());
        var stale = client.send(edit("task", 2, "2026-12-18", "2026-12-19"), HttpResponse.BodyHandlers.ofString());
        assertEquals(409, stale.statusCode());
        assertEquals(locked, mapper.readTree(stale.body()).path("latest"));
        assertEquals(409, client.send(edit("task", 3, "2026-12-18", "2026-12-19"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(409, client.send(patch("/baseline", """
                {"expectedRevision":3,"version":2}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());

        var thaw = client.send(patch("/tasks/task/freeze", """
                {"expectedRevision":3,"frozen":false}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, thaw.statusCode());
        assertEquals(200, client.send(edit("task", 4, "2026-12-18", "2026-12-19"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(1L, db.queryForObject("select baseline_version from gantt_projects", Long.class));
        assertEquals(java.util.List.of("SET_BASELINE", "FREEZE", "UNFREEZE"),
                db.queryForList("select action from gantt_control_audit order by revision", String.class));
        assertEquals(4L, db.queryForObject("select version_no from gantt_audit", Long.class));
        db.update("update gantt_members set role = 'DEVELOPER' where subject = 'test-pm'");
        assertEquals(403, client.send(patch("/tasks/task/freeze", """
                {"expectedRevision":5,"frozen":true}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(403, client.send(patch("/baseline", """
                {"expectedRevision":5,"version":4}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());
    }

    private HttpRequest.Builder request(String path, boolean authenticated) {
        var builder = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/projects/api-test/gantt" + path));
        if (authenticated) builder.header("Authorization", "Basic " +
                Base64.getEncoder().encodeToString("test-pm:isolated-test-only".getBytes(StandardCharsets.UTF_8)));
        return builder;
    }

    @Test
    void storesSharedControlTowerAlertsAndRejectsStaleTransitions() throws Exception {
        seed(1L);
        db.update("insert into gantt_members values ('api-test', 'test-developer', 'DEVELOPER', true)");
        db.update("insert into gantt_client_members values ('api-test', 'test-client', true)");
        String endpoint = "/control-tower/alerts";
        assertEquals(401, client.send(request(endpoint, false).GET().build(), HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(403, sendClient(endpoint, null).statusCode());

        String due = "\"" + LocalDate.now(java.time.ZoneOffset.UTC).minusDays(2) + "\"";
        assertEquals(200, client.send(patch("/work-items", alertWorkItem(1, due, 10)),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        var list = readAlerts(endpoint + "/refresh");
        assertEquals(2, list.size());
        var overdue = list.valueStream().filter(alert -> alert.path("kind").asString().equals("overdue")).findFirst().orElseThrow();
        var blocker = list.valueStream().filter(alert -> alert.path("kind").asString().equals("blocked")).findFirst().orElseThrow();
        assertEquals(2, overdue.path("overdueDays").asInt());
        assertEquals("Waiting for approval", blocker.at("/evidence/0").asString());
        assertEquals("Waiting on GT-2 · Locked task", blocker.at("/evidence/1").asString());
        assertEquals(list, readAlerts(endpoint + "/refresh"));

        String id = overdue.path("id").asString();
        String statusPath = endpoint + "/" + id + "/status";
        var acknowledge = patch(statusPath, """
                {"expectedRevision":1,"status":"ACKNOWLEDGED","owner":"test-developer","note":"Checked delivery"}
                """);
        var saved = client.send(acknowledge, HttpResponse.BodyHandlers.ofString());
        assertEquals(200, saved.statusCode(), saved.body());
        var stale = client.send(acknowledge, HttpResponse.BodyHandlers.ofString());
        assertEquals(409, stale.statusCode(), stale.body());
        assertEquals("ACKNOWLEDGED", mapper.readTree(stale.body()).at("/alert/status").asString());
        assertEquals("test-pm", mapper.readTree(stale.body()).at("/alert/events/0/actor").asString());
        assertEquals(1, mapper.readTree(stale.body()).at("/alert/events").size());
        assertEquals(200, client.send(patch(statusPath, """
                {"expectedRevision":2,"status":"IN_PROGRESS","owner":"test-developer"}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(200, client.send(patch(statusPath, """
                {"expectedRevision":3,"status":"RESOLVED","owner":"test-developer","note":"Delivery confirmed"}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(id, readAlerts(endpoint + "/refresh").valueStream()
                .filter(alert -> alert.path("kind").asString().equals("overdue")).findFirst().orElseThrow().path("id").asString());

        assertEquals(200, client.send(patch("/work-items", alertWorkItem(2, "null", 20)),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(200, client.send(patch("/work-items", alertWorkItem(3, due, 10)),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertFalse(readAlerts(endpoint).valueStream().filter(alert -> alert.path("kind").asString().equals("overdue"))
                .findFirst().orElseThrow().path("active").asBoolean());
        assertEquals(200, client.send(patch("/work-items", alertWorkItem(3, due, 30)),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        var newEpisode = readAlerts(endpoint).valueStream().filter(alert -> alert.path("kind").asString().equals("overdue"))
                .findFirst().orElseThrow();
        assertNotEquals(id, newEpisode.path("id").asString());
        assertEquals(id, newEpisode.path("previousId").asString());
        assertEquals("NEW", newEpisode.path("status").asString());
        assertEquals("Delivery confirmed", newEpisode.at("/previous/0/2/note").asString());
        assertEquals(409, client.send(acknowledge, HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(1, db.queryForObject("select count(*) from schedule_versions", Integer.class));
    }

    private String alertWorkItem(long revision, String due, long editedAt) {
        return """
                {"expectedRevision":%d,"alertTimezone":"UTC","items":[
                  {"id":"task","key":"GT-1","title":"Prepare release","type":"Task","closed":false,
                   "dependencyIds":["frozen"],"alertInput":{"dueDate":%s,"blockedReason":"Waiting for approval","editedAt":%d}}
                ]}
                """.formatted(revision, due, editedAt);
    }

    private tools.jackson.databind.JsonNode readAlerts(String path) throws Exception {
        var builder = request(path, true);
        if (path.endsWith("/refresh")) builder.POST(HttpRequest.BodyPublishers.noBody());
        var response = client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, response.statusCode(), response.body());
        return mapper.readTree(response.body()).path("alerts");
    }

    @Test
    void publishesOnlyMilestoneDetailsAndRecordsClientDecisionsAcrossReviewRounds() throws Exception {
        seed(1L);
        db.update("insert into gantt_client_members values ('api-test','test-client',true)");
        db.update("""
                insert into gantt_milestones values
                  ('api-test','release',1,'Release','Internal draft description',date '2026-12-20'),
                  ('api-test','private',2,'Unpublished milestone','Private note',date '2026-12-21')
                """);
        db.update("insert into gantt_milestone_tasks values ('api-test','task','release')");
        db.update("insert into gantt_milestone_tasks values ('api-test','frozen','release')");
        var before = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        assertEquals(403, sendClient("", null).statusCode());
        assertEquals(403, client.send(request("/client-milestones", true).GET().build(),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertTrue(mapper.readTree(sendClient("/client-milestones", null).body()).isEmpty());
        assertEquals(404, sendClient("/client-milestones/private/review",
                """
                {"expectedEvent":0,"decision":"ACCEPTED"}
                """).statusCode());

        var invalidLink = client.send(patch("/milestones/release/review", """
                {"expectedEvent":0,"deliveryLinks":["javascript:alert(1)"]}
                """), HttpResponse.BodyHandlers.discarding());
        assertEquals(400, invalidLink.statusCode());
        var invalidSelection = client.send(patch("/milestones/release/review", """
                {"expectedEvent":0,"publishedTaskIds":["another-project-task"]}
                """), HttpResponse.BodyHandlers.discarding());
        assertEquals(409, invalidSelection.statusCode());
        var submit = client.send(patch("/milestones/release/review", """
                {"expectedEvent":0,"comment":"Release package ready","publishedTaskIds":["task"],
                 "deliveryLinks":["https://example.com/initial-delivery"]}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, submit.statusCode(), submit.body());
        assertEquals("PENDING_REVIEW", mapper.readTree(submit.body()).path("status").asString());
        var published = mapper.readTree(sendClient("/client-milestones", null).body());
        assertEquals(1, published.size());
        assertEquals("Release package ready", published.get(0).path("publication").path("handoff").asString());
        assertEquals("2026-12-19", published.get(0).path("publication").path("forecastDate").asString());
        assertTrue(published.get(0).path("reviewedAt").isNull());
        assertTrue(published.get(0).path("previousReviews").isArray());
        assertTrue(published.get(0).path("previousReviews").isEmpty());
        assertEquals(1, published.get(0).path("publication").path("workItems").size());
        assertEquals("Prepare release", published.get(0).path("publication").path("workItems").get(0).path("title").asString());
        assertFalse(published.toString().contains("Locked task"));
        assertEquals("https://example.com/initial-delivery", published.get(0).path("publication").path("deliveryLinks").get(0).asString());
        assertFalse(published.toString().contains("test-pm"));
        assertFalse(published.toString().contains("Unpublished milestone"));
        assertEquals(403, sendClient("/milestones/release/review", null).statusCode());

        var reviewPath = "/client-milestones/release/review";
        assertEquals(400, sendClient(reviewPath, """
                {"expectedEvent":1,"decision":"CHANGES_REQUESTED","comment":" "}
                """).statusCode());
        String changes = """
                {"expectedEvent":1,"decision":"CHANGES_REQUESTED","comment":"Please revise the package"}
                """;
        assertEquals(400, sendClient(reviewPath, changes, null).statusCode());
        String firstKey = UUID.randomUUID().toString();
        var requested = sendClient(reviewPath, changes, firstKey);
        assertEquals(200, requested.statusCode(), requested.body());
        assertEquals(mapper.readTree(requested.body()), mapper.readTree(sendClient(reviewPath, changes, firstKey).body()));
        assertEquals(409, sendClient(reviewPath, """
                {"expectedEvent":1,"decision":"CHANGES_REQUESTED","comment":"Different"}
                """, firstKey).statusCode());
        assertEquals(409, sendClient(reviewPath, changes).statusCode());
        assertEquals(200, client.send(patch("/milestones/release/review", """
                {"expectedEvent":2,"comment":"Revised release package","deliveryLinks":["https://example.com/revised-delivery"]}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());
        var resubmitted = mapper.readTree(sendClient("/client-milestones", null).body()).get(0);
        assertEquals("https://example.com/revised-delivery", resubmitted.path("publication").path("deliveryLinks").get(0).asString());
        assertTrue(resubmitted.path("publication").path("workItems").isEmpty());
        assertEquals("PENDING_REVIEW", resubmitted.path("status").asString());
        var previous = resubmitted.path("previousReviews");
        assertEquals(1, previous.size());
        assertEquals("CHANGES_REQUESTED", previous.get(0).path("status").asString());
        assertEquals("Please revise the package", previous.get(0).path("feedback").asString());
        assertFalse(previous.toString().contains("test-pm"));
        assertFalse(previous.toString().contains("test-client"));
        assertFalse(previous.toString().contains("Release package ready"));
        var acceptRequest = """
                {"expectedEvent":3,"decision":"ACCEPTED","comment":"Ready to close"}
                """;
        String acceptanceKey = UUID.randomUUID().toString();
        var accepted = sendClient(reviewPath, acceptRequest, acceptanceKey);
        assertEquals(200, accepted.statusCode(), accepted.body());
        var receipt = mapper.readTree(accepted.body());
        assertEquals(receipt, mapper.readTree(sendClient(reviewPath, acceptRequest, acceptanceKey).body()));
        assertEquals(mapper.readTree(requested.body()), mapper.readTree(sendClient(reviewPath, changes, firstKey).body()));
        assertEquals("Ready to close", receipt.path("feedback").asString());
        var history = mapper.readTree(client.send(request("/milestones/release/review", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body());
        assertEquals("ACCEPTED", history.path("status").asString());
        assertEquals(4, history.path("history").size());
        assertEquals("Please revise the package", history.path("history").get(2).path("comment").asString());
        assertEquals("test-client", history.path("history").get(0).path("actor").asString());
        assertEquals(history.path("history").get(0).path("occurredAt").asString(), receipt.path("reviewedAt").asString());
        assertEquals(previous, receipt.path("previousReviews"));
        assertEquals(history.path("history").get(2).path("occurredAt").asString(), previous.get(0).path("reviewedAt").asString());
        assertEquals(receipt, mapper.readTree(sendClient("/client-milestones", null).body()).get(0));
        assertEquals(before, mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body()));
    }

    private HttpResponse<String> sendClient(String path, String body) throws Exception {
        return sendClient(path, body, UUID.randomUUID().toString());
    }

    private HttpResponse<String> sendClient(String path, String body, String key) throws Exception {
        String auth = Base64.getEncoder().encodeToString("test-client:isolated-client-only".getBytes(StandardCharsets.UTF_8));
        var builder = request(path, false).header("Authorization", "Basic " + auth);
        if (key != null) builder.header("Idempotency-Key", key);
        if (body != null) builder.header("Content-Type", "application/json").method("PATCH", HttpRequest.BodyPublishers.ofString(body));
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void analyzesSynchronizedDependenciesAtTheCurrentRevisionWithoutWritingScheduleHistory() throws Exception {
        seed(1L);
        var before = mapper.readTree(client.send(request("", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body());
        String changes = """
                {"expectedRevision":1,"items":[{"id":"frozen","key":"GT-2","title":"Locked task",
                    "type":"Task","closed":false,"dependencyIds":["task"]}]}
                """;
        var sync = client.send(patch("/work-items", changes), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, sync.statusCode(), sync.body());
        var synced = mapper.readTree(sync.body());
        assertEquals(2, synced.path("revision").asInt());
        assertEquals("task", synced.path("dependencies").path("frozen").get(0).asString());
        assertEquals(before.path("scheduleHistory"), synced.path("scheduleHistory"));
        String body = """
                {"expectedRevision":%d,"itemIds":["task","frozen"]}
                """;
        var result = client.send(request("/critical-path", true).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body.formatted(2))).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, result.statusCode(), result.body());
        var view = mapper.readTree(result.body());
        assertEquals(1, view.path("version").asInt());
        var path = view.path("analysis");
        assertEquals("2026-12-19", path.path("finish").asString());
        assertTrue(path.path("items").path("task").path("critical").asBoolean());
        assertEquals("frozen", path.path("items").path("task").path("criticalSuccessors").get(0).asString());
        assertEquals(synced, mapper.readTree(client.send(request("", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body()));
        assertEquals(409, client.send(request("/critical-path", true).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body.formatted(1))).build(), HttpResponse.BodyHandlers.discarding()).statusCode());
        db.update("update gantt_members set role = 'DEVELOPER' where subject = 'test-pm'");
        assertEquals(403, client.send(request("/critical-path", true).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body.formatted(2))).build(), HttpResponse.BodyHandlers.discarding()).statusCode());
    }

    @Test
    void rejectsInvalidDependenciesBeforeWritingAnyWorkItemAndAcceptsNewBatchReferences() throws Exception {
        seed(1L);
        db.update("insert into gantt_projects values ('other-project', 1, null)");
        db.update("insert into gantt_tasks (project_id, id, task_key, title) values ('other-project','outside','OUT-1','Outside')");
        var before = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        String batch = """
                {"expectedRevision":1,"items":[
                  {"id":"fresh","key":"GT-3","title":"Fresh","type":"Task","closed":false,"dependencyIds":["task"]},
                  {"id":"task","key":"GT-1","title":"Changed","type":"Task","closed":false,"dependencyIds":["%s"]}
                ]}
                """;
        for (String predecessor : java.util.List.of("unknown", "outside", "task", "fresh")) {
            var rejected = client.send(patch("/work-items", batch.formatted(predecessor)), HttpResponse.BodyHandlers.ofString());
            assertEquals(400, rejected.statusCode(), rejected.body());
            assertEquals(before, mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body()));
        }
        var accepted = client.send(patch("/work-items", batch.formatted("frozen")), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, accepted.statusCode(), accepted.body());
        var updated = mapper.readTree(accepted.body());
        assertEquals("task", updated.path("dependencies").path("fresh").get(0).asString());
        assertEquals("frozen", updated.path("dependencies").path("task").get(0).asString());
        assertEquals(before.path("scheduleHistory"), updated.path("scheduleHistory"));
        assertTrue(updated.path("forecast").path("partial").asBoolean());
    }

    @Test
    void previewsSlackDelayAndIncompleteChainsWithoutSaving() throws Exception {
        seed(1L);
        db.update("update gantt_tasks set planned_finish = date '2026-12-21' where id = 'frozen'");
        db.update("""
                insert into gantt_tasks values
                ('api-test', 'handoff', 'GT-3', 'Handoff', null, date '2026-12-19', date '2026-12-20', false, false),
                ('api-test', 'missing', 'GT-4', 'Undated successor', null, null, null, false, false)
                """);
        db.update("insert into gantt_work_item_dependencies values ('api-test', 'handoff', 'task'), ('api-test', 'missing', 'task')");
        db.update("insert into gantt_milestones values ('api-test', 'release', 1, 'Release', '', date '2026-12-21')");
        db.update("insert into gantt_milestone_tasks values ('api-test', 'handoff', 'release')");
        var before = client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body();
        String body = """
                {"expectedRevision":%d,"itemIds":["task","frozen","handoff"%s],
                 "proposed":{"taskId":"task","plannedStart":"2026-12-%d","plannedEnd":"2026-12-%d"}}
                """;
        var inside = sendCriticalPath(body.formatted(1, "", 17, 18));
        assertEquals(200, inside.statusCode(), inside.body());
        var unchanged = mapper.readTree(inside.body()).path("impact");
        assertEquals("2026-12-21", unchanged.path("proposed").path("finish").asString());
        assertEquals(2, unchanged.path("currentSlack").asInt());
        assertEquals(1, unchanged.path("proposedSlack").asInt());
        assertTrue(unchanged.path("milestones").isEmpty());

        var outside = sendCriticalPath(body.formatted(1, "", 20, 21));
        assertEquals(200, outside.statusCode(), outside.body());
        var delayed = mapper.readTree(outside.body()).path("impact");
        assertEquals("2026-12-21", delayed.path("current").path("finish").asString());
        assertEquals("2026-12-23", delayed.path("proposed").path("finish").asString());
        assertEquals(0, delayed.path("proposedSlack").asInt());
        assertEquals("Release", delayed.path("milestones").get(0).path("name").asString());
        assertEquals("2026-12-23", delayed.path("milestones").get(0).path("proposed").path("finish").asString());

        var incomplete = sendCriticalPath(body.formatted(1, ",\"missing\"", 20, 21));
        assertEquals(200, incomplete.statusCode(), incomplete.body());
        var partial = mapper.readTree(incomplete.body()).path("impact");
        assertTrue(partial.path("proposed").path("partial").asBoolean());
        assertTrue(partial.path("proposedSlack").isNull());
        assertEquals(409, sendCriticalPath(body.formatted(0, "", 20, 21)).statusCode());
        assertEquals(mapper.readTree(before), mapper.readTree(client.send(request("", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body()));
        assertEquals(0, db.queryForObject("select count(*) from gantt_audit", Integer.class));
    }

    private HttpResponse<String> sendCriticalPath(String body) throws Exception {
        return client.send(request("/critical-path", true).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void savesCombinedDraftDetectsStaleScheduleAndDiscardsWithoutApplying() throws Exception {
        seed(1L);
        db.update("""
                insert into gantt_tasks values
                ('api-test', 'handoff', 'GT-3', 'Handoff', null, date '2026-12-18', date '2026-12-19', false, false)
                """);
        db.update("insert into gantt_work_item_dependencies values ('api-test', 'handoff', 'task')");
        db.update("insert into gantt_milestones values ('api-test', 'release', 1, 'Release', '', date '2026-12-20')");
        db.update("insert into gantt_milestone_tasks values ('api-test', 'handoff', 'release')");
        String body = """
                {"expectedRevision":1,"itemIds":["task","handoff","frozen"],"changes":[
                    {"taskId":"task","plannedStart":"2026-12-19","plannedEnd":"2026-12-20"},
                    {"taskId":"handoff","plannedStart":"2026-12-22","plannedEnd":"2026-12-23"}]}
                """;
        var before = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        var preview = client.send(request("/schedule-proposal/preview", true).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, preview.statusCode(), preview.body());
        assertEquals(0, db.queryForObject("select count(*) from gantt_schedule_drafts", Integer.class));
        var save = client.send(patch("/schedule-proposal", body), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, save.statusCode(), save.body());
        var draft = mapper.readTree(save.body()).path("draft");
        assertEquals(2, draft.path("rows").size());
        assertEquals(1, draft.path("baseVersion").asInt());
        assertEquals("2026-12-19", draft.path("impact").path("current").path("finish").asString());
        assertEquals("2026-12-23", draft.path("impact").path("proposed").path("finish").asString());
        assertEquals("Release", draft.path("impact").path("milestones").get(0).path("name").asString());
        assertEquals(draft, mapper.readTree(client.send(request("/schedule-proposal", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body()).path("draft"));
        assertEquals(before, mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body()));
        assertEquals(409, client.send(patch("/schedule-proposal", body), HttpResponse.BodyHandlers.discarding()).statusCode());

        assertEquals(200, client.send(edit("task", 1, "2026-12-17", "2026-12-18"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        var afterEdit = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        String stale = body.replace("\"expectedRevision\":1", "\"expectedRevision\":2,\"draftToken\":\"" + draft.path("token").asString() + "\"");
        assertEquals(409, client.send(patch("/schedule-proposal", stale), HttpResponse.BodyHandlers.discarding()).statusCode());
        var discard = client.send(patch("/schedule-proposal/discard",
                "{\"draftToken\":\"" + draft.path("token").asString() + "\"}"), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, discard.statusCode(), discard.body());
        assertTrue(mapper.readTree(discard.body()).path("draft").isNull());
        assertEquals(afterEdit, mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body()));
        assertEquals(1, afterEdit.path("scheduleHistory").path("baselineVersion").asInt());
    }

    @Test
    void appliesTwoTaskDraftAsOneVersionWithOneAuditRowPerTask() throws Exception {
        String token = saveApplyFixture("2026-12-22");
        assertEquals(400, client.send(patch("/schedule-proposal/apply",
                "{\"expectedRevision\":1,\"draftToken\":\"" + token + "\",\"confirmed\":false}"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        var initial = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        String key = UUID.randomUUID().toString();
        var concurrentA = client.sendAsync(applyDraft(token, 1, key), HttpResponse.BodyHandlers.ofString());
        var concurrentB = client.sendAsync(applyDraft(token, 1, key), HttpResponse.BodyHandlers.ofString());
        var a = concurrentA.get();
        var b = concurrentB.get();
        assertEquals(200, a.statusCode(), a.body());
        assertEquals(200, b.statusCode(), b.body());
        var result = mapper.readTree(a.body());
        assertEquals(result, mapper.readTree(b.body()));
        assertEquals(409, client.send(applyDraft(token, 2, key), HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(409, client.send(applyDraft(token, 1), HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(2, result.path("version").asInt());
        assertEquals("2026-12-19", initial.path("forecast").path("finish").asString());
        assertEquals("2026-12-23", result.path("snapshot").path("forecast").path("finish").asString());
        assertFalse(result.path("snapshot").path("forecast").path("partial").asBoolean());
        var history = result.path("snapshot").path("scheduleHistory");
        assertEquals(1, history.path("baselineVersion").asInt());
        assertEquals(2, history.path("versions").size());
        assertEquals(initial.path("scheduleHistory").path("versions").get(0), history.path("versions").get(0));
        assertEquals("PROPOSAL", db.queryForObject("select source from schedule_versions where version_no=2", String.class));
        assertEquals(java.util.List.of("handoff", "task"), db.queryForList(
                "select work_item_id from gantt_proposal_audit where version_no=2 order by work_item_id", String.class));
        assertEquals(LocalDate.parse("2026-12-22"), db.queryForObject(
                "select new_start from gantt_proposal_audit where work_item_id='handoff'", LocalDate.class));
        assertEquals(LocalDate.parse("2026-12-18"), db.queryForObject(
                "select old_start from gantt_proposal_audit where work_item_id='handoff'", LocalDate.class));
        assertEquals(0, db.queryForObject("select count(*) from gantt_schedule_drafts", Integer.class));
        assertEquals(1, db.queryForObject("select count(*) from gantt_proposal_apply_receipts", Integer.class));
    }

    @Test
    void blocksApplyWhenAnotherTabChangesTheSchedule() throws Exception {
        String token = saveApplyFixture("2026-12-22");
        assertEquals(200, client.send(edit("task", 1, "2026-12-17", "2026-12-18"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertApplyBlocked(token, "schedule changed");
    }

    @Test
    void blocksWholeDraftWhenOneTaskIsFrozenAfterPreview() throws Exception {
        String token = saveApplyFixture("2026-12-22");
        assertEquals(200, client.send(patch("/tasks/handoff/freeze", "{\"expectedRevision\":1,\"frozen\":true}"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertApplyBlocked(token, "frozen");
    }

    @Test
    void blocksProposalThatWouldOverlapItsPredecessor() throws Exception {
        String token = saveApplyFixture("2026-12-20");
        assertApplyBlocked(token, "must start after");
    }

    @Test
    void optimizesAnAlertChainAndChangesTheScheduleOnlyAfterApply() throws Exception {
        seedOptimization();
        String body = optimizeBody(1);
        assertEquals(401, client.send(optimize(body, false), HttpResponse.BodyHandlers.discarding()).statusCode());
        var initial = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        var optimized = client.send(optimize(body, true), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, optimized.statusCode(), optimized.body());
        var draft = mapper.readTree(optimized.body()).path("draft");
        assertEquals("GT-1", draft.path("sourceTaskKey").asString());
        assertEquals(3, draft.path("rows").size());
        assertEquals("2026-12-16", draft.at("/rows/0/currentStart").asString());
        assertEquals("2026-12-21", draft.at("/rows/0/plannedStart").asString());
        assertEquals("2026-12-22", draft.at("/rows/1/plannedStart").asString());
        assertEquals("2026-12-23", draft.at("/rows/2/plannedStart").asString());
        assertEquals("Release", draft.at("/impact/milestones/0/name").asString());
        assertEquals("2026-12-23", draft.at("/impact/proposed/finish").asString());
        assertEquals(initial, mapper.readTree(client.send(request("", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body()));
        assertEquals(409, client.send(optimize(body, true), HttpResponse.BodyHandlers.discarding()).statusCode());

        String token = draft.path("token").asString();
        var applied = client.send(applyDraft(token, 1), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, applied.statusCode(), applied.body());
        var result = mapper.readTree(applied.body());
        assertEquals(2, result.path("version").asInt());
        assertEquals(1, result.at("/snapshot/scheduleHistory/baselineVersion").asInt());
        assertEquals(3, db.queryForObject("select count(*) from gantt_proposal_audit", Integer.class));
        assertEquals(LocalDate.parse("2026-12-18"), db.queryForObject(
                "select planned_start from gantt_tasks where id='frozen'", LocalDate.class));
        assertEquals(LocalDate.parse("2026-12-24"), db.queryForObject(
                "select due_date from gantt_milestones where id='release'", LocalDate.class));
    }

    @Test
    void keepsOptimizationDraftsAtomicWhenInputsAreMissingOrTheScheduleChanges() throws Exception {
        seedOptimization();
        var missing = client.send(optimize("""
                {"expectedRevision":1,"taskId":"task","asOf":"2026-12-18","work":[]}
                """, true), HttpResponse.BodyHandlers.ofString());
        assertEquals(422, missing.statusCode(), missing.body());
        assertEquals("INSUFFICIENT_DATA", mapper.readTree(missing.body()).path("outcome").asString());
        assertEquals(0, db.queryForObject("select count(*) from gantt_schedule_drafts", Integer.class));

        var constrained = client.send(optimize(optimizeBody(1).replace("2026-12-31", "2026-12-18"), true),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(422, constrained.statusCode(), constrained.body());
        assertEquals("INFEASIBLE", mapper.readTree(constrained.body()).path("outcome").asString());
        assertEquals(0, db.queryForObject("select count(*) from gantt_schedule_drafts", Integer.class));

        var draft = client.send(optimize(optimizeBody(1), true), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, draft.statusCode(), draft.body());
        String token = mapper.readTree(draft.body()).at("/draft/token").asString();
        assertEquals(200, client.send(patch("/tasks/frozen/freeze", "{\"expectedRevision\":1,\"frozen\":false}"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(409, client.send(optimize(optimizeBody(1), true), HttpResponse.BodyHandlers.discarding()).statusCode());
        assertApplyBlocked(token, "schedule changed");
    }

    private void seedOptimization() {
        seed(1L);
        db.update("update gantt_tasks set assignee='developer' where project_id='api-test'");
        db.update("""
                insert into gantt_tasks values
                ('api-test','handoff','GT-3','Handoff','developer',date '2026-12-18',date '2026-12-19',false,false),
                ('api-test','publish','GT-4','Publish','developer',date '2026-12-21',date '2026-12-21',false,false)
                """);
        db.update("""
                insert into gantt_work_item_context (project_id, task_id, work_item_type, sprint_name)
                select project_id, id, 'Task', 'Release Sprint' from gantt_tasks where project_id='api-test'
                """);
        db.update("""
                insert into gantt_work_item_dependencies values
                ('api-test','handoff','task'), ('api-test','publish','handoff')
                """);
        db.update("insert into gantt_milestones values ('api-test','release',1,'Release','',date '2026-12-24')");
        db.update("insert into gantt_milestone_tasks values ('api-test','publish','release')");
    }

    private String optimizeBody(long revision) throws Exception {
        var work = java.util.stream.Stream.of("task", "handoff", "publish")
                .map(id -> new AlertScheduleOptimizer.Work(id, "developer", "Release Sprint",
                        LocalDate.parse("2026-12-14"), LocalDate.parse("2026-12-31"),
                        java.math.BigDecimal.valueOf(4), java.math.BigDecimal.valueOf(112))).toList();
        return mapper.writeValueAsString(new GanttController.OptimizeRequest(revision, "task",
                LocalDate.parse("2026-12-18"), work));
    }

    private HttpRequest optimize(String body, boolean authenticated) {
        return request("/schedule-proposal/optimize", authenticated).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
    }

    private String saveApplyFixture(String successorStart) throws Exception {
        seed(1L);
        db.update("""
                insert into gantt_tasks values
                ('api-test', 'handoff', 'GT-3', 'Handoff', null, date '2026-12-18', date '2026-12-19', false, false)
                """);
        db.update("insert into gantt_work_item_dependencies values ('api-test','handoff','task')");
        String body = """
                {"expectedRevision":1,"itemIds":["task","handoff","frozen"],"changes":[
                    {"taskId":"task","plannedStart":"2026-12-19","plannedEnd":"2026-12-20"},
                    {"taskId":"handoff","plannedStart":"%s","plannedEnd":"2026-12-23"}]}
                """.formatted(successorStart);
        var save = client.send(patch("/schedule-proposal", body), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, save.statusCode(), save.body());
        return mapper.readTree(save.body()).path("draft").path("token").asString();
    }

    private HttpRequest applyDraft(String token, long revision) {
        return applyDraft(token, revision, UUID.randomUUID().toString());
    }

    private HttpRequest applyDraft(String token, long revision, String key) {
        return request("/schedule-proposal/apply", true).header("Content-Type", "application/json")
                .header("Idempotency-Key", key).method("PATCH", HttpRequest.BodyPublishers.ofString(
                        "{\"expectedRevision\":" + revision + ",\"draftToken\":\"" + token + "\",\"confirmed\":true}")).build();
    }

    private void assertApplyBlocked(String token, String message) throws Exception {
        var before = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        var result = client.send(applyDraft(token, 1), HttpResponse.BodyHandlers.ofString());
        assertEquals(409, result.statusCode(), result.body());
        var error = mapper.readTree(result.body());
        assertTrue(error.path("message").asString().contains(message));
        assertEquals(before, error.path("latest"));
        assertEquals(before, mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body()));
        assertEquals(0, db.queryForObject("select count(*) from gantt_proposal_audit", Integer.class));
        assertEquals(1, db.queryForObject("select count(*) from gantt_schedule_drafts", Integer.class));
    }

    @Test
    void syncsWorkItemLifecycleWithoutChangingScheduleOrBaseline() throws Exception {
        seed(1L);
        var before = mapper.readTree(client.send(request("", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body());
        String workItems = """
                {"expectedRevision":%d,"items":[
                    {"id":"task","key":"GT-1","title":"Prepare release","assignee":"second-dev","type":"Task","sprint":"Sprint 3","closed":true},
                    {"id":"bug","key":"GT-3","title":"Fix export","type":"Bug","sprint":"Sprint 2","closed":false},
                    {"id":"subtask","key":"GT-4","title":"Verify export","type":"Subtask","sprint":"Sprint 2","closed":false}]}
                """;
        var response = client.send(patch("/work-items", workItems.formatted(1)), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, response.statusCode(), response.body());
        var after = mapper.readTree(response.body());
        assertEquals(2, after.path("revision").asInt());
        assertEquals(before.path("scheduleHistory").path("baselineVersion"), after.path("scheduleHistory").path("baselineVersion"));
        var version = after.path("scheduleHistory").path("versions").get(1);
        assertEquals("ASSIGNMENT", version.path("workItemChanges").get(0).path("action").asString());
        assertEquals("second-dev", version.path("workItemChanges").get(0).path("newAssignee").asString());
        assertEquals("2026-12-19", version.path("forecast").path("plannedFinish").asString());
        assertTrue(version.path("forecast").path("partial").asBoolean());
        assertEquals(4, after.path("tasks").size());
        assertEquals(409, client.send(edit("task", 2, "2026-12-22", "2026-12-23"),
                HttpResponse.BodyHandlers.discarding()).statusCode());

        var noChange = client.send(patch("/work-items", workItems.formatted(2)), HttpResponse.BodyHandlers.ofString());
        assertEquals(after, mapper.readTree(noChange.body()));
        assertEquals(409, client.send(patch("/work-items", workItems.formatted(1)),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(400, client.send(patch("/work-items", """
                {"expectedRevision":2,"items":[{"id":"bug","key":"GT-3","title":"Done","type":"Story","closed":true}]}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());

        var reopened = client.send(patch("/work-items", """
                {"expectedRevision":2,"items":[{"id":"task","key":"GT-1","title":"Prepare release","assignee":null,
                    "type":"Task","sprint":null,"closed":false}]}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, reopened.statusCode(), reopened.body());
        var current = mapper.readTree(reopened.body());
        assertEquals(before.path("scheduleHistory").path("baselineVersion"), current.path("scheduleHistory").path("baselineVersion"));
        assertEquals(version, current.path("scheduleHistory").path("versions").get(1));
        assertEquals("second-dev", current.path("scheduleHistory").path("versions").get(2)
                .path("workItemChanges").get(0).path("oldAssignee").asString());
        assertEquals(3, current.path("revision").asInt());
        assertEquals(4, current.path("tasks").size());
        var task = current.path("tasks").get(3);
        assertFalse(task.path("closed").asBoolean());
        assertTrue(task.path("sprint").isNull());
        assertTrue(task.path("assignee").isNull());
        assertEquals("2026-12-16", task.path("plannedStart").asString());
        assertEquals("2026-12-17", task.path("plannedEnd").asString());
        assertTrue(current.path("tasks").get(1).path("frozen").asBoolean());
        assertTrue(current.path("tasks").get(0).path("plannedStart").isNull());
        assertEquals(200, client.send(edit("task", 3, "2026-12-22", "2026-12-23"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        db.update("update gantt_members set role = 'DEVELOPER' where subject = 'test-pm'");
        assertEquals(403, client.send(patch("/work-items", workItems.formatted(4)),
                HttpResponse.BodyHandlers.discarding()).statusCode());
    }

    @Test
    void archivesAndRestoresTheSameScheduleWithoutRewritingPastForecastsOrMilestones() throws Exception {
        seed(1L);
        db.update("insert into gantt_milestones values ('api-test', 'delivery', 1, 'Delivery', '', date '2026-12-22')");
        db.update("insert into gantt_milestone_tasks values ('api-test', 'frozen', 'delivery')");
        db.update("insert into gantt_work_item_dependencies values ('api-test', 'frozen', 'task')");
        var initial = mapper.readTree(client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString()).body());
        assertTrue(initial.path("scheduleHistory").path("versions").get(0).path("forecast").isNull());

        String deletion = """
                {"expectedRevision":%d,"items":[],"deletedIds":["frozen","never-synced"]}
                """;
        var deletedResponse = client.send(patch("/work-items", deletion.formatted(1)), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, deletedResponse.statusCode(), deletedResponse.body());
        var deleted = mapper.readTree(deletedResponse.body());
        var oldVersion = initial.path("scheduleHistory").path("versions").get(0);
        var deletionVersion = deleted.path("scheduleHistory").path("versions").get(1);
        assertEquals(oldVersion, deleted.path("scheduleHistory").path("versions").get(0));
        assertEquals(1, deleted.path("scheduleHistory").path("baselineVersion").asInt());
        assertEquals(1, deleted.path("tasks").size());
        assertEquals("frozen", deleted.path("archivedWorkItemIds").get(0).asString());
        assertEquals("ARCHIVE", deletionVersion.path("workItemChanges").get(0).path("action").asString());
        assertEquals("2026-12-17", deletionVersion.path("forecast").path("forecastFinish").asString());
        assertTrue(deleted.path("milestones").get(0).path("forecastDate").isNull());
        assertEquals(404, client.send(edit("frozen", 2, "2026-12-20", "2026-12-21"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(deleted, mapper.readTree(client.send(patch("/work-items", deletion.formatted(2)),
                HttpResponse.BodyHandlers.ofString()).body()));

        var restoredResponse = client.send(patch("/work-items", """
                {"expectedRevision":2,"items":[{"id":"frozen","key":"GT-2","title":"Locked task","type":"Task",
                    "sprint":"Sprint 3","closed":false,"dependencyIds":["task"]}]}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, restoredResponse.statusCode(), restoredResponse.body());
        var restored = mapper.readTree(restoredResponse.body());
        var restoredTask = restored.path("tasks").get(0);
        assertEquals("2026-12-18", restoredTask.path("plannedStart").asString());
        assertEquals("2026-12-19", restoredTask.path("plannedEnd").asString());
        assertTrue(restoredTask.path("frozen").asBoolean());
        assertEquals("Sprint 3", restoredTask.path("sprint").asString());
        assertEquals("delivery", restoredTask.path("milestoneId").asString());
        assertEquals("task", restored.path("dependencies").path("frozen").get(0).asString());
        assertEquals("2026-12-19", restored.path("milestones").get(0).path("forecastDate").asString());
        assertEquals(1, restored.path("scheduleHistory").path("baselineVersion").asInt());
        assertEquals(deletionVersion, restored.path("scheduleHistory").path("versions").get(1));
        assertEquals("RESTORE", restored.path("scheduleHistory").path("versions").get(2)
                .path("workItemChanges").get(0).path("action").asString());
        assertEquals("2026-12-19", restored.path("scheduleHistory").path("versions").get(2)
                .path("forecast").path("forecastFinish").asString());
        assertEquals(restored, mapper.readTree(client.send(request("", true).GET().build(),
                HttpResponse.BodyHandlers.ofString()).body()));
    }

    @Test
    void persistsMilestonesRecalculatesForecastAndInvalidatesOpenScheduleEdits() throws Exception {
        seed(1L);
        db.update("insert into gantt_tasks (project_id, id, task_key, title) values ('api-test', 'unscheduled', 'GT-3', 'Draft')");
        db.update("update gantt_tasks set assignee = 'test-pm' where id = 'task'");
        var invalid = client.send(patch("/milestones", """
                {"expectedRevision":1,"name":"Invalid links","dueDate":"2026-12-18","taskIds":["another-project-task"]}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(409, invalid.statusCode());
        var created = client.send(patch("/milestones", """
                {"expectedRevision":1,"name":"Release","dueDate":"2026-12-18","taskIds":["task","unscheduled"]}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, created.statusCode(), created.body());
        var snapshot = mapper.readTree(created.body());
        var milestone = snapshot.path("milestones").get(0);
        String id = milestone.path("id").asString();
        assertEquals("2026-12-18", milestone.path("dueDate").asString());
        assertTrue(milestone.path("forecastIncomplete").asBoolean());
        assertTrue(milestone.path("forecastDate").isNull());
        assertEquals(1, snapshot.path("scheduleHistory").path("versions").size());
        assertEquals(409, client.send(edit("task", 1, "2026-12-17", "2026-12-19"),
                HttpResponse.BodyHandlers.discarding()).statusCode());
        assertEquals(409, client.send(patch("/milestones", """
                {"expectedRevision":2,"name":"Transfer","dueDate":"2026-12-19","taskIds":["task"]}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());

        var revised = client.send(patch("/milestones", """
                {"expectedRevision":2,"milestoneId":"%s","name":"Release","dueDate":"2026-12-20","taskIds":["task"]}
                """.formatted(id)), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, revised.statusCode(), revised.body());
        assertEquals("2026-12-17", mapper.readTree(revised.body()).path("milestones").get(0).path("forecastDate").asString());
        var rescheduled = client.send(edit("task", 3, "2026-12-18", "2026-12-21"), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, rescheduled.statusCode(), rescheduled.body());
        var after = mapper.readTree(rescheduled.body());
        assertEquals("2026-12-21", after.path("milestones").get(0).path("forecastDate").asString());
        assertEquals("2026-12-20", after.path("milestones").get(0).path("dueDate").asString());
        assertEquals(1, after.path("scheduleHistory").path("baselineVersion").asInt());

        var transferred = client.send(patch("/milestones", """
                {"expectedRevision":4,"name":"Handoff","dueDate":"2026-12-22","taskIds":["task"],"confirmTransfers":true}
                """), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, transferred.statusCode(), transferred.body());
        var milestones = mapper.readTree(transferred.body()).path("milestones");
        assertTrue(milestones.get(0).path("forecastDate").isNull());
        assertEquals("2026-12-21", milestones.get(1).path("forecastDate").asString());

        db.update("update gantt_members set role = 'DEVELOPER' where subject = 'test-pm'");
        var developer = client.send(request("", true).GET().build(), HttpResponse.BodyHandlers.ofString());
        var visible = mapper.readTree(developer.body());
        assertEquals(1, visible.path("tasks").size());
        assertEquals("Handoff", visible.path("milestones").get(0).path("name").asString());
        assertEquals(1, visible.path("milestones").size());
        assertTrue(visible.path("scheduleHistory").isNull());
        assertEquals(403, client.send(patch("/milestones", """
                {"expectedRevision":5,"name":"Forbidden","dueDate":"2026-12-22","taskIds":[]}
                """), HttpResponse.BodyHandlers.discarding()).statusCode());
    }

    private HttpRequest edit(String task, long revision, String start, String end) {
        return patch("/tasks/" + task + "/schedule", """
                {"expectedRevision":%d,"plannedStart":"%s","plannedEnd":"%s"}
                """.formatted(revision, start, end));
    }

    private HttpRequest patch(String path, String body) {
        return request(path, true).header("Content-Type", "application/json")
                .method("PATCH", HttpRequest.BodyPublishers.ofString(body)).build();
    }
}
