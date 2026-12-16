package com.project.devsphere.gantt;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.concurrent.CompletableFuture;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("gantt")
class GitHubInstallation {
    record Repository(long id, String name) {}
    record InstallationInfo(String status, Long id, Map<String, String> permissions) {}
    record Workflow(long id, String name) {}
    record Grant(long installation, String repository) {}
    record Verified(long installation, Repository repository, Workflow workflow) {}
    record Backfill(List<JsonNode> pulls, List<JsonNode> runs, List<JsonNode> reviews, List<JsonNode> commits, boolean limited) {
        Backfill(List<JsonNode> pulls, List<JsonNode> runs, boolean limited) { this(pulls, runs, List.of(), List.of(), limited); }
    }
    record Artifact(long id, String name, boolean expired, long size) {}
    record Job(long id, String name, String status, String conclusion, String startedAt, String completedAt) {}
    record RunDetails(List<Job> jobs, List<Artifact> artifacts) {}
    enum ReviewPermission { ALLOWED, INSUFFICIENT, UNAVAILABLE }

    private final RestClient github;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    private final ObjectMapper json;
    private final String appId;
    private final String keyPath;
    private final String grants;
    private final String appSlug;
    private final String automationBase;

    GitHubInstallation(ObjectMapper json, @Value("${devsphere.github.app-id:}") String appId,
                        @Value("${devsphere.github.private-key-path:}") String keyPath,
                        @Value("${devsphere.github.repository-grants:}") String grants,
                        @Value("${devsphere.github.app-slug:}") String appSlug,
                        @Value("${devsphere.github.automation-base:}") String automationBase) {
        this.json = json;
        this.appId = appId;
        this.keyPath = keyPath;
        this.grants = grants;
        this.appSlug = appSlug;
        this.automationBase = automationBase;
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(8));
        github = RestClient.builder().baseUrl("https://api.github.com").requestFactory(factory)
                .defaultHeader("Accept", "application/vnd.github+json").build();
    }

    boolean configured(String project) {
        return !appId.isBlank() && !keyPath.isBlank() && !grantsFor(project).isEmpty();
    }

    String installationUrl() {
        return appSlug.matches("[A-Za-z0-9-]{1,80}") ? "https://github.com/apps/" + appSlug + "/installations/new" : "";
    }

    List<JsonNode> reviewFiles(String project, ProjectGitHubStore.Repository connected, ProjectGitHubStore.Activity activity) {
        Grant grant = matchingGrant(project, connected);
        String token = token(grant.installation());
        String base = "/repos/" + grant.repository();
        if ("commit".equals(activity.kind())) {
            var commit = get(token, base + "/commits/" + activity.sha());
            if (!activity.sha().equals(commit.path("sha").asText())) throw failure(HttpStatus.CONFLICT, "Commit SHA changed.");
            var files = new ArrayList<JsonNode>();
            commit.path("files").forEach(files::add);
            return files;
        }
        String pull = base + "/pulls/" + activity.number();
        var before = get(token, pull);
        if (!activity.sha().equals(before.path("head").path("sha").asText())) {
            throw failure(HttpStatus.CONFLICT, "GitHub has a newer pull request head. Run Sync now.");
        }
        var files = firstPages(token, pull + "/files?", null, 1);
        var after = get(token, pull);
        if (!activity.sha().equals(after.path("head").path("sha").asText())
                || !before.path("base").path("sha").asText().equals(after.path("base").path("sha").asText())) {
            throw failure(HttpStatus.CONFLICT, "The pull request changed while its diff was loading.");
        }
        return files;
    }

    List<Repository> repositories(String project) {
        requireConfigured(project);
        return grantsFor(project).stream().map(grant -> repository(grant, token(grant.installation()))).toList();
    }

    List<Workflow> workflows(String project, String name) {
        Grant grant = grant(project, name);
        String token = token(grant.installation());
        repository(grant, token);
        var workflows = new ArrayList<Workflow>();
        for (int page = 1; ; page++) {
            var data = get(token, "/repos/" + grant.repository() + "/actions/workflows?per_page=100&page=" + page).path("workflows");
            for (var item : data) {
                if ("active".equals(item.path("state").asText())) workflows.add(workflow(item));
            }
            if (data.size() < 100 || page == 10) return List.copyOf(workflows);
        }
    }

    Verified verify(String project, String name, long workflowId) {
        Grant grant = grant(project, name);
        if (workflowId < 1) throw failure(HttpStatus.BAD_REQUEST, "Choose an active GitHub Actions workflow.");
        String token = token(grant.installation());
        Repository repository = repository(grant, token);
        JsonNode data = get(token, "/repos/" + grant.repository() + "/actions/workflows/" + workflowId);
        if (!"active".equals(data.path("state").asText()) || data.path("id").asLong() != workflowId) {
            throw failure(HttpStatus.BAD_REQUEST, "Choose an active GitHub Actions workflow.");
        }
        return new Verified(grant.installation(), repository, workflow(data));
    }

    Map<Long, ReviewPermission> reviewerPermissions(String project, ProjectGitHubStore.Repository connected, Map<Long, String> reviewers) {
        if (reviewers.isEmpty()) return Map.of();
        var result = new LinkedHashMap<Long, ReviewPermission>();
        reviewers.keySet().forEach(id -> result.put(id, ReviewPermission.UNAVAILABLE));
        try {
            Grant grant = matchingGrant(project, connected);
            String token = token(grant.installation());
            var requests = new LinkedHashMap<Long, CompletableFuture<ReviewPermission>>();
            reviewers.entrySet().stream().limit(20).forEach(entry -> {
                String login = entry.getValue();
                if (!login.matches("[A-Za-z0-9-]{1,80}")) return;
                URI endpoint = URI.create("https://api.github.com/repos/" + grant.repository() + "/collaborators/" + login + "/permission");
                var request = HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(5))
                        .header("Authorization", "Bearer " + token).header("Accept", "application/vnd.github+json").GET().build();
                requests.put(entry.getKey(), http.sendAsync(request, HttpResponse.BodyHandlers.ofString())
                        .thenApply(response -> permission(response, entry.getKey()))
                        .exceptionally(failure -> ReviewPermission.UNAVAILABLE));
            });
            requests.forEach((id, request) -> result.put(id, request.join()));
        } catch (ResponseStatusException ignored) {
            // An inaccessible installation leaves reviewer permission unverified.
        }
        return result;
    }

    void publishGate(String project, ProjectGitHubStore.Repository connected, long number, GitHubQualityGate.Result result) {
        Grant grant = matchingGrant(project, connected);
        String token = token(grant.installation());
        String base = "/repos/" + grant.repository();
        var pr = get(token, base + "/pulls/" + number);
        requireTarget(pr);
        if (!result.sha().equals(pr.path("head").path("sha").asText())) {
            throw failure(HttpStatus.CONFLICT, "GitHub has a newer pull request head. Run Sync now.");
        }
        String externalId = "devsphere:pr:" + number + ":" + result.sha();
        String name = GitHubQualityGate.CHECK_NAME;
        long existing = firstPages(token, base + "/commits/" + result.sha() + "/check-runs?app_id="
                + appId + "&filter=all", "check_runs", 2).stream()
                .filter(node -> externalId.equals(node.path("external_id").asText()))
                .mapToLong(node -> node.path("id").asLong()).filter(id -> id > 0).findFirst().orElse(0);
        var payload = new LinkedHashMap<String, Object>();
        payload.put("name", name);
        payload.put("external_id", externalId);
        String summary = result.conditions().stream().map(condition -> condition.name() + " · " + condition.status())
                .collect(java.util.stream.Collectors.joining("\n"));
        payload.put("output", Map.of("title", name, "summary", summary));
        if (result.status().equals("pending")) {
            // A completed check can be updated, but it cannot be moved back to an in-progress state.
            payload.put("status", "completed");
            payload.put("conclusion", "action_required");
        } else {
            payload.put("status", "completed");
            payload.put("conclusion", "passed".equals(result.status()) ? "success" : "failure");
        }
        try {
            if (existing == 0) {
                payload.put("head_sha", result.sha());
                github.post().uri(base + "/check-runs").headers(headers -> headers.setBearerAuth(token))
                        .body(payload).retrieve().toBodilessEntity();
            } else {
                github.patch().uri(base + "/check-runs/" + existing).headers(headers -> headers.setBearerAuth(token))
                        .body(payload).retrieve().toBodilessEntity();
            }
        } catch (RestClientException exception) {
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub could not publish the Quality Gate check. Verify Checks write access.");
        }
    }

    private ReviewPermission permission(HttpResponse<String> response, long reviewerId) {
        if (response.statusCode() != 200) return ReviewPermission.UNAVAILABLE;
        JsonNode result = json.readTree(response.body());
        if (result.path("user").path("id").asLong() != reviewerId) return ReviewPermission.UNAVAILABLE;
        return switch (result.path("permission").asText()) {
            case "admin", "maintain", "write" -> ReviewPermission.ALLOWED;
            case "triage", "read", "none" -> ReviewPermission.INSUFFICIENT;
            default -> ReviewPermission.UNAVAILABLE;
        };
    }

    Backfill backfill(String project, ProjectGitHubStore.Repository connected) {
        return backfill(project, connected, null);
    }

    Backfill backfill(String project, ProjectGitHubStore.Repository connected, OffsetDateTime cursor) {
        Grant grant = matchingGrant(project, connected);
        String token = token(grant.installation());
        if (repository(grant, token).id() != connected.id()) throw failure(HttpStatus.CONFLICT, "The repository identifier changed.");
        String base = "/repos/" + grant.repository();
        var recent = firstPages(token, base + "/pulls?state=all&sort=updated&direction=desc", null, 3);
        var pulls = cursor == null ? recent : recent.stream().filter(pull ->
                pull.path("updated_at").asText().compareTo(cursor.minusMinutes(10).toInstant().toString()) >= 0).toList();
        var runs = firstPages(token, base + "/actions/runs?exclude_pull_requests=true", "workflow_runs", 3);
        var reviews = new ArrayList<JsonNode>();
        for (var pull : recent.stream().limit(10).toList()) {
            long number = pull.path("number").asLong();
            if (number < 1) continue;
            for (var review : firstPages(token, base + "/pulls/" + number + "/reviews?", null, 1)) {
                var event = json.createObjectNode();
                event.put("action", "submitted");
                event.set("pull_request", pull);
                event.set("review", review);
                reviews.add(event);
            }
        }
        var commits = firstPages(token, base + "/commits?", null, 1);
        return new Backfill(pulls, runs, List.copyOf(reviews), commits, recent.size() == 300 || pulls.size() > 10 || runs.size() == 300 || commits.size() == 100);
    }

    InstallationInfo installationInfo(String project, ProjectGitHubStore.Repository connected) {
        if (connected == null) return new InstallationInfo(configured(project) ? "ready" : "setup_required", null, Map.of());
        try {
            Grant grant = matchingGrant(project, connected);
            if (repository(grant, token(grant.installation())).id() != connected.id()) {
                return new InstallationInfo("access_unavailable", connected.installation(), Map.of());
            }
            var snapshot = get(appJwt(), "/app/installations/" + grant.installation());
            var permissions = new LinkedHashMap<String, String>();
            for (String key : List.of("metadata", "contents", "pull_requests", "actions", "checks", "statuses")) {
                permissions.put(key, snapshot.path("permissions").path(key).asText("none"));
            }
            return new InstallationInfo(snapshot.path("suspended_at").isTextual() ? "suspended" : "active", grant.installation(), Map.copyOf(permissions));
        } catch (Exception failure) {
            return new InstallationInfo("access_unavailable", connected.installation(), Map.of());
        }
    }

    boolean pullTargets(String project, ProjectGitHubStore.Repository connected, long number, String target) {
        if (target.isBlank()) return true;
        Grant grant = matchingGrant(project, connected);
        return target.equals(get(token(grant.installation()), "/repos/" + grant.repository() + "/pulls/" + number)
                .path("base").path("ref").asText());
    }

    List<String> requestedReviewers(String project, ProjectGitHubStore.Repository connected, long number) {
        Grant grant = matchingGrant(project, connected);
        var response = get(token(grant.installation()), "/repos/" + grant.repository() + "/pulls/" + number + "/requested_reviewers");
        var names = new ArrayList<String>();
        response.path("users").forEach(user -> names.add(user.path("login").asText()));
        return List.copyOf(names);
    }

    void requestReviewer(String project, ProjectGitHubStore.Repository connected, long number, GitHubReviews.Candidate reviewer) {
        if (reviewerPermissions(project, connected, Map.of(reviewer.id(), reviewer.login())).get(reviewer.id()) != ReviewPermission.ALLOWED) {
            throw failure(HttpStatus.FORBIDDEN, "The reviewer must have write access to this repository.");
        }
        Grant grant = matchingGrant(project, connected);
        String token = token(grant.installation());
        String path = "/repos/" + grant.repository() + "/pulls/" + number;
        var current = get(token, path);
        requireTarget(current);
        if (!"open".equals(current.path("state").asText()) || reviewer.id() == current.path("user").path("id").asLong()) {
            throw failure(HttpStatus.CONFLICT, "Choose an open pull request and a reviewer other than its author.");
        }
        try {
            github.post().uri(path + "/requested_reviewers").headers(headers -> headers.setBearerAuth(token))
                    .body(Map.of("reviewers", List.of(reviewer.login()))).retrieve().toBodilessEntity();
        } catch (RestClientException failure) {
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub could not request the review. Check Pull requests write access.");
        }
    }

    private void requireTarget(JsonNode pull) {
        if (!automationBase.isBlank() && !automationBase.equals(pull.path("base").path("ref").asText())) {
            throw failure(HttpStatus.FORBIDDEN, "This pull request targets a branch outside this installation's configured scope.");
        }
    }

    void publishAiReview(String project, ProjectGitHubStore.Repository connected, long number, GitHubAiReview.Result result) {
        Grant grant = matchingGrant(project, connected);
        String token = token(grant.installation());
        String base = "/repos/" + grant.repository();
        var pull = get(token, base + "/pulls/" + number);
        requireTarget(pull);
        if (!"open".equals(pull.path("state").asText()) || !result.sha().equals(pull.path("head").path("sha").asText())) return;
        String externalId = "devsphere:ai:" + number + ":" + result.sha() + ":" + result.contextHash();
        boolean published = firstPages(token, base + "/commits/" + result.sha() + "/check-runs?app_id="
                + appId + "&filter=all", "check_runs", 2).stream().anyMatch(check -> externalId.equals(check.path("external_id").asText()));
        if (published) return;
        var annotations = result.findings().stream().map(finding -> Map.of(
                "path", finding.file(), "start_line", finding.line(), "end_line", finding.line(),
                "annotation_level", "suggestion".equals(finding.severity()) ? "notice" : "warning",
                "title", "DevSphere AI Review", "message", finding.message())).toList();
        try {
            github.post().uri(base + "/check-runs").headers(headers -> headers.setBearerAuth(token))
                    .body(Map.of("name", "DevSphere AI Review", "head_sha", result.sha(), "external_id", externalId,
                            "status", "completed", "conclusion", "neutral", "output", Map.of(
                            "title", "AI findings for this review context", "summary", "Human review verifies these findings."
                                    + (result.limited() ? " The reviewed source diff was limited." : ""), "annotations", annotations)))
                    .retrieve().toBodilessEntity();
        } catch (RestClientException failure) {
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub could not publish AI findings. Verify Checks write access.");
        }
    }

    RunDetails runDetails(String project, ProjectGitHubStore.Repository connected, long runId, int attempt) {
        Grant grant = matchingGrant(project, connected);
        String token = token(grant.installation());
        String base = "/repos/" + grant.repository() + "/actions/runs/" + runId;
        var jobs = firstPages(token, base + "/attempts/" + attempt + "/jobs?", "jobs", 3).stream()
                .map(job -> new Job(job.path("id").asLong(), job.path("name").asText(), job.path("status").asText(),
                        job.path("conclusion").asText(null), job.path("started_at").asText(null), job.path("completed_at").asText(null))).toList();
        var artifacts = firstPages(token, base + "/artifacts?", "artifacts", 2).stream()
                .map(node -> new Artifact(node.path("id").asLong(), node.path("name").asText(),
                        node.path("expired").asBoolean(), node.path("size_in_bytes").asLong())).toList();
        return new RunDetails(jobs, artifacts);
    }

    GitHubArtifactSummary.Summary artifactSummary(String project, ProjectGitHubStore.Repository connected, long runId, long artifactId) {
        Grant grant = matchingGrant(project, connected);
        String token = token(grant.installation());
        String base = "/repos/" + grant.repository() + "/actions";
        var artifact = get(token, base + "/artifacts/" + artifactId);
        if (artifact.path("workflow_run").path("id").asLong() != runId || artifact.path("expired").asBoolean()) {
            throw failure(HttpStatus.NOT_FOUND, "This report artifact is unavailable for the selected run.");
        }
        if (artifact.path("size_in_bytes").asLong() > GitHubArtifactSummary.MAX_ZIP) {
            throw failure(HttpStatus.UNPROCESSABLE_CONTENT, "This artifact is too large to summarize in DevSphere.");
        }
        try {
            URI endpoint = URI.create("https://api.github.com" + base + "/artifacts/" + artifactId + "/zip");
            var redirect = http.send(HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(5))
                    .header("Authorization", "Bearer " + token).GET().build(), HttpResponse.BodyHandlers.discarding());
            if (redirect.statusCode() != 302) throw failure(HttpStatus.BAD_GATEWAY, "GitHub could not prepare the artifact download.");
            URI download = URI.create(redirect.headers().firstValue("Location").orElseThrow());
            String host = download.getHost() == null ? "" : download.getHost().toLowerCase(Locale.ROOT);
            if (!"https".equals(download.getScheme()) || (download.getPort() != -1 && download.getPort() != 443)
                    || download.getUserInfo() != null || !(host.endsWith(".blob.core.windows.net")
                    || host.endsWith(".actions.githubusercontent.com") || host.endsWith(".githubusercontent.com"))) {
                throw failure(HttpStatus.BAD_GATEWAY, "GitHub returned an unsupported artifact download address.");
            }
            var response = http.send(HttpRequest.newBuilder(download).timeout(Duration.ofSeconds(5)).GET().build(),
                    HttpResponse.BodyHandlers.ofInputStream());
            try (var body = response.body()) {
                if (response.statusCode() != 200) throw failure(HttpStatus.BAD_GATEWAY, "GitHub could not download this artifact.");
                return GitHubArtifactSummary.read(body.readNBytes(GitHubArtifactSummary.MAX_ZIP + 1));
            }
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub artifact download was interrupted.");
        } catch (java.io.IOException | IllegalArgumentException failure) {
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub could not read this artifact.");
        }
    }

    boolean isAttemptArtifact(String project, ProjectGitHubStore.Repository repository, ProjectGitHubStore.Activity run, long artifactId) {
        Grant grant = matchingGrant(project, repository);
        var artifact = get(token(grant.installation()), "/repos/" + grant.repository() + "/actions/artifacts/" + artifactId);
        String name = artifact.path("name").asText();
        var workflow = artifact.path("workflow_run");
        return workflow.path("id").asLong() == run.number() && run.sha().equals(workflow.path("head_sha").asText())
                && attemptArtifactName(name, run.attempt());
    }

    static boolean attemptArtifactName(String name, int attempt) {
        return List.of("tests", "lint", "security").stream().anyMatch(kind -> name.equals("devsphere-" + kind + "-" + attempt));
    }

    private List<JsonNode> firstPages(String token, String path, String field, int maxPages) {
        var results = new ArrayList<JsonNode>();
        for (int page = 1; page <= maxPages; page++) {
            JsonNode data = get(token, path + (path.endsWith("?") ? "" : "&") + "per_page=100&page=" + page);
            var entries = field == null ? data : data.path(field);
            if (!entries.isArray()) throw failure(HttpStatus.BAD_GATEWAY, "GitHub returned an unreadable activity list.");
            for (var entry : entries) results.add(entry);
            if (entries.size() < 100) break;
        }
        return results;
    }

    private Grant matchingGrant(String project, ProjectGitHubStore.Repository connected) {
        Grant grant = grant(project, connected.name());
        if (grant.installation() != connected.installation()) throw failure(HttpStatus.FORBIDDEN, "This GitHub App installation is no longer authorized.");
        return grant;
    }

    private List<Grant> grantsFor(String project) {
        var result = new ArrayList<Grant>();
        for (String entry : grants.split(",")) {
            String[] parts = entry.strip().split("[=:]", 3);
            if (parts.length == 3 && project.equals(parts[0]) && parts[1].matches("[1-9][0-9]{0,17}")
                    && parts[2].matches("[A-Za-z0-9-]+/[A-Za-z0-9_.-]+") && !parts[2].endsWith("/..") && !parts[2].endsWith("/.")) {
                result.add(new Grant(Long.parseLong(parts[1]), parts[2]));
            }
        }
        return result;
    }

    private Grant grant(String project, String name) {
        requireConfigured(project);
        return grantsFor(project).stream().filter(value -> value.repository().equalsIgnoreCase(name)).findFirst()
                .orElseThrow(() -> failure(HttpStatus.FORBIDDEN, "This repository is not authorized for the project."));
    }

    private void requireConfigured(String project) {
        if (!configured(project)) throw failure(HttpStatus.CONFLICT, "A GitHub App installation has not been configured for this project.");
    }

    private Repository repository(Grant grant, String token) {
        JsonNode data = get(token, "/repos/" + grant.repository());
        String name = data.path("full_name").asText();
        long id = data.path("id").asLong();
        if (id <= 0 || !name.toLowerCase(Locale.ROOT).equals(grant.repository().toLowerCase(Locale.ROOT))) {
            throw failure(HttpStatus.CONFLICT, "The authorized repository could not be verified.");
        }
        return new Repository(id, name);
    }

    private Workflow workflow(JsonNode data) {
        return new Workflow(data.path("id").asLong(), data.path("name").asText());
    }

    private JsonNode get(String token, String path) {
        try {
            return github.get().uri(path).headers(headers -> headers.setBearerAuth(token)).retrieve().body(JsonNode.class);
        } catch (RestClientResponseException exception) {
            int status = exception.getStatusCode().value();
            var headers = exception.getResponseHeaders();
            if (status == 429 || (status == 403 && headers != null && ("0".equals(headers.getFirst("X-RateLimit-Remaining"))
                    || headers.getFirst("Retry-After") != null))) {
                throw failure(HttpStatus.TOO_MANY_REQUESTS, "GitHub rate limit reached. Try again after the rate limit resets.");
            }
            if (status == 401 || status == 403 || status == 404) {
                throw failure(HttpStatus.BAD_GATEWAY, "GitHub denied access or the repository data is unavailable. Check the installation and permissions.");
            }
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub is temporarily unavailable.");
        } catch (RestClientException exception) {
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub could not verify the repository or workflow. Check the App installation and permissions.");
        }
    }

    private String token(long installation) {
        try {
            String jwt = appJwt();
            JsonNode response = github.post().uri("/app/installations/{id}/access_tokens", installation)
                    .headers(headers -> headers.setBearerAuth(jwt)).retrieve().body(JsonNode.class);
            if (response != null && !response.path("token").asText().isBlank()) return response.path("token").asText();
        } catch (Exception exception) {
            throw failure(HttpStatus.BAD_GATEWAY, "GitHub App authentication failed. Check the server configuration and installation.");
        }
        throw failure(HttpStatus.BAD_GATEWAY, "GitHub did not return an installation token.");
    }

    private String appJwt() throws Exception {
        Instant now = Instant.now();
        var encoding = Base64.getUrlEncoder().withoutPadding();
        String header = encoding.encodeToString("{\"alg\":\"RS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));
        String claims = encoding.encodeToString(json.writeValueAsBytes(Map.of("iss", appId,
                "iat", now.minusSeconds(60).getEpochSecond(), "exp", now.plusSeconds(480).getEpochSecond())));
        String message = header + "." + claims;
        String pem = Files.readString(Path.of(keyPath));
        byte[] key = Base64.getDecoder().decode(pem.replaceAll("-----[^-]+-----|\\s", ""));
        if (pem.contains("BEGIN RSA PRIVATE KEY")) key = wrapRsaPrivateKey(key);
        var signature = Signature.getInstance("SHA256withRSA");
        signature.initSign(KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(key)));
        signature.update(message.getBytes(StandardCharsets.US_ASCII));
        return message + "." + encoding.encodeToString(signature.sign());
    }

    private static byte[] wrapRsaPrivateKey(byte[] key) {
        var content = new ByteArrayOutputStream();
        content.writeBytes(java.util.HexFormat.of().parseHex("020100300d06092a864886f70d0101010500"));
        content.writeBytes(der(4, key));
        return der(48, content.toByteArray());
    }

    private static byte[] der(int tag, byte[] value) {
        var result = new ByteArrayOutputStream();
        result.write(tag);
        if (value.length < 128) result.write(value.length);
        else {
            int bytes = (Integer.SIZE - Integer.numberOfLeadingZeros(value.length) + 7) / 8;
            result.write(128 | bytes);
            for (int index = bytes - 1; index >= 0; index--) result.write(value.length >> (index * 8));
        }
        result.writeBytes(value);
        return result.toByteArray();
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
