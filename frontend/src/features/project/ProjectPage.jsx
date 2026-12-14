"use client";

import { ArrowLeft, ArrowRight, FolderOpen } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { isAuthMock } from "../auth/api";
import { useAuth } from "../auth/components/AuthProvider";
import { isProjectManager, pendingProjectManager, projectMemberRole, readProject, sampleProject, sampleWorkspaces, workspaceList } from "../workspace-home/demo-workspaces";
import useWorkspaceUpdates from "../workspace-home/useWorkspaceUpdates";
import WorkspaceHomeNavbar from "../workspace-home/components/WorkspaceHomeNavbar";
import workspaceStyles from "../workspace-home/styles/WorkspaceHomeNavbar.module.css";
import ProjectNavigation from "./ProjectNavigation";
import ProjectOverview from "./overview/ProjectOverview";
import ProjectRequirements from "./requirements/ProjectRequirements";
import ProjectMembers from "./members/ProjectMembers";
import { connectPersonalProject, discoverProject, matchesPersonalProject } from "./members/project-invitations-api";
import ProjectBacklog from "./backlog/ProjectBacklog";
import ProjectGantt from "./gantt/ProjectGantt";
import ProjectControlTower from "./control-tower/ProjectControlTower";
import { readDemoBacklog } from "./backlog/sample-backlog";
import styles from "./ProjectPage.module.css";

export default function ProjectPage({ slug, section: requestedSection, linkedTaskId, focusLinkedComments, localGanttSubject, openScheduleProposals }) {
    const { session } = useAuth();
    const email = session.user.email || "";
    useWorkspaceUpdates();
    const workspaces = workspaceList(email);
    const workspace = workspaces.find((item) => item.slug === slug);
    const canContinueSetup = workspace?.status === "SETUP_INCOMPLETE" && workspace.role === "Owner";
    const savedProject = workspace && readProject(email, slug);
    const pendingPm = canContinueSetup ? pendingProjectManager(savedProject) : null;
    const project = workspace?.status === "ACTIVE" ? savedProject ?? sampleProject(slug) : pendingPm ? savedProject : null;
    const isSampleProject = workspace?.isSampleProject || (!savedProject && slug === "devsphere");
    const storageEmail = workspace?.projectStorageEmail ?? workspace?.ownerEmail ?? email;
    const shared = Boolean(workspace?.ownerEmail);
    const canEdit = isProjectManager(project, workspace, session.user);
    const localGantt = canEdit && localGanttSubject === email;
    const member = workspace?.members?.find((entry) => entry.status === "ACTIVE" && entry.email?.toLowerCase() === email.toLowerCase());
    const canViewBoard = canEdit || Boolean(member && project && projectMemberRole(project, member) === "Developer");
    const sectionAllowed = requestedSection === "Control Tower" ? canEdit
        : !["Board", "Gantt"].includes(requestedSection) || canViewBoard;
    const section = sectionAllowed ? requestedSection : "Overview";
    const [discovery, setDiscovery] = useState(null);
    const discoveryKey = JSON.stringify([slug, session.user.id, requestedSection]);
    const needsDiscovery = !isAuthMock && (section === "Members" || !project);
    const discovered = needsDiscovery && discovery?.key === discoveryKey ? discovery : null;

    useEffect(() => {
        if (!needsDiscovery) return;
        let active = true;
        discoverProject(slug, session.user.id).then(
            (connection) => { if (active) setDiscovery({ key: discoveryKey, connection }); },
            (error) => { if (active) setDiscovery({ key: discoveryKey, error: error.message }); },
        );
        return () => { active = false; };
    }, [discoveryKey, needsDiscovery, session.user.id, slug]);

    const real = discovered?.connection?.project ? discovered.connection : null;
    const localWorkspaceOwner = workspace?.ownerEmail?.toLowerCase() === email.toLowerCase();
    const personalPreview = !isAuthMock && savedProject && localWorkspaceOwner && canEdit
        && !isSampleProject && !sampleWorkspaces.some((item) => item.slug === slug);
    const matchingPreview = personalPreview && matchesPersonalProject(real, savedProject.projectKey, session.user.id);
    const canConnect = personalPreview && discovered && !discovered.error && !real
        && (!discovered.connection || discovered.connection.workspace.ownerId === session.user.id);

    const content = (
        <main className={styles.page}>
            <section className={styles.panel} aria-labelledby="project-title">
                <header className={styles.detailsHeader}>
                    <div className={styles.projectHeading}>
                        <p>{workspace?.name || "Project"}</p>
                        <h1 id="project-title">
                            <FolderOpen size={22} aria-hidden="true" />
                            {project ? `${project.name} · ${project.projectKey}` : "Project unavailable"}
                        </h1>
                    </div>
                    {project && <span className={styles.statusBadge}>{project.status === "PLANNING" ? "Planning" : project.status}</span>}
                </header>

                {pendingPm ? (
                    <p>Pending acceptance from {pendingPm.displayName}.</p>
                ) : (
                    <p>{canContinueSetup ? "Complete Project Setup to open this project." : "This workspace has no project available to open."}</p>
                )}

                <div className={styles.actions}>
                    <Link href="/workspace-home#my-workspaces" className={`devsphere-button ${styles.workspaceHomeLink}`}>
                        <ArrowLeft size={16} aria-hidden="true" /> Workspace Home
                    </Link>
                    {canContinueSetup && (
                        <Link href={`/w/${encodeURIComponent(slug)}/setup`} className="devsphere-button devsphere-button-primary">
                            Continue setup <ArrowRight size={16} aria-hidden="true" />
                        </Link>
                    )}
                </div>
            </section>
        </main>
    );

    if (real && (section === "Members" || !project)) {
        const projectSection = section === "Members" ? "Members" : "Overview";
        return (
            <ProjectNavigation workspace={real.workspace} project={real.project} workspaces={[real.workspace]}
                section={projectSection} canViewBoard={false} canViewControlTower={false}>
                {projectSection === "Members"
                    ? <ProjectMembers key={discoveryKey} workspace={real.workspace} project={real.project}
                        currentUser={session.user} canManage={real.canManage} connection={real}
                        previewInvitesSlug={matchingPreview ? slug : undefined}
                        connectionMessage={personalPreview && !matchingPreview
                            ? "This server project differs from your browser preview. Preview invitations cannot be sent from this project." : ""} />
                    : <ProjectOverview project={real.project} projectHref={`/w/${encodeURIComponent(slug)}/projects`} backlogCount={0} />}
            </ProjectNavigation>
        );
    }

    if (workspace?.status === "ACTIVE" && project) {
        return (
            <ProjectNavigation key={slug} workspace={workspace} project={project} workspaces={workspaces}
                section={section} canViewBoard={canViewBoard} canViewControlTower={canEdit}>
                {section === "Overview" ? (
                    <ProjectOverview project={project} projectHref={`/w/${encodeURIComponent(slug)}/projects`} backlogCount={readDemoBacklog(storageEmail, slug, isSampleProject, shared).length} />
                ) : section === "Members" ? (
                    <ProjectMembers key={discoveryKey} workspace={workspace} project={project} currentUser={session.user}
                        canManage={isAuthMock ? canEdit : Boolean(canConnect)} previewInvitesSlug={personalPreview ? slug : undefined}
                        connect={canConnect ? () => connectPersonalProject(workspace, project, session.user.id) : undefined}
                        connectionMessage={!isAuthMock && (!discovered ? "Checking project access…" : discovered.error
                            || (!canConnect ? "This project is a browser preview. Email invitations require a verified project manager." : ""))} />
                ) : section === "Requirements" ? (
                    <ProjectRequirements
                        userEmail={storageEmail}
                        shared={shared}
                        slug={slug}
                        isSampleProject={isSampleProject}
                        canEdit={canEdit}
                    />
                ) : section === "Control Tower" ? (
                    <ProjectControlTower key={JSON.stringify([slug, storageEmail, shared])} project={project} storageEmail={storageEmail}
                        currentUser={session.user} members={workspace.members ?? []} slug={slug} shared={shared} isSampleProject={isSampleProject}
                        localBackend={localGantt} />
                ) : section === "Gantt" ? (
                    <ProjectGantt key={JSON.stringify([slug, email, storageEmail, shared, linkedTaskId])}
                        currentUser={session.user} storageEmail={storageEmail} shared={shared} slug={slug} project={project}
                        members={workspace.members ?? []} developerId={member?.id} canEdit={canEdit} isSampleProject={isSampleProject}
                        scheduleTaskId={linkedTaskId} localBackend={localGantt} openScheduleProposals={openScheduleProposals} />
                ) : (
                    <ProjectBacklog key={JSON.stringify([section, linkedTaskId, focusLinkedComments])} view={section === "Board" ? "board" : "backlog"}
                        linkedTaskId={canViewBoard ? linkedTaskId : null}
                        focusLinkedComments={focusLinkedComments}
                        currentUser={session.user} storageEmail={storageEmail} shared={shared} slug={slug} project={project}
                        members={workspace.members ?? []} canEdit={canEdit} isSampleProject={isSampleProject} localGantt={localGantt} />
                )}
            </ProjectNavigation>
        );
    }

    return (
        <div className={workspaceStyles.workspaceHome}>
            <WorkspaceHomeNavbar onSetupPage />
            {needsDiscovery && !discovered ? <p role="status">Loading project…</p>
                : discovered?.error ? <p role="alert">{discovered.error}</p> : content}
        </div>
    );
}
