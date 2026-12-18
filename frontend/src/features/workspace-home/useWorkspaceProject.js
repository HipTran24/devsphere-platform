"use client";

import { useCallback, useEffect } from "react";
import useRefreshableResource from "../../hooks/useRefreshableResource";
import { isProjectManager, readProject, sampleProject, workspaceList } from "./demo-workspaces";
import { discoverProject } from "./workspace-project-api";

export default function useWorkspaceProject(slug, userId, { setup = false } = {}) {
    const load = useCallback((signal) => discoverProject(slug, userId, { setup, signal }), [slug, userId, setup]);
    const { data, reload, ...resource } = useRefreshableResource(load, { interval: 0 });
    const workspaceId = data?.workspace?.id;
    useEffect(() => {
        if (!workspaceId || !userId) return;
        try { sessionStorage.setItem(`devsphere.recent-workspace.${userId}`, workspaceId); } catch {}
    }, [userId, workspaceId]);
    return { ...resource, connection: data, retry: reload };
}


export function listPersonalProjectPreviews(user) {
    const email = user.email?.toLowerCase();
    if (!email) return [];
    return workspaceList(user.email).flatMap((workspace) => {
        const { slug } = workspace;
        if (workspace.ownerEmail !== email || workspace.isSampleProject || sampleProject(slug)) return [];
        const project = readProject(user.email, slug);
        return project && isProjectManager(project, workspace, user) ? [{ workspace, project }] : [];
    });
}
