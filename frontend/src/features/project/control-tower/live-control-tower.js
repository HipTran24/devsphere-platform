import { apiFetch } from "../../../lib/api-client.js";
import {
    mapLiveBacklogState,
    normalizeLiveMembers,
    resolveLiveCurrentUser,
    toBackendPriority,
    toBackendWorkStatus,
} from "../backlog/live-backlog-adapter.js";

const BACKEND_TO_UI_ALERT_STATUS = {
    NEW: "New",
    ACKNOWLEDGED: "Acknowledged",
    IN_PROGRESS: "In progress",
    RESOLVED: "Resolved",
};

const UI_TO_BACKEND_ALERT_STATUS = {
    New: "NEW",
    Acknowledged: "ACKNOWLEDGED",
    "In progress": "IN_PROGRESS",
    Resolved: "RESOLVED",
};

const BACKEND_TO_UI_SEVERITY = {
    LOW: "Low",
    MEDIUM: "Medium",
    HIGH: "High",
    CRITICAL: "Critical",
};

export function toBackendAlertStatus(uiStatus) {
    return UI_TO_BACKEND_ALERT_STATUS[uiStatus] ?? uiStatus;
}

export function formatAlertCode(code) {
    if (!code) return "Alert";
    const text = String(code).replace(/_/g, " ").toLowerCase();
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function inferAlertKind(alertCode) {
    const upper = String(alertCode ?? "").toUpperCase();
    if (upper.includes("OVERDUE") || upper.includes("DEADLINE") || upper.includes("LATE") || upper.includes("DELAY")) {
        return "overdue";
    }
    return "blocked";
}

function extractEvidenceLines(evidence, fallbackTitle) {
    if (!evidence) return fallbackTitle ? [fallbackTitle] : [];
    if (typeof evidence === "string") return [evidence];
    if (Array.isArray(evidence)) {
        return evidence.map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry))).filter(Boolean);
    }
    if (typeof evidence === "object") {
        const lines = [];
        for (const key of ["message", "summary", "reason", "blockedReason", "detail", "description"]) {
            if (typeof evidence[key] === "string" && evidence[key].trim()) {
                lines.push(evidence[key].trim());
            }
        }
        if (typeof evidence.overdueDays === "number" && evidence.overdueDays > 0) {
            lines.push(`Overdue by ${evidence.overdueDays} ${evidence.overdueDays === 1 ? "day" : "days"}`);
        }
        if (lines.length > 0) return lines;
    }
    return fallbackTitle ? [fallbackTitle] : [];
}

export function normalizeLiveControlTowerProject(project, projectId, slug) {
    return {
        id: project?.id ?? projectId,
        name: project?.name ?? "Project",
        projectKey: project?.projectKey || (slug ? String(slug).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) : "PRJ") || "PRJ",
        timezone: project?.timeZone ?? project?.timezone ?? "UTC",
        ...project,
    };
}

export function createLiveControlTowerApi(workspaceId, projectId) {
    const scope = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
    const sessionAlertEvents = new Map();

    async function readOptional(subpath, fallback, signal) {
        try {
            return await apiFetch(`${scope}${subpath}`, { signal, cache: "no-store" });
        } catch (error) {
            if (error?.status === 404 || error?.status === 403) return fallback;
            throw error;
        }
    }

    async function loadState({ members = [], projectKey = "PRJ", signal } = {}) {
        const [workItems, sprints, dependencies, graph, rawAlerts] = await Promise.all([
            readOptional("/work-items", [], signal),
            readOptional("/sprints", [], signal),
            readOptional("/dependencies", [], signal),
            readOptional("/control-tower/graph", null, signal),
            readOptional("/alerts", [], signal),
        ]);

        const normalizedMembers = normalizeLiveMembers(members);
        const memberNames = new Map(normalizedMembers.map((person) => [person.id, person.displayName]));

        const baseState = mapLiveBacklogState({
            workItems: Array.isArray(workItems) ? workItems : [],
            sprints: Array.isArray(sprints) ? sprints : [],
            dependencies: Array.isArray(dependencies) ? dependencies : [],
            members: normalizedMembers,
        });

        const criticalIds = new Set(graph?.criticalPathItemIds ?? graph?.criticalWorkItemIds ?? []);
        const graphNodesById = new Map((graph?.nodes ?? []).map((node) => [node.workItemId, node]));
        const extraPredsBySucc = new Map();
        for (const edge of graph?.edges ?? []) {
            if (!edge?.predecessorId || !edge?.successorId) continue;
            const list = extraPredsBySucc.get(edge.successorId) ?? [];
            if (!list.includes(edge.predecessorId)) list.push(edge.predecessorId);
            extraPredsBySucc.set(edge.successorId, list);
        }

        const items = baseState.items.map((item) => {
            const gNode = graphNodesById.get(item.id) ?? null;
            const extraPreds = extraPredsBySucc.get(item.id) ?? [];
            const mergedDeps = extraPreds.length > 0
                ? [...new Set([...(item.dependencyIds ?? []), ...extraPreds])]
                : (item.dependencyIds ?? []);
            const serverKey = item.itemKey || `${projectKey}-${item.sequence}`;
            return {
                ...item,
                serverKey,
                dependencyIds: mergedDeps,
                critical: Boolean(criticalIds.has(item.id) || gNode?.critical),
                _graphNode: gNode,
            };
        });

        const itemById = new Map(items.map((item) => [item.id, item]));
        const graphAlerts = new Map();

        for (const item of items) {
            if (item.blockedReason && item.status !== "Done") {
                graphAlerts.set(item.id, {
                    blocked: true,
                    reasons: [item.blockedReason],
                });
            }
        }

        const log = {};
        const rows = (Array.isArray(rawAlerts) ? rawAlerts : []).map((alert, index) => {
            const linkedItem = alert.workItemId ? itemById.get(alert.workItemId) : null;
            const kind = inferAlertKind(alert.alertCode);
            const uiStatus = BACKEND_TO_UI_ALERT_STATUS[alert.status] ?? "New";
            const uiSeverity = BACKEND_TO_UI_SEVERITY[alert.severity] ?? "High";
            const label = formatAlertCode(alert.alertCode);
            const overdueDays = typeof alert.evidence?.overdueDays === "number"
                ? alert.evidence.overdueDays
                : null;
            const evidenceLines = extractEvidenceLines(alert.evidence, alert.title);
            const active = alert.status !== "RESOLVED";

            if (linkedItem && active) {
                const markers = graphAlerts.get(linkedItem.id) ?? { reasons: [] };
                if (kind === "overdue") {
                    markers.overdue = overdueDays || 1;
                } else {
                    markers.blocked = true;
                    markers.reasons = [...new Set([...(markers.reasons ?? []), ...evidenceLines])];
                }
                graphAlerts.set(linkedItem.id, markers);
            }

            const assignedId = alert.assignedTo ?? linkedItem?.assigneeId ?? null;
            const assignedName = assignedId ? (memberNames.get(assignedId) ?? "") : (linkedItem?.assignee ?? "");
            const item = linkedItem ?? {
                id: alert.workItemId || `virtual-alert-${alert.id}`,
                itemKey: alert.alertCode || "ALERT",
                serverKey: formatAlertCode(alert.alertCode),
                sequence: index + 1,
                type: "Task",
                title: alert.title ?? "Project alert",
                status: "To do",
                dueDate: "",
                sprint: "",
                assigneeId: assignedId,
                assignee: assignedName,
                dependencyIds: [],
                _virtual: true,
            };

            const events = [];
            if (alert.detectedAt) {
                events.push({
                    status: "New",
                    actor: "Control Tower",
                    ownerName: assignedName || "Project team",
                    at: alert.detectedAt,
                    note: alert.title,
                });
            }
            if (alert.acknowledgedBy && alert.status !== "NEW") {
                const ackName = memberNames.get(alert.acknowledgedBy) || "PM";
                events.push({
                    status: "Acknowledged",
                    actor: ackName,
                    ownerName: assignedName || ackName,
                    at: alert.resolvedAt || alert.detectedAt || new Date().toISOString(),
                    note: "",
                });
            }
            if (alert.resolvedAt && alert.status === "RESOLVED") {
                events.push({
                    status: "Resolved",
                    actor: "PM",
                    ownerName: assignedName || "PM",
                    at: alert.resolvedAt,
                    note: "",
                });
            }
            const extraEvents = sessionAlertEvents.get(alert.id) ?? [];
            for (const ev of extraEvents) {
                events.push(ev);
            }

            log[alert.id] = {
                status: uiStatus,
                owner: alert.assignedTo ?? "",
                events,
                previous: [],
            };

            return {
                id: alert.id,
                alertId: alert.id,
                alertTitle: alert.title ?? item.title,
                alertCode: alert.alertCode,
                rawStatus: alert.status ?? "NEW",
                version: alert.version ?? 0,
                revision: alert.version ?? 0,
                item,
                active,
                type: kind,
                label,
                severity: uiSeverity,
                evidence: evidenceLines,
                overdueDays,
                impactSnapshot: alert.impactSnapshot ?? null,
                detectedAt: alert.detectedAt ?? null,
                resolvedAt: alert.resolvedAt ?? null,
            };
        });

        return {
            backlog: {
                items,
                sprints: baseState.sprints,
                deletedItems: baseState.deletedItems,
            },
            controlTowerGraph: graph,
            rows,
            log,
            graphAlerts,
            syncedAt: new Date(),
        };
    }

    async function evaluateAlerts() {
        return apiFetch(`${scope}/alerts/evaluate`, {
            method: "POST",
        });
    }

    async function updateAlertStatus(row, targetBackendStatus, { assignedTo = null, note = "", actorName = "PM", ownerName = "" } = {}) {
        const updated = await apiFetch(`${scope}/alerts/${encodeURIComponent(row.alertId)}/status`, {
            method: "PATCH",
            body: {
                status: targetBackendStatus,
                ...(assignedTo ? { assignedTo } : {}),
                expectedVersion: row.version ?? 0,
            },
        });
        const uiStatus = BACKEND_TO_UI_ALERT_STATUS[targetBackendStatus] ?? targetBackendStatus;
        const list = sessionAlertEvents.get(row.alertId) ?? [];
        list.push({
            status: uiStatus,
            actor: actorName,
            ownerName: ownerName || actorName,
            at: new Date().toISOString(),
            note: String(note ?? "").trim(),
        });
        sessionAlertEvents.set(row.alertId, list);
        return updated;
    }

    async function analyzeImpact(workItemId, delayMinutes = 480, signal) {
        return apiFetch(`${scope}/impact-analyses`, {
            method: "POST",
            body: { workItemId, delayMinutes },
            signal,
        });
    }

    async function reschedule() {
        return apiFetch(`${scope}/reschedule`, {
            method: "POST",
        });
    }

    async function saveInspectorChanges(item, changes, sprints = []) {
        let currentVersion = item._version ?? 0;

        if (changes.title !== undefined || changes.dueDate !== undefined) {
            const nextTitle = changes.title !== undefined ? changes.title.trim() : item.title;
            const nextDueDate = changes.dueDate !== undefined ? changes.dueDate : item.dueDate;
            const updated = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}`, {
                method: "PATCH",
                body: {
                    title: nextTitle,
                    description: item.description || null,
                    priority: toBackendPriority(item.priority),
                    estimateMinutes: item.estimateMinutes != null
                        ? item.estimateMinutes
                        : (item.estimate != null ? Math.round(Number(item.estimate) * 60) : null),
                    clearEstimateMinutes: false,
                    dueAt: nextDueDate ? `${nextDueDate}T17:00:00Z` : null,
                    clearDueAt: !nextDueDate,
                    expectedVersion: currentVersion,
                },
            });
            currentVersion = updated?.version ?? (currentVersion + 1);
        }

        if (changes.assigneeId !== undefined) {
            const updated = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/assign`, {
                method: "PATCH",
                body: {
                    assigneeId: changes.assigneeId || null,
                    expectedVersion: currentVersion,
                },
            });
            currentVersion = updated?.version ?? (currentVersion + 1);
        }

        if (changes.status !== undefined) {
            if (changes.status === "Blocked") {
                const updated = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/blocked`, {
                    method: "PATCH",
                    body: {
                        blocked: true,
                        blockedReason: item.blockedReason || "Blocked in Control Tower",
                        expectedVersion: currentVersion,
                    },
                });
                currentVersion = updated?.version ?? (currentVersion + 1);
            } else {
                if (item.blockedReason) {
                    const unblocked = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/blocked`, {
                        method: "PATCH",
                        body: {
                            blocked: false,
                            blockedReason: null,
                            expectedVersion: currentVersion,
                        },
                    });
                    currentVersion = unblocked?.version ?? (currentVersion + 1);
                }
                const updated = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/status`, {
                    method: "PATCH",
                    body: {
                        status: toBackendWorkStatus(changes.status),
                        expectedVersion: currentVersion,
                    },
                });
                currentVersion = updated?.version ?? (currentVersion + 1);
            }
        }

        if (changes.sprint !== undefined && changes.sprint !== (item.sprint || "")) {
            const oldSprint = item.sprint ? sprints.find((entry) => entry.name === item.sprint) : null;
            const nextSprint = changes.sprint ? sprints.find((entry) => entry.name === changes.sprint) : null;
            if (nextSprint?.id) {
                await apiFetch(`${scope}/sprints/${encodeURIComponent(nextSprint.id)}/items`, {
                    method: "POST",
                    body: { workItemId: item.id },
                });
            } else if (oldSprint?.id) {
                await apiFetch(
                    `${scope}/sprints/${encodeURIComponent(oldSprint.id)}/items/${encodeURIComponent(item.id)}`,
                    { method: "DELETE" },
                );
            }
        }

        return {
            values: {
                title: changes.title !== undefined ? changes.title.trim() : item.title,
                assigneeId: changes.assigneeId !== undefined ? changes.assigneeId : (item.assigneeId ?? ""),
                dueDate: changes.dueDate !== undefined ? changes.dueDate : (item.dueDate ?? ""),
                sprint: changes.sprint !== undefined ? changes.sprint : (item.sprint ?? ""),
            },
        };
    }

    return {
        scope,
        loadState,
        evaluateAlerts,
        updateAlertStatus,
        analyzeImpact,
        reschedule,
        saveInspectorChanges,
    };
}

export { normalizeLiveMembers, resolveLiveCurrentUser };
