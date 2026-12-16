export const workTypes = ["EPIC", "USER_STORY", "TASK", "SUBTASK", "BUG"];
export const workPriorities = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
export const workStatuses = ["TO_DO", "IN_PROGRESS", "IN_REVIEW", "DONE"];

export function label(value) {
    if (!value) return "";
    const text = String(value).replaceAll("_", " ").toLowerCase();
    return text[0].toUpperCase() + text.slice(1);
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
export function displayDate(value) {
    const date = new Date(value);
    return value && Number.isFinite(date.valueOf()) ? dateFormat.format(date) : "Not set";
}

export function getDeliveryAccess(roles = []) {
    return {
        allowed: roles.some((role) => ["PM", "DEVELOPER", "VIEWER"].includes(role)),
        pm: roles.includes("PM"),
        developer: roles.includes("DEVELOPER"),
    };
}

export function getWorkActions(item, access, userId) {
    const assignedDeveloper = access.developer && item.assigneeId === userId;
    const canAdvance = access.pm || assignedDeveloper;
    const active = item.status !== "DONE";
    return {
        nextStatus: canAdvance ? { TO_DO: "IN_PROGRESS", IN_PROGRESS: "IN_REVIEW" }[item.status] : undefined,
        canReview: access.pm && item.status === "IN_REVIEW",
        canEdit: active && canAdvance,
        canBlock: active && canAdvance,
        canAssign: active && access.pm,
    };
}

export function workHierarchy(items) {
    const ids = new Set(items.map(({ id }) => id));
    const children = new Map();
    for (const item of items) {
        const parent = ids.has(item.parentId) ? item.parentId : null;
        const siblings = children.get(parent) ?? [];
        siblings.push(item);
        children.set(parent, siblings);
    }
    const visited = new Set();
    const rows = [];
    function visit(item, depth) {
        if (visited.has(item.id)) return;
        visited.add(item.id);
        rows.push({ item, depth });
        for (const child of children.get(item.id) ?? []) visit(child, depth + 1);
    }
    for (const item of children.get(null) ?? []) visit(item, 0);
    for (const item of items) visit(item, 0);
    return rows;
}
