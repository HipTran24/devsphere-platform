"use client";

import { ArrowLeft, ArrowRight, FolderOpen } from "lucide-react";
import Link from "next/link";
import { useAuth } from "../auth/components/AuthProvider";
import { isProjectManager, pendingProjectManager, projectMemberRole, readProject, sampleProject, workspaceList } from "../workspace-home/demo-workspaces";
import useWorkspaceUpdates from "../workspace-home/useWorkspaceUpdates";
import WorkspaceHomeNavbar from "../workspace-home/components/WorkspaceHomeNavbar";
import workspaceStyles from "../workspace-home/styles/WorkspaceHomeNavbar.module.css";
import ProjectNavigation from "./ProjectNavigation";
import ProjectOverview from "./overview/ProjectOverview";
import ProjectRequirements from "./requirements/ProjectRequirements";
import ProjectMembers from "./members/ProjectMembers";
import ProjectBacklog from "./backlog/ProjectBacklog";
import ProjectGantt from "./gantt/ProjectGantt";
import ProjectControlTower from "./control-tower/ProjectControlTower";
import ProjectReports from "./reports/ProjectReports";
import ProjectGitHub from "./github/ProjectGitHub";
import { readDemoBacklog } from "./backlog/sample-backlog";
import styles from "./ProjectPage.module.css";

export default function ProjectPage({ slug, section: requestedSection, linkedTaskId, focusLinkedComments, localGanttSubject, openScheduleProposals, reportsPreview, githubAccountResult }) {
    const { session } = useAuth();
    const email = session.user.email;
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
    const memberRole = member && projectMemberRole(project, member);
    const canViewBoard = canEdit || Boolean(project && memberRole === "Developer");
    const sectionAllowed = ["Control Tower", "Reports"].includes(requestedSection) ? canEdit
        : !["Board", "Gantt", "GitHub"].includes(requestedSection) || canViewBoard;
    const section = sectionAllowed ? requestedSection : "Overview";

    if (project && memberRole === "Client" && !canEdit) {
        return <main className={styles.page}>
            <section className={styles.panel} aria-labelledby="client-access-title">
                <header className={styles.detailsHeader}>
                    <div className={styles.projectHeading}>
                        <h1 id="client-access-title">Client access</h1>
                        <p>Open the Client Portal to view published milestones and submit your review.</p>
                    </div>
                </header>
                <Link className="devsphere-button" href={`/w/${encodeURIComponent(slug)}/client`}>Open Client Portal</Link>
            </section>
        </main>;
    }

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

    if (workspace?.status === "ACTIVE" && project) {
        return (
            <ProjectNavigation key={slug} workspace={workspace} project={project} workspaces={workspaces}
                section={section} canViewBoard={canViewBoard} canManageProject={canEdit}>
                {section === "Overview" ? (
                    <ProjectOverview project={project} projectHref={`/w/${encodeURIComponent(slug)}/projects`} backlogCount={readDemoBacklog(storageEmail, slug, isSampleProject, shared).length} />
                ) : section === "Members" ? (
                    <ProjectMembers workspace={workspace} project={project} currentUser={session.user} canManage={canEdit} />
                ) : section === "Requirements" ? (
                    <ProjectRequirements
                        userEmail={storageEmail}
                        shared={shared}
                        slug={slug}
                        isSampleProject={isSampleProject}
                        canEdit={canEdit}
                    />
                ) : section === "GitHub" ? (
                    <ProjectGitHub slug={slug} canManage={canEdit} accountResult={githubAccountResult} />
                ) : section === "Reports" ? (
                    <ProjectReports key={JSON.stringify([slug, email, storageEmail, shared, reportsPreview])} project={project}
                        email={email} storageEmail={storageEmail} slug={slug} shared={shared}
                        isSampleProject={isSampleProject} localBackend={localGantt} reportsPreview={reportsPreview} />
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
            {content}
        </div>
    );
}
