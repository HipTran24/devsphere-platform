import { formatLocaleDate } from "../../appearance/locale.js";

const DAY_MS = 86_400_000;

export const reportTypes = [
    { id: "daily", code: "DAILY", label: "Daily" },
    { id: "weekly", code: "WEEKLY", label: "Weekly" },
    { id: "sprint", code: "SPRINT", label: "Sprint" },
];

export const composerReportTypes = [
    "DAILY",
    "WEEKLY",
    "SPRINT",
    "RISK",
    "CODE_QUALITY",
    "CLIENT_ROADMAP",
];

export function dateDay(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) return NaN;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time / DAY_MS : NaN;
}

export function todayDay(now = new Date()) {
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS;
}

export function alertDay(now, timezone) {
    if (!timezone) return todayDay(now);
    try {
        const parts = new Intl.DateTimeFormat("en", {
            timeZone: timezone,
            year: "numeric",
            month: "numeric",
            day: "numeric",
        }).formatToParts(now);
        const value = (type) => Number(parts.find((part) => part.type === type)?.value);
        return todayDay(new Date(value("year"), value("month") - 1, value("day")));
    } catch {
        return todayDay(now);
    }
}

export function startOfWeek(day) {
    return day - ((new Date(day * DAY_MS).getUTCDay() + 6) % 7);
}

export function dayLabel(day, full = false, locale = "en") {
    if (!Number.isFinite(day)) return "";
    return formatLocaleDate(
        locale,
        day * DAY_MS,
        full
            ? { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }
            : { day: "numeric", month: "short", timeZone: "UTC" },
        "",
    );
}

export function scheduleDates({ start, end }) {
    return {
        plannedStart: new Date(start * DAY_MS).toISOString().slice(0, 10),
        plannedEnd: new Date(end * DAY_MS).toISOString().slice(0, 10),
    };
}

export function scheduleLabel(range, full = false, locale = "en") {
    if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) return "Not scheduled";
    if (range.start === range.end) return dayLabel(range.start, full, locale);
    return `${dayLabel(range.start, full, locale)} – ${dayLabel(range.end, full, locale)}`;
}

export function compactScheduleLabel(range, locale = "en") {
    if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) return "—";
    if (range.start === range.end) return dayLabel(range.start, false, locale);
    return `${dayLabel(range.start, false, locale)} – ${dayLabel(range.end, false, locale)}`;
}

export function forecastShiftLabel(shift) {
    if (shift === null || !Number.isFinite(shift)) return "Unavailable";
    if (shift === 0) return "No change";
    const days = Math.abs(shift);
    return `${days} ${days === 1 ? "day" : "days"} ${shift > 0 ? "later" : "earlier"}`;
}

export function reportPeriod(type, date, sprint, locale = "en") {
    const day = dateDay(date);
    const start = type === "sprint"
        ? dateDay(sprint?.start?.slice(0, 10) ?? sprint?.startDate?.slice(0, 10))
        : type === "weekly"
            ? startOfWeek(day)
            : day;
    const end = type === "sprint"
        ? dateDay(sprint?.end?.slice(0, 10) ?? sprint?.endDate?.slice(0, 10))
        : type === "weekly"
            ? start + 6
            : day;
    if (!Number.isFinite(start) || !(end >= start)) return null;
    const label = scheduleLabel({ start, end }, true, locale);
    return {
        type,
        start,
        end,
        date,
        sprintId: sprint?.id ?? sprint?.name ?? "",
        sprintName: sprint?.name ?? "",
        label: sprint ? `${sprint.name} · ${label}` : label,
    };
}

function eventInPeriod(at, period, timezone) {
    if (!period || !at || !Number.isFinite(Date.parse(at))) return false;
    const day = alertDay(new Date(at), timezone);
    return day >= period.start && day <= period.end;
}

export function approvedWork({ items = [], deletedItems = [] }, period, timezone, keyFor) {
    const history = new Map([...deletedItems, ...items].map((item) => [item.id, item]));
    const rows = [];
    for (const item of history.values()) {
        const normalizedType = item.type === "TASK" || item.type === "Task"
            ? "Task"
            : item.type === "BUG" || item.type === "Bug"
                ? "Bug"
                : item.type;
        if (normalizedType === "Subtask" || normalizedType === "SUBTASK" || normalizedType === "EPIC") continue;
        if (period?.sprintName && item.sprint && item.sprint !== period.sprintName) continue;

        const reviews = Array.isArray(item.reviewHistory) ? item.reviewHistory : [];
        let approval = null;
        for (let idx = reviews.length - 1; idx >= 0; idx -= 1) {
            const candidate = reviews[idx];
            if (candidate.action === "approve" && eventInPeriod(candidate.at, period, timezone)) {
                approval = candidate;
                break;
            }
        }
        if (approval) {
            rows.push({
                id: item.id,
                key: keyFor ? keyFor(item) : (item.key || item.itemKey || item.id),
                title: item.title,
                type: normalizedType === "Task" || normalizedType === "Bug" ? normalizedType : undefined,
                at: approval.at,
            });
        }
    }
    return rows.sort((first, second) => Date.parse(second.at) - Date.parse(first.at));
}

export function approvalBreakdown(approved = []) {
    const bugs = approved.filter(({ type }) => type === "Bug").length;
    const tasks = approved.filter(({ type }) => type === "Task").length;
    return { tasks, bugs, unclassified: approved.length - tasks - bugs };
}

export function completedSprints(sprints = [], period, timezone) {
    return sprints
        .filter((sprint) => (sprint.status === "COMPLETED" || sprint.status === "CLOSED") && sprint.summary
            && (period?.type === "sprint"
                ? String(sprint.id ?? sprint.name) === String(period.sprintId)
                : eventInPeriod(sprint.completedAt || sprint.closedAt || sprint.end || sprint.endDate, period, timezone)))
        .map(({ id, name, summary }) => ({
            id: id ?? name,
            name,
            points: summary.points ?? null,
            committed: summary.committedPoints ?? null,
            carried: Array.isArray(summary.unfinished) ? summary.unfinished.length : null,
        }));
}

export function reportSchedule(history, forecast, committedDeadline) {
    const versions = history?.versions ?? [];
    const baseline = versions.find(({ number }) => number === history?.baselineVersion) ?? versions[0];
    const finishes = (baseline?.entries ?? []).map(({ end }) => end).filter(Number.isFinite);
    const baselineDate = baseline?.forecast?.plannedFinish
        ?? (finishes.length ? scheduleDates({ start: Math.max(...finishes), end: Math.max(...finishes) }).plannedEnd : null);
    return {
        committedDeadline: committedDeadline ?? null,
        forecast: forecast?.finish ?? null,
        partial: Boolean(forecast?.partial),
        baseline: baselineDate,
        baselineVersion: baseline?.number ?? null,
        history: versions.map(({ number, savedAt, forecast: point }) => ({
            number,
            savedAt,
            date: point?.forecastFinish ?? null,
            partial: Boolean(point?.partial),
        })),
    };
}

export function compareScheduleVersions(versions, before, after) {
    const beforeEntries = before.entries ?? [];
    const afterEntries = after.entries ?? [];
    const beforeMap = new Map(beforeEntries.map((entry) => [entry.id, entry]));
    const afterMap = new Map(afterEntries.map((entry) => [entry.id, entry]));
    const allIds = new Set([...beforeMap.keys(), ...afterMap.keys()]);

    const dateChanges = [];
    for (const id of allIds) {
        const prev = beforeMap.get(id);
        const next = afterMap.get(id);
        if (!prev || !next || prev.start !== next.start || prev.end !== next.end) {
            dateChanges.push({ item: next ?? prev, before: prev, after: next });
        }
    }

    const range = versions
        .filter(({ number }) => number > before.number && number <= after.number)
        .sort((first, second) => first.number - second.number);
    const completeAudit = range.length === after.number - before.number
        && range.every(({ workItemChanges }) => Array.isArray(workItemChanges));

    const assignments = new Map();
    for (const version of range) {
        for (const event of version.workItemChanges ?? []) {
            if (event.action !== "ASSIGNMENT" || event.oldAssignee === event.newAssignee) continue;
            const previous = assignments.get(event.id);
            assignments.set(event.id, {
                ...event,
                oldAssignee: previous ? previous.oldAssignee : event.oldAssignee,
                count: (previous?.count ?? 0) + 1,
            });
        }
    }

    const rows = new Map(dateChanges.map((change) => [change.item.id, { ...change, datesChanged: true }]));
    for (const entry of beforeEntries) rows.set(entry.id, rows.get(entry.id) ?? { item: entry, before: entry });
    for (const entry of afterEntries) {
        const row = rows.get(entry.id);
        if (!row) rows.set(entry.id, { item: entry, after: entry });
        else if (!row.datesChanged) rows.set(entry.id, { ...row, item: entry, after: entry });
    }
    for (const [id, assignment] of assignments) {
        const row = rows.get(id) ?? { item: { id, key: assignment.taskKey } };
        rows.set(id, { ...row, assignment });
    }

    const shift = dateDay(after.forecast?.forecastFinish) - dateDay(before.forecast?.forecastFinish);
    return {
        rows: [...rows.values()].sort((first, second) => String(first.item.key ?? first.item.id)
            .localeCompare(String(second.item.key ?? second.item.id), undefined, { numeric: true })),
        dateChanges: dateChanges.length,
        reassigned: assignments.size,
        completeAudit,
        forecastShift: Number.isFinite(shift) ? shift : null,
    };
}

export const reportsSampleDate = "2026-12-16";

export function createReportsSample(projectKey = "DEMO") {
    const timezone = "Asia/Ho_Chi_Minh";
    const activeSprint = "Sprint 4 · Release readiness";
    const completedSprint = "Sprint 3 · Core delivery";
    const stamp = (day) => `2026-12-${String(day).padStart(2, "0")}T08:00:00Z`;
    const calendarDay = (day) => Date.parse(stamp(day).slice(0, 10)) / DAY_MS;

    const approvalGroups = [
        [14, ["Connect staging service", "Review release scope"], []],
        [15, ["Build invitation card", "Add activity log"], ["Fix resend action"]],
        [16, ["Prepare access checks", "Document onboarding"], ["Fix invitation expiry"]],
        [17, ["Publish release notes", "Review portal copy", "Verify migration"], ["Fix stale report state"]],
        [18, ["Complete test checklist"], []],
        [19, ["Run smoke tests"], []],
        [20, ["Prepare sign-off pack"], ["Fix empty Forecast label"]],
    ];

    const items = approvalGroups
        .flatMap(([day, tasks, bugs]) => [
            ...tasks.map((title) => ({ title, type: "Task" })),
            ...bugs.map((title) => ({ title, type: "Bug" })),
        ].map((item) => ({ ...item, day })))
        .map((item, index) => ({
            ...item,
            id: `accepted-${index + 1}`,
            key: `${projectKey}-${index + 1}`,
            sequence: index + 1,
            status: "Done",
            sprint: item.day < 16 ? completedSprint : activeSprint,
            reviewHistory: [{ action: "approve", at: stamp(item.day), actor: "Demo PM" }],
        }));

    const alerts = [
        { id: "alert-1", key: `${projectKey}-17`, title: "Run production rehearsal", kind: "blocked", active: true },
        { id: "alert-2", key: `${projectKey}-18`, title: "Share handoff package", kind: "overdue", active: true },
    ];

    const closedSprint = {
        id: "sprint-3",
        name: completedSprint,
        status: "COMPLETED",
        start: "2026-12-07",
        end: reportsSampleDate,
        completedAt: `${reportsSampleDate}T01:30:00Z`,
        summary: {
            done: items.slice(0, 5).map(({ id }) => ({ id })),
            unfinished: [{ id: "rehearsal" }],
            points: 18,
            committedPoints: 21,
        },
    };
    const sprints = [
        closedSprint,
        { id: "sprint-4", name: activeSprint, status: "ACTIVE", start: "2026-12-16", end: "2026-12-22" },
    ];

    const scheduled = items.filter(({ id }) => ["accepted-3", "accepted-8"].includes(id));
    const versions = [21, 22, 22, null, 24, 25].map((finish, index) => {
        const number = index + 1;
        const offset = [0, 1, 1, 2, 3, 4][index];
        return {
            number,
            savedAt: stamp(11 + index),
            forecast: finish ? { plannedFinish: "2026-12-21", forecastFinish: `2026-12-${finish}`, partial: number === 5 } : null,
            entries: scheduled.map((item, row) => ({
                id: item.id,
                key: item.key,
                title: item.title,
                start: calendarDay(13 + row + offset),
                end: calendarDay(17 + row + offset),
            })),
            workItemChanges: number === 3
                ? [{ id: "accepted-3", taskKey: `${projectKey}-3`, action: "ASSIGNMENT", oldAssignee: "Linh", newAssignee: "Minh" }]
                : [],
        };
    });

    const committedDeadline = "2026-12-24";
    const approved = items.map(({ id, key, title, type, reviewHistory }) => ({
        id,
        key,
        title,
        type,
        at: reviewHistory[0].at,
    }));

    const schedule = {
        committedDeadline,
        baseline: "2026-12-21",
        baselineVersion: 1,
        forecast: "2026-12-25",
        partial: false,
        history: versions.map(({ number, savedAt, forecast }) => ({
            number,
            savedAt,
            date: forecast?.forecastFinish ?? null,
            partial: Boolean(forecast?.partial),
        })),
    };

    const reports = [
        {
            id: "demo-report-weekly",
            type: "WEEKLY",
            status: "PUBLISHED",
            visibleToClient: true,
            periodStart: "2026-12-14",
            periodEnd: "2026-12-20",
            version: 2,
            createdAt: stamp(16),
            updatedAt: stamp(16),
            publishedAt: stamp(16),
            content: {
                schemaVersion: 1,
                summary: "PM accepted 16 work items this week, including 4 bug fixes. The latest saved Forecast is 25 December.",
                risks: "Production rehearsal is blocked by staging access.",
                followUp: "Confirm staging access and review v2–v6 date changes before release sign-off.",
                clientSummary: "Core sprint deliverables verified and staging rehearsal scheduled.",
            },
            facts: {
                period: { type: "weekly", start: calendarDay(14), end: calendarDay(20), date: "2026-12-16", label: "14 Dec 2026 – 20 Dec 2026" },
                approved,
                sprints: [{ id: closedSprint.id, name: closedSprint.name, points: 18, committed: 21, carried: 1 }],
                alerts,
                asOf: stamp(16),
                schedule,
            },
        },
        {
            id: "demo-report-draft",
            type: "DAILY",
            status: "DRAFT",
            visibleToClient: false,
            periodStart: "2026-12-16",
            periodEnd: "2026-12-16",
            version: 1,
            createdAt: stamp(16),
            updatedAt: stamp(16),
            content: {
                schemaVersion: 1,
                summary: "Accepted two tasks and one bug fix today.",
                risks: "Staging access is still pending.",
                followUp: "Confirm the next rehearsal window.",
            },
            facts: {
                period: { type: "daily", start: calendarDay(16), end: calendarDay(16), date: "2026-12-16", label: "16 Dec 2026" },
                approved: approved.slice(5, 8),
                sprints: [],
                alerts,
                asOf: stamp(16),
                schedule,
            },
        },
    ];

    return {
        timezone,
        committedDeadline,
        items,
        sprints,
        alerts,
        scheduleHistory: { baselineVersion: 1, versions },
        forecast: { finish: "2026-12-25" },
        reports,
    };
}
