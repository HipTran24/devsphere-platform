import { sprintStatus } from "./sprint-lifecycle.js";

export const childWorkSections = {
    Epic: { type: "Story", label: "Stories" },
    Story: { type: "Task", label: "Tasks" },
    Task: { type: "Subtask", label: "Subtasks" },
};

export const parentWorkTypes = Object.fromEntries(
    Object.entries(childWorkSections).map(([parentType, { type }]) => [type, parentType]),
);

export function applyWorkItemParent(item, parentId, projectItems, sprints) {
    const requiredType = parentWorkTypes[item.type];
    const parent = projectItems.find(({ id }) => id === parentId);
    if (!requiredType || !parent || parent.id === item.id || parent.type !== requiredType) {
        return { error: `Choose a parent ${requiredType ?? "work item"} in this project.` };
    }
    if (item.parentId === parentId) return { item };

    if (item.type !== "Subtask") return { item: { ...item, parentId } };

    const sprint = parent.sprint || "";
    if (sprint && !sprints.some((entry) => entry.name === sprint && sprintStatus(entry) !== "COMPLETED")) {
        return { error: "Choose a parent Task in Backlog or an open Sprint." };
    }
    return { item: { ...item, parentId, sprint } };
}
