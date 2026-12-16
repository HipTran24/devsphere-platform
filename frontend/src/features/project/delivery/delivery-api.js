import {
    addSprintItems, apiFetch, closeSprint, createRequirement, createSprint, createWorkItem,
    fetchQualityGate, fetchRequirements, fetchSprints, fetchWorkItems, getRequirement, getSprintProgress,
    removeSprintItems, startSprint, updateWorkItem,
} from "../../../lib/api-client.js";

export function projectDeliveryApi(workspaceId, projectId) {
    const scope = [workspaceId, projectId];
    const request = (path, options) => apiFetch(`/api/v1/workspaces/${workspaceId}/projects/${projectId}${path}`, options);
    const change = (path, method, body) => request(path, { method, body });
    const itemPath = ({ id }) => `/work-items/${id}`;

    return {
        requirements: () => fetchRequirements(...scope),
        requirement: (id) => getRequirement(...scope, id),
        createRequirement: (fields) => createRequirement(...scope, fields),
        updateRequirement: ({ id, version }, fields) => change(`/requirements/${id}`, "PATCH", {
            ...fields, expectedVersion: version,
        }),
        approveRequirement: (id) => change(`/requirements/${id}/approve`, "POST"),
        changeRequests: () => request("/change-requests"),
        createChangeRequest: (fields) => change("/change-requests", "POST", fields),
        decideChangeRequest: ({ id, version }, fields) => change(`/change-requests/${id}/decision`, "POST", {
            ...fields, expectedVersion: version,
        }),
        developers: async () => {
            const [roles, roster] = await Promise.all([
                request("/members"),
                apiFetch(`/api/v1/workspaces/${workspaceId}/members`),
            ]);
            const profiles = new Map(roster.map((person) => [person.userId, person]));
            return roles.filter((person) => person.status === "ACTIVE" && person.roles.includes("DEVELOPER"))
                .map((person) => ({ id: person.userId, name: profiles.get(person.userId)?.displayName ?? "Developer" }));
        },
        workItems: () => fetchWorkItems(...scope),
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
        qualityGate: (id) => fetchQualityGate(...scope, id),
        linkedCodeEvidence: async (workItemId) => {
            const filter = new URLSearchParams({ workItemId });
            const [runs, reviews] = await Promise.all([
                request(`/ci-runs?${filter}`),
                request(`/code-reviews?${filter}`),
            ]);
            return { runs, reviews };
        },
        criteria: (id) => request(`/work-items/${id}/criteria`),
        createCriterion: (item, description) => change(`${itemPath(item)}/criteria`, "POST", { description, evidenceKind: "MANUAL" }),
        verifyCriterion: (item, criterion, status) => change(`${itemPath(item)}/criteria/${criterion.id}/verify`, "PATCH", { status }),
        sprints: () => fetchSprints(...scope),
        sprintProgress: (id) => getSprintProgress(...scope, id),
        createSprint: (fields) => createSprint(...scope, fields),
        startSprint: ({ id, version }) => startSprint(...scope, id, { expectedVersion: version }),
        closeSprint: ({ id, version }, fields) => closeSprint(...scope, id, { ...fields, expectedVersion: version }),
        addSprintItem: (sprintId, itemId) => addSprintItems(...scope, sprintId, [itemId]),
        removeSprintItem: (sprintId, itemId) => removeSprintItems(...scope, sprintId, [itemId]),
        graph: () => request("/control-tower/graph"),
        analyzeImpact: (workItemId, delayMinutes) => change("/impact-analyses", "POST", { workItemId, delayMinutes }),
        reschedule: () => change("/reschedule", "POST"),
        alerts: () => request("/alerts"),
        evaluateAlerts: () => change("/alerts/evaluate", "POST"),
        updateAlert: ({ id, version }, status) => change(`/alerts/${id}/status`, "PATCH", { status, expectedVersion: version }),
    };
}
