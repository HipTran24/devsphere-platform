import { usesTaskReview } from "../backlog/task-review";
import { workItemAssignees } from "../backlog/work-item-assignees";
import { requestGanttSchedule } from "./gantt-backend";

export function ganttWorkItems({ items, deletedItems, removedWorkItemIds }, project, members, isSampleProject) {
    const assignees = workItemAssignees(project, members);
    const prefix = isSampleProject ? "SCRUM" : project.projectKey;
    const active = items.filter(usesTaskReview).map((item) => ({
        id: item.id,
        key: `${prefix}-${item.sequence}`,
        title: item.title,
        assignee: assignees.byId.get(assignees.idFor(item))?.email ?? null,
        type: item.type,
        sprint: item.sprint || null,
        closed: item.status === "Done",
        dependencyIds: ganttDependencyIds(item),
    })).sort((first, second) => first.id.localeCompare(second.id));
    const activeIds = new Set(active.map(({ id }) => id));
    const deletedIds = [...new Set([...deletedItems.filter(usesTaskReview).map(({ id }) => id), ...(removedWorkItemIds ?? [])])]
        .filter((id) => !activeIds.has(id)).sort();
    return { active, deletedIds };
}

export function ganttDependencyIds(item) {
    return [...new Set(item.dependencyIds ?? [])].sort();
}

export async function refreshGanttWorkItems(slug, readWorkItems, signal) {
    async function refresh() {
        let result = await requestGanttSchedule(slug, { signal });
        for (let attempt = 0; attempt < 2 && result.snapshot?.workItemSync; attempt++) {
            const remote = new Map(result.snapshot.tasks.map((item) => [item.id, item]));
            const dependencies = result.snapshot.dependencies;
            const desired = readWorkItems();
            const archived = new Set(result.snapshot.archivedWorkItemIds ?? []);
            const deletedIds = desired.deletedIds.filter((id) => remote.has(id) && !archived.has(id));
            const items = desired.active.flatMap(({ dependencyIds, ...item }) => {
                const saved = remote.get(item.id);
                const metadataChanged = !saved || Object.keys(item).some((field) => saved[field] !== item[field]);
                const dependenciesChanged = dependencies && JSON.stringify(dependencyIds) !== JSON.stringify(dependencies[item.id] ?? []);
                if (!metadataChanged && !dependenciesChanged) return [];
                return [dependencies ? { ...item, dependencyIds } : item];
            });
            if (!items.length && !deletedIds.length) return { snapshot: result.snapshot };
            const response = await requestGanttSchedule(slug, { signal,
                change: { action: "work-items", expectedRevision: result.snapshot.revision, items,
                    ...(deletedIds.length && { deletedIds }) } });
            if (response.status === 400) return { ...response, snapshot: result.snapshot, validationBlocked: true };
            if (!response.error || !response.snapshot) return response;
            result = response;
        }
        return result;
    }

    return navigator.locks ? navigator.locks.request(`gantt-work-items:${slug}`, { signal }, refresh) : refresh();
}
