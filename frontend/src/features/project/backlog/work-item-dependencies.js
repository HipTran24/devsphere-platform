import { usesTaskReview } from "./task-review.js";

export function readWorkItemDependencies(item, items, deletedItems = []) {
    return (item.dependencyIds ?? []).map((id) => ({
        id, item: items.find((entry) => entry.id === id) ?? deletedItems.find((entry) => entry.id === id),
    }));
}

export function hasUnfinishedDependencies(item, items, deletedItems) {
    return readWorkItemDependencies(item, items, deletedItems).some(({ item }) => item?.status !== "Done");
}

export function dependencyWaitReason(dependencies, keyFor) {
    const waiting = dependencies.filter(({ item }) => item?.status !== "Done");
    if (!waiting.length) return "";
    return "Waiting on " + waiting.map(({ item }) => (
        item ? `${keyFor(item)} · ${item.title}${item.deletedAt ? " (deleted)" : ""}` : "an unavailable work item"
    )).join(", ");
}

export function canManageDependencies(item, permissions) {
    return permissions.isManager && usesTaskReview(item) && item.status !== "Done";
}

export function removeWorkItemDependencies(item, ids, actor, at, relatedWorkItemFor) {
    const removed = (item.dependencyIds ?? []).filter((id) => ids.has(id));
    if (!removed.length) return item;
    return {
        ...item,
        dependencyIds: item.dependencyIds.filter((id) => !ids.has(id)),
        reviewHistory: [...(item.reviewHistory ?? []), ...removed.map((id) => ({
            action: "removeDependency", actor, at, relatedWorkItem: relatedWorkItemFor(id),
        }))],
    };
}

export function applyWorkItemDependency(item, permissions, action, dependencyId, items, actor, keyFor, deletedItems = []) {
    if (!canManageDependencies(item, permissions)) return { error: "Dependencies can only be edited by the PM on open work." };
    const ids = item.dependencyIds ?? [];
    const byId = new Map([...deletedItems, ...items].map((entry) => [entry.id, entry]));
    const dependency = byId.get(dependencyId);
    const at = new Date().toISOString();
    const relatedWorkItem = dependency ? { id: dependency.id, key: keyFor(dependency), title: dependency.title } : null;
    if (action === "remove") {
        return { item: removeWorkItemDependencies(item, new Set([dependencyId]), actor, at, () => relatedWorkItem) };
    }

    if (action !== "add" || !dependency || dependency.deletedAt || !usesTaskReview(dependency) || dependencyId === item.id) {
        return { error: "Choose another task, subtask, or bug from this project." };
    }
    if (ids.includes(dependencyId)) return { item };

    const previous = new Map([[dependencyId, null]]);
    const remaining = [dependencyId];
    while (remaining.length > 0) {
        const id = remaining.pop();
        if (id === item.id) {
            const path = [id];
            while (previous.get(path.at(-1))) path.push(previous.get(path.at(-1)));
            const cycle = [item.id, ...path.reverse()].map((entryId) => keyFor(byId.get(entryId))).join(" → ");
            return { error: `This dependency would create a circular wait: ${cycle}.` };
        }
        for (const predecessor of byId.get(id)?.dependencyIds ?? []) {
            if (previous.has(predecessor)) continue;
            previous.set(predecessor, id);
            remaining.push(predecessor);
        }
    }
    return {
        item: {
            ...item,
            dependencyIds: [...ids, dependencyId],
            reviewHistory: [...(item.reviewHistory ?? []), { action: "addDependency", actor, at, relatedWorkItem }],
        },
    };
}
