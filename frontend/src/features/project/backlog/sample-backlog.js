import { readDemoValue, writeDemoValue } from "../../auth/demo-store.js";

const sampleInvitationDueDate = "2026-12-03";
const sampleDeveloperName = "Minh Tran";
const overdueGanttSamples = [
    { id: "devsphere-gantt-sample-completed-late", title: "[Gantt test] 3 days planned, completed 2 days late",
        start: "2026-12-07", due: "2026-12-09", approved: "2026-12-11" },
    { id: "devsphere-gantt-sample-five-days-completed-late", title: "[Gantt test] 5 days planned, approved 3 days late",
        start: "2026-12-05", due: "2026-12-09", approved: "2026-12-12" },
];

function prepareDeveloperReviewSample(item) {
    if (item.id !== "5" || item.type !== "Task" || item.status !== "To do" || item.assignee || item.definitionOfDone
        || item.criteria || item.acceptanceCriteria?.length || item.reviewHistory?.length || item.reviewEvidence || item.blockedReason) return item;

    return {
        ...item,
        assignee: sampleDeveloperName,
        status: "In progress",
        definitionOfDone: "code",
        acceptanceCriteria: [{
            id: "expired-invitation-pr",
            description: "Expired invitation links are rejected",
            kind: "PR",
            evidence: [{
                id: "expired-invitation-pr-example",
                kind: "PR",
                value: "https://github.com/devsphere/demo/pull/42",
                actor: sampleDeveloperName,
                at: "2026-12-04T02:00:00.000Z",
            }],
        }],
    };
}

export function backlogStorageKey(userEmail, slug) {
    return `devsphere.demo.backlog:${userEmail}:${slug}`;
}

export function readDemoBacklog(userEmail, slug, isSampleProject, shared = false) {
    return readBacklogState(userEmail, slug, isSampleProject, shared).items;
}

export function legacySprintStorageKey(userEmail, slug) {
    return `devsphere.demo.sprints:${userEmail}:${slug}`;
}

export function readBacklogState(userEmail, slug, isSampleProject, shared) {
    const read = (key) => (shared ? readDemoValue(key, true) : null) ?? readDemoValue(key);
    const storageKey = backlogStorageKey(userEmail, slug);
    const stored = read(storageKey);
    const savedItems = Array.isArray(stored) ? stored : stored?.items;
    const deletedItems = stored?.deletedItems ?? [];
    const items = isSampleProject ? (savedItems ?? sampleBacklog).map((item) => {
        if (item.id === "3" && item.dueDate === undefined) return { ...item, dueDate: sampleInvitationDueDate };
        return slug === "devsphere-dev-demo" ? prepareDeveloperReviewSample(item) : item;
    }) : savedItems ?? [];
    if (isSampleProject && slug === "devsphere") {
        const allItems = [...items, ...deletedItems];
        const lastSequence = read(`${storageKey}:lastSequence`) ?? 0;
        let sequence = allItems.reduce((max, item) => Math.max(max, Number(item.sequence) || 0), lastSequence);
        for (const { id, title, start, due, approved } of overdueGanttSamples) {
            if (allItems.some((item) => item.id === id)) continue;
            items.push({
                id, sequence: ++sequence, type: "Task", status: "Done", title,
                plannedStart: start, plannedEnd: due, dueDate: due,
                reviewHistory: [
                    { action: "start", at: `${start}T02:00:00.000Z`, actor: sampleDeveloperName },
                    { action: "approve", at: `${approved}T04:00:00.000Z`, actor: "Demo PM" },
                ],
            });
        }
    }
    const savedSprints = stored?.sprints ?? read(legacySprintStorageKey(userEmail, slug)) ?? [];
    const existing = new Set(savedSprints.map(({ name }) => name));
    const legacySprints = [...new Set(items.map(({ sprint }) => sprint).filter(Boolean))]
        .filter((name) => !existing.has(name)).map((name) => ({ name }));
    const sprints = [...savedSprints, ...legacySprints].map((sprint) => {
        if (!isSampleProject || sprint.name !== "Sprint 1") return sprint;
        const sampleSprint = slug === "devsphere-dev-demo" && !sprint.status ? { ...sprint, status: "ACTIVE" } : sprint;
        if (sampleSprint.start || sampleSprint.end) return sampleSprint;
        return { goal: "Complete workspace invitations", ...sampleSprint, start: "2026-11-30T09:00", end: "2026-12-14T09:00" };
    });
    return {
        items, sprints, deletedItems, blockerAlerts: stored?.blockerAlerts ?? [], mentionAlerts: stored?.mentionAlerts ?? [],
        ...(stored?.removedWorkItemIds?.length && { removedWorkItemIds: stored.removedWorkItemIds }),
        ...(stored?.scheduleHistory && { scheduleHistory: stored.scheduleHistory }),
        ...(stored?.milestones && { milestones: stored.milestones }),
        ...(stored?.boardSamplesAdded && { boardSamplesAdded: true }),
        ...(stored?.subtaskSamplesAdded && { subtaskSamplesAdded: true }),
        ...(stored?.subtaskCriterionSamplesAdded && { subtaskCriterionSamplesAdded: true }),
        ...(stored?.reviewCriterionSampleAdded && { reviewCriterionSampleAdded: true }),
    };
}

export function writeBacklogState(key, state, shared) {
    try {
        const serialized = JSON.stringify(state);
        const storage = shared ? globalThis.localStorage : globalThis.sessionStorage;
        if (storage) {
            storage.setItem(key, serialized);
            return true;
        }
        writeDemoValue(key, state, shared);
        return true;
    } catch {
        return false;
    }
}

const sampleBacklog = [
    { id: "1", sequence: 1, type: "Epic", title: "Workspace collaboration", status: "In progress" },
    { id: "2", sequence: 2, parentId: "1", type: "Story", title: "Manage workspace invitations", status: "In progress", priority: "High", assignee: "Linh Pham" },
    {
        id: "3", sequence: 3, parentId: "2", type: "Task", title: "Build invitation card",
        status: "In progress", priority: "High", assignee: "Linh Pham", sprint: "Sprint 1", estimate: "4", points: "3",
        dueDate: sampleInvitationDueDate,
        description: "Show pending invitations on Workspace Home.", criteria: "Show Accept and Decline actions on each pending invitation.",
    },
    { id: "4", sequence: 4, parentId: "3", type: "Subtask", title: "Add Accept and Decline actions", status: "To do", assignee: sampleDeveloperName, sprint: "Sprint 1" },
    { id: "5", sequence: 5, parentId: "2", type: "Task", title: "Handle expired invitations", status: "To do", priority: "Medium" },
    { id: "6", sequence: 6, type: "Epic", title: "Account access", status: "To do" },
    { id: "7", sequence: 7, parentId: "6", type: "Story", title: "Verify email addresses", status: "To do" },
];
