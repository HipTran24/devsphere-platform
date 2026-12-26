package com.project.devsphere.planning.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.ProjectAiAccess;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.resource.api.ResourceCapacitySnapshot;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
class RoadmapSchedule {
    record Link(UUID roadmapId, int phase) {}
    private record Candidate(UUID id, int level, long accepted, long available) {}
    private record Sprint(UUID id, String name, LocalDate start, LocalDate end) {}

    private final JdbcTemplate jdbc;
    private final ProjectAiAccess access;
    private final ObjectMapper json;

    RoadmapSchedule(JdbcTemplate jdbc, ProjectAiAccess access) {
        this.jdbc = jdbc;
        this.access = access;
        this.json = new ObjectMapper().findAndRegisterModules();
    }

    Link link(UUID projectId, UUID proposalId) {
        return jdbc.query("""
                SELECT roadmap_id, phase_no FROM project_ai_roadmap_proposals WHERE project_id = ? AND proposal_id = ?
                """, (rs, i) -> new Link(rs.getObject(1, UUID.class), rs.getInt(2)), projectId, proposalId)
                .stream().findFirst().orElse(null);
    }

    LocalDate earliestPhaseStart(Link link, LocalDate fallback, ZoneId zone) {
        if (link.phase() <= 1) return fallback;
        var dates = jdbc.queryForList("""
                SELECT max(se.finish_at) FROM project_ai_roadmap_proposals a
                JOIN schedule_versions sv ON sv.project_id = a.project_id AND sv.proposal_id = a.proposal_id
                JOIN schedule_entries se ON se.project_id = sv.project_id AND se.schedule_version_id = sv.id
                WHERE a.roadmap_id = ? AND a.phase_no < ? AND EXISTS (
                    SELECT 1 FROM jsonb_each_text(a.applied_keys) item WHERE item.value = se.work_item_id::text)
                """, java.time.OffsetDateTime.class, link.roadmapId(), link.phase());
        if (dates.isEmpty() || dates.getFirst() == null) return fallback;
        LocalDate after = dates.getFirst().atZoneSameInstant(zone).toLocalDate().plusDays(1);
        return after.isAfter(fallback) ? after : fallback;
    }

    /** Select a candidate from the same capacity snapshot consumed by the solver. */
    @SuppressWarnings("unchecked")
    void recommend(UUID projectId, Map<String, Object> payload, ResourceCapacitySnapshot snapshot, LocalDate first, LocalDate last) {
        Map<UUID, Map<String, Long>> history = new HashMap<>();
        jdbc.query("""
                SELECT w.assignee_id, lower(trim(s->>'skill')) AS skill, count(*) AS accepted
                FROM work_items w CROSS JOIN LATERAL jsonb_array_elements(w.required_skills) s
                WHERE w.project_id = ? AND w.status = 'DONE' AND w.deleted_at IS NULL AND w.assignee_id IS NOT NULL
                GROUP BY w.assignee_id, lower(trim(s->>'skill'))
                """, rs -> {
            history.computeIfAbsent(rs.getObject("assignee_id", UUID.class), key -> new HashMap<>())
                    .put(rs.getString("skill"), rs.getLong("accepted"));
        }, projectId);
        Map<UUID, Long> totalAccepted = new HashMap<>();
        jdbc.query("""
                SELECT assignee_id,count(*) FROM work_items WHERE project_id = ?
                AND status='DONE' AND deleted_at IS NULL AND assignee_id IS NOT NULL GROUP BY assignee_id
                """, rs -> { totalAccepted.put(rs.getObject(1, UUID.class), rs.getLong(2)); }, projectId);
        List<Map<String, Object>> items = new ArrayList<>();
        Map<UUID, Long> reserved = new HashMap<>();
        for (Object raw : list(payload.get("items"))) {
            var item = new LinkedHashMap<>((Map<String, Object>) raw);
            item.remove("fixedAssigneeId");
            item.remove("recommendation");
            var skill = list(item.get("requiredSkills")).stream().findFirst().orElse(null);
            String name = skill instanceof Map<?, ?> row ? Objects.toString(row.get("skill"), "") : "";
            int minimum = skill instanceof Map<?, ?> row && row.get("level") instanceof Number n ? n.intValue() : 0;
            int effort = ((Number) item.get("estimateMinutes")).intValue();
            var eligible = snapshot.developers().stream().filter(ResourceCapacitySnapshot.DeveloperCapacityRecord::eligible)
                    .map(person -> candidate(person, name, history, totalAccepted, first, last, reserved))
                    .filter(person -> person.level() >= minimum && person.available() >= effort)
                    .sorted(Comparator.comparingInt(Candidate::level).reversed()
                            .thenComparing(Comparator.comparingLong(Candidate::accepted).reversed())
                            .thenComparing(Comparator.comparingLong(Candidate::available).reversed())
                            .thenComparing(Candidate::id))
                    .toList();
            if (!eligible.isEmpty()) {
                Candidate best = eligible.getFirst();
                item.put("fixedAssigneeId", best.id().toString());
                item.put("recommendation", Map.of("eligibleCount", eligible.size(), "skillLevel", best.level(),
                        "acceptedWork", best.accepted(), "availableMinutes", best.available()));
                reserved.merge(best.id(), (long) effort, Long::sum);
            }
            items.add(item);
        }
        payload.put("items", items);
    }

    private Candidate candidate(ResourceCapacitySnapshot.DeveloperCapacityRecord person, String name,
                                Map<UUID, Map<String, Long>> history, Map<UUID, Long> totals,
                                LocalDate first, LocalDate last, Map<UUID, Long> reserved) {
        int level = person.intervals().stream().flatMap(i -> i.skills().stream())
                .filter(skill -> name.equalsIgnoreCase(skill.skill())).mapToInt(s -> s.level()).max().orElse(0);
        long available = 0;
        for (var interval : person.intervals()) {
            LocalDate start = interval.effectiveFrom().isAfter(first) ? interval.effectiveFrom() : first;
            LocalDate end = interval.effectiveTo() != null && interval.effectiveTo().isBefore(last.plusDays(1))
                    ? interval.effectiveTo() : last.plusDays(1);
            available += Math.max(0, ChronoUnit.DAYS.between(start, end)) * interval.dailyBudgetMinutes();
        }
        long accepted = name.isBlank() ? totals.getOrDefault(person.developerId(), 0L)
                : history.getOrDefault(person.developerId(), Map.of()).getOrDefault(name, 0L);
        return new Candidate(person.developerId(), level, accepted, available - reserved.getOrDefault(person.developerId(), 0L));
    }

    void beforeApply(SessionService.Principal principal, UUID workspaceId, UUID projectId, Link link, long expectedVersion) {
        // All staged writes for a roadmap serialize on the same row, alongside the project version check.
        jdbc.queryForObject("SELECT id FROM project_ai_roadmaps WHERE id = ? AND project_id = ? FOR UPDATE",
                UUID.class, link.roadmapId(), projectId);
        Long actual = jdbc.queryForObject("SELECT version FROM projects WHERE id = ? AND workspace_id = ? FOR UPDATE",
                Long.class, projectId, workspaceId);
        if (!Objects.equals(actual, expectedVersion)) throw AiException.conflict("ROADMAP_STALE", "The project changed. Review the schedule again.");
        var phases = jdbc.queryForList("""
                SELECT phase_no FROM project_ai_roadmap_proposals WHERE roadmap_id = ? AND applied_keys IS NOT NULL ORDER BY phase_no
                """, Integer.class, link.roadmapId());
        if (phases.contains(0) || (link.phase() == 0 ? !phases.isEmpty() : link.phase() != phases.size() + 1)) {
            throw AiException.conflict("ROADMAP_PHASE_ORDER", "Choose the next unapplied phase.");
        }
        access.begin(principal, workspaceId, projectId, ProjectAiAccess.Capability.FULL_ACCESS);
    }

    @SuppressWarnings("unchecked")
    void previewSprints(UUID projectId, Map<String, Object> payload) {
        Map<String, Sprint> slots = sprintSlots(projectId, payload, false);
        for (Object raw : list(payload.get("items"))) {
            var item = (Map<String, Object>) raw;
            Sprint sprint = slots.get(Objects.toString(item.get("tempKey")));
            if (sprint != null) {
                item.put("sprintName", sprint.name());
                item.put("sprintStart", sprint.start().toString());
                item.put("sprintEnd", sprint.end().toString());
            }
        }
    }

    /** Add hierarchy and sprint placement for already validated, solved work items. */
    Map<String, UUID> materialize(UUID projectId, UUID proposalId, Link link, Map<String, Object> payload,
                                 Map<String, UUID> workItems) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT ?::jsonb = coalesce(jsonb_agg(jsonb_build_object(
                    'code',code,'version',version,'current_version',current_version) ORDER BY code), '[]'::jsonb)
                FROM requirements WHERE project_id = ? AND kind = 'REQUIREMENT' AND status IN ('APPROVED','CHANGED')
                """, Boolean.class, write(payload.get("requirementRevisions")), projectId))) {
            throw AiException.conflict("ROADMAP_STALE", "The approved requirements changed. Generate a fresh roadmap.");
        }
        var requirementIds = new HashMap<String, UUID>();
        jdbc.query("SELECT code,id FROM requirements WHERE project_id = ? AND status IN ('APPROVED','CHANGED')",
                rs -> { requirementIds.put(rs.getString(1), rs.getObject(2, UUID.class)); }, projectId);
        var storyIds = new HashMap<String, UUID>();
        var requirementByEpic = new HashMap<String, UUID>();
        for (Object raw : list(payload.get("epics"))) {
            if (!(raw instanceof Map<?, ?> epic)) throw AiException.invalidInput("The roadmap hierarchy is invalid.");
            String key = epic.get("key").toString();
            String title = epic.get("title").toString();
            String requirement = Objects.toString(epic.get("requirementCode"), "");
            UUID requirementId = requirementIds.get(requirement);
            if (!requirement.isBlank() && requirementId == null) {
                throw AiException.conflict("ROADMAP_STALE", "An approved requirement changed. Generate a fresh roadmap.");
            }
            UUID epicId = insertParent(projectId, requirementId, null, "EPIC", title);
            storyIds.put(key, insertParent(projectId, requirementId, epicId, "USER_STORY", title));
            requirementByEpic.put(key, requirementId);
        }
        var slots = sprintSlots(projectId, payload, true);
        var assignment = new HashMap<String, UUID>();
        for (Object raw : list(payload.get("items"))) {
            var item = (Map<?, ?>) raw;
            String key = item.get("tempKey").toString();
            String epic = item.get("epicKey").toString();
            UUID workId = workItems.get(key);
            UUID story = storyIds.get(epic);
            if (workId == null || story == null || item.get("developerId") == null || item.get("finishAt") == null) {
                throw AiException.invalidInput("The approved roadmap has an unscheduled task.");
            }
            UUID assignee = UUID.fromString(item.get("developerId").toString());
            if (!Boolean.TRUE.equals(jdbc.queryForObject("SELECT ds_has_project_role(?, ?, 'DEVELOPER')", Boolean.class,
                    projectId, assignee))) throw AiException.conflict("ROADMAP_STALE", "An assigned member is no longer eligible.");
            Sprint sprint = slots.get(key);
            if (sprint == null || !sprint.start().toString().equals(item.get("sprintStart"))
                    || !sprint.end().toString().equals(item.get("sprintEnd")) || !sprint.name().equals(item.get("sprintName"))) {
                throw AiException.conflict("ROADMAP_STALE", "Sprint dates changed. Review the schedule again.");
            }
            jdbc.update("""
                    UPDATE work_items SET parent_id = ?, requirement_id = ?, sprint_id = ?, required_skills = ?::jsonb
                    WHERE project_id = ? AND id = ?
                    """, story, requirementByEpic.get(epic), sprint.id(), write(list(item.get("requiredSkills"))), projectId, workId);
            assignment.put(key, sprint.id());
        }
        for (Object raw : list(payload.get("previousDependencies"))) {
            var edge = (Map<?, ?>) raw;
            String predecessor = edge.get("predecessorKey").toString();
            var ids = jdbc.queryForList("""
                    SELECT (applied_keys->>?)::uuid FROM project_ai_roadmap_proposals
                    WHERE roadmap_id = ? AND applied_keys->>? IS NOT NULL
                    """, UUID.class, predecessor, link.roadmapId(), predecessor);
            UUID successor = workItems.get(edge.get("successorKey").toString());
            if (ids.size() != 1 || successor == null) throw AiException.conflict("ROADMAP_PHASE_ORDER", "A predecessor phase is missing.");
            jdbc.update("""
                    INSERT INTO work_item_dependencies(project_id,predecessor_id,successor_id,lag_minutes)
                    VALUES (?,?,?,0) ON CONFLICT (predecessor_id,successor_id) DO NOTHING
                    """, projectId, ids.getFirst(), successor);
        }
        jdbc.update("UPDATE project_ai_roadmap_proposals SET applied_keys = ?::jsonb WHERE proposal_id = ? AND project_id = ?",
                write(workItems), proposalId, projectId);
        return assignment;
    }

    private Map<String, Sprint> sprintSlots(UUID projectId, Map<String, Object> payload, boolean create) {
        var config = jdbc.queryForMap("SELECT timezone,sprint_length_days FROM projects WHERE id = ?", projectId);
        ZoneId zone = ZoneId.of(config.get("timezone").toString());
        int cadence = Math.max(2, ((Number) config.get("sprint_length_days")).intValue());
        var sprints = new ArrayList<>(jdbc.query("""
                SELECT id,name,start_date,end_date FROM sprints WHERE project_id = ? AND status <> 'CLOSED' ORDER BY start_date,id
                """, (rs, i) -> new Sprint(rs.getObject(1, UUID.class), rs.getString(2),
                rs.getObject(3, LocalDate.class), rs.getObject(4, LocalDate.class)), projectId));
        Map<String, Sprint> choices = new HashMap<>();
        for (Object raw : list(payload.get("items"))) {
            var item = (Map<?, ?>) raw;
            if (item.get("finishAt") == null) continue;
            LocalDate date = Instant.parse(item.get("finishAt").toString()).atZone(zone).toLocalDate();
            choices.put(item.get("tempKey").toString(), slot(projectId, cadence, date, sprints, create));
        }
        return choices;
    }

    private Sprint slot(UUID projectId, int cadence, LocalDate date, List<Sprint> sprints, boolean create) {
        for (var sprint : sprints) if (!date.isBefore(sprint.start()) && !date.isAfter(sprint.end())) return sprint;
        LocalDate end = date.plusDays(cadence - 1L);
        for (var sprint : sprints) if (sprint.start().isAfter(date) && !sprint.start().isAfter(end)) end = sprint.start().minusDays(1);
        LocalDate start = date;
        if (!end.isAfter(start)) start = start.minusDays(1);
        for (var sprint : sprints) {
            if (!end.isBefore(sprint.start()) && !start.isAfter(sprint.end())) {
                throw AiException.conflict("ROADMAP_SPRINT_OVERLAP", "An existing sprint leaves no room for this scheduled task.");
            }
        }
        var sprint = new Sprint(UUID.randomUUID(), "Sprint " + start, start, end);
        if (create) {
            jdbc.update("INSERT INTO sprints(id,project_id,name,start_date,end_date) VALUES (?,?,?,?,?)",
                    sprint.id(), projectId, sprint.name(), start, end);
        }
        sprints.add(sprint);
        return sprint;
    }

    private UUID insertParent(UUID projectId, UUID req, UUID parent, String type, String title) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO work_items(id,project_id,requirement_id,parent_id,type,title) VALUES (?,?,?,?,?,?)",
                id, projectId, req, parent, type, title);
        return id;
    }

    private static List<?> list(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    private String write(Object value) {
        try { return json.writeValueAsString(value); }
        catch (Exception ex) { throw AiException.invalidInput("The roadmap could not be saved."); }
    }
}
