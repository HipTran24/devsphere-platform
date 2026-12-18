import { requiredSubmissionKind, usesTaskReview } from "../backlog/task-review";
import { workItemAssignees } from "../backlog/work-item-assignees";
import { requestGanttSchedule } from "./gantt-backend";
import { dateDay } from "./gantt-schedule";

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
        deliveryKind: requiredSubmissionKind(item) ?? "",
        dependencyIds: ganttDependencyIds(item),
        alertInput: ganttAlertInput(item),
    })).sort((first, second) => first.id.localeCompare(second.id));
    const activeIds = new Set(active.map(({ id }) => id));
    const deletedIds = [...new Set([...deletedItems.filter(usesTaskReview).map(({ id }) => id), ...(removedWorkItemIds ?? [])])]
        .filter((id) => !activeIds.has(id)).sort();
    return { active, deletedIds, alertTimezone: project.timezone || "UTC" };
}

export function ganttAlertInput(item) {
    return {
        dueDate: Number.isFinite(dateDay(item.dueDate)) ? item.dueDate : null,
        blockedReason: typeof item.blockedReason === "string" ? item.blockedReason.trim() || null : null,
        editedAt: item.alertInputEditedAt ?? null,
    };
}

export function markGanttAlertInputChanges(previous, items) {
    const before = new Map(previous.map((item) => [item.id, item]));
    return items.map((item) => {
        if (!usesTaskReview(item)) return item;
        const existing = before.get(item.id);
        const oldInput = existing && ganttAlertInput(existing);
        const input = ganttAlertInput(item);
        if (oldInput?.dueDate === input.dueDate && oldInput?.blockedReason === input.blockedReason) return item;
        return { ...item, alertInputEditedAt: Math.max(Date.now(), (existing?.alertInputEditedAt ?? 0) + 1) };
    });
}

export function ganttDependencyIds(item) {
    return [...new Set(item.dependencyIds ?? [])].sort();
}

export async function refreshGanttWorkItems(slug, readWorkItems, signal, { seedAlertsOnly = false } = {}) {
    async function refresh() {
        let result = await requestGanttSchedule(slug, { signal });
        for (let attempt = 0; attempt < 2 && result.snapshot?.workItemSync; attempt++) {
            const remote = new Map(result.snapshot.tasks.map((item) => [item.id, item]));
            const dependencies = result.snapshot.dependencies;
            const savedInputs = result.snapshot.alertInputs;
            const desired = readWorkItems();
            const archived = new Set(result.snapshot.archivedWorkItemIds ?? []);
            const deletedIds = seedAlertsOnly ? [] : desired.deletedIds.filter((id) => remote.has(id) && !archived.has(id));
            const items = desired.active.flatMap(({ dependencyIds, alertInput, ...item }) => {
                const saved = remote.get(item.id);
                const savedInput = savedInputs?.[item.id];
                if (seedAlertsOnly) {
                    if (!savedInputs || savedInput || !saved) return [];
                    const { id, key, title, assignee, type, sprint, closed } = saved;
                    return [{ id, key, title, assignee, type: type ?? item.type, sprint, closed, alertInput }];
                }
                const metadataChanged = !saved || Object.keys(item).some((field) =>
                    (field === "deliveryKind" ? saved[field] ?? "" : saved[field]) !== item[field]);
                const dependenciesChanged = dependencies && JSON.stringify(dependencyIds) !== JSON.stringify(dependencies[item.id] ?? []);
                const inputChanged = savedInputs && (!savedInput
                    || (alertInput.editedAt != null && alertInput.editedAt > (savedInput.editedAt ?? 0)));
                if (!metadataChanged && !dependenciesChanged && !inputChanged) return [];
                return [{ ...item, ...(dependencies && { dependencyIds }), ...(inputChanged && { alertInput }) }];
            });
            const alertTimezone = savedInputs && !result.snapshot.alertTimezone ? desired.alertTimezone : undefined;
            if (!items.length && !deletedIds.length && !alertTimezone) return { snapshot: result.snapshot };
            const response = await requestGanttSchedule(slug, {
                signal,
                change: {
                    action: "work-items",
                    expectedRevision: result.snapshot.revision,
                    items,
                    alertTimezone,
                    ...(deletedIds.length && { deletedIds }),
                },
            });
            if (response.status === 400) return { ...response, snapshot: result.snapshot, validationBlocked: true };
            if (!response.error || !response.snapshot) return response;
            result = response;
        }
        return result;
    }

    return navigator.locks ? navigator.locks.request(`gantt-work-items:${slug}`, { signal }, refresh) : refresh();
}
