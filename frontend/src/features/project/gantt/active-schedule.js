const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const STATUS_NAMES = Object.freeze({
    TO_DO: "To do",
    IN_PROGRESS: "In progress",
    IN_REVIEW: "In review",
    DONE: "Done",
});

export function scheduleStatus(status) {
    return Object.hasOwn(STATUS_NAMES, status) ? STATUS_NAMES[status] : "Unknown";
}

export function scheduleRole(roles) {
    if (!Array.isArray(roles)) return null;
    if (roles.includes("PM")) return "PM";
    if (roles.includes("DEVELOPER")) return "DEVELOPER";
    return null;
}

export function filterScheduleEntries(entries, filter, search) {
    const term = search.trim().toLowerCase();
    return entries.filter((entry) => (
        (!filter || (filter === "FROZEN" ? entry.frozen : entry.status === filter))
        && (!term || entry.title.toLowerCase().includes(term) || entry.itemKey.toLowerCase().includes(term))
    ));
}

function entryRange(entry) {
    const start = Date.parse(entry.startAt);
    const finish = Date.parse(entry.finishAt);
    return Number.isFinite(start) && Number.isFinite(finish) && finish >= start ? { start, finish } : null;
}

export function activeScheduleAxis(entries) {
    let first = Infinity;
    let last = -Infinity;
    for (const entry of entries) {
        const range = entryRange(entry);
        if (range) {
            first = Math.min(first, range.start);
            last = Math.max(last, range.finish);
        }
    }
    if (!Number.isFinite(first)) return null;

    // Leave visible space around very short entries and exactly simultaneous points.
    const padding = Math.max((last - first) / 20, HOUR);
    const start = first - padding;
    const width = last - first + padding * 2;
    const ticks = Array.from({ length: 5 }, (_, index) => start + width * index / 4);
    return { start, width, ticks, showTime: width < DAY * 2, showYear: width >= DAY * 365 };
}

export function scheduleBar(entry, axis) {
    const range = entryRange(entry);
    if (!range || !axis) return null;
    return {
        left: (range.start - axis.start) * 100 / axis.width,
        width: (range.finish - range.start) * 100 / axis.width,
        point: range.start === range.finish,
    };
}

export function scheduleDate(value, formatter) {
    const parsed = typeof value === "number" ? value : Date.parse(value);
    return Number.isFinite(parsed) ? formatter.format(parsed) : "Unavailable";
}

export function browserScheduleTimeZone(timeZone) {
    if (!timeZone) return "UTC";
    try {
        new Intl.DateTimeFormat(undefined, { timeZone });
        return timeZone;
    } catch {
        return "UTC";
    }
}
