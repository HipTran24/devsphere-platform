package com.project.devsphere.gantt;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@ActiveProfiles("gantt")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "devsphere.gantt.fixture-project=review-test", "devsphere.gantt.fixture-subject=developer-a",
        "devsphere.gantt.fixture-password=fixture-only", "devsphere.gantt.fixture-client-subject=developer-b",
        "devsphere.gantt.fixture-client-password=fixture-only", "devsphere.github.webhook-secret=isolated-human-review",
        "devsphere.github.delivery-automation=false", "devsphere.github.delivery-delay-ms=50"
})
class GitHubHumanReviewApiTests {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        GanttApiTests.fixtureDatabase(registry, "gantt_human_review");
    }

    private static final String SHA_ONE = "1".repeat(40);
    private static final String SHA_TWO = "2".repeat(40);
    private static final String A = "developer-a";
    private static final String B = "developer-b";
    private static final long AUTHOR = 71;
    private static final long REVIEWER = 72;
    private final HttpClient http = HttpClient.newHttpClient();
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;
    @Autowired TaskHandoffs handoffs;
    @Autowired TaskCriteria criteria;
    @MockitoBean GitHubInstallation installation;
    @MockitoBean GitHubUserOAuth oauth;

    @Test
    void linksTwoDevelopersAndRequiresANewApprovalAfterPush() throws Exception {
        db.update("insert into gantt_projects values ('review-test', 1, null)");
        db.update("insert into gantt_members values ('review-test', ?, 'DEVELOPER', true), ('review-test', ?, 'DEVELOPER', true)", A, B);
        db.update("insert into github_project_repositories values ('review-test', 7, 10, 'example/platform', 9, 'CI')");
        db.update("insert into gantt_tasks (project_id, id, task_key, title) values ('review-test', 'task', 'DS-42', 'Release project')");
        db.update("update gantt_tasks set assignee = ? where project_id = 'review-test' and id = 'task'", A);
        when(oauth.configured()).thenReturn(true);
        when(oauth.authorize(anyString(), anyString())).thenAnswer(call -> "https://github.com/login/oauth/authorize?state=" + call.getArgument(0));
        when(oauth.identify(eq("code-a"), matches("[A-Za-z0-9_-]{43}"))).thenReturn(new GitHubUserOAuth.User(AUTHOR, A));
        when(oauth.identify(eq("code-b"), matches("[A-Za-z0-9_-]{43}"))).thenReturn(new GitHubUserOAuth.User(REVIEWER, B));
        var repository = new ProjectGitHubStore.Repository(10, 7, "example/platform", 9, "CI");
        when(installation.reviewerPermissions(eq("review-test"), eq(repository), anyMap())).thenReturn(Map.of(REVIEWER, GitHubInstallation.ReviewPermission.ALLOWED));

        String stateA = begin(A);
        assertEquals(400, complete(B, stateA, "code-a").statusCode());
        assertEquals(200, complete(A, stateA, "code-a").statusCode());
        assertEquals(400, complete(A, stateA, "code-a").statusCode());
        assertEquals(409, complete(B, begin(B), "code-a").statusCode());

        assertEquals(202, deliver("pull_request", "opened", pull(SHA_ONE, "10:00:00"), true));
        assertEquals(401, review("submitted", "bad", 20, REVIEWER, B, SHA_ONE, "approved", SHA_ONE, false));
        assertEquals(202, review("submitted", "self", 10, AUTHOR, A, SHA_ONE, "approved", SHA_ONE, true));
        assertEquals("self_review", read(A).path("reviews").get(0).path("eligibility").asText());
        assertEquals(202, review("submitted", "review1", 20, REVIEWER, B, SHA_ONE, "approved", SHA_ONE, true));
        assertEquals(200, review("submitted", "review1", 20, REVIEWER, B, SHA_ONE, "approved", SHA_ONE, true));
        assertEquals("needs_review", read(A).path("status").asText());
        assertEquals("unlinked_account", read(A).path("reviews").get(0).path("eligibility").asText());
        assertEquals(200, complete(B, begin(B), "code-b").statusCode());
        assertEquals(B, json.readTree(api(B, "GET", "/account", null).body()).path("login").asText());
        assertEquals(1, read(A).path("approvals").asLong());
        assertEquals("approved", read(B).path("status").asText());

        assertEquals(202, deliver("pull_request", "synchronize", pull(SHA_TWO, "10:04:00"), true));
        assertEquals(202, review("edited", "delayed-old", 20, REVIEWER, B, SHA_ONE, "approved", SHA_ONE, true));
        var stale = read(A);
        assertEquals(SHA_TWO, stale.path("headSha").asText());
        assertEquals("needs_review", stale.path("status").asText());
        assertTrue(stale.path("reviews").get(0).path("outdated").asBoolean());
        assertEquals(202, review("submitted", "changes", 30, REVIEWER, B, SHA_TWO, "changes_requested", SHA_TWO, true));
        assertEquals("changes_requested", read(B).path("status").asText());
        assertEquals(202, review("submitted", "review2", 40, REVIEWER, B, SHA_TWO, "approved", SHA_TWO, true));
        assertEquals("approved", read(A).path("status").asText());
        assertEquals(1, read(B).path("approvals").asLong());

        when(installation.reviewerPermissions(eq("review-test"), eq(repository), anyMap())).thenReturn(Map.of(REVIEWER, GitHubInstallation.ReviewPermission.INSUFFICIENT));
        assertEquals("insufficient_permission", read(A).path("reviews").get(0).path("eligibility").asText());
        assertEquals("needs_review", read(B).path("status").asText());
        when(installation.reviewerPermissions(eq("review-test"), eq(repository), anyMap())).thenReturn(Map.of(REVIEWER, GitHubInstallation.ReviewPermission.ALLOWED));
        assertEquals(202, review("dismissed", "dismissed", 40, REVIEWER, B, SHA_TWO, "dismissed", SHA_TWO, true));
        assertEquals(202, review("submitted", "late-decision", 40, REVIEWER, B, SHA_TWO, "approved", SHA_TWO, true));
        assertTrue(read(A).path("reviews").get(0).path("dismissed").asBoolean());
        assertEquals(0, read(B).path("approvals").asLong());
        assertEquals(200, api(B, "POST", "/account", "{\"action\":\"unlink\"}").statusCode());
        assertTrue(json.readTree(api(B, "GET", "/account", null).body()).path("login").isNull());

        String requestId = java.util.UUID.randomUUID().toString();
        String submission = """
                {"taskId":"task","revision":0,"requestId":"%s","action":"submit","kind":"manual","note":"Handoff notes"}
                """.formatted(requestId);
        var checklist = criteria.change("review-test", "pm", "PM", new TaskCriteria.Request("task", "saveCriterion",
                null, "Verify the handoff notes", "MANUAL", null, null, null, null));
        String criterionId = checklist.criteria().getFirst().id();
        assertEquals(403, api(B, "POST", "/handoff", submission).statusCode());
        assertEquals(422, api(A, "POST", "/handoff", submission).statusCode());
        String attachment = json.writeValueAsString(Map.of("taskId", "task", "action", "addCriterionEvidence",
                "id", criterionId, "value", "Handoff notes reviewed."));
        assertEquals(403, api(B, "POST", "/criteria", attachment).statusCode());
        var savedEvidence = api(A, "POST", "/criteria", attachment);
        assertEquals(200, savedEvidence.statusCode(), savedEvidence.body());
        String evidenceId = json.readTree(savedEvidence.body()).path("criteria").get(0).path("evidence").get(0).path("id").asText();
        assertEquals(200, api(A, "POST", "/handoff", submission).statusCode());
        assertEquals(200, api(A, "POST", "/handoff", submission).statusCode());
        assertEquals("In review", json.readTree(api(B, "GET", "/handoff?taskId=task", null).body())
                .path("events").get(0).path("status").asText());
        var decision = new TaskHandoffs.Request("task", 1, java.util.UUID.randomUUID().toString(), "approve", null, null, null, null, null);
        assertEquals(403, api(B, "POST", "/handoff", json.writeValueAsString(decision)).statusCode());
        assertEquals(422, assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> handoffs.change("review-test", "pm", "PM", decision)).getStatusCode().value());
        criteria.change("review-test", "pm", "PM", new TaskCriteria.Request("task", "verifyCriterion",
                criterionId, null, null, null, "Verified", evidenceId, null));
        var accepted = handoffs.change("review-test", "pm", "PM", decision);
        assertEquals("Done", accepted.status());
        assertEquals("Handoff notes", accepted.evidence().note());
        assertEquals(2, handoffs.view("review-test", "task").events().size());
        assertTrue(db.queryForObject("select closed from gantt_tasks where project_id = 'review-test' and id = 'task'", Boolean.class));
    }

    private String begin(String actor) throws Exception {
        var response = api(actor, "POST", "/account", "{\"action\":\"start\"}");
        assertEquals(200, response.statusCode(), response.body());
        return json.readTree(response.body()).path("url").asText().split("state=")[1];
    }

    private HttpResponse<String> complete(String actor, String state, String code) throws Exception {
        return api(actor, "POST", "/account", json.writeValueAsString(Map.of("action", "complete", "state", state, "code", code)));
    }

    private JsonNode read(String actor) throws Exception {
        var response = api(actor, "GET", "/reviews?number=42", null);
        assertEquals(200, response.statusCode(), response.body());
        return json.readTree(response.body());
    }

    private String pull(String sha, String time) {
        return """
                {"repository":{"id":10},"installation":{"id":7},"pull_request":{"number":42,"title":"DS-42 Release",
                  "state":"open","user":{"id":71},"head":{"sha":"%s","ref":"feature/DS-42"},"updated_at":"2026-12-16T%sZ"}}
                """.formatted(sha, time);
    }

    private int review(String action, String delivery, long id, long reviewer, String login, String reviewedSha,
                       String decision, String payloadHead, boolean signed) throws Exception {
        var body = (tools.jackson.databind.node.ObjectNode) json.readTree(pull(payloadHead, "10:00:00"));
        body.put("action", action);
        body.set("review", json.readTree("""
                {"id":%d,"user":{"id":%d,"login":"%s","type":"User"},"commit_id":"%s",
                "state":"%s","submitted_at":"2026-12-16T10:%02d:00Z","body":"Reviewed the change."}
                """.formatted(id, reviewer, login, reviewedSha, decision, id / 5)));
        return deliver("pull_request_review", delivery, json.writeValueAsString(body), signed);
    }

    private HttpResponse<String> api(String actor, String method, String path, String body) throws Exception {
        var basic = Base64.getEncoder().encodeToString((actor + ":fixture-only").getBytes(StandardCharsets.UTF_8));
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/projects/review-test/gantt/github" + path))
                .header("Authorization", "Basic " + basic)
                .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        if (body != null) request.header("Content-Type", "application/json");
        return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private int deliver(String event, String id, String body, boolean signed) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("isolated-human-review".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String signature = HexFormat.of().formatHex(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/integrations/github/webhook"))
                .header("X-GitHub-Event", event).header("X-GitHub-Delivery", id)
                .header("X-Hub-Signature-256", signed ? "sha256=" + signature : "invalid").POST(HttpRequest.BodyPublishers.ofString(body));
        int status = http.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
        if (status == 202) {
            for (int retry = 0; retry < 100; retry++) {
                if ("processed".equals(db.queryForObject("select processing_status from github_deliveries where delivery_id = ?", String.class, id))) return status;
                Thread.sleep(30);
            }
            fail("Delivery was not processed: " + id);
        }
        return status;
    }
}
