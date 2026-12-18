import { formatLocaleDate } from "../../appearance/locale.js";

export const workTypes = ["EPIC", "USER_STORY", "TASK", "SUBTASK", "BUG"];
export const workPriorities = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
export const workStatuses = ["TO_DO", "IN_PROGRESS", "IN_REVIEW", "DONE"];

export function boardLanes(items) {
    const grouped = Object.create(null);
    for (const item of items) {
        (grouped[item.status] ??= []).push(item);
    }
    return workStatuses.map((status) => ({ status, lane: grouped[status] ?? [] }));
}

export function label(value) {
    if (!value) return "";
    const text = String(value).replaceAll("_", " ").toLowerCase();
    return text[0].toUpperCase() + text.slice(1);
}

export function displayDate(value, locale = "en") {
    return formatLocaleDate(locale, value, { dateStyle: "medium", timeZone: "UTC" }, "Not set");
}

export function getDeliveryAccess(roles = []) {
    return {
        allowed: roles.some((role) => ["PM", "DEVELOPER", "VIEWER", "PO", "QA", "BA", "SCRUM_MASTER"].includes(role)),
        pm: roles.includes("PM"),
        developer: roles.includes("DEVELOPER"),
        ...(roles.includes("PO") && { po: true }),
        ...(roles.includes("QA") && { qa: true }),
        ...(roles.includes("BA") && { ba: true }),
        ...(roles.includes("SCRUM_MASTER") && { scrumMaster: true }),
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

export function getBoardTargets(item, access, userId) {
    const assignedDeveloper = access.developer && item.assigneeId === userId;
    const canAdvance = access.pm || assignedDeveloper;
    if (item.status === "TO_DO") return canAdvance ? ["IN_PROGRESS"] : [];
    if (item.status === "IN_PROGRESS") return canAdvance ? ["TO_DO", "IN_REVIEW"] : [];
    if (item.status === "IN_REVIEW") {
        if (access.pm) return ["IN_PROGRESS", "DONE"];
        return assignedDeveloper ? ["IN_PROGRESS"] : [];
    }
    return [];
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
