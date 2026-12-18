export const alertTypes = { overdue: "Overdue", blocked: "Blocked" };
export const alertSeverities = { overdue: "Medium", blocked: "High" };
export const alertStatuses = ["New", "Acknowledged", "In progress", "Resolved"];

export function alertRows(items, alerts) {
    return items.flatMap((item) => {
        const alert = alerts.get(item.id);
        if (!alert) return [];
        return Object.entries(alertTypes).flatMap(([type, label]) => {
            if (!alert[type]) return [];
            return [{
                id: JSON.stringify([item.id, type]),
                item, type, label,
                overdueDays: type === "overdue" ? alert.overdue : null,
                severity: type === "blocked" ? "High" : "Medium",
                evidence: type === "blocked" ? [...new Set(alert.reasons)] : [`Overdue by ${alert.overdue} ${alert.overdue === 1 ? "day" : "days"}`],
            }];
        });
    });
}

export function alertLogKey(slug, storageEmail) {
    return `devsphere.demo.control-tower-alerts:${storageEmail}:${slug}`;
}

export function readAlertLog(key) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? {};
    } catch {
        return {};
    }
}

export function reconcileAlertLog(log, activeIds) {
    let next = log;
    for (const [id, record] of Object.entries(log)) {
        const active = activeIds.has(id);
        if (active === record.active) continue;
        if (next === log) next = { ...log };
        next[id] = active && record.status === "Resolved"
            ? { ...record, active, status: "New", owner: "", events: [], previous: [...(record.previous ?? []), record.events] }
            : { ...record, active };
    }
    return next;
}

export function downstreamPath(dependents, startId) {
    const ids = new Set([startId]);
    const edges = [];
    for (const id of ids) {
        for (const edge of dependents.get(id) ?? []) {
            edges.push(edge);
            ids.add(edge.to);
        }
    }
    return { ids, edges };
}
