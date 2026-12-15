"use client";

import { useEffect, useState } from "react";
import { isProjectManager, readProject, sampleProject, workspaceList } from "./demo-workspaces";
import { discoverProject } from "./workspace-project-api";

export default function useWorkspaceProject(slug, userId, { setup = false } = {}) {
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState(null);
    const key = JSON.stringify([userId, slug, setup, attempt]);
    useEffect(() => {
        let active = true;
        discoverProject(slug, userId, { setup, isCurrent: () => active }).then(
            (connection) => { if (active) setResult({ key, connection }); },
            (error) => { if (active) setResult({ key, error }); },
        );
        return () => { active = false; };
    }, [key, setup, slug, userId]);
    return {
        ...(result?.key === key ? result : { loading: true }),
        retry: () => setAttempt((previous) => previous + 1),
    };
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
