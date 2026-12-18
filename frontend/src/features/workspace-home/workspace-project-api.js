import { apiFetch, createProject, fetchProjects, fetchWorkspaces } from "../../lib/api-client.js";

export { createWorkspace } from "../../lib/api-client.js";

export const projectPath = (workspaceId, projectId) => `/api/v1/workspaces/${workspaceId}/projects/${projectId}`;

const roleLabels = {
    PM: "PM", DEVELOPER: "Developer", CLIENT: "Client", VIEWER: "Viewer",
    PO: "Product Owner", QA: "QA / Tester", BA: "Business Analyst", SCRUM_MASTER: "Scrum Master",
};
export const projectRoleOptions = Object.entries(roleLabels)
    .filter(([role]) => role !== "PM").map(([code, name]) => ({ code, name }));

export async function listAccountWorkspaces({ signal } = {}) {
    const initial = await fetchWorkspaces({ signal });
    const pages = await Promise.all(Array.from({ length: Math.max(0, initial.totalPages - 1) },
        (_, index) => fetchWorkspaces({ page: index + 1, signal })));
    return [initial, ...pages].flatMap((page) => page.items ?? page.content);
}

export async function discoverProject(slug, userId, { setup = false, isCurrent = () => true, signal } = {}) {
    const workspaces = await listAccountWorkspaces({ signal });
    if (!isCurrent()) return null;
    const workspace = workspaces.find((item) => item.slug === slug);
    if (!workspace) return null;

    const isOwner = workspace.ownerId === userId;
    const [projects, setupDetails] = await Promise.all([
        fetchProjects(workspace.id, { signal }),
        setup && isOwner ? apiFetch(`/api/v1/workspaces/${workspace.id}/setup`, { signal, cache: "no-store" }) : null,
    ]);
    if (!isCurrent()) return null;
    const [project] = projects;
    const activeMembers = project ? (await apiFetch(`${projectPath(workspace.id, project.id)}/members`, { signal, cache: "no-store" }))
        .filter((member) => member.status === "ACTIVE") : [];
    const roles = activeMembers.filter((member) => member.userId === userId).flatMap((member) => member.roles);
    const isProjectCreator = Boolean(project && userId && (project.createdBy ?? workspace.ownerId) === userId);
    return {
        workspace, workspaces, project, isOwner, isProjectCreator, setupDetails, activeMembers, roles,
        canManage: roles.includes("PM"),
        isClientOnly: roles.length > 0 && roles.every((role) => role === "CLIENT"),
    };
}

export function displayRole(role) {
    return roleLabels[role] ?? role;
}

export async function loadProjectMembers(connection) {
    const { workspace } = connection;
    const roster = await apiFetch(`/api/v1/workspaces/${workspace.id}/members`);
    return projectMembersWithProfiles(connection, roster);
}

export function projectMembersWithProfiles(connection, roster) {
    const { workspace, project, activeMembers } = connection;
    const profiles = new Map(roster.map((member) => [member.userId, member]));
    const members = activeMembers.map((member) => ({
        ...profiles.get(member.userId),
        id: member.userId,
        displayName: profiles.get(member.userId)?.displayName || "Project member",
        role: member.userId === workspace.ownerId ? "Owner" : "Member",
        roles: member.roles.map(displayRole),
        roleCodes: member.roles,
        positions: member.positions ?? {},
    }));
    const pm = members.find((member) => member.roles.includes("PM"));
    return {
        ...connection, workspace: { ...workspace, members }, members,
        project: { ...project, pmAssignment: pm ? { displayName: pm.displayName } : null },
    };
}

export function createPlanningProject(workspaceId, { name, projectKey, description, objective, timezone, plannedStart, sprintLengthDays }) {
    return createProject(workspaceId, {
        name, projectKey, description, objective, timezone, plannedStart, sprintLengthDays, selfAssignPm: true,
    });
}

export function createSetupProject(workspaceId, {
    name, projectKey, description, objective, timezone, plannedStart, committedDeadline, sprintLengthDays, selfAssignPm = false,
}) {
    return createProject(workspaceId, {
        name,
        projectKey,
        description: description || undefined,
        objective: objective || undefined,
        timezone: timezone || undefined,
        plannedStart: plannedStart || undefined,
        committedDeadline: committedDeadline || undefined,
        sprintLengthDays,
        selfAssignPm,
    });
}

export function listWorkspaceMembers(workspaceId, { signal } = {}) {
    return apiFetch(`/api/v1/workspaces/${workspaceId}/members`, { signal, cache: "no-store" });
}

export function getCurrentProjectPmAssignment(workspaceId, projectId, { signal } = {}) {
    return apiFetch(`${projectPath(workspaceId, projectId)}/pm-assignments/current`, { signal, cache: "no-store" });
}

export function proposeProjectPm(workspaceId, projectId, { candidateUserId, expectedVersion }) {
    return apiFetch(`${projectPath(workspaceId, projectId)}/pm-assignments`, {
        method: "POST",
        body: { candidateUserId, expectedVersion },
    });
}

export function acceptProjectPm(workspaceId, projectId, assignmentId, { expectedVersion }) {
    return apiFetch(`${projectPath(workspaceId, projectId)}/pm-assignments/${assignmentId}/accept`, {
        method: "POST",
        body: { expectedVersion },
    });
}

export function declineProjectPm(workspaceId, projectId, assignmentId) {
    return apiFetch(`${projectPath(workspaceId, projectId)}/pm-assignments/${assignmentId}/decline`, {
        method: "POST",
    });
}

export function listReceivedProjectInvitations({ signal } = {}) {
    return apiFetch("/api/v1/project-invitations/received", { signal, cache: "no-store" });
}

export function respondReceivedProjectInvitation(id, accept) {
    return apiFetch(`/api/v1/project-invitations/${encodeURIComponent(id)}/${accept ? "accept" : "decline"}`, {
        method: "POST",
    });
}
