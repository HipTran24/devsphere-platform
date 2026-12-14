package com.project.devsphere.gantt;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

final class CriticalPathImpact {
    record Forecast(LocalDate finish, boolean partial) {}
    record MilestoneChange(String code, String name, LocalDate dueDate, Forecast current, Forecast proposed) {}
    record Preview(Forecast current, Forecast proposed, Long currentSlack, Long proposedSlack,
                   List<MilestoneChange> milestones) {}
    record Comparison(Forecast current, Forecast proposed, List<MilestoneChange> milestones) {}

    private CriticalPathImpact() {}

    static Preview compare(List<String> scope, Map<String, GanttController.Task> tasks,
                           Map<String, List<String>> dependencies, List<GanttController.Milestone> milestones,
                           GanttController.Task edited, LocalDate start, LocalDate end) {
        var updated = new HashMap<>(tasks);
        updated.put(edited.id(), withDates(edited, start, end));
        var current = CriticalPath.analyze(scope, tasks, dependencies, true);
        var proposed = CriticalPath.analyze(scope, updated, dependencies, true);
        var comparison = compare(scope, tasks, milestones, current, proposed);
        var currentSlack = current.items().get(edited.id());
        var proposedSlack = proposed.items().get(edited.id());
        return new Preview(comparison.current(), comparison.proposed(),
                currentSlack == null ? null : currentSlack.days(), proposedSlack == null ? null : proposedSlack.days(),
                comparison.milestones());
    }

    static Comparison compare(List<String> scope, Map<String, GanttController.Task> tasks,
                              Map<String, GanttController.Task> updated, Map<String, List<String>> dependencies,
                              List<GanttController.Milestone> milestones) {
        var current = CriticalPath.analyze(scope, tasks, dependencies, true);
        var proposed = CriticalPath.analyze(scope, updated, dependencies, true);
        return compare(scope, tasks, milestones, current, proposed);
    }

    static GanttController.Task withDates(GanttController.Task task, LocalDate start, LocalDate end) {
        return new GanttController.Task(task.id(), task.key(), task.title(), start, end, task.frozen(), task.closed(),
                task.milestoneId(), task.assignee(), task.type(), task.sprint());
    }

    private static Comparison compare(List<String> scope, Map<String, GanttController.Task> tasks,
                                      List<GanttController.Milestone> milestones,
                                      CriticalPath.Result current, CriticalPath.Result proposed) {
        var affected = new ArrayList<MilestoneChange>();
        var linked = new HashMap<String, List<String>>();
        for (String id : scope) {
            var task = tasks.get(id);
            if (task != null && task.milestoneId() != null && !task.closed()) {
                linked.computeIfAbsent(task.milestoneId(), ignored -> new ArrayList<>()).add(id);
            }
        }
        for (var milestone : milestones) {
            var ids = linked.getOrDefault(milestone.id(), List.of());
            if (ids.stream().noneMatch(id -> !Objects.equals(current.earliestFinishes().get(id),
                    proposed.earliestFinishes().get(id)))) continue;
            affected.add(new MilestoneChange(milestone.code(), milestone.name(), milestone.dueDate(),
                    forecast(ids, current), forecast(ids, proposed)));
        }
        return new Comparison(forecast(current), forecast(proposed), affected);
    }

    static Forecast forecast(CriticalPath.Result result) {
        return new Forecast(result.finish(), !result.excluded().isEmpty());
    }

    private static Forecast forecast(List<String> ids, CriticalPath.Result result) {
        LocalDate finish = null;
        boolean partial = false;
        for (String id : ids) {
            LocalDate date = result.earliestFinishes().get(id);
            if (date == null) partial = true;
            else if (finish == null || date.isAfter(finish)) finish = date;
        }
        return new Forecast(finish, partial);
    }
}
