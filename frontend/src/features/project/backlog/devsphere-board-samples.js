import { sprintStatus } from "./sprint-lifecycle.js";

function relativeDate(now, offset) {
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset)).toISOString().slice(0, 10);
}

const invitationCriterionSampleId = "devsphere-invitation-card-not-reviewed-sample";
const reviewTaskSampleId = "devsphere-board-sample-invitation-review";
const dependencySampleId = "devsphere-dependency-sample-invitation-api";
const reviewedCriterionSamples = [
    {
        id: `${reviewTaskSampleId}-verified`, decision: "Verified",
        description: "[Sample] Show the workspace name on the invitation card.",
        note: "The workspace name is visible at the top of the invitation card.",
    },
    {
        id: `${reviewTaskSampleId}-not-met`, decision: "Not met",
        description: "[Sample] Hide expired invitations.",
        note: "An expired invitation still appears in the list.",
    },
];

function developerAssignment(developer) {
    return developer?.id ? { assigneeId: developer.id, assignee: developer.displayName } : {};
}

export function needsDevSphereDependencySample(items, deletedItems = []) {
    const target = items.find(({ id }) => id === "5");
    return Boolean(target?.type === "Task" && target.sequence === 5 && target.status === "To do"
        && !target.dependencyIds?.length
        && !items.some(({ id }) => id === dependencySampleId)
        && !deletedItems.some(({ id }) => id === dependencySampleId));
}

export function addDevSphereDependencySample(backlog, { nextSequence, developer, now = new Date() }) {
    if (!developer?.id || !needsDevSphereDependencySample(backlog.items, backlog.deletedItems)) return backlog;

    const note = "The demo invitation API is ready for review.";
    const prerequisite = {
        id: dependencySampleId, sequence: nextSequence, type: "Task", title: "Prepare invitation API",
        status: "In review", ...developerAssignment(developer), definitionOfDone: "manual",
        reviewEvidence: { kind: "manual", note },
        reviewHistory: [{ action: "submit", actor: developer.displayName, at: now.toISOString() }],
    };
    const items = backlog.items.map((item) => item.id === "5"
        ? { ...item, ...(!Object.hasOwn(item, "assigneeId") && developerAssignment(developer)), dependencyIds: [prerequisite.id] } : item);
    return { ...backlog, items: [...items, prerequisite] };
}

export function needsDevSphereInvitationCriterionSample(item) {
    return item.id === "3" && item.sequence === 3 && item.type === "Task"
        && !item.acceptanceCriteria?.some(({ id }) => id === invitationCriterionSampleId);
}

export function addDevSphereInvitationCriterionSample(backlog, { developer, now = new Date() }) {
    const invitation = backlog.items.find(needsDevSphereInvitationCriterionSample);
    if (!invitation) return backlog;

    const criterion = {
        id: invitationCriterionSampleId,
        description: "[Sample] Display the sender and role on the invitation card.",
        kind: "MANUAL",
        evidence: [{
            id: `${invitationCriterionSampleId}-evidence`,
            kind: "MANUAL",
            value: "The invitation card displays the sender name and the invited role.",
            actor: developer?.displayName ?? "An Nguyen",
            at: now.toISOString(),
        }],
    };
    const items = backlog.items.map((item) => item === invitation
        ? { ...item, acceptanceCriteria: [...(item.acceptanceCriteria ?? []), criterion] }
        : item);
    return { ...backlog, items };
}

export function addDevSphereReviewCriterionSample(backlog, { nextSequence, developer, now = new Date() }) {
    if (backlog.reviewCriterionSampleAdded) return backlog;
    const sprint = backlog.sprints.find((entry) => sprintStatus(entry) === "ACTIVE");
    if (!sprint) return backlog;

    const id = reviewTaskSampleId;
    if ([...backlog.items, ...(backlog.deletedItems ?? [])].some((item) => item.id === id)) {
        return { ...backlog, reviewCriterionSampleAdded: true };
    }
    const note = "The invitation card displays the sender name and the invited role.";
    const actor = developer?.displayName ?? "An Nguyen";
    const at = now.toISOString();
    const item = {
        id, sequence: nextSequence, type: "Task", title: "[Sample] Review invitation card",
        sprint: sprint.name, status: "In review", ...developerAssignment(developer),
        reviewEvidence: { kind: "manual", note },
        reviewHistory: [{ action: "submit", actor, at }],
        acceptanceCriteria: [{
            id: `${id}-criterion`, description: "Display the sender and role on the invitation card.",
            kind: "MANUAL", evidence: [{ id: `${id}-evidence`, kind: "MANUAL", value: note, actor, at }],
        }],
    };
    return { ...backlog, reviewCriterionSampleAdded: true, items: [...backlog.items, item] };
}

export function needsDevSphereReviewedCriterionSamples(item) {
    return item.id === reviewTaskSampleId && item.type === "Task"
        && reviewedCriterionSamples.some((sample) => !item.acceptanceCriteria?.some(({ id }) => id === sample.id));
}

export function addDevSphereReviewedCriterionSamples(backlog, { manager, developer, now = new Date() }) {
    const task = backlog.items.find(needsDevSphereReviewedCriterionSamples);
    if (!task) return backlog;

    const at = now.toISOString();
    const criteria = task.acceptanceCriteria ?? [];
    const missingSamples = reviewedCriterionSamples.filter((sample) => !criteria.some(({ id }) => id === sample.id))
        .map(({ id, description, decision, note }) => ({
            id, description, decision, kind: "MANUAL",
            evidence: [{
                id: `${id}-evidence`, kind: "MANUAL", value: note,
                actor: developer?.displayName ?? "An Nguyen", at,
            }],
            reviewedBy: manager.displayName, reviewedAt: at,
        }));
    const items = backlog.items.map((item) => item === task
        ? { ...item, acceptanceCriteria: [...criteria, ...missingSamples] }
        : item);
    return { ...backlog, items };
}

export function addDevSphereBoardSamples(backlog, { nextSequence, keyPrefix, manager, developer, now = new Date() }) {
    if (backlog.boardSamplesAdded) return backlog;

    const date = (offset) => relativeDate(now, offset);
    const at = now.toISOString();
    const author = developer?.displayName || manager.displayName;
    const deletedIds = new Set(backlog.deletedItems?.map(({ id }) => id));
    const usedNames = new Set(backlog.sprints.map(({ name }) => name.toLowerCase()));
    const activeSprint = backlog.sprints.find((sprint) => sprintStatus(sprint) === "ACTIVE");
    let sampleSprint = "Board sample sprint";
    for (let suffix = 2; usedNames.has(sampleSprint.toLowerCase()); suffix++) sampleSprint = `Board sample sprint ${suffix}`;

    const sprint = activeSprint?.name ?? sampleSprint;
    const id = (name) => `devsphere-board-sample-${name}`;
    const assigned = developerAssignment(developer);
    const evidence = (value) => [{ id: id(value), kind: "MANUAL", value, actor: author, at }];
    const items = [
        { id: id("epic"), type: "Epic", title: "Improve workspace invitations", points: "13" },
        { id: id("story"), type: "Story", title: "Manage pending invitations", priority: "Medium", points: "8" },
        { id: id("start"), type: "Task", title: "Add the resend invitation action",
            ...assigned, points: "3", priority: "High", dueDate: date(3) },
        { id: id("empty"), type: "Task", title: "Draft empty-state copy" },
        { id: id("overdue"), type: "Bug", title: "Fix duplicate invitation badges", dueDate: date(-2), points: "2", priority: "High" },
        { id: id("today"), type: "Task", title: "Refresh the invitation list", dueDate: date(0), points: "0", priority: "Low" },
        { id: id("subtask"), type: "Subtask", parentId: id("start"), title: "Add loading feedback", ...assigned },
        { id: id("keyboard"), type: "Task", title: "Check keyboard navigation in the dialog", points: "1", priority: "Low" },
        { id: id("template"), type: "Task", title: "Prepare the email template",
            status: "In progress", dueDate: date(4), blockedReason: "Waiting for copy approval." },
        { id: id("blocked"), type: "Task", title: "Send the invitation reminder",
            status: "In progress", ...assigned, priority: "High", dueDate: date(-3),
            blockedReason: "Waiting for the email template." },
        { id: id("progress"), type: "Task", title: "Build the invitation details panel",
            status: "In progress", ...assigned, points: "3", priority: "Medium", dueDate: date(2),
            acceptanceCriteria: [{ id: id("details"), description: "Show the sender and role.", kind: "MANUAL", evidence: [] }],
            progress: { timeSpentHours: 2.5, remainingHours: 3, reportedProgressPct: 50 },
            progressHistory: [{ actor: author, at, changes: [{ key: "reportedProgressPct", previous: 35, value: 50 }] }],
            comments: [{
                id: id("comment"), authorEmail: manager.email, authorName: manager.displayName, replyTo: null, createdAt: at,
                body: developer?.email ? `@${developer.email} Check the empty state too.` : "Check the empty state too.",
                mentions: developer?.email ? [{ email: developer.email, name: developer.displayName }] : [],
            }, ...(developer ? [{ id: id("reply"), authorEmail: developer.email, authorName: author, replyTo: id("comment"),
                body: "I’ll include it in the manual checks.", createdAt: at, editedAt: at }] : [])],
        },
        { id: id("verify"), type: "Task", title: "Verify the confirmation email",
            status: "In review", ...assigned, points: "5", dueDate: date(5),
            reviewEvidence: { kind: "manual", note: "Delivery checked in the demo inbox." },
            acceptanceCriteria: [{ id: id("delivery"), description: "Send one email per invitation.", kind: "MANUAL", evidence: evidence("One email was delivered.") }] },
        { id: id("rework"), type: "Bug", title: "Keep the dialog open after a failed attempt",
            status: "In review", priority: "High", dueDate: date(-1),
            reviewEvidence: { kind: "manual", note: "The error appears, but the dialog closes." },
            acceptanceCriteria: [{ id: id("failure"), description: "Keep the dialog open on failure.", kind: "MANUAL", evidence: evidence("Dialog closed after timeout."),
                decision: "Not met", reviewedBy: manager.displayName, reviewedAt: at }] },
        { id: id("done"), type: "Task", title: "Show who sent the invitation",
            status: "Done", ...assigned, points: "2", priority: "Low", dueDate: date(-5),
            reviewHistory: [{ action: "approve", actor: manager.displayName, at }] },
    ].map((item, index) => ({ status: "To do", sprint, ...item, title: `[Sample] ${item.title}`, sequence: nextSequence + index }));
    const template = items.find((item) => item.id === id("template"));
    const blocked = items.find((item) => item.id === id("blocked"));
    const relatedWorkItem = { id: template.id, key: `${keyPrefix}-${template.sequence}`, title: template.title };
    blocked.blockedRelatedWorkItem = relatedWorkItem;
    blocked.reviewHistory = [{ action: "block", actor: author, at, reason: blocked.blockedReason, relatedWorkItem }];

    return {
        ...backlog,
        boardSamplesAdded: true,
        items: [...backlog.items, ...items.filter(({ id }) => !deletedIds.has(id))],
        sprints: activeSprint ? backlog.sprints : [...backlog.sprints, {
            name: sprint, status: "ACTIVE", goal: "Try the DevSphere Board workflows.",
            start: `${date(0)}T09:00`, end: `${date(7)}T17:00`, startedAt: at,
        }],
    };
}

const criterionSubtaskSamples = [
    ["epic", "acceptance", "Check invitation acceptance", "In review", [
        ["The invitation can be accepted.", "The invitation changed to accepted.", "Verified"],
        ["An acceptance confirmation appears.", "The confirmation appeared."],
    ]],
    ["epic", "access", "Check workspace access", "In progress", [
        ["The workspace appears after accepting.", null],
    ]],
    ["story", "visibility", "Check pending invitation visibility", "In review", [
        ["Pending invitations are listed.", "The pending invitation appeared.", "Verified"],
        ["Expired invitations are hidden.", "An expired invitation still appeared.", "Not met"],
    ]],
    ["story", "refresh", "Check the invitation list refresh", "In progress", [
        ["The list refreshes after accepting.", "The accepted invitation disappeared on refresh."],
        ["The empty state appears after the last invitation.", null],
    ]],
];

const boardSampleId = (key) => `devsphere-board-sample-${key}`;
const criterionSubtaskId = (key) => `devsphere-criterion-subtask-sample-${key}`;

export function needsDevSphereSubtaskCriterionMigration(items) {
    return criterionSubtaskSamples.some(([parentKey, key]) => items.some((item) => (
        item.id === criterionSubtaskId(key) && item.type === "Subtask" && item.parentId === boardSampleId(parentKey)
    )));
}

export function addDevSphereSubtaskCriterionSamples(backlog, { nextSequence, manager, developer, now = new Date() }) {
    if (backlog.subtaskCriterionSamplesAdded && !needsDevSphereSubtaskCriterionMigration(backlog.items)) return backlog;

    const at = now.toISOString();
    const actor = developer?.displayName ?? manager.displayName;
    const items = new Map(backlog.items.map((item) => [item.id, item]));
    const deletedIds = new Set(backlog.deletedItems?.map(({ id }) => id));
    const epic = items.get(boardSampleId("epic"));
    const story = items.get(boardSampleId("story"));
    let changed = false;

    if (story?.type === "Story" && !story.parentId && epic?.type === "Epic") {
        items.set(story.id, { ...story, parentId: epic.id });
        changed = true;
    }
    const storyId = story?.type === "Story" ? story.id : undefined;

    for (const [parentKey, key, title, status, criteria] of criterionSubtaskSamples) {
        const source = items.get(boardSampleId(parentKey));
        const id = criterionSubtaskId(key);
        if (deletedIds.has(id)) continue;
        const saved = items.get(id);
        if (saved && (saved.type !== "Subtask" || saved.parentId !== boardSampleId(parentKey))) continue;
        if (!saved && (backlog.subtaskCriterionSamplesAdded || !source)) continue;

        const isAcceptanceTask = parentKey === "epic";
        const refreshTask = items.get(boardSampleId("today"));
        const parentId = isAcceptanceTask ? boardSampleId("verify-acceptance")
            : refreshTask?.type === "Task" ? refreshTask.id : boardSampleId("verify-list");
        if (deletedIds.has(parentId)) continue;
        let parent = items.get(parentId);
        if (!parent) {
            parent = {
                id: parentId, sequence: nextSequence++, type: "Task", status: "To do",
                title: isAcceptanceTask ? "[Sample] Verify invitation acceptance" : "[Sample] Refresh the invitation list",
                sprint: saved?.sprint ?? source?.sprint ?? "", ...(storyId && { parentId: storyId }),
            };
            items.set(parentId, parent);
        } else if (!parent.parentId && storyId) {
            items.set(parentId, { ...parent, parentId: storyId });
        }

        changed = true;
        if (saved) {
            items.set(id, { ...saved, parentId });
            continue;
        }

        const acceptanceCriteria = criteria.map(([description, value, decision], index) => {
            const criterionId = `${id}-criterion-${index + 1}`;
            return {
                id: criterionId, description, kind: value ? "MANUAL" : "CI_TEST",
                evidence: value ? [{ id: `${criterionId}-evidence`, kind: "MANUAL", value, actor, at }] : [],
                ...(decision && { decision, reviewedBy: manager.displayName, reviewedAt: at }),
            };
        });
        items.set(id, {
            id, sequence: nextSequence++, type: "Subtask", title: `[Sample] ${title}`,
            parentId, sprint: parent.sprint, status, ...developerAssignment(developer), acceptanceCriteria,
        });
    }

    if (!changed) return backlog;
    return { ...backlog, subtaskCriterionSamplesAdded: true, items: [...items.values()] };
}

export function addDevSphereSubtaskSamples(backlog, { nextSequence, keyPrefix, manager, developer, now = new Date() }) {
    if (backlog.subtaskSamplesAdded) return backlog;

    const parent = backlog.items.find(({ id }) => id === "devsphere-board-sample-start")
        ?? backlog.items.find(({ type, id }) => type === "Task" && id.startsWith("devsphere-board-sample-"))
        ?? backlog.items.find(({ id, type, title }) => id === "3" && type === "Task" && title === "Build invitation card");
    if (!parent) return backlog;

    const at = now.toISOString();
    const actor = developer?.displayName || manager.displayName;
    const related = backlog.items.find(({ id }) => id === "devsphere-board-sample-template");
    const relatedWorkItem = related && { id: related.id, key: `${keyPrefix}-${related.sequence}`, title: related.title };
    const items = [
        { id: "bug", title: "Bug only · Fix the resend message", status: "To do", bugLabel: true },
        { id: "blocked", title: "Blocked only · Confirm the resend copy", blockedReason: "Waiting for copy approval." },
        { id: "overdue", title: "Overdue only · Check resend limits", dueDate: relativeDate(now, -1) },
        { id: "all", title: "Bug + Blocked + Overdue · Fix duplicate reminders",
            bugLabel: true, blockedReason: "Waiting for the email template.", dueDate: relativeDate(now, -3),
            ...(relatedWorkItem && { blockedRelatedWorkItem: relatedWorkItem }) },
    ].map(({ id, title, ...fields }, index) => ({
        ...fields, id: `devsphere-subtask-sample-${id}`, title: `[Sample] ${title}`,
        sequence: nextSequence + index, type: "Subtask", parentId: parent.id, sprint: parent.sprint || "",
        status: fields.status ?? "In progress", ...developerAssignment(developer),
        ...(fields.blockedReason && {
            reviewHistory: [{ action: "block", actor, at, reason: fields.blockedReason,
                ...(fields.blockedRelatedWorkItem && { relatedWorkItem: fields.blockedRelatedWorkItem }) }],
        }),
    }));
    const deletedIds = new Set(backlog.deletedItems?.map(({ id }) => id));
    return { ...backlog, subtaskSamplesAdded: true, items: [...backlog.items, ...items.filter(({ id }) => !deletedIds.has(id))] };
}
