import { fetchProjects } from "../../lib/api-client.js";
import { listAccountWorkspaces } from "../workspace-home/workspace-project-api.js";
import { projectHref, routeId } from "./project-routes.js";

export async function resolveProjectLink(target, {
    readWorkspaces = listAccountWorkspaces, readProjects = fetchProjects, signal,
} = {}) {
    if (!target.workspace && !target.projectKey && !routeId(target.project)) return null;
    if ((target.channel && !routeId(target.channel)) || (target.task && !routeId(target.task))) return null;
    if (target.project && !routeId(target.project)) return null;
    const workspaces = await readWorkspaces();
    signal?.throwIfAborted();
    const candidates = target.workspace
        ? workspaces.filter((workspace) => workspace.id === routeId(target.workspace) || workspace.slug === target.workspace)
        : workspaces;
    const matches = [];
    for (let offset = 0; offset < candidates.length; offset += 4) {
        const batch = candidates.slice(offset, offset + 4);
        const loaded = await Promise.all(batch.map(async (workspace) => {
            try {
                return { workspace, projects: await readProjects(workspace.id) };
            } catch (error) {
                if ([403, 404].includes(error.status)) return { workspace, projects: [] };
                throw error;
            }
        }));
        signal?.throwIfAborted();
        for (const { workspace, projects } of loaded) {
            const project = projects.find((row) => (!target.project || routeId(row.id) === routeId(target.project))
                && (!target.projectKey || row.projectKey === target.projectKey.toUpperCase()));
            if (project) matches.push({ workspace, project });
        }
        if (matches.length > 1) return null;
        if (target.project && matches.length === 1) break;
    }
    if (matches.length !== 1) return null;
    const [{ workspace, project }] = matches;
    return projectHref(workspace.slug, target.section, { ...target, project: project.id });
}
