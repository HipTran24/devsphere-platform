import { apiFetch } from "../../../lib/api-client";
import { alertDay } from "../control-tower/work-item-alerts";
import { dateDay, scheduleDates, scheduleLabel } from "../gantt/gantt-schedule";

export async function requestLiveReports(scope, { method = "GET", id, action, body, signal } = {}) {
    const path = scope + "/reports";
    const read = (url, options = {}) => apiFetch(url, { cache: "no-store", redirect: "error", signal, ...options });
    try {
        if (action) {
            const reportPath = path + "/" + encodeURIComponent(id);
            await read(reportPath + "/" + action, { method: "POST",
                body: action === "publish"
                    ? { visibleToClient: body.visibleToClient, clientSummary: body.clientSummary,
                        forecast: body.forecast, expectedVersion: body.expectedRevision }
                    : { expectedVersion: body.expectedRevision },
            });
            return { data: await read(reportPath) };
        }
        if (method === "PUT") {
            const update = Boolean(body.existing);
            const { period, text } = body.content;
            const dates = scheduleDates({ start: period.start, end: period.end });
            const draft = {
                type: body.reportType ?? period.type.toUpperCase(), periodStart: dates.plannedStart, periodEnd: dates.plannedEnd,
                milestoneId: update ? body.milestoneId : null, aiJobId: update ? body.aiJobId : null,
                content: { schemaVersion: 1, ...body.previousContent, ...body.content, summary: text.summary },
            };
            return { data: await read(update ? path + "/" + encodeURIComponent(body.id) : path, update
                ? { method: "PATCH", body: { expectedVersion: body.expectedRevision, draft } }
                : { method: "POST", body: draft }) };
        }
        return { data: await read(path) };
    } catch (error) {
        let latest;
        if (id && error.status === 409) latest = await read(path + "/" + encodeURIComponent(id)).catch(() => undefined);
        return { error: error.message, status: error.status, latest };
    }
}

export function liveReportPresentation(report) {
    const { clientPublication } = report;
    const content = report.content ?? {};
    const start = dateDay(report.periodStart);
    const end = dateDay(report.periodEnd);
    const kind = report.type?.toLowerCase();
    const type = ["daily", "weekly", "sprint"].includes(kind) ? kind : "weekly";
    const period = Number.isFinite(content.period?.start) && Number.isFinite(content.period?.end)
        ? content.period
        : { type, start, end, date: report.periodStart, sprintId: "", label: scheduleLabel({ start, end }, true) };
    const savedFacts = content.facts;
    const facts = {
        approved: Array.isArray(savedFacts?.approved) ? savedFacts.approved : [],
        sprints: Array.isArray(savedFacts?.sprints) ? savedFacts.sprints : [],
        alerts: Array.isArray(savedFacts?.alerts) ? savedFacts.alerts : null,
        asOf: savedFacts?.asOf ?? report.updatedAt ?? report.createdAt,
        schedule: { baselineVersion: null, forecast: null, ...savedFacts?.schedule,
            history: Array.isArray(savedFacts?.schedule?.history) ? savedFacts.schedule.history : [] },
    };
    return { ...report, period, facts: { ...facts, period },
        text: { summary: content.summary ?? "", risks: "", followUp: "", ...content.text },
        revision: report.version, savedAt: report.updatedAt ?? report.createdAt,
        clientSummary: clientPublication?.summary, clientForecast: clientPublication?.forecast,
    };
}

export async function loadLiveReportSources(scope, timezone, signal) {
    const result = await Promise.allSettled(["/work-items", "/sprints", "/schedule/versions", "/alerts"]
        .map((path) => apiFetch(scope + path, { signal, cache: "no-store", redirect: "error" })));
    const [items, sprints, schedule, alerts] = result.map((item) => item.status === "fulfilled" ? item.value : null);
    const work = (items ?? []).map((item) => ({
        ...item, key: item.itemKey, type: { TASK: "Task", BUG: "Bug" }[item.type],
        sprint: sprints?.find(({ id }) => id === item.sprintId)?.name,
        reviewHistory: item.status === "DONE" && item.acceptedBy && item.completedAt
            ? [{ action: "approve", at: item.completedAt }] : [],
    }));
    const sprintRows = (sprints ?? []).map((sprint) => ({
        ...sprint, start: sprint.startDate, end: sprint.endDate,
        status: sprint.status === "CLOSED" ? "COMPLETED" : sprint.status, completedAt: sprint.closedAt,
        summary: sprint.status === "CLOSED" ? { points: sprint.completedPoints, committedPoints: sprint.committedPoints } : null,
    }));
    const keys = new Map(work.map(({ id, key }) => [id, key]));
    const alertRows = alerts?.flatMap((alert) => {
        const kind = { TASK_BLOCKED: "blocked", SCHEDULE_OVERDUE: "overdue" }[alert.alertCode];
        return kind ? [{ id: alert.id, key: keys.get(alert.workItemId), title: alert.title, kind, active: alert.status !== "RESOLVED" }] : [];
    }) ?? null;
    const versions = schedule?.versions.map(({ number, savedAt, plannedFinish, forecastFinish, entries }) => ({
        number, savedAt, forecast: { plannedFinish, forecastFinish },
        entries: entries.map(({ workItemId, itemKey, title, startAt, finishAt }) => ({
            id: workItemId, key: itemKey, title,
            start: alertDay(new Date(startAt), schedule.timeZone || timezone),
            end: alertDay(new Date(finishAt), schedule.timeZone || timezone),
        })),
    }));
    const activeForecast = versions?.find(({ number }) => number === schedule.baselineVersion)?.forecast.forecastFinish;
    const snapshot = schedule ? {
        forecast: activeForecast ? { finish: activeForecast } : null,
        scheduleHistory: { baselineVersion: schedule.baselineVersion, versions },
    } : null;
    const labels = ["work items", "sprints", "schedule", "Control Tower alerts"];
    return { backlog: { items: work, deletedItems: [], sprints: sprintRows }, snapshot, alerts: alertRows,
        asOf: new Date().toISOString(), problems: result.flatMap((entry, index) =>
            entry.status === "rejected" ? [`Could not load ${labels[index]}.`] : []) };
}
