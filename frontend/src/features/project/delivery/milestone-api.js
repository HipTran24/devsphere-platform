import { ApiClientError, apiFetch } from "../../../lib/api-client.js";

export function projectMilestoneApi(workspaceId, projectId) {
    const path = `/api/v1/workspaces/${workspaceId}/projects/${projectId}/milestones`;
    return {
        list: () => apiFetch(path, { cache: "no-store" }),
        create: ({ code, name, description, dueDate }) => apiFetch(path, {
            method: "POST", body: { code, name, description, dueDate },
        }),
        update: ({ id, version }, { name, description, dueDate }) => apiFetch(`${path}/${id}`, {
            method: "PATCH", body: { name, description, dueDate, expectedVersion: version },
        }),
        async publish({ id, version }, submitForReview = false) {
            if (!hasMilestoneVersion({ version })) {
                throw new ApiClientError("Refresh the milestone before publishing.", {
                    status: 409,
                    code: "MILESTONE_VERSION_CONFLICT",
                });
            }
            return apiFetch(`${path}/${id}/publish`, {
                method: "PATCH", body: { publishedToClient: true, expectedVersion: version,
                    ...(submitForReview && { submitForReview: true }) },
            });
        },
    };
}

export function isEditableMilestone(milestone) {
    return isRevisableMilestone(milestone) || (!milestone.publishedToClient
        && milestone.status === "PLANNED" && milestone.acceptanceStatus === "NOT_SUBMITTED");
}

export function isRevisableMilestone(milestone) {
    return milestone.publishedToClient && milestone.acceptanceStatus === "CHANGES_REQUESTED";
}

export function hasMilestoneVersion(milestone) {
    return Number.isSafeInteger(milestone.version) && milestone.version >= 0;
}
