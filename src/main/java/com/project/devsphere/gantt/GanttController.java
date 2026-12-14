package com.project.devsphere.gantt;

import jakarta.servlet.http.HttpServletRequest;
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
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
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
    private final String fixtureProject;
    private final String fixtureSubject;
    private final String fixtureAuthorization;
    private final String fixtureClientSubject;
    private final String fixtureClientAuthorization;

    GanttController(JdbcTemplate db, ObjectMapper json, @Value("${devsphere.gantt.fixture-project:}") String fixtureProject,
                    @Value("${devsphere.gantt.fixture-subject:}") String fixtureSubject,
                    @Value("${devsphere.gantt.fixture-password:}") String fixturePassword,
                    @Value("${devsphere.gantt.fixture-client-subject:}") String fixtureClientSubject,
                    @Value("${devsphere.gantt.fixture-client-password:}") String fixtureClientPassword) {
        this.db = db;
        this.json = json;
        this.fixtureProject = fixtureProject;
        this.fixtureSubject = fixtureSubject;
        this.fixtureAuthorization = basicAuthorization(fixtureSubject, fixturePassword);
        this.fixtureClientSubject = fixtureClientSubject;
        this.fixtureClientAuthorization = basicAuthorization(fixtureClientSubject, fixtureClientPassword);
    }

    record Project(long revision, Long baselineVersion) {}
    record Task(String id, String key, String title, LocalDate plannedStart, LocalDate plannedEnd, boolean frozen, boolean closed,
                String milestoneId, String assignee, String type, String sprint) {
        WorkItem workItem() {
            return new WorkItem(id, key, title, assignee, type, sprint, closed, null);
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
                    CriticalPathImpact.Forecast forecast, List<String> archivedWorkItemIds) {}
    record Edit(Long expectedRevision, LocalDate plannedStart, LocalDate plannedEnd) {}
    record Freeze(Long expectedRevision, Boolean frozen) {}
    record Baseline(Long expectedRevision, Long version) {}
    record MilestoneEdit(Long expectedRevision, String milestoneId, String name, String description, LocalDate dueDate,
                         List<String> taskIds, Boolean confirmTransfers) {}
    record WorkItem(String id, String key, String title, String assignee, String type, String sprint, Boolean closed,
                    List<String> dependencyIds) {
        WorkItem metadata() { return new WorkItem(id, key, title, assignee, type, sprint, closed, null); }
    }
    record WorkItemSync(Long expectedRevision, List<WorkItem> items, List<String> deletedIds) {}
    record ProposedSchedule(String taskId, LocalDate plannedStart, LocalDate plannedEnd) {}
    record CriticalPathRequest(Long expectedRevision, List<String> itemIds, ProposedSchedule proposed) {}
    record CriticalPathResponse(long revision, Long version, CriticalPath.Result analysis) {}
    record CriticalPathImpactResponse(long revision, Long version, CriticalPathImpact.Preview impact) {}
    record DraftRequest(Long expectedRevision, String draftToken, List<String> itemIds, List<ProposedSchedule> changes) {}
    record DraftDiscard(String draftToken) {}
    record DraftApply(Long expectedRevision, String draftToken, Boolean confirmed) {}
    record DraftRow(String taskId, String key, String title, LocalDate currentStart, LocalDate currentEnd,
                    LocalDate plannedStart, LocalDate plannedEnd) {}
    record Draft(String token, long baseRevision, Long baseVersion, List<DraftRow> rows, CriticalPathImpact.Comparison impact) {}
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
        boolean changed = false;
        var workItemChanges = new ArrayList<WorkItemChange>();
        for (String id : deletedIds) {
            Task task = tasks.get(id);
            if (task != null && !archived.contains(id)) {
                db.update("insert into gantt_archived_work_items values (?, ?)", project, id);
                workItemChanges.add(new WorkItemChange(id, task.key(), "ARCHIVE", null, null));
                changed = true;
            }
        }
        for (WorkItem item : change.items()) {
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
        return ResponseEntity.ok(snapshot(project, updated, actor, role));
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
            db.update("insert into gantt_work_item_context values (?, ?, ?, ?)",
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
        var tasks = new HashMap<String, Task>();
        listTasks(project, actor, true).forEach(task -> tasks.put(task.id(), task));
        var updated = new HashMap<>(tasks);
        var seen = new HashSet<String>();
        var rows = new ArrayList<DraftRow>();
        var scope = new HashSet<>(input.itemIds());
        for (var change : input.changes()) {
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
        var impact = CriticalPathImpact.compare(input.itemIds(), tasks, updated, listDependencies(project),
                listMilestones(project, actor, true));
        var token = save ? UUID.randomUUID().toString() : input.draftToken();
        var draft = new Draft(token, current.revision(), version, rows, impact);
        if (save) {
            String payload = json.writeValueAsString(draft);
            if (existing == null) db.update("insert into gantt_schedule_drafts values (?, ?, ?, ?)", project, actor, token, payload);
            else db.update("update gantt_schedule_drafts set token = ?, payload = ? where project_id = ? and actor = ?",
                    token, payload, project, actor);
        }
        return ResponseEntity.ok(new DraftState(current.revision(), draft));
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
                       null as milestone_id, null as work_item_type, null as sprint_name from gantt_tasks task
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
                row.getString("sprint_name"));
    }

    private List<Task> listTasks(String project, String actor, boolean manager) {
        return listTasks(project, actor, manager, false);
    }

    private List<Task> listTasks(String project, String actor, boolean manager, boolean includeArchived) {
        return db.query("""
                select task.id, task.task_key, task.title, task.planned_start, task.planned_finish, task.frozen, task.closed,
                       task.assignee, link.milestone_id, context.work_item_type, context.sprint_name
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
        if (!manager) return new Snapshot(project.revision(), tasks, null, milestones, false, null, false, false, false, false, null, null);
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
                dependencies, true, true, true, true, forecastFor(tasks, dependencies), archivedWorkItemIds(id));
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
