package com.project.devsphere.gantt;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("gantt")
class ProjectGitHubStore {
    private static final Pattern TASK_KEY = Pattern.compile("(?i)(?<![a-z0-9])[a-z][a-z0-9]{0,28}-[0-9]{1,10}(?![a-z0-9])");
    private static final Pattern SHA = Pattern.compile("[0-9a-f]{40}");
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final GitHubReviews reviews;
    private final byte[] webhookSecret;

    record Repository(long id, long installation, String name, long workflowId, String workflowName) {}
    record Task(String id, String key, String title) {}
    record Activity(String id, String kind, String title, String branch, String sha, String status, String conclusion,
                    long number, long workflowId, long checkSuiteId, long runNumber, int attempt, String event,
                    String updatedAt, List<String> taskKeys) {}
    record Item(Activity activity, Task task, String linkType, String linkIssue) {
        Item(Activity activity, Task task, String linkType) { this(activity, task, linkType, null); }
    }
    record Sync(String id, String status, String startedAt, String finishedAt, int pullRequests, int workflowRuns, boolean limited, String error) {}
    record Health(String lastWebhookAt, boolean webhookConfigured, Sync sync) {}
    record Page(int current, int pages, int total, Map<String, Long> counts) {}
    record Overview(boolean configured, Repository repository, List<Item> items, List<Task> tasks, Health health, Page page) {}
    record Details(Repository repository, Item item, List<Item> currentRuns, List<Item> olderRuns, List<Item> jobs) {}
    record Readiness(String issue, String repository, Item pullRequest, Item workflow) {}
    record Operation(String id, String kind, String status, String at, String error) {}

    List<String> connectedProjects() {
        return db.queryForList("select project_id from github_project_repositories order by project_id", String.class);
    }

    List<Operation> operations(String project) {
        return db.query("""
                select event_id, event_kind, status, event_at, error from (
                    select delivery_id as event_id, coalesce(event_kind, 'webhook') as event_kind,
                           processing_status as status, received_at as event_at, last_error as error
                    from github_deliveries where project_id = ?
                    union all
                    select job_id, 'sync', status, finished_at, error from github_sync_history where project_id = ?
                ) events order by event_at desc limit 20
                """, (row, index) -> new Operation(row.getString(1), row.getString(2), row.getString(3),
                iso(row.getObject(4, OffsetDateTime.class)), row.getString(5)), project, project);
    }

    ProjectGitHubStore(JdbcTemplate db, ObjectMapper json, GitHubReviews reviews, @Value("${devsphere.github.webhook-secret:}") String webhookSecret) {
        this.db = db;
        this.json = json;
        this.reviews = reviews;
        this.webhookSecret = webhookSecret.getBytes(StandardCharsets.UTF_8);
    }

    Repository repository(String project) {
        return db.query("""
                select repository_id, installation_id, full_name, workflow_id, workflow_name from github_project_repositories where project_id = ?
                """, (row, index) -> new Repository(row.getLong(1), row.getLong(2), row.getString(3), row.getLong(4), row.getString(5)), project)
                .stream().findFirst().orElse(null);
    }

    @Transactional
    void connect(String project, GitHubInstallation.Verified verified) {
        lockProject(project);
        Repository previous = repository(project);
        if (previous != null && (previous.id() != verified.repository().id() || previous.installation() != verified.installation())) {
            throw failure(HttpStatus.CONFLICT, "This project already has a connected repository.");
        }
        if (previous != null) {
            db.update("update github_project_repositories set workflow_id = ?, workflow_name = ?, full_name = ? where project_id = ?",
                    verified.workflow().id(), clean(verified.workflow().name(), 255), verified.repository().name(), project);
            return;
        }
        try {
            db.update("insert into github_project_repositories values (?, ?, ?, ?, ?, ?)", project, verified.installation(),
                    verified.repository().id(), verified.repository().name(), verified.workflow().id(), clean(verified.workflow().name(), 255));
        } catch (org.springframework.dao.DuplicateKeyException exception) {
            throw failure(HttpStatus.CONFLICT, "This repository is already linked to a DevSphere project.");
        }
    }

    @Transactional(readOnly = true)
    Overview overview(String project, boolean configured, boolean manager, String taskId) {
        return overview(project, configured, manager, taskId, null, null, null, 1);
    }

    @Transactional(readOnly = true)
    Overview overview(String project, boolean configured, boolean manager, String taskId,
                      String tab, String search, String status, int requestedPage) {
        var repository = repository(project);
        if (repository == null) return new Overview(configured, null, List.of(), List.of(), null, null);
        var tasks = tasks(project);
        var items = resolvedItems(project, tasks);
        if (taskId != null) {
            var pullRequests = items.stream().filter(item -> matchesTask(item, taskId) && item.activity().kind().equals("pr")).toList();
            items = items.stream().filter(item -> matchesTask(item, taskId) || (isCi(item) && pullRequests.stream()
                    .anyMatch(pr -> sameSha(item, pr)))).limit(100).toList();
            return new Overview(configured, repository, items, List.of(), null, null);
        }
        Map<String, Long> counts = new LinkedHashMap<>();
        for (String group : List.of("activity", "pulls", "ci", "unlinked")) {
            counts.put(group, items.stream().filter(item -> inTab(group, item)).count());
        }
        String query = search == null ? "" : clean(search.strip().toLowerCase(Locale.ROOT), 120);
        var matches = items.stream().filter(item -> inTab(tab, item) && matchesSearch(query, item)
                && (status == null || status.isBlank() || status.equals(displayStatus(item.activity())))).toList();
        int pageSize = 20;
        int pages = Math.max(1, (matches.size() + pageSize - 1) / pageSize);
        int page = Math.clamp(requestedPage, 1, pages);
        var slice = matches.subList((page - 1) * pageSize, Math.min(page * pageSize, matches.size()));
        return new Overview(configured, repository, slice, manager ? tasks : List.of(), health(project),
                new Page(page, pages, matches.size(), counts));
    }

    private List<Item> resolvedItems(String project, List<Task> tasks) {
        var items = items(project, tasks);
        var tasksByHead = new LinkedHashMap<String, List<Task>>();
        for (Item item : items) {
            if (item.task() != null && item.activity().kind().equals("pr")) {
                tasksByHead.computeIfAbsent(item.activity().sha(), sha -> new ArrayList<>()).add(item.task());
            }
        }
        return items.stream().map(item -> {
            if (item.task() != null || !isCi(item)) return item;
            var candidates = tasksByHead.getOrDefault(item.activity().sha(), List.of()).stream().distinct().toList();
            return candidates.size() == 1 ? new Item(item.activity(), candidates.getFirst(), "automatic") : item;
        }).toList();
    }

    @Transactional(readOnly = true)
    Details details(String project, String activityId) {
        var repository = repository(project);
        if (repository == null) throw failure(HttpStatus.NOT_FOUND, "No connected repository.");
        var items = resolvedItems(project, tasks(project));
        if (activityId.matches("workflow:[0-9]+:attempt:[0-9]+")) {
            String[] parts = activityId.split(":");
            try { return runAttempt(project, Long.parseLong(parts[1]), Integer.parseInt(parts[3])); }
            catch (NumberFormatException invalid) { throw failure(HttpStatus.NOT_FOUND, "The workflow attempt was not found."); }
        }
        var selected = items.stream().filter(item -> item.activity().id().equals(activityId)).findFirst()
                .orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "GitHub activity was not found."));
        var activity = selected.activity();
        if (activity.kind().equals("pr")) {
            var heads = db.queryForList("select head_sha from github_pr_heads where project_id = ? and pull_number = ?", String.class,
                    project, activity.number());
            var snapshots = new ArrayList<>(items.stream().filter(item -> item.activity().kind().equals("workflow")).toList());
            var latestAttempts = snapshots.stream().collect(java.util.stream.Collectors.toMap(
                    item -> item.activity().number(), item -> item.activity().attempt()));
            db.query("""
                    select activity from github_workflow_attempts where project_id = ? order by run_id desc, attempt desc
                    """, row -> {
                var run = json.readValue(row.getString(1), Activity.class);
                if (run.attempt() < latestAttempts.getOrDefault(run.number(), 0)) {
                    snapshots.add(new Item(run, selected.activity().sha().equals(run.sha()) ? selected.task() : null, null));
                }
            }, project);
            var runs = snapshots.stream().sorted(Comparator.comparingLong((Item item) -> item.activity().number()).reversed()
                    .thenComparing(Comparator.comparingInt((Item item) -> item.activity().attempt()).reversed())).toList();
            return new Details(repository, selected,
                    runs.stream().filter(item -> sameSha(selected, item)).toList(),
                    runs.stream().filter(item -> !sameSha(selected, item) && heads.contains(item.activity().sha())).toList(), List.of());
        }
        var run = activity.kind().equals("job") ? items.stream().filter(item -> item.activity().kind().equals("workflow")
                && item.activity().number() == activity.number() && sameSha(selected, item)).findFirst().orElse(selected) : selected;
        var jobs = items.stream().filter(item -> sameSha(run, item) && ((item.activity().kind().equals("job")
                && item.activity().number() == run.activity().number() && item.activity().attempt() == run.activity().attempt())
                || (item.activity().kind().equals("check") && run.activity().checkSuiteId() > 0
                && item.activity().checkSuiteId() == run.activity().checkSuiteId()))).toList();
        return new Details(repository, run, List.of(), List.of(), jobs);
    }

    Details runAttempt(String project, long id, int attempt) {
        var latest = details(project, "workflow:" + id);
        if (latest.item().activity().attempt() == attempt) return latest;
        var archive = db.query("select activity from github_workflow_attempts where project_id = ? and run_id = ? and attempt = ?",
                (row, index) -> json.readValue(row.getString(1), Activity.class), project, id, attempt)
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "The workflow attempt was not found."));
        var jobs = items(project, List.of()).stream().filter(item -> item.activity().kind().equals("job")
                && item.activity().number() == id && item.activity().attempt() == attempt && archive.sha().equals(item.activity().sha())).toList();
        return new Details(latest.repository(), new Item(archive, latest.item().task(), latest.item().linkType()), List.of(), List.of(), jobs);
    }

    private boolean inTab(String tab, Item item) {
        return switch (tab == null ? "all" : tab) {
            case "activity" -> !isCi(item);
            case "pulls" -> item.activity().kind().equals("pr");
            case "ci" -> isCi(item);
            case "unlinked" -> !isCi(item) && item.task() == null;
            default -> true;
        };
    }

    private boolean matchesSearch(String query, Item item) {
        if (query.isBlank()) return true;
        var activity = item.activity();
        if (query.matches("#?[0-9]+")) return Long.toString(activity.number()).equals(query.replace("#", ""));
        String taskText = item.task() == null ? "" : item.task().key() + " " + item.task().title();
        return (activity.title() + " " + activity.branch() + " " + activity.sha() + " " + taskText + " "
                + String.join(" ", activity.taskKeys())).toLowerCase(Locale.ROOT).contains(query);
    }

    private String displayStatus(Activity activity) {
        return activity.conclusion().isBlank() ? activity.status() : activity.conclusion();
    }

    Health health(String project) {
        var last = db.queryForObject("select max(received_at) from github_deliveries where project_id = ?", OffsetDateTime.class, project);
        return new Health(iso(last), webhookSecret.length != 0, sync(project));
    }

    GitHubArtifactSummary.Summary evidence(String project, Activity run, long artifactId) {
        return db.query("""
                select summary from github_ci_evidence where project_id = ? and run_id = ? and attempt = ?
                and sha = ? and artifact_id = ?
                """, (row, index) -> json.readValue(row.getString(1), GitHubArtifactSummary.Summary.class),
                project, run.number(), run.attempt(), run.sha(), artifactId).stream().findFirst().orElse(null);
    }

    List<GitHubArtifactSummary.Summary> evidence(String project, Activity run) {
        return db.query("""
                select summary from github_ci_evidence where project_id = ? and run_id = ? and attempt = ? and sha = ?
                """, (row, index) -> json.readValue(row.getString(1), GitHubArtifactSummary.Summary.class),
                project, run.number(), run.attempt(), run.sha());
    }

    @Transactional
    void saveEvidence(String project, Activity run, long artifactId, GitHubArtifactSummary.Summary summary) {
        lockProject(project);
        if (evidence(project, run, artifactId) != null) return;
        db.update("""
                insert into github_ci_evidence (project_id, run_id, attempt, sha, artifact_id, summary)
                values (?, ?, ?, ?, ?, ?)
                """, project, run.number(), run.attempt(), run.sha(), artifactId, json.writeValueAsString(summary));
    }

    private Sync sync(String project) {
        return db.query("""
                select job_id, status, started_at, finished_at, pull_requests, workflow_runs, limited, error
                from github_sync_state where project_id = ?
                """, (row, index) -> {
            var started = row.getObject(3, OffsetDateTime.class);
            var status = row.getString(2);
            var error = row.getString(8);
            if (status.equals("running") && started.toInstant().isBefore(Instant.now().minusSeconds(600))) {
                status = "failed";
                error = "The sync was interrupted. Run Sync now again.";
            }
            return new Sync(row.getString(1), status, iso(started), iso(row.getObject(4, OffsetDateTime.class)),
                    row.getInt(5), row.getInt(6), row.getBoolean(7), error);
        }, project).stream().findFirst().orElse(null);
    }

    @Transactional
    String startSync(String project) {
        lockProject(project);
        if (repository(project) == null) throw failure(HttpStatus.CONFLICT, "Connect a repository first.");
        var previous = sync(project);
        if (previous != null && previous.status().equals("running")) return null;
        String id = UUID.randomUUID().toString();
        if (previous == null) db.update("insert into github_sync_state (project_id, job_id, status, started_at) values (?, ?, 'running', current_timestamp)", project, id);
        else db.update("""
                update github_sync_state set job_id = ?, status = 'running', started_at = current_timestamp,
                finished_at = null, error = null, pull_requests = 0, workflow_runs = 0, limited = false where project_id = ?
                """, id, project);
        return id;
    }

    @Transactional
    void applySync(String project, String id, GitHubInstallation.Backfill backfill) {
        lockProject(project);
        var active = sync(project);
        if (active == null || !active.id().equals(id) || !active.status().equals("running")) return;
        var pulls = backfill.pulls().stream().flatMap(data -> pullRequest(data).stream()).toList();
        if (pulls.size() < 300) {
            pulls.stream().map(Activity::updatedAt).map(OffsetDateTime::parse).max(Comparator.naturalOrder())
                    .ifPresent(date -> saveSyncCursor(project, date));
        }
        var runs = backfill.runs().stream().flatMap(data -> workflow(data).stream()).toList();
        backfill.pulls().forEach(pull -> reviews.rememberAuthor(project, pull));
        pulls.forEach(activity -> save(project, activity));
        runs.forEach(activity -> save(project, activity));
        backfill.reviews().forEach(review -> reviews.receive(project, review));
        for (var commit : backfill.commits()) {
            String sha = commit.path("sha").asText();
            if (!validSha(sha)) continue;
            if (Boolean.TRUE.equals(db.queryForObject("""
                    select count(*) > 0 from github_project_activity where project_id = ? and activity_id = ?
                    """, Boolean.class, project, "commit:" + sha))) continue;
            var info = commit.path("commit");
            String message = info.path("message").asText();
            String date = timestamp(info.path("committer").path("date"), info.path("author").path("date"));
            String title = message.lines().findFirst().orElse("Commit");
            save(project, activity("commit:" + sha, "commit", title, "", sha, "pushed", "",
                    0, 0, 0, 0, 1, "push", date, message));
        }
        db.update("""
                update github_sync_state set status = 'success', finished_at = current_timestamp, pull_requests = ?,
                workflow_runs = ?, limited = ? where project_id = ? and job_id = ?
                """, pulls.size(), runs.size(), backfill.limited(), project, id);
        recordSync(project, id);
    }

    @Transactional
    void failSync(String project, String id, String error) {
        if (db.update("""
                update github_sync_state set status = 'failed', error = ?, finished_at = current_timestamp
                where project_id = ? and job_id = ? and status = 'running'
                """, error, project, id) > 0) recordSync(project, id);
    }

    private void recordSync(String project, String id) {
        db.update("""
                insert into github_sync_history (project_id, job_id, status, started_at, finished_at, error)
                select project_id, job_id, status, started_at, finished_at, error
                from github_sync_state where project_id = ? and job_id = ?
                """, project, id);
    }

    private static String iso(OffsetDateTime date) { return date == null ? null : date.toInstant().toString(); }

    @Transactional(readOnly = true)
    Readiness readiness(String project, String taskId, long number) {
        var repository = repository(project);
        if (repository == null) return new Readiness("Connect a GitHub repository first.", null, null, null);
        var items = items(project, tasks(project));
        Item pr = items.stream().filter(item -> item.activity().kind().equals("pr") && item.activity().number() == number
                && matchesTask(item, taskId)).findFirst().orElse(null);
        if (pr == null) return new Readiness("Link a pull request to this task in GitHub & CI.", repository.name(), null, null);
        Item workflow = items.stream().filter(item -> item.activity().kind().equals("workflow") && sameSha(item, pr)
                && item.activity().workflowId() == repository.workflowId()
                && List.of("push", "pull_request").contains(item.activity().event()))
                .max(Comparator.comparingLong((Item item) -> item.activity().runNumber())
                        .thenComparingLong(item -> item.activity().number())).orElse(null);
        String issue = !"merged".equals(pr.activity().status()) ? "The linked pull request must be merged."
                : workflow == null ? "Waiting for the required workflow on the pull request's head commit."
                : !"completed".equals(workflow.activity().status()) ? "Wait for the required workflow to finish."
                : !"success".equals(workflow.activity().conclusion()) ? "The required workflow has not passed." : null;
        return new Readiness(issue, repository.name(), pr, workflow);
    }

    @Transactional
    void link(String project, String activity, String task, String assignedDeveloper) {
        lockProject(project);
        if (activity == null || task == null || tasks(project).stream().noneMatch(value -> value.id().equals(task))) {
            throw failure(HttpStatus.BAD_REQUEST, "Choose an active task from this project.");
        }
        if (assignedDeveloper != null) {
            if (assignedTasks(project, assignedDeveloper).stream().noneMatch(value -> value.id().equals(task))
                    || items(project, tasks(project)).stream().noneMatch(item -> item.activity().id().equals(activity) && item.task() == null)) {
                throw failure(HttpStatus.FORBIDDEN, "Developers can link unassigned activity to their own tasks.");
            }
        }
        if (db.update("""
                update github_project_activity set task_id = ? where project_id = ? and activity_id = ?
                and activity_kind in ('pr','branch','commit')
                """, task, project, activity) == 0) throw failure(HttpStatus.NOT_FOUND, "GitHub activity was not found.");
    }

    List<Task> assignedTasks(String project, String actor) {
        var ids = db.queryForList("select id from gantt_tasks where project_id = ? and lower(assignee) = lower(?) and closed = false",
                String.class, project, actor);
        return tasks(project).stream().filter(task -> ids.contains(task.id())).toList();
    }

    @Transactional
    boolean receive(String delivery, String event, String signature, byte[] body) {
        if (webhookSecret.length == 0) throw failure(HttpStatus.SERVICE_UNAVAILABLE, "GitHub webhooks are not configured.");
        if (!trusted(signature, body)) throw failure(HttpStatus.UNAUTHORIZED, "Invalid GitHub signature.");
        if (delivery == null || !delivery.matches("[A-Za-z0-9-]{1,80}")) throw failure(HttpStatus.BAD_REQUEST, "Invalid GitHub delivery ID.");
        if (event == null || !List.of("push", "pull_request", "pull_request_review", "workflow_run", "workflow_job", "check_run").contains(event)) return false;
        JsonNode payload;
        try {
            payload = json.readTree(body);
        } catch (RuntimeException exception) {
            throw failure(HttpStatus.BAD_REQUEST, "Invalid GitHub event body.");
        }
        if (payload == null || !payload.isObject()) throw failure(HttpStatus.BAD_REQUEST, "Invalid GitHub event body.");
        var projects = db.query("select project_id from github_project_repositories where repository_id = ? and installation_id = ?",
                (row, index) -> row.getString(1), payload.path("repository").path("id").asLong(), payload.path("installation").path("id").asLong());
        if (projects.isEmpty()) return false;
        String project = projects.getFirst();
        lockProject(project);
        if (Boolean.TRUE.equals(db.queryForObject("select count(*) > 0 from github_deliveries where delivery_id = ?", Boolean.class, delivery))) return false;
        db.update("""
                insert into github_deliveries (delivery_id, project_id, event_kind, event_payload, processing_status)
                values (?, ?, ?, ?, 'pending')
                """, delivery, project, event, json.writeValueAsString(payload));
        return true;
    }

    record Delivery(String id, String project, String event, JsonNode payload) {}

    List<String> pendingDeliveries() {
        return db.queryForList("""
                select delivery_id from github_deliveries
                where processing_status in ('pending', 'indexed', 'running') and next_attempt_at <= current_timestamp
                order by next_attempt_at, received_at limit 8
                """, String.class);
    }

    @Transactional
    Delivery claimDelivery(String id) {
        String project = db.queryForObject("select project_id from github_deliveries where delivery_id = ?", String.class, id);
        lockProject(project);
        return db.query("""
                select event_kind, event_payload, processing_status from github_deliveries
                where delivery_id = ? and processing_status in ('pending', 'indexed', 'running') and next_attempt_at <= current_timestamp
                """, (row, index) -> {
            var delivery = new Delivery(id, project, row.getString(1), json.readTree(row.getString(2)));
            if ("pending".equals(row.getString(3))) indexDelivery(delivery);
            db.update("""
                    update github_deliveries set processing_status = 'running', attempts = attempts + 1, next_attempt_at = ?
                    where delivery_id = ?
                    """, OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(10), id);
            return delivery;
        }, id).stream().findFirst().orElse(null);
    }

    void completeDelivery(String id) {
        db.update("""
                update github_deliveries set processing_status = 'processed', event_payload = null, last_error = null
                where delivery_id = ? and processing_status = 'running'
                """, id);
    }

    void failDelivery(String id, String stage, long delaySeconds) {
        db.update("""
                update github_deliveries set
                    processing_status = case when attempts >= 5 or (processing_status = 'pending' and attempts >= 4) then 'failed'
                        when processing_status = 'running' then 'indexed' else 'pending' end,
                    attempts = case when processing_status = 'pending' then attempts + 1 else attempts end,
                    next_attempt_at = ?, last_error = ?
                where delivery_id = ? and processing_status in ('pending', 'running')
                """, OffsetDateTime.now(ZoneOffset.UTC).plusSeconds(delaySeconds), clean(stage, 320), id);
    }

    @Transactional
    void retryDelivery(String project, String id) {
        if (db.update("""
                update github_deliveries set processing_status = 'pending', attempts = 0,
                    next_attempt_at = current_timestamp, last_error = null
                where delivery_id = ? and project_id = ? and processing_status = 'failed'
                """, id, project) == 0) throw failure(HttpStatus.CONFLICT, "Choose a failed delivery from this project.");
    }

    List<Activity> openPullsForSha(String project, String sha) {
        return items(project, List.of()).stream().map(Item::activity)
                .filter(item -> item.kind().equals("pr") && item.status().equals("open") && (sha == null || item.sha().equals(sha))).toList();
    }

    OffsetDateTime syncCursor(String project) {
        return db.query("select updated_through from github_sync_cursor where project_id = ?",
                (row, index) -> row.getObject(1, OffsetDateTime.class), project).stream().findFirst().orElse(null);
    }

    void saveSyncCursor(String project, OffsetDateTime date) {
        if (syncCursor(project) == null) db.update("insert into github_sync_cursor values (?, ?)", project, date);
        else db.update("update github_sync_cursor set updated_through = ? where project_id = ? and updated_through < ?", date, project, date);
    }

    private void indexDelivery(Delivery delivery) {
        String project = delivery.project();
        String event = delivery.event();
        JsonNode payload = delivery.payload();
        if (event.equals("pull_request") || event.equals("pull_request_review")) reviews.rememberAuthor(project, payload.path("pull_request"));
        if (event.equals("pull_request_review")) {
            reviews.receive(project, payload);
            return;
        }
        var records = switch (event) {
            case "push" -> pushed(payload);
            case "pull_request" -> pullRequest(payload.path("pull_request"));
            case "workflow_run" -> workflow(payload.path("workflow_run"));
            case "workflow_job" -> job(payload.path("workflow_job"));
            default -> check(payload.path("check_run"));
        };
        records.forEach(activity -> save(project, activity));
    }

    private List<Activity> pushed(JsonNode data) {
        String ref = data.path("ref").asText();
        String sha = data.path("after").asText();
        if (!ref.startsWith("refs/heads/") || data.path("deleted").asBoolean() || !validSha(sha)) return List.of();
        var result = new ArrayList<Activity>();
        String branch = clean(ref.substring(11), 220);
        String timestamp = timestamp(data.path("head_commit").path("timestamp"), data.path("repository").path("pushed_at"));
        String branchId = java.util.UUID.nameUUIDFromBytes(ref.getBytes(StandardCharsets.UTF_8)).toString();
        result.add(activity("branch:" + branchId, "branch", branch, branch, sha, "pushed", "", 0, 0, 0, 0, 1, "push", timestamp, branch));
        for (JsonNode commit : data.path("commits")) {
            String commitSha = commit.path("id").asText();
            if (!validSha(commitSha)) continue;
            String message = commit.path("message").asText();
            result.add(activity("commit:" + commitSha, "commit", message.lines().findFirst().orElse(commitSha), branch,
                    commitSha, "pushed", "", 0, 0, 0, 0, 1, "push", timestamp, branch, message));
        }
        return result;
    }

    private List<Activity> pullRequest(JsonNode pr) {
        long number = pr.path("number").asLong();
        String sha = pr.path("head").path("sha").asText();
        if (number <= 0 || !validSha(sha)) return List.of();
        String status = pr.path("merged").asBoolean() || pr.path("merged_at").isTextual() ? "merged" : pr.path("state").asText();
        String branch = pr.path("head").path("ref").asText();
        String title = pr.path("title").asText();
        return List.of(activity("pr:" + number, "pr", title, branch, sha, status, "", number, 0, 0, 0, 1,
                "pull_request", timestamp(pr.path("updated_at"), pr.path("created_at")), branch, title, pr.path("body").asText()));
    }

    private List<Activity> workflow(JsonNode data) {
        long id = data.path("id").asLong();
        String sha = data.path("head_sha").asText();
        if (id <= 0 || !validSha(sha)) return List.of();
        String branch = data.path("head_branch").asText();
        return List.of(activity("workflow:" + id, "workflow", data.path("name").asText(), branch, sha, data.path("status").asText(),
                data.path("conclusion").asText(""), id, data.path("workflow_id").asLong(), data.path("check_suite_id").asLong(), data.path("run_number").asLong(),
                Math.max(1, data.path("run_attempt").asInt()), data.path("event").asText(),
                timestamp(data.path("updated_at"), data.path("created_at")), branch));
    }

    private List<Activity> check(JsonNode data) {
        long id = data.path("id").asLong();
        String sha = data.path("head_sha").asText();
        if (id <= 0 || !validSha(sha) || !"github-actions".equals(data.path("app").path("slug").asText())) return List.of();
        return List.of(activity("check:" + id, "check", data.path("name").asText(), "", sha, data.path("status").asText(),
                data.path("conclusion").asText(""), id, 0, data.path("check_suite").path("id").asLong(), 0, 1, "check_run",
                timestamp(data.path("completed_at"), data.path("started_at"))));
    }

    private List<Activity> job(JsonNode data) {
        long id = data.path("id").asLong();
        String sha = data.path("head_sha").asText();
        if (id <= 0 || !validSha(sha)) return List.of();
        String branch = data.path("head_branch").asText("");
        return List.of(activity("job:" + id, "job", data.path("name").asText(), branch, sha, data.path("status").asText(),
                data.path("conclusion").asText(""), data.path("run_id").asLong(), 0, 0, 0, Math.max(1, data.path("run_attempt").asInt()),
                "workflow_job", timestamp(data.path("completed_at"), data.path("started_at")), branch));
    }

    private Activity activity(String id, String kind, String title, String branch, String sha, String status, String conclusion,
                              long number, long workflowId, long checkSuiteId, long runNumber, int attempt, String event, String timestamp, String... references) {
        List<String> keys = java.util.Arrays.stream(references).flatMap(value -> TASK_KEY.matcher(value).results())
                .map(match -> match.group().toUpperCase(Locale.ROOT)).distinct().limit(20).toList();
        return new Activity(clean(id, 160), kind, clean(title, 255), clean(branch, 220), sha, clean(status, 28),
                clean(conclusion, 28), number, workflowId, checkSuiteId, runNumber, attempt, clean(event, 28), timestamp, keys);
    }

    private void save(String project, Activity activity) {
        if ("workflow".equals(activity.kind())) saveAttempt(project, activity);
        OffsetDateTime at = OffsetDateTime.ofInstant(Instant.parse(activity.updatedAt()), ZoneOffset.UTC);
        var previous = db.query("select details from github_project_activity where project_id = ? and activity_id = ?",
                (row, index) -> json.readValue(row.getString(1), Activity.class), project, activity.id());
        if (previous.isEmpty()) {
            db.update("""
                    insert into github_project_activity (project_id, activity_id, activity_kind, revision_at, run_attempt, details)
                    values (?, ?, ?, ?, ?, ?)
                    """, project, activity.id(), activity.kind(), at, activity.attempt(), json.writeValueAsString(activity));
            return;
        }
        Activity current = previous.getFirst();
        if ("workflow".equals(activity.kind()) && activity.attempt() > current.attempt()) saveAttempt(project, current);
        if (activity.kind().equals("pr") && !activity.sha().equals(current.sha())) {
            rememberHead(project, current);
            rememberHead(project, activity);
        }
        boolean older = Instant.parse(activity.updatedAt()).isBefore(Instant.parse(current.updatedAt()));
        boolean sameTime = activity.updatedAt().equals(current.updatedAt());
        if (activity.attempt() < current.attempt() || (activity.attempt() == current.attempt() && (older
                || (sameTime && "merged".equals(current.status()))
                || ("completed".equals(current.status()) && !"completed".equals(activity.status()))))) return;
        db.update("update github_project_activity set details = ?, revision_at = ?, run_attempt = ? where project_id = ? and activity_id = ?",
                json.writeValueAsString(activity), at, activity.attempt(), project, activity.id());
    }

    private void saveAttempt(String project, Activity activity) {
        var previous = db.query("select activity from github_workflow_attempts where project_id = ? and run_id = ? and attempt = ?",
                (row, index) -> json.readValue(row.getString(1), Activity.class), project, activity.number(), activity.attempt())
                .stream().findFirst().orElse(null);
        var value = new Activity(activity.id() + ":attempt:" + activity.attempt(), activity.kind(), activity.title(),
                activity.branch(), activity.sha(), activity.status(), activity.conclusion(), activity.number(), activity.workflowId(),
                activity.checkSuiteId(), activity.runNumber(), activity.attempt(), activity.event(), activity.updatedAt(), activity.taskKeys());
        if (previous == null) {
            db.update("insert into github_workflow_attempts (project_id, run_id, attempt, activity) values (?, ?, ?, ?)",
                    project, value.number(), value.attempt(), json.writeValueAsString(value));
        } else if (!Instant.parse(value.updatedAt()).isBefore(Instant.parse(previous.updatedAt()))
                && (!"completed".equals(previous.status()) || "completed".equals(value.status()))) {
            db.update("update github_workflow_attempts set activity = ? where project_id = ? and run_id = ? and attempt = ?",
                    json.writeValueAsString(value), project, value.number(), value.attempt());
        }
    }

    private void rememberHead(String project, Activity activity) {
        db.update("""
                insert into github_pr_heads (project_id, pull_number, head_sha)
                select ?, ?, ? where not exists (select 1 from github_pr_heads where project_id = ? and pull_number = ? and head_sha = ?)
                """, project, activity.number(), activity.sha(), project, activity.number(), activity.sha());
    }

    private List<Item> items(String project, List<Task> tasks) {
        var byId = new LinkedHashMap<String, Task>();
        var byKey = new LinkedHashMap<String, List<Task>>();
        for (Task task : tasks) {
            byId.put(task.id(), task);
            byKey.computeIfAbsent(task.key().toUpperCase(Locale.ROOT), key -> new ArrayList<>()).add(task);
        }
        return db.query("""
                select details, task_id from github_project_activity where project_id = ? order by revision_at desc, run_attempt desc, activity_id desc
                """, (row, index) -> {
            Activity activity = json.readValue(row.getString(1), Activity.class);
            String manual = row.getString(2);
            if (manual != null) return byId.containsKey(manual) ? new Item(activity, byId.get(manual), "manual")
                    : new Item(activity, null, null, "Archived or missing linked task");
            var candidates = activity.taskKeys().stream().flatMap(key -> byKey.getOrDefault(key, List.of()).stream()).distinct().toList();
            if (candidates.size() == 1) return new Item(activity, candidates.getFirst(), "automatic");
            String issue = candidates.size() > 1 ? "Multiple project tasks match" : activity.taskKeys().isEmpty()
                    ? "No task key found" : "Task key not found in this project";
            return new Item(activity, null, null, issue);
        }, project);
    }

    private List<Task> tasks(String project) {
        return db.query("""
                select t.id, t.task_key, t.title from gantt_tasks t where t.project_id = ?
                and not exists (select 1 from gantt_archived_work_items a where a.project_id = t.project_id and a.task_id = t.id)
                order by t.task_key
                """,
                (row, index) -> new Task(row.getString(1), row.getString(2), row.getString(3)), project);
    }

    private void lockProject(String project) {
        if (db.query("select id from gantt_projects where id = ? for update", (row, index) -> row.getString(1), project).isEmpty()) {
            throw failure(HttpStatus.NOT_FOUND, "Project was not found.");
        }
    }

    private boolean trusted(String signature, byte[] body) {
        if (signature == null || !signature.matches("sha256=[a-fA-F0-9]{64}")) return false;
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(webhookSecret, "HmacSHA256"));
            return MessageDigest.isEqual(mac.doFinal(body), HexFormat.of().parseHex(signature.substring(7)));
        } catch (java.security.GeneralSecurityException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private static boolean isCi(Item item) { return List.of("workflow", "job", "check").contains(item.activity().kind()); }
    private static boolean matchesTask(Item item, String id) { return item.task() != null && item.task().id().equals(id); }
    private static boolean sameSha(Item first, Item second) { return Objects.equals(first.activity().sha(), second.activity().sha()); }
    private static boolean validSha(String value) { return SHA.matcher(value).matches() && !value.equals("0".repeat(40)); }
    private static String clean(String value, int max) { return value.length() <= max ? value : value.substring(0, max); }

    private static String timestamp(JsonNode first, JsonNode second) {
        for (JsonNode value : List.of(first, second)) {
            try {
                if (value.isIntegralNumber()) return Instant.ofEpochSecond(value.asLong()).toString();
                if (value.isTextual()) return Instant.parse(value.asText()).toString();
            } catch (java.time.DateTimeException ignored) {
                // Fall back to the next timestamp supplied by GitHub.
            }
        }
        return Instant.EPOCH.toString();
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
