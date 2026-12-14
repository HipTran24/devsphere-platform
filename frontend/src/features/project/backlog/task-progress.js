import { usesTaskReview } from "./task-review.js";

export const progressFields = [
    { key: "timeSpentHours", label: "Time spent", unit: "h" },
    { key: "remainingHours", label: "Remaining hours", unit: "h" },
    { key: "reportedProgressPct", label: "Reported progress", unit: "%", max: 100 },
];

export function canUpdateTaskProgress(item, permissions) {
    return usesTaskReview(item) && item.status !== "Done" && permissions.isAssignedDeveloper;
}

export function applyTaskProgress(item, permissions, values, actor) {
    if (!canUpdateTaskProgress(item, permissions)) {
        return { error: "This task is no longer available for progress updates." };
    }

    const progress = { ...item.progress };
    const changes = [];
    for (const { key, label, max } of progressFields) {
        if (!Object.hasOwn(values, key)) continue;
        const raw = values[key].trim();
        const value = raw === "" ? null : Number(raw);
        if (value !== null && (!Number.isFinite(value) || value < 0 || (max !== undefined && value > max)
            || Number(value.toFixed(2)) !== value)) {
            return { error: `${label} must be a valid number with up to two decimal places.` };
        }

        const previous = progress[key] ?? null;
        if (previous === value) continue;
        progress[key] = value;
        changes.push({ key, previous, value });
    }
    if (!changes.length) return { item };

    return {
        item: {
            ...item,
            progress,
            progressHistory: [...(item.progressHistory ?? []), { actor, at: new Date().toISOString(), changes }],
        },
    };
}
