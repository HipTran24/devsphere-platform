package com.project.devsphere.gantt;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("gantt")
class ControlTowerAlertStore {
    enum Status { NEW, ACKNOWLEDGED, IN_PROGRESS, RESOLVED }

    record Input(LocalDate dueDate, String blockedReason, Long editedAt) {}
    record Change(Long expectedRevision, Status status, String owner, String note) {}
    record Event(Status status, String actor, String owner, String at, String note) {}
    record Alert(String id, String taskId, String key, String title, String kind, String previousId, boolean active,
                 Status status, long revision, String owner, LocalDate dueDate, Long overdueDays, List<String> evidence,
                 List<Event> events, List<List<Event>> previous) {}
    record AlertList(List<Alert> alerts) {}
    record Conflict(String message, Alert alert) {}
    record Result(Alert alert, boolean stale) {}

    private record AlertKey(String taskId, String kind) {}
    private record Episode(String id, int number, boolean active, Status status, LocalDate dueDate, Long overdueDays,
                           List<String> evidence) {}
    private record Condition(LocalDate dueDate, Long overdueDays, List<String> evidence) {}

    private static final TypeReference<List<String>> EVIDENCE = new TypeReference<>() {};
    private final JdbcTemplate db;
    private final ObjectMapper json;

    ControlTowerAlertStore(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    Map<String, Input> inputs(String project) {
        var result = new HashMap<String, Input>();
        db.query("select task_id, due_date, blocked_reason, edited_at from gantt_alert_inputs where project_id = ?",
                row -> { result.put(row.getString(1), new Input(row.getObject(2, LocalDate.class), row.getString(3),
                        row.getObject(4, Long.class))); }, project);
        return result;
    }

    String timezone(String project) {
        return db.queryForList("select timezone from gantt_alert_settings where project_id = ?", String.class, project)
                .stream().findFirst().orElse(null);
    }

    boolean updateTimezone(String project, String value) {
        if (value == null) return false;
        try {
            ZoneId.of(value);
        } catch (java.time.DateTimeException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid project timezone.");
        }
        String previous = timezone(project);
        if (value.equals(previous)) return false;
        if (previous == null) db.update("insert into gantt_alert_settings values (?, ?)", project, value);
        else db.update("update gantt_alert_settings set timezone = ? where project_id = ?", value, project);
        return true;
    }

    boolean updateInput(String project, String task, Input input, Input previous) {
        if (input == null) return false;
        String reason = input.blockedReason() == null || input.blockedReason().isBlank() ? null : input.blockedReason().trim();
        if (reason != null && reason.length() > 2000) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A blocker reason must be at most 2000 characters.");
        }
        if (input.editedAt() != null && previous != null && previous.editedAt() != null
                && input.editedAt() <= previous.editedAt()) return false;
        var updated = new Input(input.dueDate(), reason,
                input.editedAt() == null && previous != null ? previous.editedAt() : input.editedAt());
        if (updated.equals(previous)) return false;
        if (previous == null) db.update("insert into gantt_alert_inputs values (?, ?, ?, ?, ?)", project, task,
                updated.dueDate(), reason, updated.editedAt());
        else db.update("update gantt_alert_inputs set due_date = ?, blocked_reason = ?, edited_at = ? where project_id = ? and task_id = ?",
                updated.dueDate(), reason, updated.editedAt(), project, task);
        return true;
    }

    // The caller holds the project row lock for scans and transitions.
    void scan(String project, List<GanttController.Task> tasks, Set<String> archived, Map<String, List<String>> dependencies) {
        String timezone = timezone(project);
        LocalDate today = LocalDate.now(timezone == null ? ZoneOffset.UTC : ZoneId.of(timezone));
        var inputs = inputs(project);
        var byId = new HashMap<String, GanttController.Task>();
        tasks.forEach(task -> byId.put(task.id(), task));
        var conditions = new LinkedHashMap<AlertKey, Condition>();
        for (var task : tasks) {
            if (task.closed() || archived.contains(task.id())) continue;
            var input = inputs.get(task.id());
            LocalDate due = input == null ? null : input.dueDate();
            if (due != null && due.isBefore(today)) {
                long days = ChronoUnit.DAYS.between(due, today);
                conditions.put(new AlertKey(task.id(), "overdue"),
                        new Condition(due, days, List.of("Overdue by " + days + (days == 1 ? " day" : " days"))));
            }
            var reasons = new ArrayList<String>();
            if (input != null && input.blockedReason() != null) reasons.add(input.blockedReason());
            var waiting = dependencies.getOrDefault(task.id(), List.of()).stream().map(byId::get)
                    .filter(previous -> previous == null || !previous.closed())
                    .map(previous -> previous == null ? "an unavailable work item"
                            : previous.key() + " · " + previous.title() + (archived.contains(previous.id()) ? " (deleted)" : ""))
                    .toList();
            if (!waiting.isEmpty()) reasons.add("Waiting on " + String.join(", ", waiting));
            if (!reasons.isEmpty()) conditions.put(new AlertKey(task.id(), "blocked"),
                    new Condition(due, null, reasons.stream().distinct().toList()));
        }

        var latest = new HashMap<AlertKey, Episode>();
        db.query("""
                select task_id, kind, id, episode, active, alert_status, due_date, overdue_days, evidence
                from gantt_alerts where project_id = ?
                and episode = (select max(newer.episode) from gantt_alerts newer
                    where newer.project_id = gantt_alerts.project_id and newer.task_id = gantt_alerts.task_id
                    and newer.kind = gantt_alerts.kind)
                """, row -> {
            latest.put(new AlertKey(row.getString(1), row.getString(2)), new Episode(row.getString(3), row.getInt(4),
                    row.getBoolean(5), Status.valueOf(row.getString(6)), row.getObject(7, LocalDate.class),
                    row.getObject(8, Long.class), json.readValue(row.getString(9), EVIDENCE)));
        }, project);
        latest.forEach((key, current) -> {
            if (current.active() && !conditions.containsKey(key)) {
                db.update("update gantt_alerts set active = false, revision = revision + 1 where project_id = ? and id = ?",
                        project, current.id());
            }
        });
        conditions.forEach((key, condition) -> {
            Episode current = latest.get(key);
            if (current == null || (!current.active() && current.status() == Status.RESOLVED)) {
                db.update("""
                        insert into gantt_alerts (project_id, id, task_id, kind, episode, previous_id, active,
                            alert_status, revision, detected_at, due_date, overdue_days, evidence)
                        values (?, ?, ?, ?, ?, ?, true, 'NEW', 1, ?, ?, ?, ?)
                        """, project, UUID.randomUUID().toString(), key.taskId(), key.kind(),
                        current == null ? 1 : current.number() + 1, current == null ? null : current.id(),
                        OffsetDateTime.now(ZoneOffset.UTC), condition.dueDate(), condition.overdueDays(),
                        json.writeValueAsString(condition.evidence()));
            } else if (!current.active() || !Objects.equals(current.dueDate(), condition.dueDate())
                    || !Objects.equals(current.overdueDays(), condition.overdueDays()) || !current.evidence().equals(condition.evidence())) {
                db.update("""
                        update gantt_alerts set active = true, revision = revision + 1, due_date = ?, overdue_days = ?, evidence = ?
                        where project_id = ? and id = ?
                        """, condition.dueDate(), condition.overdueDays(), json.writeValueAsString(condition.evidence()),
                        project, current.id());
            }
        });
    }

    AlertList read(String project) {
        var events = new HashMap<String, List<Event>>();
        db.query("""
                select alert_id, alert_status, actor, owner_subject, occurred_at, note
                from gantt_alert_events where project_id = ? order by event_no
                """, row -> {
            events.computeIfAbsent(row.getString(1), ignored -> new ArrayList<>()).add(
                    new Event(Status.valueOf(row.getString(2)), row.getString(3), row.getString(4),
                            row.getObject(5, OffsetDateTime.class).toInstant().toString(), row.getString(6)));
        }, project);
        var byId = new HashMap<String, Alert>();
        var latest = new LinkedHashMap<AlertKey, Alert>();
        db.query("""
                select a.id, a.task_id, t.task_key, t.title, a.kind, a.previous_id, a.active, a.alert_status,
                       a.revision, a.owner_subject, a.due_date, a.overdue_days, a.evidence
                from gantt_alerts a join gantt_tasks t on t.project_id = a.project_id and t.id = a.task_id
                where a.project_id = ? order by t.task_key, a.task_id, a.kind, a.episode
                """, row -> {
            String id = row.getString(1);
            String previousId = row.getString(6);
            Alert previous = byId.get(previousId);
            var history = previous == null ? new ArrayList<List<Event>>() : new ArrayList<>(previous.previous());
            if (previous != null) history.add(previous.events());
            var alert = new Alert(id, row.getString(2), row.getString(3), row.getString(4), row.getString(5),
                    previousId, row.getBoolean(7), Status.valueOf(row.getString(8)), row.getLong(9), row.getString(10),
                    row.getObject(11, LocalDate.class), row.getObject(12, Long.class),
                    json.readValue(row.getString(13), EVIDENCE), events.getOrDefault(id, List.of()), history);
            latest.put(new AlertKey(alert.taskId(), alert.kind()), alert);
            byId.put(id, alert);
        }, project);
        return new AlertList(List.copyOf(latest.values()));
    }

    Result transition(String project, String alertId, String actor, Change change) {
        var current = read(project).alerts();
        var exact = current.stream().filter(alert -> alert.id().equals(alertId)).findFirst();
        if (exact.isEmpty()) {
            var previous = db.query("select task_id, kind from gantt_alerts where project_id = ? and id = ?",
                    (row, index) -> new AlertKey(row.getString(1), row.getString(2)), project, alertId).stream().findFirst();
            return previous.flatMap(key -> current.stream()
                    .filter(alert -> alert.taskId().equals(key.taskId()) && alert.kind().equals(key.kind())).findFirst())
                    .map(alert -> new Result(alert, true))
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Alert was not found in this project."));
        }
        Alert alert = exact.get();
        if (change.expectedRevision() == null || change.status() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Supply the alert revision and next status.");
        }
        if (alert.revision() != change.expectedRevision() || change.status().ordinal() != alert.status().ordinal() + 1) {
            return new Result(alert, true);
        }
        String note = change.note() == null ? "" : change.note().trim();
        if (note.length() > 500 || (change.status() == Status.RESOLVED && note.isEmpty())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Add a resolution note of at most 500 characters.");
        }
        String owner = change.owner() == null || change.owner().isBlank() ? null : change.owner().trim();
        if (owner != null && (owner.length() > 254 || db.queryForList("""
                select subject from gantt_members where project_id = ? and subject = ? and role = 'DEVELOPER' and active = true
                """, String.class, project, owner).isEmpty())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose an active developer in this project.");
        }
        db.update("""
                update gantt_alerts set alert_status = ?, owner_subject = ?, revision = revision + 1 where project_id = ? and id = ?
                """, change.status().name(), owner, project, alertId);
        db.update("insert into gantt_alert_events values (?, ?, ?, ?, ?, ?, ?, ?)",
                project, alertId, alert.events().size() + 1, change.status().name(), actor, owner == null ? actor : owner,
                OffsetDateTime.now(ZoneOffset.UTC), note);
        return new Result(readCurrent(project, alertId), false);
    }

    private Alert readCurrent(String project, String alertId) {
        return read(project).alerts().stream().filter(alert -> alert.id().equals(alertId)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "This alert is no longer current in this project."));
    }
}
