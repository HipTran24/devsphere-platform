import { usesTaskReview } from "../backlog/task-review";
import { dateDay } from "./gantt-schedule";

export function linkedMilestoneTaskIds(items, milestoneId) {
    return milestoneId ? items.filter((item) => item.milestoneId === milestoneId && usesTaskReview(item))
        .map(({ id }) => id).sort() : [];
}

export function milestoneTransfers(items, taskIds, milestoneId) {
    const selected = new Set(taskIds);
    return items.filter((item) => selected.has(item.id) && item.milestoneId && item.milestoneId !== milestoneId)
        .map(({ id, milestoneId: from }) => ({ id, from })).sort((a, b) => a.id.localeCompare(b.id));
}

export function updateMilestone(backlog, original, { name, description, dueDate, taskIds, acknowledgedTransfers }) {
    const milestones = backlog.milestones ?? [];
    const title = name.trim();
    if (!title || title.length > 160 || !Number.isFinite(dateDay(dueDate))) return { error: "Enter a name and a valid due date." };
    const current = original.milestone && milestones.find(({ id }) => id === original.milestone.id);
    if (original.milestone && (JSON.stringify(current) !== JSON.stringify(original.milestone)
        || JSON.stringify(linkedMilestoneTaskIds(backlog.items, current?.id)) !== JSON.stringify(original.taskIds))) {
        return { error: "This milestone changed. Close the form and reopen it to see the latest details." };
    }
    const selected = new Set(taskIds);
    if (backlog.items.filter((item) => selected.has(item.id) && usesTaskReview(item)).length !== selected.size) {
        return { error: "A selected task is no longer available. Update your selection." };
    }
    const transfers = milestoneTransfers(backlog.items, selected, current?.id);
    if (transfers.length && JSON.stringify(transfers) !== acknowledgedTransfers) {
        return { error: "Review the task transfers before saving." };
    }
    let milestone = current;
    if (!milestone) {
        const last = milestones.reduce((max, { code }) => Math.max(max, Number(/^MS-(\d+)$/.exec(code)?.[1]) || 0), 0);
        milestone = { id: crypto.randomUUID(), code: `MS-${String(last + 1).padStart(2, "0")}`,
            status: "PLANNED", acceptanceStatus: "NOT_SUBMITTED", publishedToClient: false };
    }
    milestone = { ...milestone, name: title, description: description.trim(), dueDate };
    const items = backlog.items.map((item) => {
        if (selected.has(item.id)) return item.milestoneId === milestone.id ? item : { ...item, milestoneId: milestone.id };
        if (current && item.milestoneId === current.id && usesTaskReview(item)) {
            const { milestoneId: removed, ...rest } = item;
            return rest;
        }
        return item;
    });
    return { milestone, state: { ...backlog, items, milestones: current
        ? milestones.map((entry) => entry.id === current.id ? milestone : entry)
        : [...milestones, milestone] } };
}
