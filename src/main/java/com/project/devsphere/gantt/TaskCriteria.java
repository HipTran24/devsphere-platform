package com.project.devsphere.gantt;

import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("gantt")
class TaskCriteria {
    record Evidence(String id, String kind, String value, String actor, String at) {}
    record Criterion(String id, String description, String kind, List<Evidence> evidence,
                     String decision, String reviewedBy, String reviewedAt) {}
    record Request(String taskId, String action, String id, String description, String kind, String value,
                   String decision, String evidenceId, List<Definition> definitions) {}
    record Definition(String id, String description, String kind) {}
    record View(boolean enabled, List<Criterion> criteria) {}

    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final ProjectGitHubStore github;

    TaskCriteria(JdbcTemplate db, ObjectMapper json, ProjectGitHubStore github) {
        this.db = db;
        this.json = json;
        this.github = github;
    }

    View view(String project, String taskId) {
        boolean enabled = github.repository(project) != null;
        return new View(enabled, enabled ? list(project, taskId) : List.of());
    }

    List<Criterion> list(String project, String taskId) {
        return db.query("""
                select criterion from gantt_task_criteria where project_id = ? and task_id = ? order by criterion_id
                """, (row, index) -> json.readValue(row.getString(1), Criterion.class), project, taskId);
    }

    void requireEvidence(String project, String taskId, boolean verified) {
        var missing = list(project, taskId).stream().filter(criterion -> verified ? !"Verified".equals(criterion.decision())
                : criterion.evidence().isEmpty()).map(Criterion::description).toList();
        if (!missing.isEmpty()) throw failure(HttpStatus.UNPROCESSABLE_CONTENT,
                (verified ? "Verify these acceptance criteria: " : "Attach evidence for these acceptance criteria: ")
                        + String.join(", ", missing));
    }

    void resetDecisions(String project, String taskId, String actor) {
        for (var criterion : list(project, taskId)) {
            if (criterion.decision() != null) save(project, taskId, actor, "clearDecision", pending(criterion, criterion.evidence()));
        }
    }

    void requirePullEvidence(String project, String taskId, TaskHandoffs.Evidence submission) {
        if (!"code".equals(submission.kind())) return;
        String expected = "/" + submission.repository() + "/pull/" + submission.pullNumber();
        var missing = list(project, taskId).stream().filter(criterion -> "PR".equals(criterion.kind())
                && criterion.evidence().stream().noneMatch(entry -> {
                    String path = URI.create(entry.value()).getPath().replaceFirst("/$", "");
                    return expected.equalsIgnoreCase(path);
                })).map(Criterion::description).toList();
        if (!missing.isEmpty()) throw failure(HttpStatus.UNPROCESSABLE_CONTENT,
                "Attach the submitted pull request to these acceptance criteria: " + String.join(", ", missing));
    }

    @Transactional
    View change(String project, String actor, String role, Request change) {
        db.queryForObject("select id from gantt_projects where id = ? for update", String.class, project);
        if (github.repository(project) == null) return new View(false, List.of());
        if (change.taskId() == null || change.taskId().isBlank() || change.taskId().length() > 120) {
            throw failure(HttpStatus.BAD_REQUEST, "Choose a work item.");
        }
        var task = db.query("""
                select assignee, closed from gantt_tasks task where project_id = ? and id = ? and not exists
                  (select 1 from gantt_archived_work_items where project_id = task.project_id and task_id = task.id)
                """, (row, index) -> new Object[] {row.getString(1), row.getBoolean(2)}, project, change.taskId())
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "Task not found."));
        String status = db.query("""
                select event_payload from gantt_task_handoffs where project_id = ? and task_id = ? order by revision desc limit 1
                """, (row, index) -> json.readValue(row.getString(1), TaskHandoffs.Event.class).status(), project, change.taskId())
                .stream().findFirst().orElse(Boolean.TRUE.equals(task[1]) ? "Done" : "In progress");
        boolean pm = "PM".equals(role);
        boolean assigned = "DEVELOPER".equals(role) && actor.equalsIgnoreCase((String) task[0]);
        boolean editing = "In progress".equals(status);
        if (change.action() == null) throw failure(HttpStatus.BAD_REQUEST, "Choose a checklist action.");
        var list = list(project, change.taskId());
        var current = list.stream().filter(criterion -> criterion.id().equals(change.id())).findFirst().orElse(null);
        switch (change.action()) {
            case "saveCriterion" -> {
                authorize(pm && editing);
                if (change.id() != null && current == null) throw failure(HttpStatus.CONFLICT, "Reload the checklist.");
                if (current == null && list.size() >= 100) throw failure(HttpStatus.CONFLICT, "The checklist is full.");
                String description = text(change.description(), 500);
                String kind = kind(change.kind());
                String id = current == null ? UUID.randomUUID().toString() : current.id();
                var evidence = current != null && kind.equals(current.kind()) ? current.evidence() : List.<Evidence>of();
                save(project, change.taskId(), actor, change.action(), new Criterion(id, description, kind, evidence, null, null, null));
            }
            case "importCriteria" -> {
                authorize(pm && editing);
                if (change.definitions() == null || change.definitions().size() > 100) throw failure(HttpStatus.BAD_REQUEST, "Invalid checklist.");
                var ids = new java.util.HashSet<>(list.stream().map(Criterion::id).toList());
                for (var definition : change.definitions()) {
                    if (definition == null) throw failure(HttpStatus.BAD_REQUEST, "Invalid criterion.");
                    String id = definition.id();
                    if (id == null || !id.matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")) id = UUID.randomUUID().toString();
                    if (!ids.add(id)) continue;
                    if (ids.size() > 100) throw failure(HttpStatus.CONFLICT, "The checklist is full.");
                    save(project, change.taskId(), actor, change.action(),
                            new Criterion(id, text(definition.description(), 500), kind(definition.kind()), List.of(), null, null, null));
                }
            }
            case "addCriterionEvidence" -> {
                authorize(assigned && editing);
                if (current == null) throw failure(HttpStatus.NOT_FOUND, "Criterion not found.");
                var evidence = new ArrayList<>(current.evidence());
                if (evidence.size() >= 30) throw failure(HttpStatus.CONFLICT, "This criterion has reached its evidence limit.");
                evidence.add(new Evidence(UUID.randomUUID().toString(), current.kind(), evidence(current.kind(), change.value()), actor, Instant.now().toString()));
                save(project, change.taskId(), actor, change.action(), pending(current, List.copyOf(evidence)));
            }
            case "verifyCriterion" -> {
                authorize(pm && "In review".equals(status));
                if (current == null || current.evidence().isEmpty() || !current.evidence().getLast().id().equals(change.evidenceId())) {
                    throw failure(HttpStatus.CONFLICT, "Reload the latest criterion evidence.");
                }
                if (!"Verified".equals(change.decision()) && !"Not met".equals(change.decision())) {
                    throw failure(HttpStatus.BAD_REQUEST, "Choose a checklist decision.");
                }
                save(project, change.taskId(), actor, change.action(), new Criterion(current.id(), current.description(), current.kind(),
                        current.evidence(), change.decision(), actor, Instant.now().toString()));
            }
            default -> throw failure(HttpStatus.BAD_REQUEST, "Unknown checklist action.");
        }
        return new View(true, list(project, change.taskId()));
    }

    private void save(String project, String taskId, String actor, String action, Criterion criterion) {
        String snapshot = json.writeValueAsString(criterion);
        if (db.update("update gantt_task_criteria set criterion = ? where project_id = ? and task_id = ? and criterion_id = ?",
                snapshot, project, taskId, criterion.id()) == 0) {
            db.update("insert into gantt_task_criteria values (?, ?, ?, ?)", project, taskId, criterion.id(), snapshot);
        }
        db.update("""
                insert into gantt_criterion_audit (event_id, project_id, task_id, criterion_id, actor, action, snapshot)
                values (?, ?, ?, ?, ?, ?, ?)
                """, UUID.randomUUID().toString(), project, taskId, criterion.id(), actor, action, snapshot);
    }

    private static Criterion pending(Criterion criterion, List<Evidence> evidence) {
        return new Criterion(criterion.id(), criterion.description(), criterion.kind(), evidence, null, null, null);
    }

    private static String kind(String kind) {
        if (kind == null || !List.of("PR", "CI_TEST", "FILE", "MANUAL").contains(kind)) {
            throw failure(HttpStatus.BAD_REQUEST, "Choose a supported evidence type.");
        }
        return kind;
    }

    private static String evidence(String kind, String value) {
        String input = text(value, 4000);
        if (kind.equals("MANUAL")) return input;
        try {
            var uri = URI.create(input);
            if (uri.getHost() != null && uri.getUserInfo() == null && ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                    && (!"PR".equals(kind) || ("https".equalsIgnoreCase(uri.getScheme())
                    && "github.com".equals(uri.getHost().toLowerCase(Locale.ROOT)) && uri.getPort() == -1
                    && uri.getPath().matches("/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[1-9][0-9]*/?")))) return uri.toString();
        } catch (IllegalArgumentException ignored) { }
        throw failure(HttpStatus.BAD_REQUEST, "Enter a valid evidence link.");
    }

    private static String text(String value, int max) {
        if (value == null || value.isBlank() || value.length() > max) throw failure(HttpStatus.BAD_REQUEST, "Check the content length.");
        return value.strip();
    }

    private static void authorize(boolean allowed) {
        if (!allowed) throw failure(HttpStatus.FORBIDDEN, "You cannot change this criterion in its current state.");
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
