import { apiFetch } from "../../../lib/api-client.js";
import { createPlanningProject, createWorkspace, discoverProject, loadProjectMembers, projectPath } from "../../workspace-home/workspace-project-api.js";

export { discoverProject, displayRole, listAccountWorkspaces } from "../../workspace-home/workspace-project-api.js";

export const invitationIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function matchesPersonalProject(connection, projectKey, ownerId) {
    return Boolean(connection?.project)
        && connection.workspace.ownerId === ownerId && connection.project.projectKey === projectKey;
}

export async function connectPersonalProject(workspace, project, userId, isCurrent = () => true) {
    async function discover() {
        const connection = await discoverProject(workspace.slug, userId, { isCurrent });
        if (!isCurrent()) throw new Error("Project connection ended.");
        return connection;
    }

    let authoritative = await discover();
    if (!authoritative) {
        try {
            await createWorkspace({ name: workspace.name, slug: workspace.slug, description: workspace.description });
        } catch (error) {
            if (error.status !== 409) throw error;
        }
        authoritative = await discover();
    }
    if (authoritative?.workspace.ownerId !== userId) throw new Error("The matching workspace could not be verified as yours.");
    if (!authoritative.project) {
        try {
            const { name, projectKey, description, objective, timezone, plannedStart, sprintLengthDays } = project;
            await createPlanningProject(authoritative.workspace.id, {
                name, projectKey, description, objective, timezone, plannedStart, sprintLengthDays,
            });
        } catch (error) {
            if (error.status !== 409) throw error;
        }
        authoritative = await discover();
    }
    if (!matchesPersonalProject(authoritative, project.projectKey, userId) || !authoritative.canManage) {
        throw new Error("The matching project could not be verified as your project.");
    }
    const connection = await loadProjectMembers(authoritative);
    if (!isCurrent()) throw new Error("Project connection ended.");
    return connection;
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
