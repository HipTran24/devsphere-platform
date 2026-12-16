package com.project.devsphere.gantt;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("gantt")
class TaskHandoffs {
    record Evidence(String kind, String note, String repository, Long pullNumber, String sha, Long run, Integer attempt, String workflow) {}
    record Event(String taskId, long revision, String status, String action, String actor, String at, String reason, Evidence evidence) {}
    record Request(String taskId, long revision, String requestId, String action, String kind,
                   String note, String repository, Long pullNumber, String reason) {}
    record View(boolean enabled, List<Event> events) {}
    private record Task(String assignee, boolean closed, boolean blocked, String kind) {}

    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final ProjectGitHubStore github;
    private final GitHubQualityGate gate;
    private final TaskCriteria criteria;

    TaskHandoffs(JdbcTemplate db, ObjectMapper json, ProjectGitHubStore github, GitHubQualityGate gate, TaskCriteria criteria) {
        this.db = db;
        this.json = json;
        this.github = github;
        this.gate = gate;
        this.criteria = criteria;
    }

    View view(String project, String taskId) {
        if (github.repository(project) == null) return new View(false, List.of());
        return new View(true, events(project, taskId));
    }

    private List<Event> events(String project, String taskId) {
        if (taskId == null) return db.query("""
                select event_payload from gantt_task_handoffs events where project_id = ?
                  and revision = (select max(revision) from gantt_task_handoffs
                    where project_id = events.project_id and task_id = events.task_id)
                """, (row, index) -> json.readValue(row.getString(1), Event.class), project);
        return db.query("""
                select event_payload from gantt_task_handoffs where project_id = ? and task_id = ? order by revision desc
                """, (row, index) -> json.readValue(row.getString(1), Event.class), project, taskId);
    }

    @Transactional
    Event change(String project, String actor, String role, Request input) {
        if (input.taskId() == null || input.taskId().isBlank() || input.taskId().length() > 120 || input.requestId() == null
                || !input.requestId().matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")) {
            throw failure(HttpStatus.BAD_REQUEST, "Choose a task and provide a valid request ID.");
        }
        db.queryForObject("select id from gantt_projects where id = ? for update", String.class, project);
        if (github.repository(project) == null) throw failure(HttpStatus.CONFLICT, "Connect a repository to enable shared task handoff.");
        var task = db.query("""
                select task.assignee, task.closed, coalesce(inputs.blocked_reason, '') <> '', context.definition_kind
                from gantt_tasks task
                left join gantt_alert_inputs inputs on inputs.project_id = task.project_id and inputs.task_id = task.id
                left join gantt_work_item_context context on context.project_id = task.project_id and context.task_id = task.id
                where task.project_id = ? and task.id = ? and not exists
                    (select 1 from gantt_archived_work_items where project_id = task.project_id and task_id = task.id)
                """, (row, index) -> new Task(row.getString(1), row.getBoolean(2), row.getBoolean(3), row.getString(4)),
                project, input.taskId()).stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "Task not found."));
        String action = input.action();
        boolean developer = "submit".equals(action);
        if (developer ? !"DEVELOPER".equals(role) || !actor.equalsIgnoreCase(task.assignee()) : !"PM".equals(role)) {
            throw failure(HttpStatus.FORBIDDEN, "Only the assigned Developer can submit and only the PM can decide.");
        }
        var receipt = db.query("""
                select event_payload from gantt_task_handoffs where project_id = ? and task_id = ? and request_id = ?
                """, (row, index) -> json.readValue(row.getString(1), Event.class), project, input.taskId(), input.requestId())
                .stream().findFirst().orElse(null);
        if (receipt != null) {
            if (!actor.equals(receipt.actor()) || !Objects.equals(action, receipt.action())) throw conflict();
            return receipt;
        }
        var current = events(project, input.taskId()).stream().findFirst().orElse(null);
        long revision = current == null ? 0 : current.revision();
        String status = current == null ? (task.closed() ? "Done" : "In progress") : current.status();
        if (input.revision() != revision) throw conflict();
        String reason = bounded(input.reason());
        Evidence evidence = current == null ? null : current.evidence();
        if (developer && "In progress".equals(status)) {
            requireUnblocked(project, input.taskId(), task);
            criteria.requireEvidence(project, input.taskId(), false);
            if (task.kind() != null && !task.kind().equals(input.kind())) {
                throw failure(HttpStatus.UNPROCESSABLE_CONTENT, "Use the delivery type set by the PM.");
            }
            evidence = "manual".equals(input.kind()) && bounded(input.note()) != null
                    ? new Evidence("manual", bounded(input.note()), null, null, null, null, null, null)
                    : "code".equals(input.kind()) ? code(project, input.taskId(), input.repository(), input.pullNumber()) : null;
            if (evidence == null) throw failure(HttpStatus.UNPROCESSABLE_CONTENT, "Provide evidence for this delivery.");
            criteria.requirePullEvidence(project, input.taskId(), evidence);
            criteria.resetDecisions(project, input.taskId(), actor);
            status = "In review";
        } else if ("approve".equals(action) && "In review".equals(status)) {
            requireUnblocked(project, input.taskId(), task);
            criteria.requireEvidence(project, input.taskId(), true);
            if ("code".equals(evidence.kind())) {
                var latest = code(project, input.taskId(), evidence.repository(), evidence.pullNumber());
                if (!latest.equals(evidence)) throw failure(HttpStatus.CONFLICT, "The code evidence has changed. Request a new submission.");
            }
            status = "Done";
        } else if (("requestChanges".equals(action) && "In review".equals(status)) || ("reopen".equals(action) && "Done".equals(status))) {
            if (reason == null) throw failure(HttpStatus.UNPROCESSABLE_CONTENT, "Enter a reason.");
            status = "In progress";
        } else {
            throw conflict();
        }
        var event = new Event(input.taskId(), revision + 1, status, action, actor, Instant.now().toString(), reason, evidence);
        db.update("insert into gantt_task_handoffs values (?, ?, ?, ?, ?)",
                project, input.taskId(), event.revision(), input.requestId(), json.writeValueAsString(event));
        if (status.equals("Done") != task.closed()) {
            db.update("update gantt_tasks set closed = ? where project_id = ? and id = ?", status.equals("Done"), project, input.taskId());
            db.update("update gantt_projects set revision = revision + 1 where id = ?", project);
        }
        return event;
    }

    private Evidence code(String project, String taskId, String repository, Long number) {
        if (repository == null || number == null || number < 1) {
            throw failure(HttpStatus.UNPROCESSABLE_CONTENT, "Enter the linked GitHub pull request.");
        }
        var readiness = github.readiness(project, taskId, number);
        if (readiness.issue() != null) throw failure(HttpStatus.UNPROCESSABLE_CONTENT, readiness.issue());
        if (!repository.equalsIgnoreCase(readiness.repository())) {
            throw failure(HttpStatus.UNPROCESSABLE_CONTENT, "Use a pull request from the connected repository.");
        }
        var pull = readiness.pullRequest().activity();
        if (gate.policy(project) != null) {
            var result = gate.evaluate(project, number);
            if (!"passed".equals(result.status()) || !pull.sha().equals(result.sha())) {
                throw failure(HttpStatus.UNPROCESSABLE_CONTENT, "The Quality Gate must pass on the linked pull request SHA.");
            }
        }
        var run = readiness.workflow().activity();
        return new Evidence("code", null, readiness.repository(), number, pull.sha(), run.number(), run.attempt(), run.title());
    }

    private void requireUnblocked(String project, String id, Task task) {
        boolean waiting = Boolean.TRUE.equals(db.queryForObject("""
                select count(*) > 0 from gantt_work_item_dependencies edges left join gantt_tasks predecessor
                    on predecessor.project_id = edges.project_id and predecessor.id = edges.predecessor_id
                where edges.project_id = ? and edges.task_id = ? and (coalesce(predecessor.closed, false) = false
                    or exists (select 1 from gantt_archived_work_items where project_id = edges.project_id and task_id = edges.predecessor_id))
                """, Boolean.class, project, id));
        if (task.blocked() || waiting) throw failure(HttpStatus.CONFLICT, "Resolve blockers and dependencies before continuing.");
    }

    private static String bounded(String value) {
        if (value == null || value.isBlank()) return null;
        if (value.length() > 4_000) throw failure(HttpStatus.BAD_REQUEST, "Text must be at most 4,000 characters.");
        return value.strip();
    }

    private static ResponseStatusException conflict() {
        return failure(HttpStatus.CONFLICT, "The Task handoff has changed. Refresh and try again.");
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
