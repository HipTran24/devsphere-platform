package com.project.devsphere.gantt;

import java.time.LocalDate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class CriticalPath {
    record Slack(long days, boolean critical, List<String> criticalSuccessors) {}
    record Exclusion(String reason, List<String> itemIds) {}
    record Result(LocalDate finish, Map<String, Slack> items, List<Exclusion> excluded,
                  Map<String, LocalDate> earliestFinishes) {}

    private static final class Node {
        final String id;
        final GanttController.Task task;
        final List<Node> predecessors = new ArrayList<>();
        final List<Node> successors = new ArrayList<>();
        boolean missingPredecessor;
        boolean critical;
        long earlyStart;
        long earlyEnd;
        long lateStart;

        Node(String id, GanttController.Task task) {
            this.id = id;
            this.task = task;
        }

        long duration() {
            return task.plannedEnd().toEpochDay() - task.plannedStart().toEpochDay() + 1;
        }
    }

    private CriticalPath() {}

    static Result analyze(List<String> scope, Map<String, GanttController.Task> tasks, Map<String, List<String>> dependencies) {
        return analyze(scope, tasks, dependencies, false);
    }

    static Result analyze(List<String> scope, Map<String, GanttController.Task> tasks,
                          Map<String, List<String>> dependencies, boolean respectPlannedStarts) {
        var nodes = new LinkedHashMap<String, Node>();
        var selected = new HashSet<>(scope);
        for (String id : scope) {
            var task = tasks.get(id);
            if (task == null || !task.closed()) nodes.put(id, new Node(id, task));
        }
        for (Node node : nodes.values()) {
            for (String predecessorId : dependencies.getOrDefault(node.id, List.of())) {
                Node predecessor = nodes.get(predecessorId);
                if (predecessor != null) {
                    node.predecessors.add(predecessor);
                    predecessor.successors.add(node);
                } else if (!selected.contains(predecessorId)) {
                    node.missingPredecessor = true;
                }
            }
        }
        long anchor = nodes.values().stream()
                .filter(node -> node.task != null && node.task.plannedStart() != null)
                .mapToLong(node -> node.task.plannedStart().toEpochDay()).min().orElse(0);

        var visited = new HashSet<Node>();
        var ordered = new ArrayList<Node>();
        var excluded = new ArrayList<Exclusion>();
        for (Node node : nodes.values()) {
            if (!visited.add(node)) continue;
            var component = component(node, visited);
            var topological = topological(component);
            String reason = exclusionReason(component, topological, anchor, respectPlannedStarts);
            if (reason == null) ordered.addAll(topological);
            else excluded.add(new Exclusion(reason, component.stream().map(entry -> entry.id).sorted().toList()));
        }
        if (ordered.isEmpty()) return new Result(null, Map.of(), excluded, Map.of());

        long finishExclusive = ordered.stream().mapToLong(node -> node.earlyEnd).max().orElseThrow();
        var result = new LinkedHashMap<String, Slack>();
        var finishes = new LinkedHashMap<String, LocalDate>();
        for (Node node : ordered.reversed()) {
            long latestEnd = node.successors.stream().mapToLong(successor -> successor.lateStart).min().orElse(finishExclusive);
            node.lateStart = node.task.frozen() ? node.earlyStart : latestEnd - node.duration();
            List<String> criticalSuccessors = node.successors.stream()
                    .filter(successor -> successor.critical && successor.earlyStart == node.earlyEnd)
                    .map(successor -> successor.id).sorted().toList();
            long slack = node.lateStart - node.earlyStart;
            node.critical = slack == 0 && (node.earlyEnd == finishExclusive || !criticalSuccessors.isEmpty());
            result.put(node.id, new Slack(slack, node.critical, node.critical ? criticalSuccessors : List.of()));
            finishes.put(node.id, LocalDate.ofEpochDay(node.earlyEnd - 1));
        }
        return new Result(LocalDate.ofEpochDay(finishExclusive - 1), result, excluded, finishes);
    }

    private static List<Node> component(Node start, HashSet<Node> visited) {
        var result = new ArrayList<Node>();
        result.add(start);
        for (int i = 0; i < result.size(); i++) {
            Node node = result.get(i);
            for (Node connected : node.successors) if (visited.add(connected)) result.add(connected);
            for (Node connected : node.predecessors) if (visited.add(connected)) result.add(connected);
        }
        return result;
    }

    private static List<Node> topological(List<Node> component) {
        var remaining = new HashMap<Node, Integer>();
        var ready = new ArrayDeque<Node>();
        var ordered = new ArrayList<Node>();
        for (Node node : component) {
            remaining.put(node, node.predecessors.size());
            if (node.predecessors.isEmpty()) ready.add(node);
        }
        while (!ready.isEmpty()) {
            Node node = ready.remove();
            ordered.add(node);
            for (Node next : node.successors) if (remaining.merge(next, -1, Integer::sum) == 0) ready.add(next);
        }
        return ordered;
    }

    private static String exclusionReason(List<Node> component, List<Node> ordered, long anchor, boolean respectPlannedStarts) {
        if (ordered.size() != component.size()) return "cycle";
        if (component.stream().anyMatch(node -> node.task == null || node.missingPredecessor)) return "unavailable";
        if (component.stream().anyMatch(node -> node.task.plannedStart() == null || node.task.plannedEnd() == null)) {
            return "unscheduled";
        }
        for (Node node : ordered) {
            long earliest = node.predecessors.stream().mapToLong(previous -> previous.earlyEnd).max().orElse(anchor);
            long fixed = node.task.plannedStart().toEpochDay();
            if (node.task.frozen() && earliest > fixed) return "fixed-conflict";
            node.earlyStart = node.task.frozen() ? fixed : respectPlannedStarts ? Math.max(earliest, fixed) : earliest;
            // Planned ranges use inclusive calendar dates.
            node.earlyEnd = node.earlyStart + node.duration();
        }
        return null;
    }
}
