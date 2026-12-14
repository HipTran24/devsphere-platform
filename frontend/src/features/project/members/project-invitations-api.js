import { apiFetch, createProject, createWorkspace, fetchProjects, fetchWorkspaces } from "../../../lib/api-client.js";

export const invitationIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export async function listAccountWorkspaces() {
    const initial = await fetchWorkspaces();
    const pages = await Promise.all(Array.from({ length: Math.max(0, initial.totalPages - 1) },
        (_, index) => fetchWorkspaces({ page: index + 1 })));
    return [initial, ...pages].flatMap((page) => page.items);
}

const projectPath = (workspaceId, projectId) => `/api/v1/workspaces/${workspaceId}/projects/${projectId}`;

export async function discoverProject(slug, userId) {
    const workspace = (await listAccountWorkspaces()).find((item) => item.slug === slug);
    if (!workspace) return null;
    const [project] = await fetchProjects(workspace.id);
    if (!project) return { workspace };
    const [roles, roster] = await Promise.all([
        apiFetch(`${projectPath(workspace.id, project.id)}/members`),
        apiFetch(`/api/v1/workspaces/${workspace.id}/members`),
    ]);
    const profiles = new Map(roster.map((member) => [member.userId, member]));
    const members = roles.filter((member) => member.status === "ACTIVE").map((member) => ({
        ...profiles.get(member.userId),
        id: member.userId,
        displayName: profiles.get(member.userId)?.displayName || "Project member",
        role: member.userId === workspace.ownerId ? "Owner" : "Member",
        roles: member.roles.map(displayRole),
    }));
    const canManage = members.some((member) => member.id === userId && member.roles.includes("PM"));
    const pm = members.find((member) => member.roles.includes("PM"));
    return { workspace: { ...workspace, members }, project: {
        ...project, pmAssignment: pm ? { displayName: pm.displayName } : null,
    }, members, canManage };
}

export function displayRole(role) {
    return role === "PM" ? role : role[0] + role.slice(1).toLowerCase();
}

export function matchesPersonalProject(connection, projectKey, ownerId) {
    return Boolean(connection?.project)
        && connection.workspace.ownerId === ownerId && connection.project.projectKey === projectKey;
}

export async function connectPersonalProject(workspace, project, userId) {
    let authoritative = await discoverProject(workspace.slug, userId);
    if (!authoritative) {
        try {
            await createWorkspace({ name: workspace.name, slug: workspace.slug, description: workspace.description });
        } catch (error) {
            if (error.status !== 409) throw error;
        }
        authoritative = await discoverProject(workspace.slug, userId);
    }
    if (authoritative?.workspace.ownerId !== userId) throw new Error("The matching workspace could not be verified as yours.");
    if (!authoritative.project) {
        try {
            const { name, projectKey, description, objective, timezone, plannedStart, sprintLengthDays } = project;
            await createProject(authoritative.workspace.id, {
                name, projectKey, description, objective, timezone, plannedStart, sprintLengthDays, selfAssignPm: true,
            });
        } catch (error) {
            if (error.status !== 409) throw error;
        }
        authoritative = await discoverProject(workspace.slug, userId);
    }
    if (!matchesPersonalProject(authoritative, project.projectKey, userId) || !authoritative.canManage) {
        throw new Error("The matching project could not be verified as your project.");
    }
    return authoritative;
}

const invitesPath = ({ workspace, project }) => `${projectPath(workspace.id, project.id)}/invitations`;

export function listProjectInvites(connection) {
    return apiFetch(invitesPath(connection), { cache: "no-store" });
}

export function sendProjectInvite(connection, email, role) {
    return apiFetch(invitesPath(connection), { method: "POST", body: { email, role: role.toUpperCase() } });
}

export function changeProjectInvite(connection, id, resend) {
    return apiFetch(`${invitesPath(connection)}/${id}${resend ? "/resend" : ""}`, { method: resend ? "POST" : "DELETE" });
}

export function removeProjectMember(connection, id) {
    return apiFetch(`${projectPath(connection.workspace.id, connection.project.id)}/members/${id}`, { method: "DELETE" });
}

export function recipientInvitation(id, response) {
    return apiFetch(`/api/v1/project-invitations/${id}${response ? `/${response}` : ""}`,
        { method: response ? "POST" : "GET", cache: "no-store" });
}
