import { projectMemberRole } from "../../workspace-home/demo-workspaces";

export function workItemAssignees(project, members) {
    const activeMembers = members.filter(({ status }) => status === "ACTIVE");
    const byName = Map.groupBy(activeMembers, ({ displayName }) => displayName);
    const developers = activeMembers.filter((member) => member.id && projectMemberRole(project, member) === "Developer");
    const duplicateNames = Map.groupBy(developers, ({ displayName }) => displayName);
    const choices = developers.map((person) => ({
        ...person, showEmail: duplicateNames.get(person.displayName).length > 1,
    }));
    const byId = new Map(choices.map((person) => [person.id, person]));

    function idFor(item) {
        if (Object.hasOwn(item, "assigneeId")) return item.assigneeId;
        if (!item.assignee) return null;
        const matches = byName.get(item.assignee);
        return matches?.length === 1 && byId.has(matches[0].id) ? matches[0].id : null;
    }

    return { choices, byId, idFor };
}

export function migrateWorkItemAssignees(state, idFor) {
    let changed = false;
    const items = state.items.map((item) => {
        if (Object.hasOwn(item, "assigneeId")) return item;
        const assigneeId = idFor(item);
        if (!assigneeId) return item;
        changed = true;
        return { ...item, assigneeId };
    });
    return changed ? { ...state, items } : state;
}

export function workItemAssignmentEntry(item, person, assignees, members, { actor, actorId }) {
    const previousId = assignees.idFor(item) ?? null;
    const nextId = person?.id ?? null;
    const previous = previousId ? assignees.byId.get(previousId) ?? members.find(({ id }) => id === previousId) : null;
    const previousName = previous?.displayName || item.assignee;
    const hadAssignee = Boolean(previousId || previousName);
    if (previousId === nextId && (nextId !== null || !hadAssignee)) return null;

    const sameName = Boolean(previousName && previousName === person?.displayName);
    const fromAssignee = hadAssignee ? {
        id: previousId,
        displayName: previousName || "Unknown assignee",
        email: previous?.email,
        showEmail: Boolean(previous?.showEmail || sameName),
    } : null;
    const toAssignee = person ? {
        id: nextId,
        displayName: person.displayName,
        email: person.email,
        showEmail: Boolean(person.showEmail || sameName),
    } : null;
    return { action: "changeAssignee", actor, actorId, at: new Date().toISOString(), fromAssignee, toAssignee };
}
