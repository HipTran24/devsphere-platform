import { sprintStatus } from "../backlog/sprint-lifecycle";
import { workItemAssignees, workItemAssignmentEntry } from "../backlog/work-item-assignees";

export function inspectorValues(item, assignees) {
    return { title: item.title, assigneeId: assignees.idFor(item) ?? "", dueDate: item.dueDate ?? "", sprint: item.sprint ?? "" };
}

export function isInspectorEditable(item, sprints) {
    const sprint = sprints.find(({ name }) => name === item.sprint);
    return !sprint || sprintStatus(sprint) !== "COMPLETED";
}

export function editInspectorItem(backlog, id, original, changes, project, members, actor) {
    const item = backlog.items.find((entry) => entry.id === id);
    if (!item) return { error: "This task is no longer available." };
    if (!isInspectorEditable(item, backlog.sprints)) return { error: "This sprint has been completed." };

    const assignees = workItemAssignees(project, members);
    const current = inspectorValues(item, assignees);
    if (Object.keys(changes).some((field) => current[field] !== original[field] && current[field] !== changes[field])) {
        return { error: "This task changed in another view. Close and reopen it before saving." };
    }
    if (changes.title !== undefined && !changes.title.trim()) return { error: "Enter a task title." };
    if (changes.sprint !== undefined && (item.type === "Subtask" || (changes.sprint && !backlog.sprints.some(
        (sprint) => sprint.name === changes.sprint && sprintStatus(sprint) !== "COMPLETED"
    )))) return { error: "Select an available sprint." };

    let updated = { ...item, ...changes };
    if (changes.assigneeId !== undefined) {
        const person = assignees.byId.get(changes.assigneeId);
        if (changes.assigneeId && !person) return { error: "Select an active developer." };
        const entry = workItemAssignmentEntry(item, person, assignees, members, actor);
        updated = {
            ...updated, assigneeId: person?.id ?? null, assignee: person?.displayName ?? "",
            ...(entry && { assignmentHistory: [...(item.assignmentHistory ?? []), entry] }),
        };
    }
    const items = backlog.items.map((entry) => {
        if (entry === item) return updated;
        if (changes.sprint !== undefined && entry.type === "Subtask" && entry.parentId === id
            && (entry.sprint ?? "") === (item.sprint ?? "")) {
            return { ...entry, sprint: changes.sprint };
        }
        return entry;
    });
    return { state: { ...backlog, items }, values: inspectorValues(updated, assignees) };
}
