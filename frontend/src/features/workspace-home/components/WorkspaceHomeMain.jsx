"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import WorkspaceHomeContent from "./WorkspaceHomeContent";
import { useAuth } from "../../auth/components/AuthProvider";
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

function RealWorkspaceHome({ children, user }) {
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState(null);
    const [creation, setCreation] = useState(null);
    const current = result?.attempt === attempt ? result : null;

    useEffect(() => {
        let active = true;
        listAccountWorkspaces().then(
            (rows) => { if (active) setResult({ attempt, rows }); },
            (error) => { if (active) setResult({ attempt, error }); },
        );
        return () => { active = false; };
    }, [attempt]);

    const rows = current?.rows ?? [];
    const created = creation?.attempt === attempt ? creation.workspaces : [];
    const workspaces = [...created, ...rows.filter((row) => !created.some(({ id }) => id === row.id))].map((row) => ({
        ...row,
        role: row.ownerId === user.id ? "Owner" : "Member",
        createdBy: row.ownerId === user.id ? "You" : "Workspace owner",
    }));

    async function saveWorkspace(details) {
        const accepted = await createWorkspace(details);
        setCreation((previous) => ({
            attempt,
            workspaces: [accepted, ...(previous?.attempt === attempt ? previous.workspaces : [])],
            announcement: `${accepted.name} was added to My Workspaces.`,
        }));
    }

    return (
        <main id="main-content" tabIndex={-1}>
            <WorkspaceHomeHero workspaces={workspaces} onCreate={saveWorkspace} demo={false} />
            <div className={styles.creationAnnouncement} role="status">{creation?.announcement}</div>
            {children}
            <WorkspaceHomeContent workspaces={workspaces} currentUser={user} demo={false}
                loading={!current} error={current?.error} onRetry={() => setAttempt((previous) => previous + 1)}>
                <PersonalPreviews user={user} />
            </WorkspaceHomeContent>
        </main>
    );
}

function PersonalPreviews({ user }) {
    useWorkspaceUpdates();
    const previews = listPersonalProjectPreviews(user);
    if (!previews.length) return null;
    return (
        <section aria-labelledby="personal-previews-title">
            <h2 id="personal-previews-title">Personal previews</h2>
            <ul>
                {previews.map(({ workspace, project }) => (
                    <li key={workspace.slug}>
                        <Link href={`/w/${encodeURIComponent(workspace.slug)}/projects?preview=personal`}>
                            {project.name} · Personal preview
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function DemoWorkspaceHome({ children, user }) {
    useWorkspaceUpdates();
    const workspaces = workspaceList(user.email);
    const [announcement, setAnnouncement] = useState("");

    async function saveWorkspace(workspace) {
        await createDemoWorkspace(user, workspace);
        setAnnouncement(`${workspace.name} was added to My Workspaces for this preview.`);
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
