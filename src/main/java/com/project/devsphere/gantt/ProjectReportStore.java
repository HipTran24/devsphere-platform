package com.project.devsphere.gantt;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("gantt")
class ProjectReportStore {
    enum Status { DRAFT, APPROVED, PUBLISHED }

    record Period(String type, Integer start, Integer end, LocalDate date, String sprintId, String sprintName, String label) {}
    record Notes(String summary, String risks, String followUp) {}
    record Content(Period period, JsonNode facts, Notes text) {}
    record Save(UUID id, Long expectedRevision, Content content) {}
    record ForecastSelection(long beforeVersion, long afterVersion) {}
    record ForecastPoint(long version, LocalDate date, boolean partial) {}
    record SharedForecast(ForecastPoint before, ForecastPoint after, long differenceDays) {
        boolean matches(ForecastSelection selection) {
            return before.version() == selection.beforeVersion() && after.version() == selection.afterVersion();
        }
    }
    record Action(Long expectedRevision, Boolean visibleToClient, String clientSummary, ForecastSelection forecast) {}
    record Report(UUID id, long revision, Status status, boolean visibleToClient, String clientSummary,
                  SharedForecast clientForecast, Content content,
                  OffsetDateTime savedAt, String approvedBy, OffsetDateTime approvedAt,
                  String publishedBy, OffsetDateTime publishedAt) {}
    record ClientReport(UUID id, String type, LocalDate periodStart, LocalDate periodEnd, String summary,
                        @JsonInclude(JsonInclude.Include.NON_NULL) SharedForecast forecast, OffsetDateTime publishedAt) {}
    record Result(Report report, boolean conflict) {}

    private static final int MAX_EPOCH_DAY = (int) LocalDate.of(9999, 12, 31).toEpochDay();
    private static final Set<String> TYPES = Set.of("daily", "weekly", "sprint");
    private final JdbcTemplate db;
    private final ObjectMapper json;

    ProjectReportStore(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    List<Report> list(String project) {
        return db.query("select * from project_reports where project_id = ? order by updated_at desc, id", this::read, project);
    }

    private Report read(ResultSet row, int index) throws SQLException {
        return new Report(row.getObject("id", UUID.class), row.getLong("revision"), Status.valueOf(row.getString("status")),
                row.getBoolean("visible_to_client"), row.getString("client_summary"), readForecast(row),
                json.readValue(row.getString("content"), Content.class), row.getObject("updated_at", OffsetDateTime.class),
                row.getString("approved_by"), row.getObject("approved_at", OffsetDateTime.class),
                row.getString("published_by"), row.getObject("published_at", OffsetDateTime.class));
    }

    private Report find(String project, UUID id) {
        return db.query("select * from project_reports where project_id = ? and id = ?", this::read, project, id)
                .stream().findFirst().orElse(null);
    }

    List<ClientReport> published(String project) {
        return db.query(CLIENT_REPORTS + " order by published_at desc, id", this::readClientReport, project);
    }

    private static final String CLIENT_REPORTS = """
            select id, report_type, period_start, period_end, client_summary, client_forecast, published_at
            from project_reports where project_id = ? and status = 'PUBLISHED' and visible_to_client = true
            """;

    private ClientReport readClientReport(ResultSet row, int index) throws SQLException {
        return new ClientReport(row.getObject("id", UUID.class), row.getString("report_type"),
                row.getObject("period_start", LocalDate.class), row.getObject("period_end", LocalDate.class),
                row.getString("client_summary"), readForecast(row), row.getObject("published_at", OffsetDateTime.class));
    }

    private SharedForecast readForecast(ResultSet row) throws SQLException {
        String stored = row.getString("client_forecast");
        return stored == null ? null : json.readValue(stored, SharedForecast.class);
    }

    ClientReport clientExport(String project, UUID id) {
        return db.query(CLIENT_REPORTS + " and id = ?", this::readClientReport, project, id).stream().findFirst()
                .orElseThrow(ProjectReportStore::exportForbidden);
    }

    Report managerExport(String project, UUID id) {
        Report report = find(project, id);
        if (report == null || report.status() != Status.PUBLISHED) throw exportForbidden();
        return report;
    }

    Result save(String project, String actor, Save input) {
        if (input.id() == null || input.expectedRevision() == null || input.expectedRevision() < 0) {
            throw badRequest("Provide a report ID and revision.");
        }
        String content = validatedContent(input.content());
        Report current = find(project, input.id());
        Period period = input.content().period();
        LocalDate start = LocalDate.ofEpochDay(period.start());
        LocalDate end = LocalDate.ofEpochDay(period.end());
        if (current == null) {
            if (input.expectedRevision() != 0) throw notFound();
            db.update("""
                    insert into project_reports(project_id, id, report_type, period_start, period_end, content, created_by)
                    values (?, ?, ?, ?, ?, ?, ?)
                    """, project, input.id(), period.type(), start, end, content, actor);
        } else {
            if (current.revision() == input.expectedRevision() + 1 && current.status() == Status.DRAFT
                    && current.content().equals(input.content())) return new Result(current, false);
            if (current.revision() != input.expectedRevision() || current.status() != Status.DRAFT) return new Result(current, true);
            db.update("""
                    update project_reports set report_type = ?, period_start = ?, period_end = ?, content = ?,
                        revision = revision + 1, updated_at = current_timestamp
                    where project_id = ? and id = ?
                    """, period.type(), start, end, content, project, input.id());
        }
        return new Result(find(project, input.id()), false);
    }

    Result transition(String project, String actor, UUID id, Action input, Status next) {
        if (input.expectedRevision() == null || input.expectedRevision() < 1) throw badRequest("Provide the report revision.");
        Report current = find(project, id);
        if (current == null) throw notFound();
        boolean share = next == Status.PUBLISHED && Boolean.TRUE.equals(input.visibleToClient());
        String summary = share ? text(input.clientSummary()).strip() : null;
        ForecastSelection selection = share ? input.forecast() : null;
        if (share && (summary.isEmpty() || summary.length() > 3000)) throw badRequest("Write a Client summary of up to 3,000 characters.");
        if (current.revision() == input.expectedRevision() + 1 && current.status() == next
                && current.visibleToClient() == share && Objects.equals(current.clientSummary(), summary)
                && (selection == null ? current.clientForecast() == null
                    : current.clientForecast() != null && current.clientForecast().matches(selection))) return new Result(current, false);
        Status required = next == Status.APPROVED ? Status.DRAFT : Status.APPROVED;
        if (current.status() != required || current.revision() != input.expectedRevision()) return new Result(current, true);
        if (next == Status.APPROVED && text(current.content().text().summary()).isBlank()) throw badRequest("Enter a report summary before approval.");
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        if (next == Status.APPROVED) {
            db.update("""
                    update project_reports set status = 'APPROVED', approved_by = ?, approved_at = ?,
                        updated_at = ?, revision = revision + 1 where project_id = ? and id = ?
                    """, actor, now, now, project, id);
        } else {
            SharedForecast forecast = selection == null ? null : resolveForecast(project, current, selection);
            db.update("""
                    update project_reports set status = 'PUBLISHED', published_by = ?, published_at = ?,
                        visible_to_client = ?, client_summary = ?, client_forecast = ?, updated_at = ?, revision = revision + 1
                    where project_id = ? and id = ?
                    """, actor, now, share, summary, forecast == null ? null : json.writeValueAsString(forecast), now, project, id);
        }
        return new Result(find(project, id), false);
    }

    private SharedForecast resolveForecast(String project, Report report, ForecastSelection selection) {
        long before = selection.beforeVersion();
        long after = selection.afterVersion();
        if (before < 1 || before >= after) throw badRequest("Choose two saved Forecast versions in chronological order.");
        Set<Long> saved = new HashSet<>();
        report.content().facts().path("schedule").path("history").forEach(point -> saved.add(point.path("number").asLong(0)));
        if (!saved.contains(before) || !saved.contains(after)) throw badRequest("Choose Forecast versions from this report.");
        var points = db.query("""
                select version_no, forecast_finish, partial from gantt_version_forecasts
                where project_id = ? and version_no in (?, ?) and forecast_finish is not null order by version_no
                """, (row, index) -> new ForecastPoint(row.getLong("version_no"),
                row.getObject("forecast_finish", LocalDate.class), row.getBoolean("partial")), project, before, after);
        if (points.size() != 2) throw badRequest("Both versions need a saved Forecast date.");
        return new SharedForecast(points.getFirst(), points.getLast(),
                ChronoUnit.DAYS.between(points.getFirst().date(), points.getLast().date()));
    }

    private String validatedContent(Content content) {
        if (content == null || content.period() == null || content.text() == null || content.facts() == null) {
            throw badRequest("Provide the report period, notes and facts.");
        }
        Period period = content.period();
        JsonNode facts = content.facts();
        JsonNode schedule = facts.path("schedule");
        Notes notes = content.text();
        if (period.type() == null || !TYPES.contains(period.type()) || period.start() == null || period.end() == null
                || period.start() < 0 || period.end() > MAX_EPOCH_DAY || period.end() < period.start()
                || period.date() == null || text(period.label()).isBlank() || text(period.label()).length() > 300
                || text(notes.summary()).length() > 3000 || text(notes.risks()).length() > 3000 || text(notes.followUp()).length() > 3000
                || !facts.path("asOf").isTextual() || !facts.path("approved").isArray() || !facts.path("sprints").isArray()
                || !(facts.path("alerts").isArray() || facts.path("alerts").isNull()) || !schedule.path("history").isArray()) {
            throw badRequest("Check the period, notes and data in this report.");
        }
        String stored = json.writeValueAsString(content);
        if (stored.length() > 1_000_000) throw badRequest("This report is too large. Choose a shorter period.");
        return stored;
    }

    private static String text(String value) { return value == null ? "" : value; }
    private static ResponseStatusException badRequest(String message) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, message); }
    private static ResponseStatusException notFound() { return new ResponseStatusException(HttpStatus.NOT_FOUND, "Report was not found."); }
    private static ResponseStatusException exportForbidden() {
        return new ResponseStatusException(HttpStatus.FORBIDDEN, "This publication is unavailable to download.");
    }
}
