"use client";

import { useState } from "react";
import WorkspaceHomeContent from "./WorkspaceHomeContent";
import { useAuth } from "../../auth/components/AuthProvider";
import { createDemoWorkspace, workspaceList } from "../demo-workspaces";
import useWorkspaceUpdates from "../useWorkspaceUpdates";
import WorkspaceHomeHero from "./WorkspaceHomeHero";
import styles from "../styles/WorkspaceHomeContent.module.css";

export default function WorkspaceHomeMain({ children }) {
    const { session } = useAuth();
    const userEmail = session.user.email;
    useWorkspaceUpdates();
    const workspaces = workspaceList(userEmail);
    const [announcement, setAnnouncement] = useState("");

    async function createWorkspace(workspace) {
        await createDemoWorkspace(session.user, workspace);
        setAnnouncement(`${workspace.name} was added to My Workspaces for this preview.`);
    }

    return (
        <main id="main-content" tabIndex={-1}>
            <WorkspaceHomeHero workspaces={workspaces} onCreate={createWorkspace} />
            <div className={styles.creationAnnouncement} role="status">{announcement}</div>
            {children}
            <WorkspaceHomeContent key={userEmail} workspaces={workspaces} currentUser={session.user} />
        </main>
    );
}
