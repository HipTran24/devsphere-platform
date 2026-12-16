"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import WorkspaceHomeContent from "./WorkspaceHomeContent";
import { useAuth } from "../../auth/components/AuthProvider";
import { fetchProjects } from "../../../lib/api-client";
import { getNotifications, markAllNotificationsRead, markNotificationRead } from "../../account/account-api";
import { createWorkspace, listAccountWorkspaces } from "../workspace-project-api";
import { createDemoWorkspace, workspaceList } from "../demo-workspaces";
import { listPersonalProjectPreviews } from "../useWorkspaceProject";
import useWorkspaceUpdates from "../useWorkspaceUpdates";
import WorkspaceHomeHero from "./WorkspaceHomeHero";
import styles from "../styles/WorkspaceHomeContent.module.css";

export default function WorkspaceHomeMain({ children }) {
    const { session } = useAuth();
    const Home = session.isReal ? RealWorkspaceHome : DemoWorkspaceHome;
    return <Home key={session.user.id} user={session.user}>{children}</Home>;
}

function loadRealNotifications(signal) {
    return getNotifications({ page: 0, unreadOnly: false, signal });
}

function RealWorkspaceHome({ children, user }) {
    const { t } = useLocale();
    const resource = useRefreshableResource(loadWorkspaces);
    const notifResource = useRefreshableResource(loadRealNotifications);
    const [announcement, setAnnouncement] = useState("");
    const [projectSummaries, setProjectSummaries] = useState({});
    const workspaces = useMemo(
        () => (resource.data ?? []).map((row) => ({
            ...row,
            role: row.ownerId === user.id ? "Owner" : "Member",
            createdBy: row.ownerId === user.id ? "You" : "Workspace owner",
        })),
        [resource.data, user.id],
    );

    const workspaceIdsKey = useMemo(
        () => workspaces.map((ws) => ws.id).filter(Boolean).slice(0, 8).join(","),
        [workspaces],
    );

    useEffect(() => {
        if (!workspaceIdsKey) return;
        const controller = new AbortController();
        const ids = workspaceIdsKey.split(",");
        Promise.allSettled(ids.map(async (id) => [id, await fetchProjects(id, { signal: controller.signal })])).then((results) => {
            if (controller.signal.aborted) return;
            const next = {};
            for (const res of results) {
                if (res.status === "fulfilled") {
                    const [id, projects] = res.value;
                    if (Array.isArray(projects) && projects.length > 0) next[id] = projects[0];
                }
            }
            setProjectSummaries(next);
        });
        return () => controller.abort();
    }, [workspaceIdsKey]);

    const handleMarkNotificationRead = useCallback(async (id) => {
        await markNotificationRead(id);
        notifResource.reload();
    }, [notifResource]);

    const handleMarkAllNotificationsRead = useCallback(async () => {
        await markAllNotificationsRead();
        notifResource.reload();
    }, [notifResource]);

    async function saveWorkspace(details) {
        const accepted = await createWorkspace(details);
        setAnnouncement(t("{name} was added to My Workspaces.", { name: accepted.name }));
        resource.reload();
    }

    return (
        <main id="main-content" tabIndex={-1}>
            <WorkspaceHomeHero workspaces={workspaces} onCreate={saveWorkspace} demo={false} />
            <div className={styles.creationAnnouncement} role="status">{announcement}</div>
            {children}
            <WorkspaceHomeContent workspaces={workspaces} currentUser={user} demo={false}
                loading={resource.loading} error={resource.error} onRetry={resource.reload}
                onCreateWorkspace={undefined}
                projectSummaries={projectSummaries}
                realNotifications={notifResource.data ?? []}
                notificationsLoading={notifResource.loading}
                notificationsError={notifResource.error}
                onRetryNotifications={notifResource.reload}
                onMarkNotificationRead={handleMarkNotificationRead}
                onMarkAllNotificationsRead={handleMarkAllNotificationsRead}>
                <PersonalPreviews user={user} />
            </WorkspaceHomeContent>
        </main>
    );
}

function loadWorkspaces(signal) {
    return listAccountWorkspaces({ signal });
}

function PersonalPreviews({ user }) {
    const { t } = useLocale();
    useWorkspaceUpdates();
    const previews = listPersonalProjectPreviews(user);
    if (!previews.length) return null;
    return (
        <section aria-labelledby="personal-previews-title">
            <h2 id="personal-previews-title">{t("Personal previews")}</h2>
            <ul>
                {previews.map(({ workspace, project }) => (
                    <li key={workspace.slug}>
                        <Link href={`/w/${encodeURIComponent(workspace.slug)}/projects?preview=personal`}>
                            {project.name} · {t("Personal preview")}
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function DemoWorkspaceHome({ children, user }) {
    const { t } = useLocale();
    useWorkspaceUpdates();
    const workspaces = workspaceList(user.email);
    const [announcement, setAnnouncement] = useState("");

    async function saveWorkspace(workspace) {
        await createDemoWorkspace(user, workspace);
        setAnnouncement(t("{name} was added to My Workspaces for this preview.", { name: workspace.name }));
    }

    return (
        <main id="main-content" tabIndex={-1}>
            <WorkspaceHomeHero workspaces={workspaces} onCreate={saveWorkspace} />
            <div className={styles.creationAnnouncement} role="status">{announcement}</div>
            {children}
            <WorkspaceHomeContent workspaces={workspaces} currentUser={user} />
        </main>
    );
}
