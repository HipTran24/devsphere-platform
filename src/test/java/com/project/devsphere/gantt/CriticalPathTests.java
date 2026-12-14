package com.project.devsphere.gantt;

import static org.junit.jupiter.api.Assertions.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class CriticalPathTests {
    @Test
    void resolvesTiedPathsAndSlackFromCalendarDayDurations() {
        var tasks = Map.of("a", task("a", 1, 2, false), "b", task("b", 3, 5, false),
                "c", task("c", 1, 2, false), "d", task("d", 1, 2, false), "e", task("e", 3, 5, false));
        var result = CriticalPath.analyze(List.of("a", "b", "c", "d", "e"), tasks,
                Map.of("b", List.of("a"), "e", List.of("d")));
        assertEquals(LocalDate.of(2026, 12, 5), result.finish());
        assertEquals(new CriticalPath.Slack(3, false, List.of()), result.items().get("c"));
        assertEquals(new CriticalPath.Slack(0, true, List.of("b")), result.items().get("a"));
        assertEquals(new CriticalPath.Slack(0, true, List.of("e")), result.items().get("d"));
        assertTrue(result.excluded().isEmpty());
    }

    @Test
    void excludesEntireIncompleteOrInfeasibleChainsAndKeepsIndependentResults() {
        var tasks = Map.of("known", task("known", 1, 2, false), "missing", task("missing", 0, 0, false),
                "successor", task("successor", 4, 5, false), "cycle-a", task("cycle-a", 1, 1, false),
                "cycle-b", task("cycle-b", 2, 2, false), "before-frozen", task("before-frozen", 1, 3, false),
                "frozen", task("frozen", 3, 4, true), "orphan", task("orphan", 1, 1, false));
        var result = CriticalPath.analyze(List.copyOf(tasks.keySet()), tasks, Map.of(
                "successor", List.of("missing"), "cycle-a", List.of("cycle-b"), "cycle-b", List.of("cycle-a"),
                "frozen", List.of("before-frozen"), "orphan", List.of("deleted")));
        assertEquals(Map.of("known", new CriticalPath.Slack(0, true, List.of())), result.items());
        var excluded = result.excluded();
        assertTrue(excluded.contains(new CriticalPath.Exclusion("unscheduled", List.of("missing", "successor"))));
        assertTrue(excluded.contains(new CriticalPath.Exclusion("cycle", List.of("cycle-a", "cycle-b"))));
        assertTrue(excluded.contains(new CriticalPath.Exclusion("unavailable", List.of("orphan"))));
        assertTrue(excluded.contains(new CriticalPath.Exclusion("fixed-conflict", List.of("before-frozen", "frozen"))));
    }

    private GanttController.Task task(String id, int start, int end, boolean frozen) {
        return new GanttController.Task(id, id, id,
                start == 0 ? null : LocalDate.of(2026, 12, start), end == 0 ? null : LocalDate.of(2026, 12, end),
                frozen, false, null, null, "Task", null);
    }
}
