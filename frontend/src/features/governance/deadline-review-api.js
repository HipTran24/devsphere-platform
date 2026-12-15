import { apiFetch } from "../../lib/api-client.js";

export const deadlineProposalIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function deadlineReviewHref(slug, proposalId) {
    return `/w/${encodeURIComponent(slug)}/deadline-review/${encodeURIComponent(proposalId)}`;
}

export function deadlineProposalPath(workspaceId, projectId, proposalId) {
    return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/plan-proposals/${encodeURIComponent(proposalId)}`;
}

export function deadlineReviewState(consent, error) {
    if (error) {
        if (error.status === 409) return "conflict";
        if ([401, 403, 404, 422].includes(error.status)) return "denied";
        return "error";
    }
    if (!consent?.isDesignatedApprover) return "denied";
    if (consent.confirmed) return "confirmed";
    if (!consent.confirmationAvailable || !consent.changesCommittedDeadline || !consent.proposedCommittedDeadline) return "unavailable";
    return "ready";
}

export function confirmClientDeadline(path, consent, signal) {
    return apiFetch(`${path}/deadline-confirmation`, {
        method: "POST",
        signal,
        body: {
            confirmation: true,
            expectedProposalVersion: consent.proposalVersion,
            expectedProjectVersion: consent.baseProjectVersion,
        },
    });
}

export function manualProposalPayload(project, deadline) {
    return {
        kind: "MANUAL_REPLAN",
        expectedProjectVersion: project.version,
        ...(deadline && deadline !== project.committedDeadline ? {
            changesCommittedDeadline: true, proposedCommittedDeadline: deadline,
        } : {}),
    };
}
