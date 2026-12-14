import { usesTaskReview } from "./task-review.js";

export function sprintStatus(sprint) {
    return sprint.status ?? "PLANNED";
}

export function startSprintError(sprint, sprints, items) {
    if (sprintStatus(sprint) !== "PLANNED") return "Only a planned sprint can be started.";
    const active = sprints.find((entry) => sprintStatus(entry) === "ACTIVE");
    if (active) return `Complete ${active.name} before starting this sprint.`;
    const start = Date.parse(sprint.start);
    const end = Date.parse(sprint.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return "Edit this sprint to set a valid start and end date.";
    if (!items.length) return "Add a task or subtask before starting this sprint.";
    return "";
}

export function sprintWork(items, name) {
    return items.filter((item) => item.sprint === name && usesTaskReview(item));
}

export function sprintPoints(items) {
    return items.reduce((total, item) => total + (item.type === "Subtask" ? 0 : Number(item.points) || 0), 0);
}

export function completionPreview(work, sprints) {
    const unfinished = work.filter(({ status }) => status !== "Done");
    const done = work.filter(({ status }) => status === "Done");
    const parentIds = new Set(unfinished.filter(({ type }) => type === "Subtask").map(({ parentId }) => parentId));
    const previouslyDone = new Set(sprints.flatMap(({ summary }) => summary?.done.map(({ id }) => id) ?? []));
    const points = sprintPoints(done.filter(({ id }) => !previouslyDone.has(id)));
    const carryIds = new Set([...unfinished.map(({ id }) => id), ...parentIds]);
    const snapshot = ({ id, title, sequence, type, status, assignee, assigneeId, points: itemPoints, blockedReason }) =>
        ({ id, title, sequence, type, status, assigneeId, assignee, points: itemPoints, blockedReason });
    return { done: done.map(snapshot), unfinished: unfinished.map(snapshot), carryIds, points };
}
