import {
    addSprintItems, apiFetch, closeSprint, createRequirement, createSprint, createWorkItem,
    fetchQualityGate, fetchRequirements, fetchSprints, fetchWorkItems, getRequirement, getSprintProgress,
    removeSprintItems, startSprint, updateWorkItem,
} from "../../../lib/api-client.js";

export function projectDeliveryApi(workspaceId, projectId) {
    const scope = [workspaceId, projectId];
    const request = (path, options) => apiFetch(`/api/v1/workspaces/${workspaceId}/projects/${projectId}${path}`, options);
    const read = (path, signal) => request(path, { signal, cache: "no-store" });
    const change = (path, method, body) => request(path, { method, body });
    const itemPath = ({ id }) => `/work-items/${id}`;

    return {
        scope: `/api/v1/workspaces/${workspaceId}/projects/${projectId}`,
        requirements: (signal) => fetchRequirements(...scope, { signal }),
        requirement: (id, signal) => getRequirement(...scope, id, { signal }),
        createRequirement: (fields) => createRequirement(...scope, fields),
        updateRequirement: ({ id, version }, fields) => change(`/requirements/${id}`, "PATCH", {
            ...fields, expectedVersion: version,
        }),
        approveRequirement: (id) => change(`/requirements/${id}/approve`, "POST"),
        changeRequests: (signal) => read("/change-requests", signal),
        createChangeRequest: (fields) => change("/change-requests", "POST", fields),
        decideChangeRequest: ({ id, version }, fields) => change(`/change-requests/${id}/decision`, "POST", {
            ...fields, expectedVersion: version,
        }),
        developers: async (signal) => {
            const [roles, roster] = await Promise.all([
                read("/members", signal),
                apiFetch(`/api/v1/workspaces/${workspaceId}/members`, { signal, cache: "no-store" }),
            ]);
            const profiles = new Map(roster.map((person) => [person.userId, person]));
            return roles.filter((person) => person.status === "ACTIVE" && person.roles.includes("DEVELOPER"))
                .map((person) => ({ id: person.userId, name: profiles.get(person.userId)?.displayName ?? "Developer" }));
        },
        workItems: (signal) => fetchWorkItems(...scope, { signal }),
        createWorkItem: (fields) => createWorkItem(...scope, fields),
        updateWorkItem: ({ id, version }, fields) => updateWorkItem(...scope, id, { ...fields, expectedVersion: version }),
        assignWorkItem: (item, assigneeId) => change(`${itemPath(item)}/assign`, "PATCH", {
            assigneeId, expectedVersion: item.version,
        }),
        moveWorkItem: (item, status) => change(`${itemPath(item)}/status`, "PATCH", {
            status, expectedVersion: item.version,
        }),
        acceptWorkItem: (item) => change(`${itemPath(item)}/accept`, "POST"),
        rejectWorkItem: (item, rejectionReason) => change(`${itemPath(item)}/reject`, "POST", {
            rejectionReason, expectedVersion: item.version,
        }),
        setBlocked: (item, isBlocked, blockedReason) => change(`${itemPath(item)}/blocked`, "PATCH", {
            isBlocked, blockedReason, expectedVersion: item.version,
        }),
        qualityGate: (id, signal) => fetchQualityGate(...scope, id, { signal }),
        linkedCodeEvidence: async (workItemId, signal) => {
            const filter = new URLSearchParams({ workItemId });
            const [runs, reviews] = await Promise.all([
                read(`/ci-runs?${filter}`, signal),
                read(`/code-reviews?${filter}`, signal),
            ]);
            return { runs, reviews };
        },
        criteria: (id, signal) => read(`/work-items/${id}/criteria`, signal),
        createCriterion: (item, description) => change(`${itemPath(item)}/criteria`, "POST", { description, evidenceKind: "MANUAL" }),
        verifyCriterion: (item, criterion, status) => change(`${itemPath(item)}/criteria/${criterion.id}/verify`, "PATCH", { status }),
        sprints: (signal) => fetchSprints(...scope, { signal }),
        sprintProgress: (id, signal) => getSprintProgress(...scope, id, { signal }),
        createSprint: (fields) => createSprint(...scope, fields),
        startSprint: ({ id, version }) => startSprint(...scope, id, { expectedVersion: version }),
        closeSprint: ({ id, version }, fields) => closeSprint(...scope, id, { ...fields, expectedVersion: version }),
        addSprintItem: (sprintId, itemId) => addSprintItems(...scope, sprintId, [itemId]),
        removeSprintItem: (sprintId, itemId) => removeSprintItems(...scope, sprintId, [itemId]),
        graph: (signal) => read("/control-tower/graph", signal),
        analyzeImpact: (workItemId, delayMinutes) => change("/impact-analyses", "POST", { workItemId, delayMinutes }),
        reschedule: () => change("/reschedule", "POST"),
        alerts: (signal) => read("/alerts", signal),
        evaluateAlerts: () => change("/alerts/evaluate", "POST"),
        updateAlert: ({ id, version }, status) => change(`/alerts/${id}/status`, "PATCH", { status, expectedVersion: version }),
    };
}
