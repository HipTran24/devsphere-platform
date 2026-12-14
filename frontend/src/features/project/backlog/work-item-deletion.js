import { sprintStatus } from "./sprint-lifecycle.js";

export function softDeleteWorkItem(state, itemId, ids, actor) {
    const at = new Date().toISOString();
    const deleted = state.items.filter(({ id }) => ids.has(id)).map((item) => ({
        ...item,
        deletedAt: at,
        deletedBy: actor.actor,
        ...(item.id !== itemId && { deletedWithParentId: itemId }),
        reviewHistory: [...(item.reviewHistory ?? []), { action: "deleteWorkItem", ...actor, at }],
    }));
    return {
        ...state,
        items: state.items.filter(({ id }) => !ids.has(id)),
        deletedItems: [...state.deletedItems, ...deleted],
    };
}

export function restoreWorkItem(state, itemId, actor) {
    const item = state.deletedItems.find(({ id }) => id === itemId);
    if (!item) return { error: "This work item is no longer in the deleted list." };
    if (item.deletedWithParentId || (item.type === "Subtask" && !state.items.some(({ id }) => id === item.parentId))) {
        return { error: "Restore the parent work item first." };
    }

    const batch = state.deletedItems.filter(({ id, deletedWithParentId }) => id === itemId || deletedWithParentId === itemId);
    const liveIds = new Set(state.items.map(({ id }) => id));
    if (batch.some(({ id }) => liveIds.has(id))) return { error: "A work item in this group is already in Backlog." };
    const openSprints = new Set(state.sprints.filter((sprint) => sprintStatus(sprint) !== "COMPLETED").map(({ name }) => name));
    const at = new Date().toISOString();
    const restored = batch.map(({ deletedAt, deletedBy, deletedWithParentId, ...entry }) => ({
        ...entry,
        sprint: openSprints.has(entry.sprint) ? entry.sprint : "",
        reviewHistory: [...(entry.reviewHistory ?? []), { action: "restoreWorkItem", ...actor, at }],
    }));
    const restoredIds = new Set(batch.map(({ id }) => id));
    return {
        state: {
            ...state,
            items: [...state.items, ...restored],
            deletedItems: state.deletedItems.filter(({ id }) => !restoredIds.has(id)),
        },
        item: restored.find(({ id }) => id === itemId),
    };
}
