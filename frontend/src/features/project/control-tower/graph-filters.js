import { taskStatuses, usesTaskReview } from "../backlog/task-review";
import { dateDay, dayLabel } from "../gantt/gantt-schedule";
import { alertSeverities } from "./alert-lifecycle";

export function workItemAncestors(item, byId) {
    const parents = new Map();
    const seen = new Set([item.id]);
    for (let parent = byId.get(item.parentId); parent && !seen.has(parent.id); parent = byId.get(parent.parentId)) {
        seen.add(parent.id);
        parents.set(parent.type, parent.id);
    }
    return parents;
}

function assigneeFilterValue(item, assignees) {
    const id = assignees.idFor(item);
    if (assignees.byId.has(id)) return `member:${id}`;
    return item.assignee ? `name:${item.assignee}` : "unassigned";
}

export function graphFilterOptions(items, assignees, keyFor) {
    const tasks = items.filter(usesTaskReview);
    const hierarchyOptions = (type) => items.filter((item) => item.type === type)
        .map((item) => ({ value: item.id, label: `${keyFor(item)} · ${item.title}` }));
    const legacyNames = new Set(tasks.filter((item) => assigneeFilterValue(item, assignees).startsWith("name:"))
        .map(({ assignee }) => assignee));
    const dueDates = [...new Set(tasks.map(({ dueDate }) => dueDate).filter((date) => Number.isFinite(dateDay(date))))].sort();
    return {
        assignee: [{ value: "unassigned", label: "Unassigned" },
            ...assignees.choices.map((person) => ({ value: `member:${person.id}`, label: person.displayName || person.email, person })),
            ...[...legacyNames].sort().map((name) => ({ value: `name:${name}`, label: name }))],
        status: taskStatuses.map((status) => ({ value: status, label: status })),
        epic: hierarchyOptions("Epic"),
        story: hierarchyOptions("Story"),
        due: [{ value: "none", label: "No due date" },
            ...dueDates.map((date) => ({ value: date, label: dayLabel(dateDay(date), true) }))],
    };
}

export function matchingGraphItems(items, alerts, alertFilter, filters, assignees) {
    if (!alertFilter && !Object.values(filters).some(Boolean)) return null;
    const byId = new Map(items.map((item) => [item.id, item]));
    const alertTypeKeys = alertFilter ? [alertFilter] : Object.keys(alertSeverities);
    return new Set(items.filter(usesTaskReview).filter((item) => {
        const parents = filters.epic || filters.story ? workItemAncestors(item, byId) : null;
        const flags = alerts.get(item.id);
        const matchesAlert = (!alertFilter && !filters.severity) || alertTypeKeys.some((type) =>
            flags?.[type] && (!filters.severity || alertSeverities[type] === filters.severity));
        const due = dateDay(item.dueDate);
        return matchesAlert
            && (!filters.assignee || assigneeFilterValue(item, assignees) === filters.assignee)
            && (!filters.status || (item.status || "To do") === filters.status)
            && (!filters.epic || parents.get("Epic") === filters.epic)
            && (!filters.story || parents.get("Story") === filters.story)
            && (!filters.due || (filters.due === "none" ? !Number.isFinite(due) : item.dueDate === filters.due))
            && (!filters.dueFrom || due >= dateDay(filters.dueFrom))
            && (!filters.dueTo || due <= dateDay(filters.dueTo));
    }).map(({ id }) => id));
}
