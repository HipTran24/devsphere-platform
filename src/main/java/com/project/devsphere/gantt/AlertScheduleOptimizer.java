package com.project.devsphere.gantt;

import static java.time.DayOfWeek.SATURDAY;
import static java.time.DayOfWeek.SUNDAY;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;

import com.project.devsphere.gantt.GanttController.ProposedSchedule;
import com.project.devsphere.gantt.GanttController.Task;

final class AlertScheduleOptimizer {
    record Work(String taskId, String assignee, String sprint, LocalDate sprintStart, LocalDate sprintEnd,
                BigDecimal effortHours, BigDecimal availableHours) {}

    static final class Rejected extends RuntimeException {
        final String outcome;

        Rejected(String outcome, String message) {
            super(message);
            this.outcome = outcome;
        }
    }

    private record Range(LocalDate start, LocalDate end) {}

    private record CapacitySlot(String assignee, String sprint) {}

    private AlertScheduleOptimizer() {}

    static List<ProposedSchedule> plan(String sourceId, LocalDate asOf, Map<String, Task> tasks,
                                       Map<String, List<String>> dependencies, List<Work> input) {
        Task source = tasks.get(sourceId);
        if (source == null || source.closed()) {
            throw new Rejected("INSUFFICIENT_DATA", "The alert task is no longer open in the schedule.");
        }
        var successors = new HashMap<String, List<String>>();
        dependencies.forEach((id, predecessors) -> {
            if (tasks.containsKey(id) && !tasks.get(id).closed()) {
                predecessors.forEach(previous ->
                        successors.computeIfAbsent(previous, ignored -> new ArrayList<>()).add(id));
            }
        });
        var affected = new HashSet<String>();
        var pending = new ArrayDeque<String>();
        pending.add(sourceId);
        while (!pending.isEmpty()) {
            String id = pending.remove();
            if (affected.add(id)) pending.addAll(successors.getOrDefault(id, List.of()));
        }

        var workById = new HashMap<String, Work>();
        for (Work work : input) {
            if (work == null || work.taskId() == null || workById.putIfAbsent(work.taskId(), work) != null) {
                throw new Rejected("INSUFFICIENT_DATA", "Provide one set of planning inputs per task.");
            }
        }
        var sprintInputs = new HashMap<CapacitySlot, Work>();
        var remaining = new HashMap<String, Integer>();
        Comparator<LocalDate> dateOrder = Comparator.nullsLast(Comparator.naturalOrder());
        var ready = new PriorityQueue<>(Comparator.<String, LocalDate>comparing(
                id -> workById.containsKey(id) ? workById.get(id).sprintEnd() : null, dateOrder)
                .thenComparing(id -> tasks.get(id).plannedStart(), dateOrder)
                .thenComparing(Comparator.naturalOrder()));
        var reserved = new HashMap<String, List<Range>>();
        var dates = new HashMap<String, Range>();
        for (Task task : tasks.values()) {
            if (task.closed()) continue;
            if (affected.contains(task.id())) {
                int predecessors = (int) dependencies.getOrDefault(task.id(), List.of()).stream().filter(affected::contains).count();
                remaining.put(task.id(), predecessors);
                if (predecessors == 0) ready.add(task.id());
            }
            if ((!affected.contains(task.id()) || task.frozen()) && task.plannedStart() != null && task.plannedEnd() != null) {
                Range range = new Range(task.plannedStart(), task.plannedEnd());
                dates.put(task.id(), range);
                if (task.assignee() != null) reserved.computeIfAbsent(task.assignee(), ignored -> new ArrayList<>()).add(range);
            }
        }

        var changes = new ArrayList<ProposedSchedule>();
        int processed = 0;
        while (!ready.isEmpty()) {
            Task task = tasks.get(ready.remove());
            LocalDate afterDependencies = asOf;
            for (String id : dependencies.getOrDefault(task.id(), List.of())) {
                Task previous = tasks.get(id);
                if (previous != null && previous.closed()) continue;
                Range range = dates.get(id);
                if (range == null) {
                    throw new Rejected("INSUFFICIENT_DATA", task.key() + " has a predecessor without a planned finish.");
                }
                if (task.frozen() && task.plannedStart() != null && !range.end().isBefore(task.plannedStart())) {
                    throw new Rejected("INFEASIBLE", task.key() + " is frozen and conflicts with its predecessor’s finish.");
                }
                afterDependencies = later(afterDependencies, range.end().plusDays(1));
            }
            if (task.frozen()) {
                if (!dates.containsKey(task.id())) {
                    throw new Rejected("INSUFFICIENT_DATA", task.key() + " is frozen without planned dates.");
                }
                if (task.id().equals(sourceId) && task.plannedEnd().isBefore(asOf)) {
                    throw new Rejected("INFEASIBLE", task.key() + " is overdue and frozen. Review its lock before optimizing.");
                }
            } else {
                Work work = workById.get(task.id());
                int duration = duration(task, work, sprintInputs);
                LocalDate earliest = later(afterDependencies, work.sprintStart());
                if (task.plannedStart() != null) earliest = later(earliest, task.plannedStart());
                List<Range> bookings = reserved.computeIfAbsent(task.assignee(), ignored -> new ArrayList<>());
                Range range = firstSlot(earliest, work.sprintEnd(), duration, bookings);
                if (range == null) {
                    throw new Rejected("INFEASIBLE", "No available working dates for " + task.key()
                            + " in " + task.sprint() + ". Review the Sprint dates, capacity or dependencies.");
                }
                dates.put(task.id(), range);
                bookings.add(range);
                if (!range.start().equals(task.plannedStart()) || !range.end().equals(task.plannedEnd())) {
                    changes.add(new ProposedSchedule(task.id(), range.start(), range.end()));
                }
            }
            processed++;
            for (String next : successors.getOrDefault(task.id(), List.of())) {
                if (affected.contains(next) && remaining.merge(next, -1, Integer::sum) == 0) ready.add(next);
            }
        }
        if (processed != affected.size()) {
            throw new Rejected("INFEASIBLE", "The alert’s dependency chain contains a cycle.");
        }
        if (changes.isEmpty()) {
            throw new Rejected("NO_CHANGE", "The current schedule already fits the available dates and capacity.");
        }
        return changes;
    }

    private static int duration(Task task, Work work, Map<CapacitySlot, Work> sprintInputs) {
        if (work == null || task.assignee() == null || !task.assignee().equals(work.assignee())
                || task.sprint() == null || !task.sprint().equals(work.sprint())
                || work.sprintStart() == null || work.sprintEnd() == null
                || work.sprintStart().getYear() < 1 || work.sprintEnd().getYear() > 9999
                || ChronoUnit.DAYS.between(work.sprintStart(), work.sprintEnd()) > 366
                || work.sprintEnd().isBefore(work.sprintStart())
                || work.effortHours() == null || work.effortHours().signum() < 0
                || work.availableHours() == null || work.availableHours().signum() < 0) {
            throw new Rejected("INSUFFICIENT_DATA", "Check the assignee, Sprint dates, effort and available hours for " + task.key() + ".");
        }
        Work previous = sprintInputs.putIfAbsent(new CapacitySlot(work.assignee(), work.sprint()), work);
        if (previous != null && (!previous.sprintStart().equals(work.sprintStart())
                || !previous.sprintEnd().equals(work.sprintEnd())
                || previous.availableHours().compareTo(work.availableHours()) != 0)) {
            throw new Rejected("INSUFFICIENT_DATA", "Capacity inputs are inconsistent for " + task.sprint() + ".");
        }
        int days = (int) work.sprintStart().datesUntil(work.sprintEnd().plusDays(1))
                .filter(AlertScheduleOptimizer::workingDay).count();
        if (days == 0 || work.availableHours().signum() == 0 || work.effortHours().compareTo(work.availableHours()) > 0) {
            throw new Rejected("INFEASIBLE", "There is insufficient working time for " + task.key() + " in " + task.sprint() + ".");
        }
        return Math.max(1, work.effortHours().multiply(BigDecimal.valueOf(days))
                .divide(work.availableHours(), 0, RoundingMode.CEILING).intValueExact());
    }

    private static Range firstSlot(LocalDate earliest, LocalDate limit, int duration, List<Range> bookings) {
        LocalDate start = null;
        int days = 0;
        for (LocalDate day = earliest; !day.isAfter(limit); day = day.plusDays(1)) {
            if (!workingDay(day)) continue;
            LocalDate current = day;
            if (bookings.stream().anyMatch(range -> !current.isBefore(range.start()) && !current.isAfter(range.end()))) {
                start = null;
                days = 0;
                continue;
            }
            if (start == null) start = day;
            if (++days == duration) return new Range(start, day);
        }
        return null;
    }

    private static boolean workingDay(LocalDate date) {
        return date.getDayOfWeek() != SATURDAY && date.getDayOfWeek() != SUNDAY;
    }

    private static LocalDate later(LocalDate first, LocalDate second) {
        return first.isAfter(second) ? first : second;
    }
}
