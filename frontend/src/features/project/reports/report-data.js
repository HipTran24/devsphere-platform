import { usesTaskReview } from "../backlog/task-review";
import { alertDay, workItemAlerts } from "../control-tower/work-item-alerts";
import { dateDay, scheduleDates, scheduleLabel, startOfWeek } from "../gantt/gantt-schedule";

export const reportTypes = [
    { id: "daily", label: "Daily" },
    { id: "weekly", label: "Weekly" },
    { id: "sprint", label: "Sprint" },
];

export function reportPeriod(type, date, sprint) {
    const day = dateDay(date);
    const start = type === "sprint" ? dateDay(sprint?.start?.slice(0, 10)) : type === "weekly" ? startOfWeek(day) : day;
    const end = type === "sprint" ? dateDay(sprint?.end?.slice(0, 10)) : type === "weekly" ? start + 6 : day;
    if (!Number.isFinite(start) || !(end >= start)) return null;
    const label = scheduleLabel({ start, end }, true);
    return { type, start, end, date, sprintId: sprint?.id ?? sprint?.name ?? "", sprintName: sprint?.name ?? "",
        label: sprint ? `${sprint.name} · ${label}` : label };
}

function eventInPeriod(at, period, timezone) {
    if (!period || !at || !Number.isFinite(Date.parse(at))) return false;
    const day = alertDay(new Date(at), timezone);
    return day >= period.start && day <= period.end;
}

export function approvedWork({ items, deletedItems }, period, timezone, keyFor) {
    const history = new Map([...deletedItems, ...items].map((item) => [item.id, item]));
    return [...history.values()].filter((item) => usesTaskReview(item) && item.type !== "Subtask"
        && (!period?.sprintName || item.sprint === period.sprintName))
        .flatMap((item) => {
            const approval = item.reviewHistory?.findLast(({ action, at }) =>
                action === "approve" && eventInPeriod(at, period, timezone));
            return approval ? [{ id: item.id, key: keyFor(item), title: item.title, type: item.type, at: approval.at }] : [];
        }).sort((first, second) => Date.parse(second.at) - Date.parse(first.at));
}

export function approvalBreakdown(approved) {
    const bugs = approved.filter(({ type }) => type === "Bug").length;
    const tasks = approved.filter(({ type }) => type === "Task").length;
    return { tasks, bugs, unclassified: approved.length - tasks - bugs };
}

export function completedSprints(sprints, period, timezone) {
    return sprints.filter((sprint) => sprint.status === "COMPLETED" && sprint.summary
        && (period?.type === "sprint" ? (sprint.id ?? sprint.name) === period.sprintId
            : eventInPeriod(sprint.completedAt, period, timezone)))
        .map(({ id, name, summary }) => ({ id: id ?? name, name, points: summary.points ?? null,
            committed: summary.committedPoints ?? null,
            carried: summary.unfinished?.length ?? null }));
}

export function reportSchedule(history, forecast, committedDeadline) {
    const versions = history?.versions ?? [];
    const baseline = versions.find(({ number }) => number === history?.baselineVersion);
    const finishes = (baseline?.entries ?? []).map(({ end }) => end).filter(Number.isFinite);
    const baselineDate = baseline?.forecast?.plannedFinish
        ?? (finishes.length ? scheduleDates({ start: Math.max(...finishes), end: Math.max(...finishes) }).plannedEnd : null);
    return {
        committedDeadline, forecast: forecast?.finish ?? null, partial: Boolean(forecast?.partial),
        baseline: baselineDate, baselineVersion: baseline?.number ?? null,
        history: versions.map(({ number, savedAt, forecast: point }) => ({
            number, savedAt, date: point?.forecastFinish ?? null, partial: Boolean(point?.partial),
        })),
    };
}

export function reportAlerts(backlog, serverAlerts, connected, now, timezone, keyFor) {
    if (connected) return serverAlerts?.filter(({ active, kind }) => active && ["overdue", "blocked"].includes(kind))
        .map(({ id, key, title, kind }) => ({ id, key, title, kind })) ?? null;
    const alerts = workItemAlerts(backlog, alertDay(now, timezone), keyFor);
    return backlog.items.flatMap((item) => ["overdue", "blocked"].filter((kind) => alerts.get(item.id)?.[kind])
        .map((kind) => ({ id: `${item.id}:${kind}`, key: keyFor(item), title: item.title, kind })));
}

export function readReportDrafts(prefix) {
    try {
        return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).flatMap((key) => {
            try {
                const draft = JSON.parse(localStorage.getItem(key));
                return draft?.id && draft.period && draft.facts && draft.text ? [draft] : [];
            } catch {
                return [];
            }
        }).sort((first, second) => Date.parse(second.savedAt) - Date.parse(first.savedAt));
    } catch {
        return [];
    }
}
