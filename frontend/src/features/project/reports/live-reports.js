import { apiFetch } from "../../../lib/api-client.js";
import { alertDay, dateDay, scheduleDates, scheduleLabel } from "./report-data.js";

export function normalizeReportPresentation(report, fallbackFacts = null) {
    const content = report.content ?? {};
    const start = dateDay(report.periodStart);
    const end = dateDay(report.periodEnd);
    const rawKind = (report.type || "WEEKLY").toLowerCase();
    const viewKind = ["daily", "weekly", "sprint"].includes(rawKind) ? rawKind : "weekly";
    const period = Number.isFinite(start) && Number.isFinite(end)
        ? {
            type: viewKind,
            start,
            end,
            date: report.periodStart,
            sprintId: "",
            label: scheduleLabel({ start, end }, true),
        }
        : {
            type: viewKind,
            start: fallbackFacts?.period?.start ?? 0,
            end: fallbackFacts?.period?.end ?? 0,
            date: report.periodStart || "",
            sprintId: "",
            label: `${report.periodStart ?? ""} – ${report.periodEnd ?? ""}`,
        };

    const baseFacts = report.facts ?? content.facts ?? fallbackFacts;
    const facts = {
        period,
        approved: Array.isArray(baseFacts?.approved) ? baseFacts.approved : [],
        sprints: Array.isArray(baseFacts?.sprints) ? baseFacts.sprints : [],
        alerts: Array.isArray(baseFacts?.alerts) ? baseFacts.alerts : null,
        asOf: baseFacts?.asOf ?? report.updatedAt ?? report.createdAt ?? new Date().toISOString(),
        schedule: {
            committedDeadline: baseFacts?.schedule?.committedDeadline ?? null,
            baseline: baseFacts?.schedule?.baseline ?? null,
            baselineVersion: baseFacts?.schedule?.baselineVersion ?? null,
            forecast: baseFacts?.schedule?.forecast ?? null,
            partial: Boolean(baseFacts?.schedule?.partial),
            history: Array.isArray(baseFacts?.schedule?.history) ? baseFacts.schedule.history : [],
        },
    };

    const nestedText = content.text ?? {};
    const text = {
        title: content.title ?? "",
        summary: content.summary ?? nestedText.summary ?? "",
        risks: content.risks ?? nestedText.risks ?? "",
        followUp: content.followUp ?? nestedText.followUp ?? "",
        clientSummary: content.clientSummary ?? nestedText.clientSummary ?? "",
    };

    return {
        ...report,
        period,
        facts,
        text,
        revision: report.version ?? 1,
        savedAt: report.updatedAt ?? report.createdAt ?? new Date().toISOString(),
        clientSummary: text.clientSummary,
    };
}

export async function loadLiveReportSources(scope, timezone, signal) {
    const results = await Promise.allSettled(
        ["/work-items", "/sprints", "/schedule", "/alerts"].map((path) =>
            apiFetch(scope + path, { signal, cache: "no-store", redirect: "error" }),
        ),
    );
    const [rawItems, rawSprints, rawSchedule, rawAlerts] = results.map((entry) =>
        entry.status === "fulfilled" ? entry.value : null,
    );

    const sprintsList = Array.isArray(rawSprints) ? rawSprints : [];
    const itemsList = Array.isArray(rawItems) ? rawItems : [];

    const work = itemsList.map((item) => {
        const doneAt = item.completedAt || (item.status === "DONE" ? item.updatedAt : null);
        return {
            ...item,
            key: item.itemKey || item.key || item.id,
            type: item.type === "BUG" ? "Bug" : item.type === "TASK" ? "Task" : item.type,
            sprint: sprintsList.find(({ id }) => id === item.sprintId)?.name,
            reviewHistory: item.status === "DONE" && doneAt ? [{ action: "approve", at: doneAt }] : [],
        };
    });

    const sprintRows = sprintsList.map((sprint) => ({
        ...sprint,
        start: sprint.startDate || sprint.start,
        end: sprint.endDate || sprint.end,
        status: sprint.status === "CLOSED" ? "COMPLETED" : sprint.status,
        completedAt: sprint.closedAt || sprint.endDate,
        summary: sprint.status === "CLOSED" || sprint.status === "COMPLETED"
            ? {
                points: sprint.completedPoints ?? null,
                committedPoints: sprint.committedPoints ?? null,
                unfinished: [],
            }
            : null,
    }));

    const keys = new Map(work.map(({ id, key }) => [id, key]));
    const alertRows = Array.isArray(rawAlerts)
        ? rawAlerts.flatMap((alert) => {
            const code = String(alert.alertCode || "").toUpperCase();
            const kind = code.includes("BLOCK")
                ? "blocked"
                : (code.includes("OVERDUE") || code.includes("DELAY") || code.includes("LATE"))
                    ? "overdue"
                    : null;
            if (!kind || alert.status === "RESOLVED" || alert.status === "DISMISSED") return [];
            return [{
                id: alert.id,
                key: keys.get(alert.workItemId) || null,
                title: alert.title,
                kind,
                active: true,
            }];
        })
        : null;

    let snapshot = null;
    const asOf = new Date().toISOString();
    if (rawSchedule && typeof rawSchedule === "object" && !Array.isArray(rawSchedule) && rawSchedule.scheduleVersion) {
        const tz = rawSchedule.timeZone || timezone;
        const rawEntries = Array.isArray(rawSchedule.entries) ? rawSchedule.entries : [];
        const entries = rawEntries
            .filter((entry) => entry.startAt && entry.finishAt)
            .map((entry) => ({
                id: entry.workItemId,
                key: entry.itemKey,
                title: entry.title,
                start: alertDay(new Date(entry.startAt), tz),
                end: alertDay(new Date(entry.finishAt), tz),
            }))
            .filter((entry) => Number.isFinite(entry.start) && Number.isFinite(entry.end));

        const maxEnd = entries.length ? Math.max(...entries.map((entry) => entry.end)) : NaN;
        const forecastFinish = Number.isFinite(maxEnd)
            ? scheduleDates({ start: maxEnd, end: maxEnd }).plannedEnd
            : null;
        const versionNumber = rawSchedule.scheduleVersion.number ?? 1;

        snapshot = {
            forecast: forecastFinish ? { finish: forecastFinish } : null,
            scheduleHistory: {
                baselineVersion: versionNumber,
                versions: [{
                    number: versionNumber,
                    savedAt: rawSchedule.scheduleVersion.createdAt || asOf,
                    forecast: forecastFinish ? { plannedFinish: forecastFinish, forecastFinish } : null,
                    entries,
                    workItemChanges: [],
                }],
            },
        };
    }

    return {
        backlog: { items: work, deletedItems: [], sprints: sprintRows },
        snapshot,
        alerts: alertRows,
        asOf,
    };
}
