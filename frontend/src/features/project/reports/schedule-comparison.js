import { scheduleChanges } from "../gantt/gantt-history";

export function forecastShiftLabel(shift) {
    if (shift === null) return "Unavailable";
    if (shift === 0) return "No change";
    const days = Math.abs(shift);
    return `${days} ${days === 1 ? "day" : "days"} ${shift > 0 ? "later" : "earlier"}`;
}
import { dateDay } from "../gantt/gantt-schedule";

export function compareScheduleVersions(versions, before, after) {
    const beforeEntries = before.entries ?? [];
    const afterEntries = after.entries ?? [];
    const dateChanges = scheduleChanges(beforeEntries, afterEntries);
    const range = versions.filter(({ number }) => number > before.number && number <= after.number)
        .sort((first, second) => first.number - second.number);
    const completeAudit = range.length === after.number - before.number
        && range.every(({ workItemChanges }) => Array.isArray(workItemChanges));
    const assignments = new Map();
    for (const version of range) {
        for (const event of version.workItemChanges ?? []) {
            if (event.action !== "ASSIGNMENT" || event.oldAssignee === event.newAssignee) continue;
            const previous = assignments.get(event.id);
            assignments.set(event.id, { ...event, oldAssignee: previous ? previous.oldAssignee : event.oldAssignee,
                count: (previous?.count ?? 0) + 1 });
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
        rows: [...rows.values()].sort((first, second) => (first.item.key ?? first.item.id)
            .localeCompare(second.item.key ?? second.item.id, undefined, { numeric: true })),
        dateChanges: dateChanges.length, reassigned: assignments.size, completeAudit,
        forecastShift: Number.isFinite(shift) ? shift : null,
    };
}
