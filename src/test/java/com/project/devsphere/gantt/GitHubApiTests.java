package com.project.devsphere.gantt;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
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
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@ActiveProfiles("gantt")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "devsphere.gantt.fixture-project=github-test", "devsphere.gantt.fixture-subject=pm",
        "devsphere.gantt.fixture-password=fixture-only", "devsphere.github.webhook-secret=isolated-webhook-fixture",
        "devsphere.github.delivery-automation=false", "devsphere.github.delivery-delay-ms=50",
        "devsphere.github.ai-key=fixture-only", "devsphere.github.ai-model=fixture-model", "devsphere.github.ai-projects=github-test"
})
class GitHubApiTests {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        GanttApiTests.fixtureDatabase(registry, "gantt_github");
    }

    private static final String SHA = "1".repeat(40);
    private static final String OTHER_SHA = "2".repeat(40);
    private final HttpClient client = HttpClient.newHttpClient();
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;
    @MockitoBean GitHubInstallation installation;

    @Test
    void connectsAndVerifiesTheCurrentPullRequestHeadWithSignedEvents() throws Exception {
        db.update("insert into gantt_projects values ('github-test', 1, null)");
        db.update("insert into gantt_members values ('github-test', 'pm', 'PM', true)");
        db.update("insert into gantt_tasks (project_id, id, task_key, title) values ('github-test', 'task', 'DS-42', 'Publish project')");
        var repository = new GitHubInstallation.Repository(10, "example/platform");
        var workflow = new GitHubInstallation.Workflow(9, "CI");
        when(installation.configured("github-test")).thenReturn(true);
        when(installation.repositories("github-test")).thenReturn(List.of(repository));
        when(installation.workflows("github-test", "example/platform")).thenReturn(List.of(workflow));
        when(installation.verify("github-test", "example/platform", 9)).thenReturn(new GitHubInstallation.Verified(7, repository, workflow));

        assertEquals(401, api("GET", "", null, false).statusCode());
        assertEquals("example/platform", json.readTree(api("GET", "/repositories", null, true).body()).get(0).path("name").asText());
        assertEquals(9, json.readTree(api("GET", "/repositories?repository=example%2Fplatform", null, true).body()).get(0).path("id").asInt());
        assertEquals(200, api("PUT", "/repository", "{\"repository\":\"example/platform\",\"workflowId\":9}", true).statusCode());

        String pr = """
                {"repository":{"id":10},"installation":{"id":7},"pull_request":{"number":12,"title":"DS-42 Publish",
                 "state":"closed","merged":true,"updated_at":"2026-12-16T08:40:00Z","head":{"ref":"feature/DS-42","sha":"%s"}}}
                """.formatted(SHA);
        assertEquals(401, event("pull_request", "invalid", pr, false));
        assertEquals(200, event("pull_request", "wrong-installation", pr.replace("\"id\":7", "\"id\":8"), true));
        assertEquals(202, event("pull_request", "pull-request", pr, true));
        assertEquals(200, event("pull_request", "pull-request", pr, true));
        assertEquals("automatic", json.readTree(api("GET", "?taskId=task", null, true).body()).path("items").get(0).path("linkType").asText());
        String push = """
                {"repository":{"id":10},"installation":{"id":7},"ref":"refs/heads/feature/DS-42","after":"%s",
                 "head_commit":{"timestamp":"2026-12-16T08:35:00Z"},"commits":[{"id":"%s","message":"DS-42 Add tests"}]}
                """.formatted(SHA, SHA);
        assertEquals(202, event("push", "push", push, true));
        assertTrue(api("GET", "?taskId=task", null, true).body().contains("DS-42 Add tests"));

        assertEquals(202, workflow(OTHER_SHA, 20, 1, "completed", "success", "09:00:00"));
        assertTrue(readiness().path("issue").asText().contains("head commit"));
        assertEquals(202, workflow(SHA, 21, 1, "completed", "failure", "09:02:00"));
        assertTrue(readiness().path("issue").asText().contains("not passed"));
        assertEquals(202, workflow(SHA, 21, 2, "completed", "success", "09:04:00"));
        assertEquals(202, workflow(SHA, 21, 1, "completed", "failure", "09:02:00"));
        assertEquals("failure", get("/details?activityId=workflow%3A21%3Aattempt%3A1").path("item").path("activity").path("conclusion").asText());
        var verified = readiness();
        assertTrue(verified.path("issue").isNull());
        assertEquals(SHA, verified.path("workflow").path("activity").path("sha").asText());
        assertEquals(202, workflow(SHA, 22, 1, "in_progress", "", "09:05:00"));
        assertTrue(readiness().path("issue").asText().contains("finish"));
        assertEquals(202, workflow(SHA, 22, 1, "completed", "success", "09:10:00"));
        assertTrue(readiness().path("issue").isNull());
        assertEquals(200, api("PUT", "/gate", "{\"approvals\":0,\"requiredJobs\":[],\"minimumCoverage\":0}", true).statusCode());
        assertEquals("passed", get("/gate?number=12").path("result").path("status").asText());
        assertEquals(409, api("POST", "/gate", "{\"number\":12,\"sha\":\"" + OTHER_SHA + "\"}", true).statusCode());
        assertEquals(200, api("POST", "/gate", "{\"number\":12,\"sha\":\"" + SHA + "\"}", true).statusCode());
        assertEquals(200, api("PUT", "/ai-review", "{\"enabled\":true}", true).statusCode());
        assertEquals(409, api("POST", "/ai-review", json.writeValueAsString(java.util.Map.of("activityId", "pr:12", "sha", OTHER_SHA)), true).statusCode());
        var findings = List.of(new GitHubAiReview.Finding("src/Task.java", 13, "blocker", "save(task);", "Guard empty input."));
        var aiResult = new GitHubAiReview.Result(SHA, "deep", "fixture-model", "2026-12-16T09:11:00Z", false, findings);
        db.update("insert into github_ai_reviews values ('github-test', 'pr:12', ?, ?)", SHA, json.writeValueAsString(aiResult));
        assertEquals(200, api("PUT", "/gate", "{\"approvals\":0,\"requiredJobs\":[],\"requireAi\":true}", true).statusCode());
        assertEquals("failed", get("/gate?number=12").path("result").path("status").asText());
        var resolution = new GanttController.GitHubAiResolution("pr:12", SHA, 0, "Confirmed input is already checked by the caller.");
        assertEquals(200, api("POST", "/ai-resolution", json.writeValueAsString(resolution), true).statusCode());
        assertEquals("passed", get("/gate?number=12").path("result").path("status").asText());

        String unlinked = pr.replace("\"number\":12", "\"number\":13").replace("DS-42", "other");
        assertEquals(202, event("pull_request", "unlinked-pr", unlinked, true));
        assertEquals(400, api("PUT", "/link", "{\"activityId\":\"pr:13\",\"taskId\":\"other-project-task\"}", true).statusCode());
        assertEquals(200, api("PUT", "/link", "{\"activityId\":\"pr:13\",\"taskId\":\"task\"}", true).statusCode());
        assertTrue(api("GET", "?taskId=task", null, true).body().contains("\"linkType\":\"manual\""));
        assertEquals(0, db.queryForObject("select count(*) from gantt_tasks where closed = true", Integer.class));

        var connected = new ProjectGitHubStore.Repository(10, 7, "example/platform", 9, "CI");
        assertTrue(get("/health").path("lastWebhookAt").isTextual());
        assertEquals(401, api("POST", "/sync", null, false).statusCode());
        var missedPulls = IntStream.rangeClosed(50, 74).mapToObj(number -> json.readTree("""
                {"number":%d,"title":"Documentation update","state":"open","updated_at":"2026-12-17T08:00:00Z",
                "head":{"ref":"docs/update","sha":"%s"}}
                """.formatted(number, OTHER_SHA))).toList();
        var newHead = json.readTree("""
                {"number":12,"title":"DS-42 Publish","state":"open","updated_at":"2026-12-17T09:00:00Z",
                "head":{"ref":"feature/DS-42","sha":"%s"}}
                """.formatted(OTHER_SHA));
        var pulls = new java.util.ArrayList<>(missedPulls);
        pulls.add(newHead);
        var missedRun = json.readTree("""
                {"id":24,"workflow_id":9,"name":"CI","head_sha":"%s","run_attempt":1,"run_number":24,
                 "event":"pull_request","status":"completed","conclusion":"failure","updated_at":"2026-12-17T09:01:00Z"}
                """.formatted(OTHER_SHA));
        when(installation.backfill("github-test", connected))
                .thenThrow(new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "GitHub rate limit reached."))
                .thenReturn(new GitHubInstallation.Backfill(pulls, List.of(missedRun), false));
        assertEquals(202, api("POST", "/sync", null, true).statusCode());
        assertEquals("GitHub rate limit reached.", waitForSync().path("error").asText());
        assertEquals(202, api("POST", "/sync", null, true).statusCode());
        var synced = waitForSync();
        assertEquals("success", synced.path("status").asText());
        assertEquals(26, synced.path("pullRequests").asInt());
        assertEquals(1, synced.path("workflowRuns").asInt());
        assertTrue(get("/operations").path("history").toString().contains("GitHub rate limit reached."));

        var detail = get("/details?activityId=pr%3A12");
        assertEquals(OTHER_SHA, detail.path("item").path("activity").path("sha").asText());
        assertEquals("failure", detail.path("currentRuns").get(0).path("activity").path("conclusion").asText());
        assertEquals("failed", get("/gate?number=12").path("result").path("status").asText());
        assertEquals(SHA, detail.path("olderRuns").get(0).path("activity").path("sha").asText());
        assertTrue(readiness().path("issue").asText().contains("merged"));

        var unlinkedPage = get("?tab=unlinked&status=open&page=2");
        assertEquals(25, unlinkedPage.path("page").path("total").asInt());
        assertEquals(5, unlinkedPage.path("items").size());
        assertEquals("No task key found", unlinkedPage.path("items").get(0).path("linkIssue").asText());
        assertEquals(1, get("?tab=pulls&search=%2357").path("page").path("total").asInt());
        assertEquals(2, get("?tab=pulls&search=DS-42").path("page").path("total").asInt());

        when(installation.runDetails("github-test", connected, 24, 1)).thenReturn(new GitHubInstallation.RunDetails(
                List.of(new GitHubInstallation.Job(7, "Tests", "completed", "failure", null, null)),
                List.of(new GitHubInstallation.Artifact(91, "test-results", false, 512))));
        when(installation.artifactSummary("github-test", connected, 24, 91)).thenReturn(new GitHubArtifactSummary.Summary(5L, 1, 0, 0, 12L, 8L));
        when(installation.isAttemptArtifact(org.mockito.ArgumentMatchers.eq("github-test"), org.mockito.ArgumentMatchers.eq(connected),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(91L))).thenReturn(true);
        assertEquals("Tests", get("/run?number=24").path("jobs").get(0).path("name").asText());
        assertEquals(91, get("/run?number=24").path("artifacts").get(0).path("id").asLong());
        assertEquals(12, get("/run?number=24&artifactId=91").path("linesCovered").asLong());
        assertEquals(12, get("/run?number=24&artifactId=91").path("linesCovered").asLong());
        org.mockito.Mockito.verify(installation, org.mockito.Mockito.times(1)).artifactSummary("github-test", connected, 24, 91);
        assertEquals(404, api("GET", "/run?number=999", null, true).statusCode());
    }

    private JsonNode get(String path) throws Exception {
        var response = api("GET", path, null, true);
        assertEquals(200, response.statusCode(), response.body());
        return json.readTree(response.body());
    }

    private JsonNode waitForSync() throws Exception {
        for (int attempt = 0; attempt < 50; attempt++) {
            var sync = get("/health").path("sync");
            if (!"running".equals(sync.path("status").asText())) return sync;
            Thread.sleep(40);
        }
        throw new AssertionError("GitHub sync did not finish");
    }

    private tools.jackson.databind.JsonNode readiness() throws Exception {
        return json.readTree(api("GET", "/readiness?taskId=task&number=12", null, true).body());
    }

    private int workflow(String sha, int id, int attempt, String status, String result, String time) throws Exception {
        return event("workflow_run", UUID.randomUUID().toString(), """
                {"repository":{"id":10},"installation":{"id":7},"workflow_run":{"id":%d,"workflow_id":9,
                "name":"CI","head_sha":"%s","run_attempt":%d,"run_number":%d,"event":"pull_request","status":"%s","conclusion":"%s",
                "updated_at":"2026-12-16T%sZ"}}
                """.formatted(id, sha, attempt, id, status, result, time), true);
    }

    private HttpResponse<String> api(String method, String path, String body, boolean authorized) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/projects/github-test/gantt/github" + path))
                .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        if (authorized) request.header("Authorization", "Basic " + Base64.getEncoder().encodeToString("pm:fixture-only".getBytes(StandardCharsets.UTF_8)));
        if (body != null) request.header("Content-Type", "application/json");
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private int event(String name, String delivery, String body, boolean signed) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("isolated-webhook-fixture".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String digest = HexFormat.of().formatHex(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/integrations/github/webhook"))
                .header("X-GitHub-Event", name).header("X-GitHub-Delivery", delivery)
                .header("X-Hub-Signature-256", signed ? "sha256=" + digest : "wrong")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        int status = client.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
        if (status == 202) {
            for (int retry = 0; retry < 100; retry++) {
                if ("processed".equals(db.queryForObject("select processing_status from github_deliveries where delivery_id = ?", String.class, delivery))) return status;
                Thread.sleep(30);
            }
            fail("Delivery was not processed: " + delivery);
        }
        return status;
    }
}
