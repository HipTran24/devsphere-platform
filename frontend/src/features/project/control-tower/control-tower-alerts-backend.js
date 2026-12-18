import { alertSeverities, alertStatuses, alertTypes } from "./alert-lifecycle";

const backendStatuses = ["NEW", "ACKNOWLEDGED", "IN_PROGRESS", "RESOLVED"];
const statusLabel = (status) => alertStatuses[backendStatuses.indexOf(status)];

async function requestAlert(slug, action, payload, signal) {
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}?view=control-tower-alerts`, {
        cache: "no-store",
        signal,
        ...(action && {
            method: action === "refresh-control-tower-alerts" ? "POST" : "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, ...payload }),
        }),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data) return data;
    return {
        status: response.status,
        alert: data?.alert,
        error: data?.message || "Alerts could not be loaded or saved. Try again.",
    };
}

export function requestControlTowerAlerts(slug, signal) {
    return requestAlert(slug, null, null, signal);
}

export function refreshControlTowerAlerts(slug, signal) {
    return requestAlert(slug, "refresh-control-tower-alerts", null, signal);
}

export function transitionControlTowerAlert(slug, row, status, owner, note) {
    return requestAlert(slug, "transition-control-tower-alert", {
        alertId: row.id,
        expectedRevision: row.revision,
        status: backendStatuses[alertStatuses.indexOf(status) + 1],
        owner,
        note,
    });
}

export function presentControlTowerAlerts(records, items, members) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const byEmail = new Map(members.map((person) => [person.email?.toLowerCase(), person]));
    const personFor = (subject) => byEmail.get(subject?.toLowerCase());
    const nameFor = (subject) => personFor(subject)?.displayName || subject;
    const presentEvent = ({ status, actor, owner, ...event }) => ({
        ...event,
        status: statusLabel(status),
        actor: nameFor(actor),
        ownerName: nameFor(owner),
    });
    const graphAlerts = new Map();
    const log = {};
    const rows = records.map((record) => {
        const { id, taskId, key, title, kind, active, dueDate, overdueDays, evidence } = record;
        log[id] = {
            status: statusLabel(record.status),
            owner: record.owner ? (personFor(record.owner)?.id ?? record.owner) : "",
            events: record.events.map(presentEvent),
            previous: record.previous.map((events) => events.map(presentEvent)),
        };
        if (active) {
            const markers = graphAlerts.get(taskId) ?? {};
            if (kind === "blocked") {
                markers.blocked = true;
                markers.reasons = evidence;
            } else {
                markers.overdue = overdueDays;
            }
            graphAlerts.set(taskId, markers);
        }
        const item = { id: taskId, ...byId.get(taskId), title, dueDate, serverKey: key };
        return {
            id,
            item,
            active,
            revision: record.revision,
            type: kind,
            label: alertTypes[kind],
            severity: alertSeverities[kind],
            evidence,
            overdueDays,
        };
    });
    return { rows, log, graphAlerts };
}
