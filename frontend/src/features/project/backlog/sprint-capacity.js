export const capacityEstimateModes = ["task", "subtasks"];

export function capacityHours(value) {
    if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null;
    const hours = Number(value);
    return Number.isFinite(hours) && hours >= 0 && Number(hours.toFixed(2)) === hours ? hours : null;
}

export function sprintCarryoverIds(sprints) {
    return new Set(sprints.flatMap(({ summary }) => summary?.unfinished?.map(({ id }) => id) ?? []));
}

export function capacityDeveloperName(person) {
    return person.showEmail ? `${person.displayName} (${person.email})` : person.displayName;
}

function groupByMap(items, getKey) {
    const map = new Map();
    for (const entry of items) {
        const key = getKey(entry);
        const list = map.get(key);
        if (list) list.push(entry);
        else map.set(key, [entry]);
    }
    return map;
}

export function sprintCapacity(sprint, work, assignees, carryoverIds) {
    const open = work.filter(({ status }) => status !== "Done").map((item) => {
        const estimate = capacityHours(item.estimate);
        const usesRemaining = item.status === "In progress" || item.status === "In review" || carryoverIds.has(item.id);
        const hours = (usesRemaining ? capacityHours(item.progress?.remainingHours) : null) ?? estimate;
        return { item, hours };
    });
    const childrenByParent = groupByMap(open.filter(({ item }) => item.type === "Subtask" && item.parentId), ({ item }) => item.parentId);
    const excluded = new Set();
    const overlaps = [];

    for (const { item, hours } of open) {
        const children = childrenByParent.get(item.id);
        if (!children?.some((child) => child.hours !== null)) continue;
        if (hours === null) {
            excluded.add(item.id);
            continue;
        }
        const mode = sprint.capacityEstimateModes?.[item.id];
        overlaps.push({ item, hours, children, mode });
        // An unresolved overlap contributes neither estimate until the PM chooses a level.
        if (mode !== "task") excluded.add(item.id);
        if (mode !== "subtasks") for (const child of children) excluded.add(child.item.id);
    }

    const developers = assignees.choices.map((person) => ({
        person, available: capacityHours(sprint.capacityHours?.[person.id]), assigned: 0, work: [], hasEstimateOverlap: false,
    }));
    const byId = new Map(developers.map((developer) => [developer.person.id, developer]));
    for (const { item, children, mode } of overlaps) {
        if (capacityEstimateModes.includes(mode)) continue;
        for (const workItem of [item, ...children.map((child) => child.item)]) {
            const developer = byId.get(assignees.idFor(workItem));
            if (developer) developer.hasEstimateOverlap = true;
        }
    }
    const unassigned = [];
    const missingEstimate = [];
    for (const entry of open) {
        if (excluded.has(entry.item.id)) continue;
        const developer = byId.get(assignees.idFor(entry.item));
        if (!developer) unassigned.push(entry);
        else developer.work.push(entry);
        if (entry.hours === null) missingEstimate.push(entry);
    }

    for (const developer of developers) {
        developer.assigned = Number(developer.work.reduce((total, entry) => total + (entry.hours ?? 0), 0).toFixed(2));
        developer.balance = developer.available === null ? null : Number((developer.available - developer.assigned).toFixed(2));
    }
    return { developers, unassigned, missingEstimate, overlaps };
}

export function sprintCapacityWarnings({ developers, unassigned, missingEstimate, overlaps }) {
    const warnings = [];
    for (const { person, available, balance, work } of developers) {
        const name = capacityDeveloperName(person);
        if (balance < 0) warnings.push(`${name} is over capacity by ${-balance} h.`);
        if (available === null && work.length) warnings.push(`${name} has no available hours set.`);
    }
    if (unassigned.length) warnings.push(`${unassigned.length} unassigned work item${unassigned.length === 1 ? "" : "s"}.`);
    if (missingEstimate.length) warnings.push(`${missingEstimate.length} work item${missingEstimate.length === 1 ? " is" : "s are"} missing an estimate.`);
    const unresolved = overlaps.filter(({ mode }) => !capacityEstimateModes.includes(mode)).length;
    if (unresolved) warnings.push(`${unresolved} estimate overlap${unresolved === 1 ? " needs" : "s need"} a choice.`);
    return warnings;
}

function assigneeLoad({ assigned, available, work, hasEstimateOverlap }, projected = assigned) {
    const balance = available === null ? null : Number((available - projected).toFixed(2));
    const hours = projected === assigned ? `${assigned}` : `${assigned} → ${projected}`;
    const incomplete = hasEstimateOverlap || work.some((entry) => entry.hours === null);
    const status = available === null ? "Hours not set" : balance < 0 ? `Over by ${-balance} h`
        : incomplete ? "Estimates incomplete" : balance === 0 ? "At capacity" : `${balance} h left`;
    const total = available === null ? `${hours} h` : `${hours} / ${available} h`;
    return { text: `${total} · ${status}`, warning: balance < 0 };
}

export function currentAssigneeCapacity(report, assigneeId) {
    const developer = report?.developers.find(({ person }) => person.id === assigneeId);
    return developer ? assigneeLoad(developer) : null;
}

export function assigneeCapacityForecast(item, report, assigneeId) {
    if (!report) return { message: "Add this work item to a Sprint to see projected capacity." };
    const { developers, unassigned, overlaps } = report;
    const overlap = overlaps.find((group) => group.item.id === item.id || group.children.some((child) => child.item.id === item.id));
    if (overlap && !capacityEstimateModes.includes(overlap.mode)) return { message: "Review overlapping estimates in Start Sprint to see projected capacity." };
    const entry = unassigned.find((work) => work.item.id === item.id)
        ?? developers.find(({ person }) => person.id === assigneeId)?.work.find((work) => work.item.id === item.id);
    if (!entry) return { message: "This work item is excluded from the Sprint estimate." };
    if (entry.hours === null) return { message: "Add an estimate to see projected capacity." };

    const byId = new Map(developers.map((developer) => {
        const { person, assigned } = developer;
        const projected = Number((assigned + (person.id === assigneeId ? 0 : entry.hours)).toFixed(2));
        return [person.id, assigneeLoad(developer, projected)];
    }));
    return { byId, message: `This work item: ${entry.hours} h` };
}
