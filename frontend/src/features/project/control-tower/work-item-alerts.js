import { dependencyWaitReason, readWorkItemDependencies } from "../backlog/work-item-dependencies";
import { usesTaskReview } from "../backlog/task-review";
import { actualLateDays, todayDay } from "../gantt/gantt-schedule";

export function alertDay(now, timezone) {
    if (!timezone) return todayDay(now);
    try {
        const parts = new Intl.DateTimeFormat("en", {
            timeZone: timezone, year: "numeric", month: "numeric", day: "numeric",
        }).formatToParts(now);
        const value = (type) => Number(parts.find((part) => part.type === type)?.value);
        return todayDay(new Date(value("year"), value("month") - 1, value("day")));
    } catch {
        return todayDay(now);
    }
}

export function workItemAlerts({ items, deletedItems }, today, keyFor) {
    const alerts = new Map();
    for (const item of items) {
        if (!usesTaskReview(item) || item.status === "Done") continue;

        const overdue = actualLateDays(item, today);
        const reasons = [
            item.blockedReason?.trim(),
            dependencyWaitReason(readWorkItemDependencies(item, items, deletedItems), keyFor),
        ].filter(Boolean);
        if (overdue || reasons.length) alerts.set(item.id, { overdue, blocked: reasons.length > 0, reasons });
    }
    return alerts;
}
