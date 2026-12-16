import { sprintCapacity, sprintCarryoverIds } from "../backlog/sprint-capacity";
import { sprintWork } from "../backlog/sprint-lifecycle";
import { dateDay, scheduleDates } from "../gantt/gantt-schedule";
import { downstreamPath } from "./alert-lifecycle";

export function alertScheduleInput({ taskId, today, snapshot, items, sprints, assignees }) {
    const remote = new Map(snapshot.tasks.map((task) => [task.id, task]));
    const local = new Map(items.map((item) => [item.id, item]));
    const dependents = new Map();
    for (const [to, predecessors] of Object.entries(snapshot.dependencies ?? {})) {
        if (!remote.has(to) || remote.get(to).closed) continue;
        for (const from of predecessors) {
            if (!dependents.has(from)) dependents.set(from, []);
            dependents.get(from).push({ from, to });
        }
    }
    const { ids } = downstreamPath(dependents, taskId);
    const reports = new Map();
    const carryover = sprintCarryoverIds(sprints);
    const work = [];

    for (const id of ids) {
        const task = remote.get(id);
        const item = local.get(id);
        const person = item && assignees.byId.get(assignees.idFor(item));
        const localLinks = [...new Set(item?.dependencyIds ?? [])].sort();
        const savedLinks = [...(snapshot.dependencies?.[id] ?? [])].sort();
        if (!task || !item || task.sprint !== (item.sprint || null) || task.closed !== (item.status === "Done")
            || task.assignee !== (person?.email ?? null) || JSON.stringify(localLinks) !== JSON.stringify(savedLinks)) {
            return { error: "The Backlog and Gantt differ for this dependency chain. Open Gantt to sync the project, then try again." };
        }
        if (task.frozen || task.closed) continue;
        if (item.blockedReason?.trim()) {
            return { error: `${task.key} has a manual blocker. Clear it when work can resume, then optimize the schedule.` };
        }
        const sprint = sprints.find(({ name }) => name === item.sprint);
        const sprintStart = sprint?.start?.slice(0, 10);
        const sprintEnd = sprint?.end?.slice(0, 10);
        if (!person || !sprint || !Number.isFinite(dateDay(sprintStart)) || !Number.isFinite(dateDay(sprintEnd))) {
            return { error: `Set an assignee and Sprint dates for ${task.key} before optimizing.` };
        }
        if (!reports.has(sprint.name)) {
            reports.set(sprint.name, sprintCapacity(sprint, sprintWork(items, sprint.name), assignees, carryover));
        }
        const developer = reports.get(sprint.name).developers.find(({ person: entry }) => entry.id === person.id);
        const effortHours = developer.work.find(({ item: entry }) => entry.id === id)?.hours;
        if (developer.hasEstimateOverlap || effortHours == null || developer.work.some(({ hours }) => hours === null)) {
            return { error: `Review remaining hours, estimates and parent/subtask capacity choices in ${sprint.name} for ${task.key}.` };
        }
        if (developer.available === null) {
            return { error: `Set available hours for ${person.displayName || person.email} in ${sprint.name}.` };
        }
        if (developer.balance < 0) {
            return { error: `${person.displayName || person.email} is over capacity in ${sprint.name}. Review their Sprint workload.` };
        }
        work.push({ taskId: id, assignee: person.email, sprint: sprint.name, sprintStart, sprintEnd,
            effortHours, availableHours: developer.available });
    }

    // A new local successor may be missing entirely from the backend dependency map.
    if (items.some((item) => item.status !== "Done" && !ids.has(item.id)
        && item.dependencyIds?.some((id) => ids.has(id) && !remote.get(id)?.closed))) {
        return { error: "The dependency chain has unsynced tasks. Open Gantt to sync the project, then try again." };
    }
    return { expectedRevision: snapshot.revision, taskId, asOf: scheduleDates({ start: today, end: today }).plannedStart, work };
}
