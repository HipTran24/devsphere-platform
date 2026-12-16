import { githubHandoffIssue, normalizePullRequestUrl, readTaskGitHub, usesGitHubDemo } from "./task-github.js";

export const taskStatuses = ["To do", "In progress", "In review", "Done"];
export const definitionOfDoneLabels = { code: "Code", manual: "Non-code" };

export const evidenceTypes = {
    PR: "Pull request",
    CI_TEST: "Test report",
    FILE: "File link",
    MANUAL: "Manual check",
};

export const criterionStatusLabels = {
    "Missing evidence": "Needs evidence",
    "Not reviewed": "Waiting for review",
    Verified: "Passed",
    "Not met": "Failed",
};

export const criterionDecisionLabels = { Verified: "Pass", "Not met": "Fail" };

export function criterionStatus(criterion) {
    if (!criterion.evidence?.some(({ kind }) => kind === criterion.kind)) return "Missing evidence";
    return criterion.decision ?? "Not reviewed";
}

export function requiredSubmissionKind(item) {
    if (Object.hasOwn(definitionOfDoneLabels, item.definitionOfDone)) return item.definitionOfDone;
    if (item.githubDemo?.pullRequest || item.reviewEvidence?.kind === "code" || item.acceptanceCriteria?.some(({ kind }) => kind === "PR")) return "code";
    return null;
}

export function hasSubmissionEvidence(item) {
    const { reviewEvidence } = item;
    const requiredKind = requiredSubmissionKind(item);
    return Boolean(reviewEvidence && (!requiredKind || reviewEvidence.kind === requiredKind)
        && (requiredKind !== "manual" || reviewEvidence.note?.trim()));
}

export function usesTaskReview(item) {
    return ["Task", "Subtask", "Bug"].includes(item.type);
}

export function taskReviewActions(item, { isManager, isAssignedDeveloper, hasUnfinishedDependencies, canReopen }) {
    if (!usesTaskReview(item)) return [];
    if (item.status === "Done") return isManager && canReopen ? ["reopen"] : [];
    const actions = [];
    if (isAssignedDeveloper) {
        if (item.status === "To do" && !hasUnfinishedDependencies) actions.push("start");
        actions.push(item.blockedReason ? "clearBlocker" : "block");
        if (item.status === "In progress" && !hasUnfinishedDependencies) actions.push("submit");
    }
    if (isManager && item.status === "In review") {
        actions.push("requestChanges");
        if (!item.blockedReason && !hasUnfinishedDependencies && hasSubmissionEvidence(item)
            && (item.acceptanceCriteria ?? []).every((criterion) => criterionStatus(criterion) === "Verified")) {
            actions.push("approve");
        }
    }
    return actions;
}

export function boardDropAction(item, target, permissions) {
    const actions = taskReviewActions(item, permissions);
    if (target === "In progress" && actions.includes("reopen")) return "reopen";
    if (target === "In progress" && actions.includes("start")) return "start";
    if (target === "In review" && actions.includes("submit")) return "submit";
    if (actions.includes("requestChanges")) {
        if (target === "In progress") return "requestChanges";
        if (target === "Done" && !permissions.hasUnfinishedDependencies) return "review";
    }
    return null;
}

export function boardDropError(item, target, permissions, dependencyReason) {
    const { isManager, isAssignedDeveloper } = permissions;
    if (dependencyReason && boardDropAction(item, target, { ...permissions, hasUnfinishedDependencies: false })) {
        return `${dependencyReason}.`;
    }

    let reason;
    if (target === "Done") {
        reason = isManager ? "Work must be In review before you can approve it." : "Only the PM can approve this work item.";
    } else if (target === "In review") {
        reason = isAssignedDeveloper ? "Start this work item before sending it for review." : "Only the assigned Developer can send this work for review.";
    } else if (target === "In progress") {
        reason = item.status === "In review" ? "Only the PM can request changes and move work back to In progress."
            : "Only the assigned Developer can start this work.";
    } else {
        reason = "Work can’t move back to To do on the Board.";
    }
    return dependencyReason ? `${reason} ${dependencyReason}.` : reason;
}

function evidenceUrl(value) {
    try {
        const url = new URL(value?.trim());
        if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url;
    } catch {
        return null;
    }
    return null;
}

export function normalizeCriterionEvidence(kind, value) {
    if (kind === "MANUAL") return value?.trim();
    if (kind === "PR") return normalizePullRequestUrl(value);
    return evidenceUrl(value)?.href;
}

export function attachedPullRequestUrls(criteria) {
    const pullRequests = new Map();
    for (const criterion of criteria) {
        if (criterion.kind !== "PR") continue;
        for (const { kind, value } of criterion.evidence ?? []) {
            const url = kind === "PR" ? normalizePullRequestUrl(value) : null;
            if (!url) continue;
            const key = new URL(url).pathname.replace(/\/$/, "").toLowerCase();
            if (!pullRequests.has(key)) pullRequests.set(key, url);
        }
    }
    return [...pullRequests.values()];
}

function codeEvidence(values) {
    const pullRequest = normalizePullRequestUrl(values.pullRequest);
    if (pullRequest && values.merged === "on" && values.checksPassed === "on") {
        return { kind: "code", pullRequest };
    }
    return null;
}

export function criterionPermissions(item, { isManager, isAssignedDeveloper }) {
    const canReview = usesTaskReview(item);
    return {
        canEdit: canReview && isManager && ["To do", "In progress"].includes(item.status),
        canAddEvidence: canReview && isAssignedDeveloper && item.status === "In progress",
        canVerify: canReview && isManager && item.status === "In review",
    };
}

export function applyDefinitionOfDone(item, permissions, kind) {
    if (!criterionPermissions(item, permissions).canEdit) {
        return { error: "Only the PM can change submission requirements before review." };
    }
    if (kind !== "" && !Object.hasOwn(definitionOfDoneLabels, kind)) return { error: "Choose a valid delivery type." };
    if ((item.definitionOfDone ?? "") === kind) return { item };
    return { item: { ...item, definitionOfDone: kind || null } };
}

function recordCriterionDecision(history, criterion) {
    const { id, description, kind, decision, reviewedBy, reviewedAt } = criterion;
    if (!decision || !reviewedBy || !reviewedAt || history.some((entry) => entry.action === "verifyCriterion"
        && entry.criterionId === id && entry.decision === decision && entry.at === reviewedAt)) return history;
    return [...history, { action: "verifyCriterion", criterionId: id, description, kind, decision, actor: reviewedBy, at: reviewedAt }];
}

export function applyCriterionAction(item, permissions, action, values, actor) {
    const { canEdit, canAddEvidence, canVerify } = criterionPermissions(item, permissions);
    if (!usesTaskReview(item) || item.status === "Done") return { error: "This work item is closed for editing." };

    const criteria = item.acceptanceCriteria ?? [];
    const current = criteria.find(({ id }) => id === values.id);
    let reviewHistory = item.reviewHistory ?? [];
    let next;
    if (action === "convertCriteria") {
        if (!canEdit) return { error: "Criteria can only be changed before review." };
        if (item.criteriaConverted || !item.criteria?.trim()) {
            return { error: "There are no saved criteria to convert." };
        }
        const imported = item.criteria.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
            .map((description) => ({ id: crypto.randomUUID(), description, kind: "MANUAL", evidence: [] }));
        return { item: { ...item, criteriaConverted: true, acceptanceCriteria: [...criteria, ...imported] } };
    }

    if (action === "saveCriterion") {
        if (!canEdit || (values.id && !current)) return { error: "This criterion cannot be edited." };
        const description = Object.hasOwn(values, "description") ? values.description?.trim() : current?.description;
        const kind = Object.hasOwn(values, "kind") ? values.kind : current?.kind;
        if (!description || !Object.hasOwn(evidenceTypes, kind)) {
            return { error: "Enter a description and select an evidence type." };
        }
        if (!current) {
            next = [...criteria, { id: crypto.randomUUID(), description, kind, evidence: [] }];
        } else {
            if (kind === current.kind && description === current.description) return { item };
            reviewHistory = recordCriterionDecision(reviewHistory, current);
            next = criteria.map((criterion) => criterion.id === current.id ? {
                ...current, description, kind,
                decision: null, reviewedBy: null, reviewedAt: null,
            } : criterion);
        }
    } else {
        if (!current) return { error: "This criterion is no longer available." };
        const at = new Date().toISOString();
        let updated;
        if (action === "addCriterionEvidence") {
            if (!canAddEvidence) {
                return { error: "This criterion cannot receive evidence right now." };
            }
            const value = normalizeCriterionEvidence(current.kind, values.value);
            if (!value) return { error: current.kind === "PR" ? "Enter a valid GitHub pull request URL." : "Enter valid evidence." };
            const evidence = { id: crypto.randomUUID(), kind: current.kind, value, actor, at };
            reviewHistory = recordCriterionDecision(reviewHistory, current);
            updated = { ...current, evidence: [...(current.evidence ?? []), evidence], decision: null, reviewedBy: null, reviewedAt: null };
        } else if (action === "verifyCriterion" && canVerify
            && criterionStatus(current) !== "Missing evidence" && ["Verified", "Not met"].includes(values.decision)) {
            if (current.decision === values.decision) return { item };
            updated = { ...current, decision: values.decision, reviewedBy: actor, reviewedAt: at };
            reviewHistory = recordCriterionDecision(recordCriterionDecision(reviewHistory, current), updated);
        } else {
            return { error: "This criterion cannot be verified right now." };
        }
        next = criteria.map((criterion) => criterion.id === current.id ? updated : criterion);
    }

    return { item: { ...item, acceptanceCriteria: next, reviewHistory } };
}

export function applyTaskReviewAction(item, permissions, action, values, actor, relatedWorkItem = null,
    { githubDemo = false, liveGitHub = false, githubVerified } = {}) {
    if (permissions.hasUnfinishedDependencies && ["start", "submit", "approve"].includes(action)) {
        return { error: "This work item is waiting for its dependencies to be completed." };
    }
    if (!taskReviewActions(item, permissions).includes(action)) {
        return { error: "This action is no longer available for this task." };
    }

    const reason = values.reason?.trim();
    if (["block", "requestChanges", "reopen"].includes(action) && !reason) {
        return { error: "Enter a reason." };
    }
    if (action === "block" && values.relatedWorkItemId
        && (relatedWorkItem?.id !== values.relatedWorkItemId || relatedWorkItem.id === item.id)) {
        return { error: "Select another work item in this project." };
    }

    let reviewHistory = item.reviewHistory ?? [];
    let changes;
    if (action === "start") changes = { status: "In progress" };
    else if (action === "block") changes = { blockedReason: reason, blockedRelatedWorkItem: relatedWorkItem };
    else if (action === "clearBlocker") changes = { blockedReason: "", blockedRelatedWorkItem: null };
    else if (action === "submit") {
        const criteria = item.acceptanceCriteria ?? [];
        if (criteria.some((criterion) => criterionStatus(criterion) === "Missing evidence")) {
            return { error: "Add evidence for every criterion before submitting." };
        }
        const requiredKind = requiredSubmissionKind(item);
        if (requiredKind === "code" && values.kind !== "code") {
            return { error: "Submit the merged pull request and required checks for this task." };
        }
        const note = values.evidence?.trim();
        if (requiredKind === "manual" && (values.kind !== "manual" || !note)) {
            return { error: "Provide a deliverable link or describe the result." };
        }
        let evidence;
        if (values.kind === "code" && liveGitHub) {
            const pullRequest = normalizePullRequestUrl(values.pullRequest);
            if (!githubVerified || !pullRequest) return { error: "A merged pull request and passing workflow must be verified by GitHub." };
            evidence = { kind: "code", pullRequest, githubVerified };
        } else if (values.kind === "code" && githubDemo && usesGitHubDemo(item)) {
            const issue = githubHandoffIssue(item);
            if (issue) return { error: issue };
            const { state, pullRequest, pullRequestStatus, checks } = readTaskGitHub(item);
            if (pullRequest !== normalizePullRequestUrl(values.pullRequest)) return { error: "The linked pull request changed. Review it before sending." };
            evidence = { kind: "code", pullRequest, githubDemo: { state, pullRequest, pullRequestStatus, checks } };
        } else {
            evidence = values.kind === "code" ? codeEvidence(values)
                : note || criteria.length ? { kind: "manual", note } : null;
        }
        if (!evidence) return { error: "Provide evidence for this task before submitting." };
        reviewHistory = criteria.reduce(recordCriterionDecision, reviewHistory);
        changes = {
            status: "In review", reviewEvidence: evidence,
            acceptanceCriteria: criteria.map((criterion) => ({
                ...criterion, decision: null, reviewedBy: null, reviewedAt: null,
            })),
        };
    } else {
        changes = { status: action === "approve" ? "Done" : "In progress" };
    }

    return {
        item: {
            ...item,
            ...changes,
            reviewHistory: [...reviewHistory, {
                action, actor, at: new Date().toISOString(), ...(reason && { reason }),
                ...(action === "block" && relatedWorkItem && { relatedWorkItem }),
            }],
        },
    };
}
