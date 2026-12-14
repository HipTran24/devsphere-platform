import { capacityDeveloperName, sprintCapacity, sprintCarryoverIds } from "../backlog/sprint-capacity";
import { sprintWork } from "../backlog/sprint-lifecycle";
import { usesTaskReview } from "../backlog/task-review";
import { scheduleRange } from "./gantt-schedule";

function intersect(first, second) {
    if (!first || !second) return null;
    const start = Math.max(first.start, second.start);
    const end = Math.min(first.end, second.end);
    return start <= end ? { start, end } : null;
}

export function scheduleCapacityImpact(item, proposed, { items, sprints }, assignees, keyFor) {
    const sprint = sprints.find(({ name }) => name === item.sprint);
    const assignee = assignees.byId.get(assignees.idFor(item));
    const missing = [];
    if (!sprint) missing.push("Add this work item to a Sprint to check Sprint capacity.");
    if (!assignee) missing.push("Assign a Developer to check capacity and overlapping schedules.");

    const report = sprint && assignee ? sprintCapacity(sprint, sprintWork(items, sprint.name), assignees, sprintCarryoverIds(sprints)) : null;
    const load = report?.developers.find(({ person }) => person.id === assignee.id);
    const missingEstimate = Boolean(load?.work.some(({ hours }) => hours === null));
    const unresolvedOverlap = Boolean(load?.hasEstimateOverlap);
    if (load?.available === null) missing.push("Available hours are missing for this Developer in the Sprint.");
    if (missingEstimate) missing.push("Some of this Developer’s Sprint work has no estimate.");
    if (unresolvedOverlap) missing.push("Choose whether to count the parent Task or its Subtasks in Sprint capacity.");

    const current = scheduleRange(item);
    const overlaps = assignee ? items.flatMap((peer) => {
        if (peer.id === item.id || peer.status === "Done" || !usesTaskReview(peer)
            || peer.parentId === item.id || item.parentId === peer.id || assignees.idFor(peer) !== assignee.id) return [];
        const range = scheduleRange(peer);
        const before = intersect(current, range);
        const after = intersect(proposed, range);
        return before || after ? [{ id: peer.id, key: keyFor(peer), before, after }] : [];
    }).sort((first, second) => first.key.localeCompare(second.key, undefined, { numeric: true })) : [];
    const added = overlaps.some(({ before, after }) => !before && after);

    return {
        sprint: sprint?.name ?? null,
        assignee: assignee ? capacityDeveloperName(assignee) : null,
        load: load ? { assigned: load.assigned, available: load.available, balance: load.balance,
            incomplete: missingEstimate || unresolvedOverlap } : null,
        overlaps,
        missing,
        requiresAcknowledgement: added || (load?.balance ?? 0) < 0,
    };
}
