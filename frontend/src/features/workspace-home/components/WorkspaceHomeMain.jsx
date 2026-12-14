"use client";

import { useEffect, useState } from "react";
import WorkspaceHomeContent from "./WorkspaceHomeContent";
import { useAuth } from "../../auth/components/AuthProvider";
import { listAccountWorkspaces } from "../../project/members/project-invitations-api";
import { createDemoWorkspace, workspaceList } from "../demo-workspaces";
import useWorkspaceUpdates from "../useWorkspaceUpdates";
import WorkspaceHomeHero from "./WorkspaceHomeHero";
import styles from "../styles/WorkspaceHomeContent.module.css";

export default function WorkspaceHomeMain({ children }) {
    const { session } = useAuth();
    const userEmail = session.user.email || "";
    useWorkspaceUpdates();
    const [accountSpaces, setAccountSpaces] = useState(null);
    const userId = session.user.id;
    useEffect(() => {
        if (!session.isReal) return;
        let active = true;
        listAccountWorkspaces().then(
            (rows) => { if (active) setAccountSpaces({ userId, rows }); },
            () => { if (active) setAccountSpaces({ userId, rows: [] }); },
        );
        return () => { active = false; };
    }, [session.isReal, userId]);
    const localWorkspaces = workspaceList(userEmail);
    const realWorkspaces = (accountSpaces?.userId === userId ? accountSpaces.rows : []).filter((row) =>
        !localWorkspaces.some((preview) => preview.slug === row.slug)).map((row) => ({
        ...row, role: row.ownerId === userId ? "Owner" : "Member",
        createdBy: row.ownerId === userId ? session.user.displayName : "Workspace owner",
    }));
    const workspaces = [...realWorkspaces, ...localWorkspaces];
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
