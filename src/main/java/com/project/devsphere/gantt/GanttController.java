package com.project.devsphere.gantt;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@Profile("gantt")
@RestController
@RequestMapping("/api/projects/{project}/gantt")
class GanttController {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final ControlTowerAlertStore alerts;
    private final ProjectReportStore reports;
    private final GitHubInstallation githubInstallation;
    private final ProjectGitHubStore github;
    private final GitHubSync githubSync;
    private final GitHubIdentity githubIdentity;
    private final GitHubReviews githubReviews;
    private final GitHubQualityGate githubGate;
    private final TaskHandoffs handoffs;
    private final TaskCriteria taskCriteria;
    private final GitHubAiReview githubAi;
    private final String fixtureProject;
    private final String fixtureSubject;
    private final String fixtureAuthorization;
    private final String fixtureClientSubject;
    private final String fixtureClientAuthorization;

    GanttController(JdbcTemplate db, ObjectMapper json, ControlTowerAlertStore alerts, ProjectReportStore reports,
                    GitHubInstallation githubInstallation, ProjectGitHubStore github, GitHubSync githubSync,
                    GitHubIdentity githubIdentity, GitHubReviews githubReviews, GitHubQualityGate githubGate, TaskHandoffs handoffs, GitHubAiReview githubAi,
                    TaskCriteria taskCriteria,
                    @Value("${devsphere.gantt.fixture-project:}") String fixtureProject,
                    @Value("${devsphere.gantt.fixture-subject:}") String fixtureSubject,
                    @Value("${devsphere.gantt.fixture-password:}") String fixturePassword,
                    @Value("${devsphere.gantt.fixture-client-subject:}") String fixtureClientSubject,
                    @Value("${devsphere.gantt.fixture-client-password:}") String fixtureClientPassword) {
        this.db = db;
        this.json = json;
        this.alerts = alerts;
        this.reports = reports;
        this.githubInstallation = githubInstallation;
        this.github = github;
        this.githubSync = githubSync;
        this.githubIdentity = githubIdentity;
        this.githubReviews = githubReviews;
        this.githubGate = githubGate;
        this.handoffs = handoffs;
        this.taskCriteria = taskCriteria;
        this.githubAi = githubAi;
        this.fixtureProject = fixtureProject;
        this.fixtureSubject = fixtureSubject;
        this.fixtureAuthorization = basicAuthorization(fixtureSubject, fixturePassword);
        this.fixtureClientSubject = fixtureClientSubject;
        this.fixtureClientAuthorization = basicAuthorization(fixtureClientSubject, fixtureClientPassword);
    }

    record Project(long revision, Long baselineVersion) {}
    record Task(String id, String key, String title, LocalDate plannedStart, LocalDate plannedEnd, boolean frozen, boolean closed,
                String milestoneId, String assignee, String type, String sprint, String deliveryKind) {
        Task(String id, String key, String title, LocalDate plannedStart, LocalDate plannedEnd, boolean frozen, boolean closed,
             String milestoneId, String assignee, String type, String sprint) {
            this(id, key, title, plannedStart, plannedEnd, frozen, closed, milestoneId, assignee, type, sprint, null);
        }

        WorkItem workItem() {
            return new WorkItem(id, key, title, assignee, type, sprint, closed, null, null, null);
        }
    }
    record Milestone(String id, String code, String name, String description, LocalDate dueDate,
                     LocalDate forecastDate, boolean forecastIncomplete) {}
    record Entry(String id, String key, String title, long start, long end, boolean frozen) {}
    record VersionForecast(LocalDate plannedFinish, LocalDate forecastFinish, boolean partial) {}
    record WorkItemChange(String id, String taskKey, String action, String oldAssignee, String newAssignee) {}
    record Version(long number, String actor, String savedAt, List<Entry> entries, VersionForecast forecast,
                   List<WorkItemChange> workItemChanges) {}
    record History(Long baselineVersion, List<Version> versions) {}
    record Snapshot(long revision, List<Task> tasks, History scheduleHistory, List<Milestone> milestones,
                    boolean workItemSync, Map<String, List<String>> dependencies, boolean criticalPathImpact,
                    boolean scheduleProposals, boolean applyScheduleProposal, boolean milestoneReviews,
                    CriticalPathImpact.Forecast forecast, List<String> archivedWorkItemIds,
                    Map<String, ControlTowerAlertStore.Input> alertInputs, String alertTimezone) {}
    record Edit(Long expectedRevision, LocalDate plannedStart, LocalDate plannedEnd) {}
    record Freeze(Long expectedRevision, Boolean frozen) {}
    record Baseline(Long expectedRevision, Long version) {}
    record MilestoneEdit(Long expectedRevision, String milestoneId, String name, String description, LocalDate dueDate,
                         List<String> taskIds, Boolean confirmTransfers) {}
    record WorkItem(String id, String key, String title, String assignee, String type, String sprint, Boolean closed,
                    List<String> dependencyIds, ControlTowerAlertStore.Input alertInput, String deliveryKind) {
        WorkItem metadata() { return new WorkItem(id, key, title, assignee, type, sprint, closed, null, null, null); }
        WorkItem withClosed(boolean value) { return new WorkItem(id, key, title, assignee, type, sprint, value, dependencyIds, alertInput, deliveryKind); }
    }
    record WorkItemSync(Long expectedRevision, List<WorkItem> items, List<String> deletedIds, String alertTimezone) {}
    record ProposedSchedule(String taskId, LocalDate plannedStart, LocalDate plannedEnd) {}
    record CriticalPathRequest(Long expectedRevision, List<String> itemIds, ProposedSchedule proposed) {}
    record CriticalPathResponse(long revision, Long version, CriticalPath.Result analysis) {}
    record CriticalPathImpactResponse(long revision, Long version, CriticalPathImpact.Preview impact) {}
    record DraftRequest(Long expectedRevision, String draftToken, List<String> itemIds, List<ProposedSchedule> changes) {}
    record OptimizeRequest(Long expectedRevision, String taskId, LocalDate asOf, List<AlertScheduleOptimizer.Work> work) {}
    record OptimizationProblem(String outcome, String message) {}
    record DraftDiscard(String draftToken) {}
    record DraftApply(Long expectedRevision, String draftToken, Boolean confirmed) {}
    record DraftRow(String taskId, String key, String title, LocalDate currentStart, LocalDate currentEnd,
                    LocalDate plannedStart, LocalDate plannedEnd) {}
    record Draft(String token, long baseRevision, Long baseVersion, List<DraftRow> rows,
                 CriticalPathImpact.Comparison impact, String sourceTaskKey) {}
    record DraftState(long revision, Draft draft) {}
    record AppliedDraft(long revision, long version, Snapshot snapshot) {}
    record AppliedDraftReceipt(String draftToken, long baseRevision, AppliedDraft result) {}
    record Conflict(String message, Snapshot latest) {}
    record MilestoneReviewRequest(Long expectedEvent, String decision, String comment,
                                  List<String> publishedTaskIds, List<String> deliveryLinks) {}
    record PublishedWorkItem(String key, String title) {}
    record MilestonePublication(String code, String name, String description, LocalDate dueDate, LocalDate forecastDate,
                                boolean forecastIncomplete, String handoff, List<PublishedWorkItem> workItems,
                                List<String> deliveryLinks) {
        MilestonePublication {
            workItems = workItems == null ? List.of() : List.copyOf(workItems);
            deliveryLinks = deliveryLinks == null ? List.of() : List.copyOf(deliveryLinks);
        }
    }
    record MilestoneReviewEvent(long event, String status, String actor, String occurredAt,
                                String comment, MilestonePublication publication) {}
    record MilestoneReview(String status, long event, List<MilestoneReviewEvent> history) {}
    record ClientReviewDecision(long event, String status, String reviewedAt, String feedback) {}
    record ClientMilestone(String id, String status, long event, MilestonePublication publication, String feedback,
                           String reviewedAt, List<ClientReviewDecision> previousReviews) {}
    record ReviewConflict(String message) {}

    record GitHubConnection(String repository, long workflowId) {}
    record GitHubLink(String activityId, String taskId) {}
    record GitHubAccountAction(String action, String state, String code) {}
    record GitHubGateRequest(long number, String sha) {}
    record GitHubAiRequest(String activityId, String sha) {}
    record GitHubAiPolicy(boolean enabled) {}
    record GitHubAiResolution(String activityId, String sha, int index, String reason) {}
    record ReviewBusinessContext(boolean canManage, GitHubAiReview.BusinessContext context) {}
    record ReviewBusinessContextUpdate(long number, GitHubAiReview.BusinessContext context) {}

    @GetMapping("/github/review-context")
    ResponseEntity<?> reviewContext(@PathVariable String project, @RequestParam long number, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        boolean pm = "PM".equals(role(project, actor));
        github.details(project, "pr:" + number);
        return ResponseEntity.ok(new ReviewBusinessContext(pm, githubAi.businessContext(project, number)));
    }

    @PostMapping("/github/review-context")
    ResponseEntity<?> changeReviewContext(@PathVariable String project, @RequestBody ReviewBusinessContextUpdate body,
                                         HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        if (body.context() == null) throw failure(HttpStatus.BAD_REQUEST, "Provide the review context.");
        return ResponseEntity.ok(new ReviewBusinessContext(true, githubAi.saveBusinessContext(project, body.number(), body.context(), actor)));
    }

    @PostMapping("/github/ai-resolution")
    ResponseEntity<?> resolveAiFinding(@PathVariable String project, @RequestBody GitHubAiResolution body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        if (body.activityId() == null) throw failure(HttpStatus.BAD_REQUEST, "Choose the reviewed activity.");
        return ResponseEntity.ok(githubAi.resolve(project, body.activityId(), body.sha(), body.index(), body.reason(), actor));
    }

    @GetMapping("/github/ai-review")
    ResponseEntity<?> aiReview(@PathVariable String project, @RequestParam String activityId, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        return ResponseEntity.ok(githubAi.view(project, activityId, "PM".equals(role(project, actor))));
    }

    @PutMapping("/github/ai-review")
    ResponseEntity<?> setAiReview(@PathVariable String project, @RequestBody GitHubAiPolicy policy, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(githubAi.setEnabled(project, policy.enabled()));
    }

    @PostMapping("/github/ai-review")
    ResponseEntity<?> runAiReview(@PathVariable String project, @RequestBody GitHubAiRequest review, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        if (review.activityId() == null) throw failure(HttpStatus.BAD_REQUEST, "Choose a commit or pull request.");
        return ResponseEntity.ok(githubAi.reviewAndReport(project, review.activityId(), review.sha()));
    }

    @GetMapping("/github/gate")
    ResponseEntity<?> githubGate(@PathVariable String project, @RequestParam long number, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        boolean manager = "PM".equals(role(project, actor));
        var policy = githubGate.policy(project);
        return ResponseEntity.ok(new GitHubGateView(manager, policy, githubGate.evaluate(project, number)));
    }

    record GitHubGateView(boolean canManage, GitHubQualityGate.Policy policy, GitHubQualityGate.Result result) {}
    record GitHubOperations(String installationUrl, List<ProjectGitHubStore.Operation> history, GitHubInstallation.InstallationInfo installation) {}
    record GitHubDeliveryRetry(String deliveryId) {}
    record ReviewerOptions(List<String> candidates, List<String> requested) {}
    record ReviewerRequest(long number, String login) {}

    @GetMapping("/github/reviewers")
    ResponseEntity<?> githubReviewers(@PathVariable String project, @RequestParam long number, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        boolean pm = "PM".equals(role(project, actor));
        var details = github.details(project, "pr:" + number);
        return ResponseEntity.ok(new ReviewerOptions(pm ? githubReviews.candidates(project, number).stream()
                .map(GitHubReviews.Candidate::login).toList() : List.of(),
                githubInstallation.requestedReviewers(project, details.repository(), number)));
    }

    @PostMapping("/github/reviewers")
    ResponseEntity<?> requestGitHubReviewer(@PathVariable String project, @RequestBody ReviewerRequest body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        var details = github.details(project, "pr:" + body.number());
        var reviewer = githubReviews.candidates(project, body.number()).stream()
                .filter(candidate -> candidate.login().equalsIgnoreCase(body.login())).findFirst()
                .orElseThrow(() -> failure(HttpStatus.UNPROCESSABLE_CONTENT, "Choose a linked project Developer other than the author."));
        githubInstallation.requestReviewer(project, details.repository(), body.number(), reviewer);
        return ResponseEntity.ok(new ReviewerOptions(githubReviews.candidates(project, body.number()).stream().map(GitHubReviews.Candidate::login).toList(),
                githubInstallation.requestedReviewers(project, details.repository(), body.number())));
    }

    @PostMapping("/github/delivery-retry")
    ResponseEntity<?> retryGitHubDelivery(@PathVariable String project, @RequestBody GitHubDeliveryRetry body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        github.retryDelivery(project, body.deliveryId());
        return ResponseEntity.accepted().body(new GitHubOperations(githubInstallation.installationUrl(), github.operations(project), null));
    }

    @GetMapping("/github/criteria")
    ResponseEntity<?> githubTaskCriteria(@PathVariable String project, @RequestParam String taskId, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        return ResponseEntity.ok(taskCriteria.view(project, taskId));
    }

    @PostMapping("/github/criteria")
    ResponseEntity<?> changeGitHubTaskCriteria(@PathVariable String project, @RequestBody TaskCriteria.Request body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        return ResponseEntity.ok(taskCriteria.change(project, actor, role(project, actor), body));
    }

    @GetMapping("/github/handoff")
    ResponseEntity<?> taskHandoff(@PathVariable String project, @RequestParam(required = false) String taskId, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        return ResponseEntity.ok(handoffs.view(project, taskId));
    }

    @PostMapping("/github/handoff")
    ResponseEntity<?> changeTaskHandoff(@PathVariable String project, @RequestBody TaskHandoffs.Request body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        return ResponseEntity.ok(handoffs.change(project, actor, role(project, actor), body));
    }

    @GetMapping("/github/operations")
    ResponseEntity<?> githubOperations(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(new GitHubOperations(githubInstallation.installationUrl(), github.operations(project),
                githubInstallation.installationInfo(project, github.repository(project))));
    }

    @PutMapping("/github/gate")
    ResponseEntity<?> saveGitHubGate(@PathVariable String project, @RequestBody GitHubQualityGate.Policy policy,
                                     HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(githubGate.savePolicy(project, policy));
    }

    @PostMapping("/github/gate")
    ResponseEntity<?> publishGitHubGate(@PathVariable String project, @RequestBody GitHubGateRequest body,
                                        HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(githubGate.publish(project, body.number(), body.sha()));
    }

    @GetMapping("/github/account")
    ResponseEntity<?> githubAccount(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        return ResponseEntity.ok(githubIdentity.account(actor));
    }

    @PostMapping("/github/account")
    ResponseEntity<?> githubAccountAction(@PathVariable String project, @RequestBody GitHubAccountAction body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        String action = body.action();
        if ("start".equals(action)) return ResponseEntity.ok(githubIdentity.start(project, actor));
        if ("complete".equals(action)) return ResponseEntity.ok(githubIdentity.complete(project, actor, body.state(), body.code()));
        if ("unlink".equals(action)) return ResponseEntity.ok(githubIdentity.unlink(actor));
        throw failure(HttpStatus.BAD_REQUEST, "Choose a GitHub account action.");
    }

    @GetMapping("/github/reviews")
    ResponseEntity<?> githubReviews(@PathVariable String project, @RequestParam long number, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        var details = github.details(project, "pr:" + number);
        return ResponseEntity.ok(githubReviews.summary(project, details.repository(), details.item().activity()));
    }

    @GetMapping("/github")
    ResponseEntity<?> githubOverview(@PathVariable String project, @RequestParam(required = false) String taskId,
                                     @RequestParam(required = false) String tab, @RequestParam(required = false) String search,
                                     @RequestParam(required = false) String status, @RequestParam(defaultValue = "1") int page,
                                     HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        boolean manager = "PM".equals(role(project, actor));
        var result = github.overview(project, githubInstallation.configured(project), manager, taskId, tab, search, status, page);
        if (!manager && result.repository() != null && taskId == null && "unlinked".equals(tab)) {
            return ResponseEntity.ok(new ProjectGitHubStore.Overview(result.configured(), result.repository(), result.items(),
                    github.assignedTasks(project, actor), result.health(), result.page()));
        }
        return ResponseEntity.ok(result);
    }

    @GetMapping("/github/health")
    ResponseEntity<?> githubHealth(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        return ResponseEntity.ok(github.health(project));
    }

    @PostMapping("/github/sync")
    ResponseEntity<?> synchronizeGitHub(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.accepted().body(githubSync.start(project));
    }

    @GetMapping("/github/details")
    ResponseEntity<?> githubDetails(@PathVariable String project, @RequestParam String activityId, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        return ResponseEntity.ok(github.details(project, activityId));
    }

    @GetMapping("/github/run")
    ResponseEntity<?> githubRun(@PathVariable String project, @RequestParam long number,
                                 @RequestParam(required = false) Long artifactId, @RequestParam(required = false) Integer attempt,
                                 HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        var latest = github.details(project, "workflow:" + number);
        var details = attempt != null && attempt != latest.item().activity().attempt()
                ? github.runAttempt(project, number, attempt) : latest;
        var run = details.item().activity();
        boolean archived = latest.item().activity().attempt() != run.attempt();
        if (artifactId == null) {
            var results = githubInstallation.runDetails(project, details.repository(), run.number(), run.attempt());
            var artifacts = results.artifacts().stream().filter(artifact -> GitHubInstallation.attemptArtifactName(artifact.name(), run.attempt())
                    || (!archived && !artifact.name().matches("devsphere-(tests|lint|security)-[0-9]+"))).toList();
            return ResponseEntity.ok(new GitHubInstallation.RunDetails(results.jobs(), artifacts));
        }
        var saved = github.evidence(project, run, artifactId);
        if (saved != null) return ResponseEntity.ok(saved);
        boolean verified = githubInstallation.isAttemptArtifact(project, details.repository(), run, artifactId);
        if (archived && !verified) throw failure(HttpStatus.NOT_FOUND, "This artifact is not verified for the selected attempt.");
        var summary = githubInstallation.artifactSummary(project, details.repository(), run.number(), artifactId);
        if (verified) {
            github.saveEvidence(project, run, artifactId, summary);
        }
        return ResponseEntity.ok(summary);
    }

    @GetMapping("/github/repositories")
    ResponseEntity<?> githubRepositories(@PathVariable String project, @RequestParam(required = false) String repository,
                                         HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(repository == null ? githubInstallation.repositories(project) : githubInstallation.workflows(project, repository));
    }

    @PutMapping("/github/repository")
    ResponseEntity<?> connectGitHub(@PathVariable String project, @RequestBody GitHubConnection body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        github.connect(project, githubInstallation.verify(project, body.repository(), body.workflowId()));
        return ResponseEntity.ok(github.overview(project, true, true, null));
    }

    @PutMapping("/github/link")
    ResponseEntity<?> linkGitHubActivity(@PathVariable String project, @RequestBody GitHubLink body, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        boolean manager = "PM".equals(role(project, actor));
        github.link(project, body.activityId(), body.taskId(), manager ? null : actor);
        return ResponseEntity.ok(github.overview(project, githubInstallation.configured(project), manager, null));
    }

    @GetMapping("/github/readiness")
    ResponseEntity<?> githubReadiness(@PathVariable String project, @RequestParam String taskId, @RequestParam long number,
                                      HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        role(project, actor);
        return ResponseEntity.ok(github.readiness(project, taskId, number));
    }

    @GetMapping("/reports")
    @Transactional(readOnly = true)
    public ResponseEntity<?> listReports(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(reports.list(project));
    }

    @PutMapping("/reports")
    @Transactional
    public ResponseEntity<?> saveReport(@PathVariable String project, @RequestBody ProjectReportStore.Save input,
                                         HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        findProject(project, true);
        return reportResponse(reports.save(project, actor, input));
    }

    @PostMapping("/reports/{id}/{action:approve|publish}")
    @Transactional
    public ResponseEntity<?> transitionReport(@PathVariable String project, @PathVariable UUID id, @PathVariable String action,
                                               @RequestBody ProjectReportStore.Action input, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        findProject(project, true);
        var next = action.equals("approve") ? ProjectReportStore.Status.APPROVED : ProjectReportStore.Status.PUBLISHED;
        return reportResponse(reports.transition(project, actor, id, input, next));
    }

    @GetMapping("/client-reports")
    @Transactional(readOnly = true)
    public ResponseEntity<?> listClientReports(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireClient(project, actor);
        return ResponseEntity.ok(reports.published(project));
    }

    @GetMapping("/{scope:reports|client-reports}/{id}/exports/{format:pdf|xlsx}")
    @Transactional(readOnly = true)
    public ResponseEntity<?> downloadReport(@PathVariable String project, @PathVariable String scope,
                                            @PathVariable UUID id, @PathVariable String format,
                                            HttpServletRequest request) throws IOException {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        ProjectReportExport.Document document;
        if ("client-reports".equals(scope)) {
            requireClient(project, actor);
            document = ProjectReportExport.client(reports.clientExport(project, id));
        } else {
            requireManager(project, actor);
            document = ProjectReportExport.manager(reports.managerExport(project, id));
        }
        boolean pdf = "pdf".equals(format);
        byte[] bytes = pdf ? ProjectReportExport.pdf(document) : ProjectReportExport.xlsx(document);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(document.filename(format)).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .contentType(pdf ? MediaType.APPLICATION_PDF
                        : MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .body(bytes);
    }

    private ResponseEntity<?> reportResponse(ProjectReportStore.Result result) {
        return result.conflict() ? ResponseEntity.status(HttpStatus.CONFLICT).body(
                Map.of("message", "This report changed in another session or is no longer editable.", "latest", result.report()))
                : ResponseEntity.ok(result.report());
    }

    @GetMapping
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ResponseEntity<?> get(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        String role = role(project, actor);
        return ResponseEntity.ok(snapshot(project, findProject(project, false), actor, role));
    }

    @PatchMapping("/tasks/{taskId}/schedule")
    @Transactional
    public ResponseEntity<?> save(@PathVariable String project, @PathVariable String taskId,
                                  @RequestBody Edit edit, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        Project current = findProject(project, true);
        String role = requireManager(project, actor);
        if (edit.expectedRevision() == null || edit.plannedStart() == null || edit.plannedEnd() == null
                || edit.plannedEnd().isBefore(edit.plannedStart()) || edit.plannedStart().getYear() < 1
                || edit.plannedEnd().getYear() > 9999) {
            throw failure(HttpStatus.BAD_REQUEST, "Enter valid planned dates and the schedule version.");
        }
        if (edit.expectedRevision() != current.revision()) {
            return stale(project, current, actor, role);
        }
        Task task = findTask(project, taskId);
        if (task.frozen() || task.closed()) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(new Conflict(
                    task.frozen() ? "This schedule is frozen." : "This task can no longer be scheduled.",
                    snapshot(project, current, actor, role)));
        }
        if (Objects.equals(task.plannedStart(), edit.plannedStart()) && Objects.equals(task.plannedEnd(), edit.plannedEnd())) {
            return ResponseEntity.ok(snapshot(project, current, actor, role));
        }

        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        db.update("update gantt_tasks set planned_start = ?, planned_finish = ? where project_id = ? and id = ?",
                edit.plannedStart(), edit.plannedEnd(), project, taskId);
        long version = appendVersion(project, actor, now);
        db.update("insert into gantt_audit values (?, ?, ?, ?, ?, ?, ?, ?, ?)", project, version, taskId, actor, now,
                task.plannedStart(), task.plannedEnd(), edit.plannedStart(), edit.plannedEnd());
        Project updated = advance(project, current, current.baselineVersion());
        return ResponseEntity.ok(snapshot(project, updated, actor, role));
    }

    @PatchMapping("/tasks/{taskId}/freeze")
    @Transactional
    public ResponseEntity<?> freeze(@PathVariable String project, @PathVariable String taskId,
                                    @RequestBody Freeze change, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        Project current = findProject(project, true);
        String role = requireManager(project, actor);
        if (change.expectedRevision() == null || change.frozen() == null) {
            throw failure(HttpStatus.BAD_REQUEST, "Supply the current schedule revision and freeze state.");
        }
        if (change.expectedRevision() != current.revision()) return stale(project, current, actor, role);
        Task task = findTask(project, taskId);
        if (task.closed() || task.plannedStart() == null) {
            return conflict("This task’s schedule cannot be frozen or unfrozen.", project, current, actor, role);
        }
        if (task.frozen() == change.frozen()) return ResponseEntity.ok(snapshot(project, current, actor, role));
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        db.update("update gantt_tasks set frozen = ? where project_id = ? and id = ?", change.frozen(), project, taskId);
        long version = appendVersion(project, actor, now);
        Project updated = advance(project, current, current.baselineVersion());
        auditControl(project, updated.revision(), version, change.frozen() ? "FREEZE" : "UNFREEZE", taskId, actor, now);
        return ResponseEntity.ok(snapshot(project, updated, actor, role));
    }

    @PatchMapping("/baseline")
    @Transactional
    public ResponseEntity<?> setBaseline(@PathVariable String project, @RequestBody Baseline change, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        Project current = findProject(project, true);
        String role = requireManager(project, actor);
        if (change.expectedRevision() == null || change.version() == null || change.version() < 1) {
            throw failure(HttpStatus.BAD_REQUEST, "Supply the current schedule revision and the baseline version.");
        }
        if (change.expectedRevision() != current.revision()) return stale(project, current, actor, role);
        if (Objects.equals(current.baselineVersion(), change.version())) return ResponseEntity.ok(snapshot(project, current, actor, role));
        if (current.baselineVersion() != null) return conflict("A baseline has already been set.", project, current, actor, role);
        boolean hasEntries = !db.queryForList(
                "select 1 from schedule_entries where project_id = ? and version_no = ? fetch first 1 row only",
                Integer.class, project, change.version()).isEmpty();
        if (!hasEntries) return conflict("Choose a version with scheduled tasks.", project, current, actor, role);
        Project updated = advance(project, current, change.version());
        auditControl(project, updated.revision(), change.version(), "SET_BASELINE", null, actor, OffsetDateTime.now(ZoneOffset.UTC));
        return ResponseEntity.ok(snapshot(project, updated, actor, role));
    }

    @PatchMapping("/milestones")
    @Transactional
    public ResponseEntity<?> saveMilestone(@PathVariable String project, @RequestBody MilestoneEdit change,
                                           HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        Project current = findProject(project, true);
        String role = requireManager(project, actor);
        String name = change.name() == null ? "" : change.name().strip();
        String description = change.description() == null ? "" : change.description().strip();
        String id = change.milestoneId();
        if (change.expectedRevision() == null || name.isEmpty() || name.length() > 160
                || change.dueDate() == null || change.dueDate().getYear() < 1 || change.dueDate().getYear() > 9999
                || change.taskIds() == null || (id != null && (id.isBlank() || id.length() > 120))) {
            throw failure(HttpStatus.BAD_REQUEST, "Enter a milestone name, a valid due date and task selection.");
        }
        if (change.expectedRevision() != current.revision()) {
            return conflict("The project changed. Close and reopen the milestone to review the latest details.",
                    project, current, actor, role);
        }

        var tasks = new HashSet<>(change.taskIds());
        var currentTasks = listTasks(project, actor, true);
        if (currentTasks.stream().filter(task -> tasks.contains(task.id())).count() != tasks.size()) {
            return conflict("A selected task is no longer available. Update your selection.", project, current, actor, role);
        }
        boolean transfers = currentTasks.stream().anyMatch(task -> tasks.contains(task.id())
                && task.milestoneId() != null && !task.milestoneId().equals(change.milestoneId()));
        if (transfers && !Boolean.TRUE.equals(change.confirmTransfers())) {
            return conflict("Review the task transfers before saving.", project, current, actor, role);
        }

        if (id == null) {
            id = UUID.randomUUID().toString();
            long number = db.queryForObject(
                    "select coalesce(max(number), 0) + 1 from gantt_milestones where project_id = ?", Long.class, project);
            db.update("insert into gantt_milestones values (?, ?, ?, ?, ?, ?)",
                    project, id, number, name, description, change.dueDate());
        } else {
            int updated = db.update("""
                    update gantt_milestones set name = ?, description = ?, due_date = ?
                    where project_id = ? and id = ?
                    """, name, description, change.dueDate(), project, id);
            if (updated == 0) throw failure(HttpStatus.NOT_FOUND, "Milestone was not found.");
            db.update("""
                    delete from gantt_milestone_tasks link where project_id = ? and milestone_id = ?
                    and not exists (select 1 from gantt_archived_work_items a
                        where a.project_id = link.project_id and a.task_id = link.task_id)
                    """, project, id);
        }
        for (String taskId : tasks) {
            db.update("delete from gantt_milestone_tasks where project_id = ? and task_id = ?", project, taskId);
            db.update("insert into gantt_milestone_tasks values (?, ?, ?)", project, taskId, id);
        }
        return ResponseEntity.ok(snapshot(project, advance(project, current, current.baselineVersion()), actor, role));
    }

    @GetMapping("/milestones/{id}/review")
    @Transactional(readOnly = true)
    public ResponseEntity<?> milestoneReview(@PathVariable String project, @PathVariable String id, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        requireMilestone(project, id, actor);
        return ResponseEntity.ok(reviewState(reviewHistory(project, id)));
    }

    @PatchMapping("/milestones/{id}/review")
    @Transactional
    public ResponseEntity<?> submitMilestone(@PathVariable String project, @PathVariable String id,
                                            @RequestBody MilestoneReviewRequest input, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        findProject(project, true);
        Milestone milestone = requireMilestone(project, id, actor);
        MilestoneReview current = reviewState(reviewHistory(project, id));
        String handoff = reviewComment(input);
        if (input.expectedEvent() != current.event() || !List.of("NOT_SUBMITTED", "CHANGES_REQUESTED").contains(current.status())) {
            return reviewConflict("The review changed. Reopen the milestone before sending it.");
        }
        var selectedIds = input.publishedTaskIds() == null ? List.<String>of() : input.publishedTaskIds();
        if (!selectedIds.isEmpty() && !validIds(selectedIds)) {
            throw failure(HttpStatus.BAD_REQUEST, "Select valid linked tasks to publish.");
        }
        var workItems = listTasks(project, actor, true).stream()
                .filter(task -> id.equals(task.milestoneId()) && selectedIds.contains(task.id()))
                .map(task -> new PublishedWorkItem(task.key(), task.title())).toList();
        if (workItems.size() != selectedIds.size()) {
            return reviewConflict("The linked tasks changed. Reopen the milestone before sending it.");
        }
        var publication = new MilestonePublication(milestone.code(), milestone.name(), milestone.description(), milestone.dueDate(),
                milestone.forecastDate(), milestone.forecastIncomplete(), handoff, workItems, deliveryLinks(input.deliveryLinks()));
        addReviewEvent(project, id, current.event() + 1, "PENDING_REVIEW", actor, handoff, json.writeValueAsString(publication));
        return ResponseEntity.ok(reviewState(reviewHistory(project, id)));
    }

    @GetMapping("/client-milestones")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ResponseEntity<?> clientMilestones(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireClient(project, actor);
        var ids = db.queryForList("""
                select distinct milestone_id from gantt_milestone_reviews
                where project_id = ? and status = 'PENDING_REVIEW' order by milestone_id
                """, String.class, project);
        return ResponseEntity.ok(ids.stream().map(id -> clientMilestone(id, reviewHistory(project, id))).toList());
    }

    @PatchMapping("/client-milestones/{id}/review")
    @Transactional
    public ResponseEntity<?> reviewPublishedMilestone(@PathVariable String project, @PathVariable String id,
                                                     @RequestBody MilestoneReviewRequest input, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireClient(project, actor);
        findProject(project, true);
        var history = reviewHistory(project, id);
        if (history.isEmpty()) throw failure(HttpStatus.NOT_FOUND, "Published milestone was not found.");
        var current = history.getFirst();
        String comment = reviewComment(input);
        String decision = input.decision();
        if (!"ACCEPTED".equals(decision) && !"CHANGES_REQUESTED".equals(decision)
                || "CHANGES_REQUESTED".equals(decision) && comment.isBlank()) {
            throw failure(HttpStatus.BAD_REQUEST, "Choose a decision and describe any requested changes.");
        }
        String key = reviewRequestKey(request.getHeader("Idempotency-Key"));
        var replay = db.query("""
                select event_no from gantt_milestone_review_keys
                where project_id = ? and milestone_id = ? and actor = ? and request_key = ?
                """, (row, index) -> row.getLong(1), project, id, actor, key).stream().findFirst();
        if (replay.isPresent()) {
            long eventNumber = replay.get();
            var recorded = history.stream().filter(event -> event.event() <= eventNumber).toList();
            var saved = recorded.getFirst();
            if (input.expectedEvent() != eventNumber - 1 || !decision.equals(saved.status()) || !comment.equals(saved.comment())) {
                return reviewConflict("This confirmation was already used for a different response.");
            }
            return ResponseEntity.ok(clientMilestone(id, recorded));
        }
        if (input.expectedEvent() != current.event() || !"PENDING_REVIEW".equals(current.status())) {
            return reviewConflict("This review changed. Refresh the milestones before replying.");
        }
        long eventNumber = current.event() + 1;
        addReviewEvent(project, id, eventNumber, decision, actor, comment, null);
        db.update("insert into gantt_milestone_review_keys values (?, ?, ?, ?, ?)", project, id, actor, key, eventNumber);
        return ResponseEntity.ok(clientMilestone(id, reviewHistory(project, id)));
    }

    private String reviewRequestKey(String raw) {
        try {
            if (raw != null && raw.length() == 36) return UUID.fromString(raw).toString();
        } catch (IllegalArgumentException ignored) {
            // Report malformed and missing keys consistently.
        }
        throw failure(HttpStatus.BAD_REQUEST, "Reopen the confirmation to submit this request.");
    }

    private List<String> deliveryLinks(List<String> links) {
        if (links == null) return List.of();
        if (links.size() > 10) throw failure(HttpStatus.BAD_REQUEST, "Add up to 10 delivery links.");
        for (String link : links) {
            try {
                var uri = java.net.URI.create(link == null || link.length() > 2048 ? "" : link);
                if (("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                        && uri.getHost() != null && uri.getUserInfo() == null) continue;
            } catch (IllegalArgumentException ignored) {
                // Invalid links use the same validation message.
            }
            throw failure(HttpStatus.BAD_REQUEST, "Use valid HTTP or HTTPS delivery links.");
        }
        return links.stream().distinct().toList();
    }

    private Milestone requireMilestone(String project, String id, String actor) {
        return listMilestones(project, actor, true).stream().filter(milestone -> milestone.id().equals(id)).findFirst()
                .orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "Milestone was not found."));
    }

    private void requireClient(String project, String actor) {
        if (!Boolean.TRUE.equals(db.queryForObject("""
                select exists(select 1 from gantt_client_members where project_id = ? and subject = ? and active = true)
                """, Boolean.class, project, actor))) {
            throw failure(HttpStatus.FORBIDDEN, "Only project clients can review published milestones.");
        }
    }

    private String reviewComment(MilestoneReviewRequest input) {
        String comment = input.comment() == null ? "" : input.comment().strip();
        if (input.expectedEvent() == null || comment.length() > 2000) {
            throw failure(HttpStatus.BAD_REQUEST, "Enter a review comment of up to 2,000 characters.");
        }
        return comment;
    }

    private void addReviewEvent(String project, String id, long number, String status, String actor, String comment, String publication) {
        db.update("insert into gantt_milestone_reviews values (?, ?, ?, ?, ?, ?, ?, ?)",
                project, id, number, status, actor, OffsetDateTime.now(ZoneOffset.UTC), comment, publication);
    }

    private List<MilestoneReviewEvent> reviewHistory(String project, String id) {
        return db.query("""
                select event_no, status, actor, occurred_at, comment, publication
                from gantt_milestone_reviews where project_id = ? and milestone_id = ? order by event_no desc
                """, (row, index) -> {
                    String payload = row.getString(6);
                    return new MilestoneReviewEvent(row.getLong(1), row.getString(2), row.getString(3),
                            row.getObject(4, OffsetDateTime.class).toInstant().toString(), row.getString(5),
                            payload == null ? null : json.readValue(payload, MilestonePublication.class));
                }, project, id);
    }

    private static MilestoneReview reviewState(List<MilestoneReviewEvent> history) {
        return history.isEmpty() ? new MilestoneReview("NOT_SUBMITTED", 0, history)
                : new MilestoneReview(history.getFirst().status(), history.getFirst().event(), history);
    }

    private static ClientMilestone clientMilestone(String id, List<MilestoneReviewEvent> history) {
        var latest = history.getFirst();
        var publication = history.stream().map(MilestoneReviewEvent::publication).filter(Objects::nonNull).findFirst().orElseThrow();
        boolean pending = "PENDING_REVIEW".equals(latest.status());
        var previousReviews = history.stream().skip(1)
                .filter(event -> "ACCEPTED".equals(event.status()) || "CHANGES_REQUESTED".equals(event.status()))
                .map(event -> new ClientReviewDecision(event.event(), event.status(), event.occurredAt(), event.comment()))
                .toList();
        return new ClientMilestone(id, latest.status(), latest.event(), publication,
                pending ? "" : latest.comment(), pending ? null : latest.occurredAt(), previousReviews);
    }

    private ResponseEntity<ReviewConflict> reviewConflict(String message) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(new ReviewConflict(message));
    }

    @PatchMapping("/work-items")
    @Transactional
    public ResponseEntity<?> syncWorkItems(@PathVariable String project, @RequestBody WorkItemSync change,
                                           HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        Project current = findProject(project, true);
        String role = requireManager(project, actor);
        if (change.expectedRevision() == null || change.items() == null) {
            throw failure(HttpStatus.BAD_REQUEST, "Supply the current revision and work items.");
        }
        if (change.expectedRevision() != current.revision()) return stale(project, current, actor, role);
        var ids = new HashSet<String>();
        for (WorkItem item : change.items()) {
            if (item == null || item.id() == null || item.id().isBlank() || item.id().length() > 120
                    || item.key() == null || item.key().isBlank() || item.key().length() > 40
                    || item.title() == null || item.title().isBlank()
                    || (item.assignee() != null && (item.assignee().isBlank() || item.assignee().length() > 254))
                    || !("Task".equals(item.type()) || "Bug".equals(item.type()) || "Subtask".equals(item.type()))
                    || item.closed() == null || !ids.add(item.id())
                    || (item.deliveryKind() != null && !List.of("", "code", "manual").contains(item.deliveryKind()))
                    || (item.dependencyIds() != null && !validIds(item.dependencyIds()))) {
                throw failure(HttpStatus.BAD_REQUEST, "Supply valid, distinct Task, Bug or Subtask metadata.");
            }
        }
        var deletedIds = change.deletedIds() == null ? List.<String>of() : change.deletedIds();
        if (!validIds(deletedIds) || deletedIds.stream().anyMatch(ids::contains)) {
            throw failure(HttpStatus.BAD_REQUEST, "Supply distinct deleted work item IDs outside the active batch.");
        }

        var tasks = new HashMap<String, Task>();
        listTasks(project, actor, true, true).forEach(task -> tasks.put(task.id(), task));
        var archived = new HashSet<>(archivedWorkItemIds(project));
        var dependencies = listDependencies(project, true);
        var validTaskIds = new HashSet<>(tasks.keySet());
        validTaskIds.removeAll(archived);
        validTaskIds.addAll(ids);
        validTaskIds.removeAll(deletedIds);
        var updatedDependencies = new HashMap<>(dependencies);
        for (WorkItem item : change.items()) {
            if (item.dependencyIds() != null) updatedDependencies.put(item.id(), item.dependencyIds().stream().sorted().toList());
        }
        for (WorkItem item : change.items()) {
            var previousLinks = dependencies.getOrDefault(item.id(), List.of());
            for (String predecessor : updatedDependencies.getOrDefault(item.id(), List.of())) {
                if (previousLinks.contains(predecessor)) continue;
                if (!validTaskIds.contains(predecessor)) {
                    throw failure(HttpStatus.BAD_REQUEST, item.key() + " must depend on a work item in the same project.");
                }
                if (predecessor.equals(item.id())) {
                    throw failure(HttpStatus.BAD_REQUEST, item.key() + " cannot depend on itself.");
                }
                if (reachesPredecessor(predecessor, item.id(), updatedDependencies)) {
                    throw failure(HttpStatus.BAD_REQUEST, item.key() + " would create a circular dependency.");
                }
            }
        }
        boolean changed = alerts.updateTimezone(project, change.alertTimezone());
        var alertInputs = alerts.inputs(project);
        var workItemChanges = new ArrayList<WorkItemChange>();
        for (String id : deletedIds) {
            Task task = tasks.get(id);
            if (task != null && !archived.contains(id)) {
                db.update("insert into gantt_archived_work_items values (?, ?)", project, id);
                workItemChanges.add(new WorkItemChange(id, task.key(), "ARCHIVE", null, null));
                changed = true;
            }
        }
        var sharedHandoffs = new HashMap<String, TaskHandoffs.Event>();
        handoffs.view(project, null).events().forEach(event -> sharedHandoffs.put(event.taskId(), event));
        for (WorkItem supplied : change.items()) {
            var handoff = sharedHandoffs.get(supplied.id());
            WorkItem item = handoff == null ? supplied : supplied.withClosed("Done".equals(handoff.status()));
            Task previous = tasks.get(item.id());
            if (archived.contains(item.id())) {
                db.update("delete from gantt_archived_work_items where project_id = ? and task_id = ?", project, item.id());
                workItemChanges.add(new WorkItemChange(item.id(), item.key(), "RESTORE", null, null));
                changed = true;
            }
            boolean metadataChanged = previous == null || !previous.workItem().equals(item.metadata());
            if (metadataChanged) {
                saveWorkItemMetadata(project, item, previous);
                String oldAssignee = previous == null ? null : previous.assignee();
                if (!Objects.equals(oldAssignee, item.assignee())) {
                    workItemChanges.add(new WorkItemChange(item.id(), item.key(), "ASSIGNMENT", oldAssignee, item.assignee()));
                }
                changed = true;
            }
            if (item.deliveryKind() != null && (handoff == null || "In progress".equals(handoff.status()))) {
                String kind = item.deliveryKind().isBlank() ? null : item.deliveryKind();
                if (db.update("""
                        update gantt_work_item_context set definition_kind = ? where project_id = ? and task_id = ?
                        and definition_kind is distinct from ?
                        """, kind, project, item.id(), kind) > 0) changed = true;
            }
            if (alerts.updateInput(project, item.id(), item.alertInput(), alertInputs.get(item.id()))) changed = true;
            if (item.dependencyIds() != null) {
                var links = updatedDependencies.get(item.id());
                if (!links.equals(dependencies.getOrDefault(item.id(), List.of()))) {
                    db.update("delete from gantt_work_item_dependencies where project_id = ? and task_id = ?", project, item.id());
                    for (String link : links) {
                        db.update("insert into gantt_work_item_dependencies values (?, ?, ?)", project, item.id(), link);
                    }
                    changed = true;
                }
            }
        }
        if (!workItemChanges.isEmpty()) {
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            long version = appendVersion(project, actor, now, "WORK_ITEMS");
            for (var event : workItemChanges) {
                db.update("""
                        insert into gantt_work_item_audit values (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """, project, version, event.id(), event.taskKey(), event.action(), actor, now,
                        event.oldAssignee(), event.newAssignee());
            }
        }
        Project updated = changed ? advance(project, current, current.baselineVersion()) : current;
        if (changed) scanAlerts(project, actor);
        return ResponseEntity.ok(snapshot(project, updated, actor, role));
    }

    @GetMapping("/control-tower/alerts")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ResponseEntity<?> listAlerts(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(alerts.read(project));
    }

    @PostMapping("/control-tower/alerts/refresh")
    @Transactional
    public ResponseEntity<?> refreshAlerts(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        findProject(project, true);
        scanAlerts(project, actor);
        return ResponseEntity.ok(alerts.read(project));
    }

    @PatchMapping("/control-tower/alerts/{alertId}/status")
    @Transactional
    public ResponseEntity<?> transitionAlert(@PathVariable String project, @PathVariable String alertId,
                                             @RequestBody ControlTowerAlertStore.Change change, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        findProject(project, true);
        scanAlerts(project, actor);
        var result = alerts.transition(project, alertId, actor, change);
        if (result.stale()) return ResponseEntity.status(HttpStatus.CONFLICT).body(new ControlTowerAlertStore.Conflict(
                "This alert changed. Review its current status and try again.", result.alert()));
        return ResponseEntity.ok(result.alert());
    }

    private void scanAlerts(String project, String actor) {
        alerts.scan(project, listTasks(project, actor, true, true), new HashSet<>(archivedWorkItemIds(project)),
                listDependencies(project, true));
    }

    private static boolean reachesPredecessor(String start, String target, Map<String, List<String>> dependencies) {
        var pending = new ArrayDeque<String>();
        var visited = new HashSet<String>();
        pending.add(start);
        while (!pending.isEmpty()) {
            String item = pending.removeFirst();
            if (target.equals(item)) return true;
            if (visited.add(item)) pending.addAll(dependencies.getOrDefault(item, List.of()));
        }
        return false;
    }

    private void saveWorkItemMetadata(String project, WorkItem item, Task previous) {
        if (previous == null) {
            db.update("""
                    insert into gantt_tasks (project_id, id, task_key, title, assignee, closed)
                    values (?, ?, ?, ?, ?, ?)
                    """, project, item.id(), item.key(), item.title(), item.assignee(), item.closed());
        } else {
            db.update("""
                    update gantt_tasks set task_key = ?, title = ?, assignee = ?, closed = ?
                    where project_id = ? and id = ?
                    """, item.key(), item.title(), item.assignee(), item.closed(), project, item.id());
        }
        if (previous == null || previous.type() == null) {
            db.update("insert into gantt_work_item_context (project_id, task_id, work_item_type, sprint_name) values (?, ?, ?, ?)",
                    project, item.id(), item.type(), item.sprint());
        } else if (!Objects.equals(previous.sprint(), item.sprint()) || !Objects.equals(previous.type(), item.type())) {
            db.update("""
                    update gantt_work_item_context set work_item_type = ?, sprint_name = ? where project_id = ? and task_id = ?
                    """, item.type(), item.sprint(), project, item.id());
        }
    }

    private boolean validIds(List<String> ids) {
        return ids.stream().allMatch(id -> id != null && !id.isBlank() && id.length() <= 120)
                && new HashSet<>(ids).size() == ids.size();
    }

    @PostMapping("/critical-path")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ResponseEntity<?> criticalPath(@PathVariable String project, @RequestBody CriticalPathRequest input,
                                          HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        String role = requireManager(project, actor);
        Project current = findProject(project, false);
        if (input.expectedRevision() == null || input.itemIds() == null || !validIds(input.itemIds())) {
            throw failure(HttpStatus.BAD_REQUEST, "Supply the schedule revision and project work item IDs.");
        }
        if (input.expectedRevision() != current.revision()) return stale(project, current, actor, role);
        var tasks = new HashMap<String, Task>();
        listTasks(project, actor, true).forEach(task -> tasks.put(task.id(), task));
        Long version = db.queryForObject("select max(version_no) from schedule_versions where project_id = ?", Long.class, project);
        var dependencies = listDependencies(project);
        var proposal = input.proposed();
        if (proposal != null) {
            var task = tasks.get(proposal.taskId());
            LocalDate start = proposal.plannedStart();
            LocalDate end = proposal.plannedEnd();
            if (task == null || !input.itemIds().contains(task.id()) || start == null || end == null
                    || end.isBefore(start) || start.getYear() < 1 || end.getYear() > 9999) {
                throw failure(HttpStatus.BAD_REQUEST, "Choose a project task and valid planned dates.");
            }
            if (task.frozen() || task.closed()) {
                return ResponseEntity.status(HttpStatus.CONFLICT).body(new Conflict(
                        "This task can no longer be scheduled.", snapshot(project, current, actor, role)));
            }
            return ResponseEntity.ok(new CriticalPathImpactResponse(current.revision(), version,
                    CriticalPathImpact.compare(input.itemIds(), tasks, dependencies, listMilestones(project, actor, true),
                            task, start, end)));
        }
        return ResponseEntity.ok(new CriticalPathResponse(current.revision(), version,
                CriticalPath.analyze(input.itemIds(), tasks, dependencies)));
    }

    @GetMapping("/schedule-proposal")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ResponseEntity<?> scheduleProposal(@PathVariable String project, HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        return ResponseEntity.ok(new DraftState(findProject(project, false).revision(), findDraft(project, actor)));
    }

    @PostMapping("/schedule-proposal/preview")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ResponseEntity<?> previewScheduleProposal(@PathVariable String project, @RequestBody DraftRequest input,
                                                     HttpServletRequest request) {
        return prepareScheduleProposal(project, input, request, false);
    }

    @PatchMapping("/schedule-proposal")
    @Transactional
    public ResponseEntity<?> saveScheduleProposal(@PathVariable String project, @RequestBody DraftRequest input,
                                                  HttpServletRequest request) {
        return prepareScheduleProposal(project, input, request, true);
    }

    @PostMapping("/schedule-proposal/optimize")
    @Transactional
    public ResponseEntity<?> optimizeScheduleProposal(@PathVariable String project, @RequestBody OptimizeRequest input,
                                                      HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        String role = requireManager(project, actor);
        if (input.expectedRevision() == null || input.taskId() == null || input.taskId().isBlank()
                || input.taskId().length() > 120 || input.asOf() == null
                || input.asOf().getYear() < 1 || input.asOf().getYear() > 9999 || input.work() == null) {
            return ResponseEntity.badRequest().body(new ReviewConflict("Choose an alert task and supply the current planning inputs."));
        }
        Project current = findProject(project, true);
        if (input.expectedRevision() != current.revision()) return stale(project, current, actor, role);
        if (findDraft(project, actor) != null) {
            return conflict("Review or discard your existing schedule draft before optimizing again.", project, current, actor, role);
        }
        var tasks = new HashMap<String, Task>();
        listTasks(project, actor, true).forEach(task -> tasks.put(task.id(), task));
        var dependencies = listDependencies(project);
        try {
            var changes = AlertScheduleOptimizer.plan(input.taskId(), input.asOf(), tasks, dependencies, input.work());
            var draft = buildDraft(project, actor, current, changes, tasks.keySet(), tasks, dependencies,
                    UUID.randomUUID().toString(), tasks.get(input.taskId()).key());
            saveDraft(project, actor, draft, false);
            return ResponseEntity.ok(new DraftState(current.revision(), draft));
        } catch (AlertScheduleOptimizer.Rejected rejected) {
            return ResponseEntity.unprocessableContent().body(new OptimizationProblem(rejected.outcome, rejected.getMessage()));
        }
    }

    private ResponseEntity<?> prepareScheduleProposal(String project, DraftRequest input, HttpServletRequest request, boolean save) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        String role = requireManager(project, actor);
        Project current = findProject(project, save);
        if (input.expectedRevision() == null || input.itemIds() == null || !validIds(input.itemIds())
                || input.changes() == null || input.changes().isEmpty()) {
            throw failure(HttpStatus.BAD_REQUEST, "Choose at least one task and enter proposed dates.");
        }
        if (input.expectedRevision() != current.revision()) return stale(project, current, actor, role);
        var existing = findDraft(project, actor);
        if (!Objects.equals(existing == null ? null : existing.token(), input.draftToken())) {
            throw failure(HttpStatus.CONFLICT, "The draft changed in another tab. Reopen Schedule proposals.");
        }
        if (existing != null && existing.baseRevision() != current.revision()) {
            throw failure(HttpStatus.CONFLICT, "Schedule changed. Discard the old draft before creating a new one.");
        }
        if (existing != null && existing.sourceTaskKey() != null) {
            throw failure(HttpStatus.CONFLICT, "Discard the optimized draft before editing dates manually.");
        }
        var tasks = new HashMap<String, Task>();
        listTasks(project, actor, true).forEach(task -> tasks.put(task.id(), task));
        var token = save ? UUID.randomUUID().toString() : input.draftToken();
        var draft = buildDraft(project, actor, current, input.changes(), new HashSet<>(input.itemIds()), tasks,
                listDependencies(project), token, null);
        if (save) saveDraft(project, actor, draft, existing != null);
        return ResponseEntity.ok(new DraftState(current.revision(), draft));
    }

    private Draft buildDraft(String project, String actor, Project current, List<ProposedSchedule> changes,
                             Set<String> scope, Map<String, Task> tasks, Map<String, List<String>> dependencies,
                             String token, String sourceTaskKey) {
        var updated = new HashMap<>(tasks);
        var seen = new HashSet<String>();
        var rows = new ArrayList<DraftRow>();
        for (var change : changes) {
            var task = change == null ? null : tasks.get(change.taskId());
            if (task == null || !scope.contains(task.id()) || !seen.add(task.id()) || task.frozen() || task.closed()
                    || change.plannedStart() == null || change.plannedEnd() == null
                    || change.plannedEnd().isBefore(change.plannedStart()) || change.plannedStart().getYear() < 1
                    || change.plannedEnd().getYear() > 9999) {
                throw failure(HttpStatus.BAD_REQUEST, "Choose distinct open, unfrozen tasks and enter valid dates.");
            }
            if (Objects.equals(task.plannedStart(), change.plannedStart()) && Objects.equals(task.plannedEnd(), change.plannedEnd())) continue;
            updated.put(task.id(), CriticalPathImpact.withDates(task, change.plannedStart(), change.plannedEnd()));
            rows.add(new DraftRow(task.id(), task.key(), task.title(), task.plannedStart(), task.plannedEnd(),
                    change.plannedStart(), change.plannedEnd()));
        }
        if (rows.isEmpty()) throw failure(HttpStatus.BAD_REQUEST, "Change at least one set of dates.");
        Long version = db.queryForObject("select max(version_no) from schedule_versions where project_id = ?", Long.class, project);
        var impact = CriticalPathImpact.compare(scope.stream().sorted().toList(), tasks, updated, dependencies,
                listMilestones(project, actor, true));
        if (sourceTaskKey != null) {
            var changed = new HashSet<String>();
            rows.forEach(row -> changed.add(row.taskId()));
            String problem = proposalDependencyProblem(updated, changed, dependencies);
            if (problem != null) throw new AlertScheduleOptimizer.Rejected("INFEASIBLE", problem);
        }
        return new Draft(token, current.revision(), version, rows, impact, sourceTaskKey);
    }

    private void saveDraft(String project, String actor, Draft draft, boolean replace) {
        String payload = json.writeValueAsString(draft);
        if (replace) db.update("update gantt_schedule_drafts set token = ?, payload = ? where project_id = ? and actor = ?",
                draft.token(), payload, project, actor);
        else db.update("insert into gantt_schedule_drafts values (?, ?, ?, ?)", project, actor, draft.token(), payload);
    }

    @PatchMapping("/schedule-proposal/discard")
    @Transactional
    public ResponseEntity<?> discardScheduleProposal(@PathVariable String project, @RequestBody DraftDiscard input,
                                                     HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        requireManager(project, actor);
        Project current = findProject(project, true);
        if (db.update("delete from gantt_schedule_drafts where project_id = ? and actor = ? and token = ?",
                project, actor, input.draftToken()) == 0) {
            throw failure(HttpStatus.CONFLICT, "The draft changed in another tab. Reopen Schedule proposals.");
        }
        return ResponseEntity.ok(new DraftState(current.revision(), null));
    }

    @PatchMapping("/schedule-proposal/apply")
    @Transactional
    public ResponseEntity<?> applyScheduleProposal(@PathVariable String project, @RequestBody DraftApply input,
                                                   HttpServletRequest request) {
        String actor = subject(project, request);
        if (actor == null) return unauthorized();
        String role = requireManager(project, actor);
        if (!Boolean.TRUE.equals(input.confirmed()) || input.expectedRevision() == null || input.draftToken() == null) {
            throw failure(HttpStatus.BAD_REQUEST, "Confirm the saved draft before applying it.");
        }
        String key = reviewRequestKey(request.getHeader("Idempotency-Key"));
        Project current = findProject(project, true);
        var receipt = db.query("""
                select payload from gantt_proposal_apply_receipts where project_id = ? and actor = ? and request_key = ?
                """, (row, index) -> json.readValue(row.getString(1), AppliedDraftReceipt.class), project, actor, key)
                .stream().findFirst();
        if (receipt.isPresent()) {
            var saved = receipt.get();
            if (!saved.draftToken().equals(input.draftToken()) || saved.baseRevision() != input.expectedRevision()) {
                return conflict("This confirmation was already used for a different draft.", project, current, actor, role);
            }
            return ResponseEntity.ok(saved.result());
        }
        Draft draft = findDraft(project, actor);
        if (draft == null || !draft.token().equals(input.draftToken())) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(
                    new Conflict("The draft changed. Reopen Schedule proposals.", null));
        }
        var tasks = new HashMap<String, Task>();
        listTasks(project, actor, true).forEach(task -> tasks.put(task.id(), task));
        var updated = new HashMap<>(tasks);
        var changed = new HashSet<String>();
        for (var row : draft.rows()) {
            Task task = tasks.get(row.taskId());
            if (task == null || task.closed() || task.frozen()) {
                return conflict(row.key() + " can no longer be scheduled because it is closed, frozen or unavailable.",
                        project, current, actor, role);
            }
            updated.put(task.id(), CriticalPathImpact.withDates(task, row.plannedStart(), row.plannedEnd()));
            changed.add(task.id());
        }
        if (input.expectedRevision() != current.revision() || draft.baseRevision() != current.revision()) {
            return stale(project, current, actor, role);
        }
        String dependencyProblem = proposalDependencyProblem(updated, changed, listDependencies(project));
        if (dependencyProblem != null) return conflict(dependencyProblem, project, current, actor, role);

        for (var row : draft.rows()) {
            db.update("update gantt_tasks set planned_start = ?, planned_finish = ? where project_id = ? and id = ?",
                    row.plannedStart(), row.plannedEnd(), project, row.taskId());
        }
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        long version = appendVersion(project, actor, now, "PROPOSAL");
        for (var row : draft.rows()) {
            Task task = tasks.get(row.taskId());
            db.update("insert into gantt_proposal_audit values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    project, version, row.taskId(), draft.token(), actor, now,
                    task.plannedStart(), task.plannedEnd(), row.plannedStart(), row.plannedEnd());
        }
        db.update("delete from gantt_schedule_drafts where project_id = ? and actor = ?", project, actor);
        Project next = advance(project, current, current.baselineVersion());
        var result = new AppliedDraft(next.revision(), version, snapshot(project, next, actor, role));
        db.update("insert into gantt_proposal_apply_receipts values (?, ?, ?, ?)", project, actor, key,
                json.writeValueAsString(new AppliedDraftReceipt(draft.token(), draft.baseRevision(), result)));
        return ResponseEntity.ok(result);
    }

    private static String proposalDependencyProblem(Map<String, Task> tasks, HashSet<String> changed,
                                                    Map<String, List<String>> dependencies) {
        for (var link : dependencies.entrySet()) {
            Task successor = tasks.get(link.getKey());
            if (successor == null || successor.closed() || successor.plannedStart() == null) continue;
            for (String id : link.getValue()) {
                if (!changed.contains(successor.id()) && !changed.contains(id)) continue;
                Task predecessor = tasks.get(id);
                if (predecessor != null && predecessor.closed()) continue;
                if (predecessor == null || predecessor.plannedEnd() == null) {
                    return successor.key() + " depends on a task without a planned finish.";
                }
                if (!predecessor.plannedEnd().isBefore(successor.plannedStart())) {
                    return successor.key() + " must start after " + predecessor.key() + " finishes.";
                }
            }
        }
        return null;
    }

    private Draft findDraft(String project, String actor) {
        return db.query("select payload from gantt_schedule_drafts where project_id = ? and actor = ?",
                (row, index) -> json.readValue(row.getString(1), Draft.class), project, actor).stream().findFirst().orElse(null);
    }

    private long appendVersion(String project, String actor, OffsetDateTime now) {
        return appendVersion(project, actor, now, "MANUAL");
    }

    private long appendVersion(String project, String actor, OffsetDateTime now, String source) {
        long version = db.queryForObject("select coalesce(max(version_no), 0) + 1 from schedule_versions where project_id = ?",
                Long.class, project);
        db.update("insert into schedule_versions values (?, ?, ?, ?, ?)", project, version, source, actor, now);
        db.update("""
                insert into schedule_entries
                select project_id, ?, id, task_key, title, planned_start, planned_finish, frozen
                from gantt_tasks task where project_id = ? and planned_start is not null
                  and not exists (select 1 from gantt_archived_work_items a
                      where a.project_id = task.project_id and a.task_id = task.id)
                """, version, project);
        var tasks = listTasks(project, actor, true);
        var plannedFinish = tasks.stream().map(Task::plannedEnd).filter(Objects::nonNull).max(LocalDate::compareTo).orElse(null);
        var forecast = forecastFor(tasks, listDependencies(project));
        db.update("insert into gantt_version_forecasts values (?, ?, ?, ?, ?)",
                project, version, plannedFinish, forecast.finish(), forecast.partial());
        return version;
    }

    private Project advance(String project, Project current, Long baseline) {
        long revision = current.revision() + 1;
        db.update("update gantt_projects set revision = ?, baseline_version = ? where id = ?", revision, baseline, project);
        return new Project(revision, baseline);
    }

    private void auditControl(String project, long revision, long version, String action, String task, String actor, OffsetDateTime now) {
        db.update("insert into gantt_control_audit values (?, ?, ?, ?, ?, ?, ?)", project, revision, version, action, task, actor, now);
    }

    private Task findTask(String project, String taskId) {
        return db.query("""
                select id, task_key, title, planned_start, planned_finish, frozen, closed, assignee,
                       null as milestone_id, null as work_item_type, null as sprint_name, null as definition_kind from gantt_tasks task
                where project_id = ? and id = ?
                  and not exists (select 1 from gantt_archived_work_items a
                      where a.project_id = task.project_id and a.task_id = task.id)
                """, this::readTask, project, taskId)
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "Task was not found."));
    }

    private Task readTask(ResultSet row, int index) throws SQLException {
        return new Task(row.getString("id"), row.getString("task_key"), row.getString("title"), row.getObject("planned_start", LocalDate.class),
                row.getObject("planned_finish", LocalDate.class), row.getBoolean("frozen"), row.getBoolean("closed"),
                row.getString("milestone_id"), row.getString("assignee"), row.getString("work_item_type"),
                row.getString("sprint_name"), row.getString("definition_kind"));
    }

    private List<Task> listTasks(String project, String actor, boolean manager) {
        return listTasks(project, actor, manager, false);
    }

    private List<Task> listTasks(String project, String actor, boolean manager, boolean includeArchived) {
        return db.query("""
                select task.id, task.task_key, task.title, task.planned_start, task.planned_finish, task.frozen, task.closed,
                       task.assignee, link.milestone_id, context.work_item_type, context.sprint_name, context.definition_kind
                from gantt_tasks task left join gantt_milestone_tasks link
                  on link.project_id = task.project_id and link.task_id = task.id
                left join gantt_work_item_context context on context.project_id = task.project_id and context.task_id = task.id
                where task.project_id = ? and (? or task.assignee = ?)
                  and (? or not exists (select 1 from gantt_archived_work_items a
                      where a.project_id = task.project_id and a.task_id = task.id))
                order by task.id
                """, this::readTask, project, manager, actor, includeArchived);
    }

    private Map<String, List<String>> listDependencies(String project) {
        return listDependencies(project, false);
    }

    private Map<String, List<String>> listDependencies(String project, boolean includeArchived) {
        Map<String, List<String>> dependencies = new HashMap<>();
        db.query("""
                select task_id, predecessor_id from gantt_work_item_dependencies d
                where project_id = ? and (? or not exists (
                    select 1 from gantt_archived_work_items a where a.project_id = d.project_id
                        and a.task_id in (d.task_id, d.predecessor_id)))
                order by task_id, predecessor_id
                """, row -> {
                    dependencies.computeIfAbsent(row.getString(1), ignored -> new ArrayList<>()).add(row.getString(2));
                }, project, includeArchived);
        return dependencies;
    }

    private List<String> archivedWorkItemIds(String project) {
        return db.queryForList("select task_id from gantt_archived_work_items where project_id = ? order by task_id",
                String.class, project);
    }

    private List<Milestone> listMilestones(String project, String actor, boolean manager) {
        return db.query("""
                select m.id, m.number, m.name, m.description, m.due_date,
                       case when count(t.id) = count(t.planned_finish) then max(t.planned_finish) end as forecast_date,
                       count(t.id) > count(t.planned_finish) as forecast_incomplete
                from gantt_milestones m
                left join gantt_milestone_tasks link on link.project_id = m.project_id and link.milestone_id = m.id
                left join gantt_tasks t on t.project_id = link.project_id and t.id = link.task_id
                  and not exists (select 1 from gantt_archived_work_items a
                      where a.project_id = t.project_id and a.task_id = t.id)
                where m.project_id = ? and (? or exists (
                    select 1 from gantt_milestone_tasks own_link
                    join gantt_tasks own_task on own_task.project_id = own_link.project_id and own_task.id = own_link.task_id
                    where own_link.project_id = m.project_id and own_link.milestone_id = m.id and own_task.assignee = ?
                      and not exists (select 1 from gantt_archived_work_items a
                          where a.project_id = own_task.project_id and a.task_id = own_task.id)
                ))
                group by m.id, m.number, m.name, m.description, m.due_date
                order by m.number
                """, (row, index) -> new Milestone(row.getString("id"), String.format(Locale.ROOT, "MS-%02d", row.getLong("number")),
                row.getString("name"), row.getString("description"), row.getObject("due_date", LocalDate.class),
                row.getObject("forecast_date", LocalDate.class), row.getBoolean("forecast_incomplete")), project, manager, actor);
    }

    private ResponseEntity<Conflict> stale(String project, Project current, String actor, String role) {
        return conflict("The schedule changed. Review the latest dates before saving.", project, current, actor, role);
    }

    private ResponseEntity<Conflict> conflict(String message, String project, Project current, String actor, String role) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(new Conflict(message, snapshot(project, current, actor, role)));
    }

    private String requireManager(String project, String actor) {
        String role = role(project, actor);
        if (!"PM".equals(role)) throw failure(HttpStatus.FORBIDDEN, "Only the PM can edit the schedule.");
        return role;
    }

    private Snapshot snapshot(String id, Project project, String actor, String role) {
        boolean manager = "PM".equals(role);
        List<Task> tasks = listTasks(id, actor, manager);
        List<Milestone> milestones = listMilestones(id, actor, manager);
        if (!manager) return new Snapshot(project.revision(), tasks, null, milestones, false, null, false, false, false,
                false, null, null, null, null);
        record VersionHeader(long number, String actor, String savedAt, VersionForecast forecast) {}
        var headers = db.query("""
                select v.version_no, v.approved_by, v.approved_at, f.planned_finish, f.forecast_finish, f.partial
                from schedule_versions v left join gantt_version_forecasts f
                  on f.project_id = v.project_id and f.version_no = v.version_no
                where v.project_id = ? order by v.version_no
                """, (row, index) -> {
                    Boolean partial = row.getObject("partial", Boolean.class);
                    return new VersionHeader(row.getLong(1), row.getString(2),
                            row.getObject(3, OffsetDateTime.class).toInstant().toString(),
                            partial == null ? null : new VersionForecast(row.getObject("planned_finish", LocalDate.class),
                                    row.getObject("forecast_finish", LocalDate.class), partial));
                }, id);
        var changes = new HashMap<Long, List<WorkItemChange>>();
        db.query("""
                select version_no, work_item_id, task_key, action, old_assignee, new_assignee
                from gantt_work_item_audit where project_id = ? order by version_no, task_key, action
                """, row -> {
                    changes.computeIfAbsent(row.getLong(1), ignored -> new ArrayList<>()).add(
                            new WorkItemChange(row.getString(2), row.getString(3), row.getString(4), row.getString(5), row.getString(6)));
                }, id);
        List<Version> versions = headers.stream().map(header -> new Version(header.number(), header.actor(), header.savedAt(),
                db.query("""
                        select work_item_id, task_key, title, start_on, finish_on, frozen from schedule_entries
                        where project_id = ? and version_no = ? order by work_item_id
                        """, (row, index) -> new Entry(row.getString(1), row.getString(2), row.getString(3),
                        row.getObject(4, LocalDate.class).toEpochDay(), row.getObject(5, LocalDate.class).toEpochDay(),
                        row.getBoolean(6)), id, header.number()), header.forecast(),
                changes.getOrDefault(header.number(), List.of()))).toList();
        var dependencies = listDependencies(id);
        return new Snapshot(project.revision(), tasks, new History(project.baselineVersion(), versions), milestones, true,
                dependencies, true, true, true, true, forecastFor(tasks, dependencies), archivedWorkItemIds(id),
                alerts.inputs(id), alerts.timezone(id));
    }

    private CriticalPathImpact.Forecast forecastFor(List<Task> tasks, Map<String, List<String>> dependencies) {
        var byId = new HashMap<String, Task>();
        tasks.forEach(task -> byId.put(task.id(), task));
        return CriticalPathImpact.forecast(CriticalPath.analyze(tasks.stream().map(Task::id).toList(), byId, dependencies, true));
    }

    private Project findProject(String project, boolean lock) {
        return db.query("select revision, baseline_version from gantt_projects where id = ?" + (lock ? " for update" : ""),
                (row, index) -> new Project(row.getLong(1), row.getObject(2, Long.class)), project)
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "Schedule project was not found."));
    }

    private String role(String project, String actor) {
        return db.query("select role from gantt_members where project_id = ? and subject = ? and active = true",
                (row, index) -> row.getString(1), project, actor).stream().findFirst()
                .orElseThrow(() -> failure(HttpStatus.FORBIDDEN, "You do not have access to this project."));
    }

    private String subject(String project, HttpServletRequest request) {
        if (request.getUserPrincipal() != null) return request.getUserPrincipal().getName();
        String header = request.getHeader("Authorization");
        if (project.equals(fixtureProject) && header != null) {
            if (matchesFixture(fixtureAuthorization, header)) return fixtureSubject;
            if (matchesFixture(fixtureClientAuthorization, header)) return fixtureClientSubject;
        }
        return null;
    }

    private static String basicAuthorization(String subject, String password) {
        return subject.isBlank() || password.isBlank() ? ""
                : "Basic " + Base64.getEncoder().encodeToString((subject + ":" + password).getBytes(StandardCharsets.UTF_8));
    }

    private static boolean matchesFixture(String expected, String supplied) {
        return !expected.isEmpty() && MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                supplied.getBytes(StandardCharsets.UTF_8));
    }

    private ResponseEntity<?> unauthorized() {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED).header("WWW-Authenticate", "Basic realm=\"DevSphere Gantt\"")
                .body(new Conflict("Sign in to the schedule server.", null));
    }

    private ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
