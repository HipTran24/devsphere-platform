import { usesTaskReview } from "../backlog/task-review";
import { scheduleRange } from "./gantt-schedule";

export function scheduleEntries(items, keyFor) {
    return items.flatMap((item) => {
        const range = usesTaskReview(item) && scheduleRange(item);
        return range ? [{ id: item.id, key: keyFor(item), title: item.title, ...range }] : [];
    });
}

export function initialScheduleHistory(items, keyFor, savedAt) {
    return {
        baselineVersion: null,
        versions: [{ number: 1, savedAt, entries: scheduleEntries(items, keyFor) }],
    };
}

export function appendScheduleVersion(history, items, keyFor, savedAt, actor) {
    const number = history.versions.at(-1).number + 1;
    return { ...history, versions: [...history.versions, { number, savedAt, actor, entries: scheduleEntries(items, keyFor) }] };
}

export function scheduleChanges(previous, current) {
    const before = new Map(previous.map((entry) => [entry.id, entry]));
    const after = new Map(current.map((entry) => [entry.id, entry]));
    return [...new Set([...before.keys(), ...after.keys()])].flatMap((id) => {
        const oldEntry = before.get(id);
        const newEntry = after.get(id);
        if (oldEntry && newEntry && oldEntry.start === newEntry.start && oldEntry.end === newEntry.end) return [];
        return [{ item: newEntry ?? oldEntry, before: oldEntry, after: newEntry }];
    });
}
