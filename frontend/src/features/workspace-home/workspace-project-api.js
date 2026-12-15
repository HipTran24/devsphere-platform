import { apiFetch, createProject, fetchProjects, fetchWorkspaces } from "../../lib/api-client.js";

export { createWorkspace } from "../../lib/api-client.js";

export const projectPath = (workspaceId, projectId) => `/api/v1/workspaces/${workspaceId}/projects/${projectId}`;

export async function listAccountWorkspaces() {
    const initial = await fetchWorkspaces();
    const pages = await Promise.all(Array.from({ length: Math.max(0, initial.totalPages - 1) },
        (_, index) => fetchWorkspaces({ page: index + 1 })));
    return [initial, ...pages].flatMap((page) => page.items ?? page.content);
}

export async function discoverProject(slug, userId, { setup = false, isCurrent = () => true } = {}) {
    const workspaces = await listAccountWorkspaces();
    if (!isCurrent()) return null;
    const workspace = workspaces.find((item) => item.slug === slug);
    if (!workspace) return null;

    const isOwner = workspace.ownerId === userId;
    const [projects, setupDetails] = await Promise.all([
        fetchProjects(workspace.id),
        setup && isOwner ? apiFetch(`/api/v1/workspaces/${workspace.id}/setup`) : null,
    ]);
    if (!isCurrent()) return null;
    const [project] = projects;
    const activeMembers = project ? (await apiFetch(`${projectPath(workspace.id, project.id)}/members`))
        .filter((member) => member.status === "ACTIVE") : [];
    const roles = activeMembers.filter((member) => member.userId === userId).flatMap((member) => member.roles);
    return {
        workspace, workspaces, project, isOwner, setupDetails, activeMembers, roles,
        canManage: roles.includes("PM"),
        isClientOnly: roles.length > 0 && roles.every((role) => role === "CLIENT"),
    };
}

export function displayRole(role) {
    return role === "PM" ? role : role[0] + role.slice(1).toLowerCase();
}

export async function loadProjectMembers(connection) {
    const { workspace, project, activeMembers } = connection;
    const roster = await apiFetch(`/api/v1/workspaces/${workspace.id}/members`);
    const profiles = new Map(roster.map((member) => [member.userId, member]));
    const members = activeMembers.map((member) => ({
        ...profiles.get(member.userId),
        id: member.userId,
        displayName: profiles.get(member.userId)?.displayName || "Project member",
        role: member.userId === workspace.ownerId ? "Owner" : "Member",
        roles: member.roles.map(displayRole),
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
