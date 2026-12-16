import { sprintStatus } from "../backlog/sprint-lifecycle";

const dayMilliseconds = 86_400_000;
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const vietnameseDateFormat = new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "short", timeZone: "UTC" });
const vietnameseFullDateFormat = new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function dateDay(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) return NaN;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time / dayMilliseconds : NaN;
}

export function todayDay(now = new Date()) {
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / dayMilliseconds;
}

export function actualLateDays(item, today) {
    const due = dateDay(item.dueDate);
    if (!Number.isFinite(due)) return 0;
    if (item.status !== "Done") return Math.max(0, today - due);
    const approval = item.reviewHistory?.findLast(({ action }) => action === "approve");
    const completed = todayDay(new Date(approval?.at));
    return completed > due ? completed - due : 0;
}

export function startOfWeek(day) {
    return day - ((new Date(day * dayMilliseconds).getUTCDay() + 6) % 7);
}

export function dayLabel(day, full = false, locale) {
    if (locale === "vi") return (full ? vietnameseFullDateFormat : vietnameseDateFormat).format(day * dayMilliseconds);
    return (full ? fullDateFormat : dateFormat).format(day * dayMilliseconds);
}

export function scheduleRange(item) {
    const start = dateDay(item.plannedStart);
    const end = dateDay(item.plannedEnd);
    return Number.isFinite(start) && end >= start ? { start, end } : null;
}

export function scheduleDates({ start, end }) {
    return {
        plannedStart: new Date(start * dayMilliseconds).toISOString().slice(0, 10),
        plannedEnd: new Date(end * dayMilliseconds).toISOString().slice(0, 10),
    };
}

export function scheduleLabel(range, full = false, locale) {
    if (!range) return "Not scheduled";
    if (range.start === range.end) return dayLabel(range.start, full, locale);
    return `${dayLabel(range.start, full, locale)} – ${dayLabel(range.end, full, locale)}`;
}

export function compactScheduleLabel(range) {
    return range
        ? fullDateFormat.formatRange(range.start * dayMilliseconds, range.end * dayMilliseconds)
        : scheduleLabel(range);
}

function isScheduleEditable(item, sprints) {
    return item.status !== "Done" && !sprints.some((sprint) => sprint.name === item.sprint && sprintStatus(sprint) === "COMPLETED");
}

export function canScheduleItem(item, sprints) {
    return !item.scheduleFrozen && isScheduleEditable(item, sprints);
}

export function canToggleScheduleFreeze(item, sprints) {
    return Boolean(scheduleRange(item)) && isScheduleEditable(item, sprints);
}

export function scheduleWarnings(item, range, { items, sprints }, keyFor) {
    if (!range) return [];
    const warnings = [];
    const due = dateDay(item.dueDate);
    if (range.end > due) warnings.push(`The planned finish is after the task due date (${dayLabel(due, true)}).`);

    const sprint = sprints.find(({ name }) => name === item.sprint);
    if (sprint && (range.start < dateDay(sprint.start?.slice(0, 10)) || range.end > dateDay(sprint.end?.slice(0, 10)))) {
        warnings.push(`These dates fall outside ${sprint.name}.`);
    }

    for (const related of items) {
        if (related.id === item.id) continue;
        const relatedRange = scheduleRange(related);
        if (!relatedRange) continue;
        if (item.dependencyIds?.includes(related.id) && range.start <= relatedRange.end) {
            warnings.push(`This task must start after ${keyFor(related)} · ${related.title} finishes.`);
        }
        if (related.dependencyIds?.includes(item.id) && range.end >= relatedRange.start) {
            warnings.push(`This task must finish before ${keyFor(related)} · ${related.title} starts.`);
        }
    }
    return warnings;
}
