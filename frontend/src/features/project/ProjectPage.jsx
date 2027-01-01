"use client";

import { ArrowLeft, ArrowRight, FolderOpen } from "lucide-react";
import Link from "next/link";
import { useLocale } from "../appearance/LocaleProvider";
import { useAuth } from "../auth/components/AuthProvider";
import { isProjectManager, pendingProjectManager, projectMemberRole, readProject, sampleProject, workspaceList } from "../workspace-home/demo-workspaces";
import useWorkspaceUpdates from "../workspace-home/useWorkspaceUpdates";
import WorkspaceHomeNavbar from "../workspace-home/components/WorkspaceHomeNavbar";
import workspaceStyles from "../workspace-home/styles/WorkspaceHomeNavbar.module.css";
import ProjectNavigation from "./ProjectNavigation";
import ProjectOverview from "./overview/ProjectOverview";
import ProjectRequirements from "./requirements/ProjectRequirements";
import ProjectMembers from "./members/ProjectMembers";
import { connectPersonalProject } from "./members/project-invitations-api";
import ProjectBacklog from "./backlog/ProjectBacklog";
import ProjectGantt from "./gantt/ProjectGantt";
import ProjectControlTower from "./control-tower/ProjectControlTower";
import { readDemoBacklog } from "./backlog/sample-backlog";
import LoadingState from "../../components/ui/LoadingState";
import ErrorState from "../../components/ui/ErrorState";
import EmptyState from "../../components/ui/EmptyState";
import { formatUiError } from "../../components/ui/uiStateHelpers";
import useWorkspaceProject, { listPersonalProjectPreviews } from "../workspace-home/useWorkspaceProject";
import { projectMembersWithProfiles } from "../workspace-home/workspace-project-api";
import useResource from "../governance/useResource";
import ProjectGitHub from "./github/ProjectGitHub";
import ProjectReports from "./reports/ProjectReports";
import ProjectChat from "./tools/ProjectChat";
import ProjectAIAssistant from "./ai/ProjectAIAssistant";
import { ProjectAiSettings } from "./ai/ProjectAiAccess";
import ProjectPlanning from "../governance/ProjectPlanning";
import ProjectSettings from "../governance/ProjectSettings";
import WorkspaceGovernance from "../governance/WorkspaceGovernance";
import ProjectCapacity from "../governance/ProjectCapacity";
import ClientPortal from "../governance/ClientPortal";
import ClientPortalShell from "../governance/ClientPortalShell";
import clientPortalStyles from "../governance/ClientPortal.module.css";
import { availableProjectLinks, projectHref as routeToProject } from "./project-routes";
import { resolveMemberPosition } from "./shared/project-specialties";
import styles from "./ProjectPage.module.css";

export default function ProjectPage(props) {
    const { session } = useAuth();
    const scope = JSON.stringify([session.user.id, props.slug]);
    if (session.isReal) {
        return props.personalPreview
            ? <PersonalProjectPreview key={scope} {...props} user={session.user} />
            : <RealProjectPage key={scope} {...props} user={session.user} />;
    }
    return <DemoProjectPage key={scope} {...props} session={session} />;
}

function RealProjectPage({ slug, section, user, projectSelection, linkedTaskId, focusLinkedComments, openScheduleProposals }) {
    const { t } = useLocale();
    const { connection, loading, error, retry } = useWorkspaceProject(slug, user.id);
    const showProfiles = connection?.roles.length && !connection.isClientOnly &&
        ["Overview", "Requirements", "Backlog", "Board", "Sprints", "Gantt", "Milestones", "Control Tower", "GitHub", "Reports", "Chat"].includes(section);
    const roster = useResource(showProfiles ? `/api/v1/workspaces/${encodeURIComponent(connection.workspace.id)}/members` : null);
    const projectHref = routeToProject(slug);
    const setupHref = `/w/${encodeURIComponent(slug)}/setup`;

    if (loading) return <ProjectLanding><LoadingState label={t("Loading project…")} /></ProjectLanding>;
    if (error) {
        return (
            <ProjectLanding>
                <ErrorState {...formatUiError(error, "Unable to load this project.")}
                    onRetry={[401, 403, 404].includes(error.status) ? undefined : retry} />
            </ProjectLanding>
        );
    }
    if (!connection) {
        return <ProjectLanding><EmptyState title="Workspace not found"
            description="This address does not match a workspace on your account." /></ProjectLanding>;
    }
    const { workspace, workspaces, project, isOwner, isProjectCreator = Boolean(project && (project.createdBy ?? workspace.ownerId) === user.id), roles, isClientOnly, activeMembers } = connection;
    if (projectSelection?.project && project?.id !== projectSelection.project) {
        return <ProjectLanding><EmptyState title="Project unavailable"
            description="This link is no longer associated with a project in this workspace." /></ProjectLanding>;
    }
    const isAiSection = section === "AI settings" || section === "AI policy";
    const initialAiTab = section === "AI policy" ? "policy" : "connections";
    if (isOwner && isAiSection && (!project || !roles.length || isClientOnly)) {
        return <div className={workspaceStyles.workspaceHome}>
            <WorkspaceHomeNavbar onSetupPage />
            <ProjectAiSettings
                key={workspace.id}
                workspace={workspace}
                project={project}
                roles={isClientOnly ? [] : roles}
                isOwner
                initialTab={initialAiTab}
            />
        </div>;
    }
    if (isProjectCreator && project && section === "AI Assistant" && (!roles.length || isClientOnly)) {
        return <div className={workspaceStyles.workspaceHome}>
            <WorkspaceHomeNavbar onSetupPage />
            <ProjectAIAssistant workspaceId={workspace.id} projectId={project.id} project={project}
                userId={user.id} currentUserName={user.displayName} currentUserAvatarKey={user.avatarKey} />
        </div>;
    }
    if (isOwner && section === "Workspace members" && (!project || !roles.length || isClientOnly)) {
        return <div className={workspaceStyles.workspaceHome}>
            <WorkspaceHomeNavbar onSetupPage />
            <WorkspaceGovernance workspaceId={workspace.id} userId={user.id} onTransfer={retry} />
        </div>;
    }
    if (!project) {
        return (
            <ProjectLanding setupHref={isOwner ? setupHref : undefined}>
                <EmptyState title="No project yet" description={isOwner
                    ? "Create a project in Workspace Setup." : "The workspace owner can create a project here."} />
            </ProjectLanding>
        );
    }
    if (roles.length === 0) {
        return <ProjectAssignmentEntry connection={connection} user={user} section={section} onAccepted={retry} />;
    }
    const profiles = new Map(roster.data?.map((profile) => [profile.userId, profile]));
    const members = activeMembers.map((member) => ({
        ...member,
        displayName: profiles.get(member.userId)?.displayName ?? member.displayName,
        email: profiles.get(member.userId)?.email ?? member.email,
        avatarKey: profiles.get(member.userId)?.avatarKey ?? member.avatarKey ?? null,
    }));
    const tools = { workspaceId: workspace.id, projectId: project.id, workspace,
        userId: user.id, roles, project, members, slug };
    if (isClientOnly) {
        if (["Overview", "Client portal"].includes(section)) {
            return (
                <ClientPortalShell isOwner={isOwner} workspace={workspace} project={project} slug={slug} section="Client portal">
                    <ClientPortal {...tools} chatHref={routeToProject(slug, "chat")} />
                </ClientPortalShell>
            );
        }
        if (section === "Chat") {
            return (
                <ClientPortalShell isOwner={isOwner} workspace={workspace} project={project} slug={slug} section="Chat">
                    <main className={clientPortalStyles.chatShellBody} id="main-content" tabIndex={-1}>
                        <div className={clientPortalStyles.chatBackBar}>
                            <Link className={clientPortalStyles.secondaryAction} href={`${projectHref}?section=client`}>
                                <ArrowLeft size={15} aria-hidden="true" />
                                <span>{t("Client portal")}</span>
                            </Link>
                        </div>
                        <ProjectChat
                            workspaceId={workspace.id}
                            projectId={project.id}
                            userId={user.id}
                            currentUserName={user.displayName}
                            currentUserAvatarKey={user.avatarKey}
                            roles={roles}
                            requestedChannel={projectSelection?.channel}
                        />
                    </main>
                </ClientPortalShell>
            );
        }
        return (
            <ClientPortalShell isOwner={isOwner} workspace={workspace} project={project} slug={slug} section="Client portal">
                <main className={clientPortalStyles.chatShellBody} id="main-content" tabIndex={-1}>
                    <EmptyState
                        title="Project access required"
                        description="This page is reserved for internal project members."
                        actionLabel="Open client portal"
                        actionHref={`${projectHref}?section=client`}
                    />
                </main>
            </ClientPortalShell>
        );
    }
    const sectionLinks = availableProjectLinks(slug, roles, isOwner, isProjectCreator);
    const currentMember = activeMembers.find((member) => (member.userId ?? member.id) === user.id);
    const currentPosition = resolveMemberPosition(currentMember);
    return (
        <ProjectNavigation workspace={workspace} project={project} workspaces={workspaces}
            section={isAiSection ? "AI settings" : section} sectionLinks={sectionLinks} roles={roles} positionName={currentPosition}>
            {section === "Overview" ? (
                <ProjectOverview project={project} projectHref={projectHref} sectionLinks={sectionLinks}
                    workspaceId={workspace.id} projectId={project.id} members={members}
                    roles={roles} positionName={currentPosition}
                    hasProjectManager={activeMembers.some((member) => member.roles.includes("PM"))} />
            ) : section === "Members" ? (
                <RealProjectMembers connection={connection} user={user} onMemberRemoved={retry} />
            ) : section === "Requirements" ? (
                <ProjectRequirements {...tools} canEdit={roles.includes("PM")} />
            ) : section === "Backlog" ? (
                <ProjectBacklog key="real-backlog" {...tools} view="backlog" currentUser={user}
                    linkedTaskId={projectSelection?.task ?? linkedTaskId}
                    focusLinkedComments={focusLinkedComments}
                    sprintsHref={sectionLinks.Sprints} />
            ) : section === "Board" ? (
                <ProjectBacklog key="real-board" {...tools} view="board" currentUser={user}
                    linkedTaskId={projectSelection?.task ?? linkedTaskId}
                    focusLinkedComments={focusLinkedComments}
                    sprintsHref={sectionLinks.Sprints} />
            ) : section === "Sprints" ? (
                <ProjectBacklog key="real-sprints" {...tools} view="sprints" currentUser={user}
                    sprintsHref={sectionLinks.Sprints} />
            ) : section === "AI Planning" && sectionLinks["AI Planning"] ? (
                <ProjectPlanning key={projectSelection?.proposal ?? "planning"} {...tools} requestedProposal={projectSelection?.proposal} />
            ) : section === "Gantt" ? (
                <ProjectGantt key="real-gantt" {...tools} currentUser={user}
                    planningHref={sectionLinks["AI Planning"]}
                    openScheduleProposals={openScheduleProposals}
                    scheduleTaskId={linkedTaskId ?? projectSelection?.task} />
            ) : section === "Milestones" && sectionLinks.Milestones ? (
                <ProjectGantt key="real-milestones" {...tools} currentUser={user}
                    planningHref={sectionLinks["AI Planning"]}
                    initialMilestonesOpen />
            ) : section === "Control Tower" ? (
                <ProjectControlTower {...tools} currentUser={user}
                    planningHref={sectionLinks["AI Planning"]} />
            ) : section === "GitHub" ? (
                <ProjectGitHub {...tools} />
            ) : section === "Reports" ? (
                <ProjectReports {...tools} />
            ) : section === "AI Assistant" && isProjectCreator ? (
                <ProjectAIAssistant workspaceId={workspace.id} projectId={project.id} project={project}
                    userId={user.id} currentUserName={user.displayName} currentUserAvatarKey={user.avatarKey}
                    sectionLinks={sectionLinks} />
            ) : section === "Chat" ? (
                <ProjectChat {...tools} currentUserName={user.displayName} currentUserAvatarKey={user.avatarKey}
                    currentPosition={currentPosition} onSpecialtyChange={retry} requestedChannel={projectSelection?.channel}
                    aiAssistantHref={sectionLinks["AI Assistant"]} />
            ) : section === "Client portal" && sectionLinks[section] ? (
                <ClientPortal {...tools} chatHref={sectionLinks.Chat} projectHref={projectHref} />
            ) : section === "Settings" ? (
                <ProjectSettings {...tools} onAccepted={retry} />
            ) : isAiSection && sectionLinks["AI settings"] ? (
                <ProjectAiSettings
                    key={project.id}
                    workspace={workspace}
                    project={project}
                    roles={roles}
                    isOwner={isOwner}
                    initialTab={initialAiTab}
                />
            ) : section === "Workspace members" && sectionLinks[section] ? (
                <WorkspaceGovernance {...tools} onTransfer={retry} />
            ) : section === "Capacity" && sectionLinks.Capacity ? (
                <ProjectCapacity {...tools} />
            ) : (
                <main className={styles.page} id="main-content" tabIndex={-1}>
                    <EmptyState title={`${section} is unavailable`}
                        description="Your project role does not provide access to this section."
                        actionLabel="Project overview" actionHref={projectHref} />
                </main>
            )}
        </ProjectNavigation>
    );
}

function ProjectAssignmentEntry({ connection, user, section, onAccepted }) {
    const { t } = useLocale();
    const userId = user.id;
    const { workspace, project, isOwner, roles } = connection;
    const path = `/api/v1/workspaces/${encodeURIComponent(workspace.id)}/projects/${encodeURIComponent(project.id)}/pm-assignments/current`;
    const assignment = useResource(isOwner ? null : path);
    const canOpen = isOwner || (assignment.data?.candidateUserId === userId && assignment.data.status === "PENDING");
    if (section === "Members" && isOwner) {
        return <div className={workspaceStyles.workspaceHome}>
            <WorkspaceHomeNavbar onSetupPage />
            <RealProjectMembers connection={connection} user={user}
                onMemberRemoved={onAccepted} />
        </div>;
    }
    if (section === "Settings" && canOpen) {
        return <div className={workspaceStyles.workspaceHome}>
            <WorkspaceHomeNavbar onSetupPage />
            <ProjectSettings workspaceId={workspace.id} projectId={project.id} roles={roles} userId={userId}
                workspace={workspace} onAccepted={onAccepted} />
        </div>;
    }
    return <ProjectLanding>
        {isOwner && <>
            <Link className="devsphere-button" href={routeToProject(workspace.slug, "workspace-members")}>{t("Workspace members")}</Link>
            <Link className="devsphere-button" href={routeToProject(workspace.slug, "members")}>{t("Project invitations")}</Link>
        </>}
        {assignment.pending ? <LoadingState label="Checking project access…" /> :
            <EmptyState title="Project access required" description="An active project role is required to open this project."
                actionLabel={canOpen ? "Open project settings" : undefined}
                actionHref={canOpen ? routeToProject(workspace.slug, "settings") : undefined} />}
    </ProjectLanding>;
}

function RealProjectMembers({ connection, user, onMemberRemoved }) {
    const roster = useResource(`/api/v1/workspaces/${encodeURIComponent(connection.workspace.id)}/members`);
    const { t } = useLocale();
    if (roster.pending || roster.error) {
        return <main id="main-content" tabIndex={-1} className={styles.page}>
            {roster.pending ? <LoadingState label={t("Loading project members…")} /> :
                <ErrorState {...formatUiError(roster.error, t("Unable to load project members."))}
                    onRetry={roster.error.status === 403 ? undefined : roster.reload} />}
        </main>;
    }

    const members = projectMembersWithProfiles(connection, roster.data);
    return <ProjectMembers workspace={members.workspace} project={members.project}
        connection={members} currentUser={user} canManage={connection.canManage} onMemberRemoved={onMemberRemoved} />;
}

function PersonalProjectPreview({ slug, section, user }) {
    useWorkspaceUpdates();
    const { connection } = useWorkspaceProject(slug, user.id);
    const preview = listPersonalProjectPreviews(user).find(({ workspace }) => workspace.slug === slug);
    if (!preview) {
        return <ProjectLanding><EmptyState title="Personal preview unavailable"
            description="This browser has no saved project preview for your account at this address." /></ProjectLanding>;
    }
    const { workspace, project } = preview;
    const projectHref = `/w/${encodeURIComponent(slug)}/projects?preview=personal`;
    const sectionLinks = { Overview: projectHref, Members: `${projectHref}&section=members` };
    const currentSection = section === "Members" ? "Members" : "Overview";
    return (
        <ProjectNavigation workspace={workspace} project={project} workspaces={[workspace]}
            section={currentSection} sectionLinks={sectionLinks}>
            <div className={styles.page}>
                <p role="status">Personal preview</p>
                <Link className="devsphere-button" href={connection?.roles.length
                    ? routeToProject(slug) : "/workspace-home#my-workspaces"}>
                    {connection?.roles.length ? "Open live project" : "Open your workspaces"}
                </Link>
            </div>
            {currentSection === "Members" ? (
                <ProjectMembers workspace={workspace} project={project} currentUser={user}
                    canManage previewInvitesSlug={slug}
                    connect={(isCurrent) => connectPersonalProject(workspace, project, user.id, isCurrent)} />
            ) : <ProjectOverview project={project} projectHref={projectHref} sectionLinks={sectionLinks} />}
        </ProjectNavigation>
    );
}

function ProjectLanding({ children, setupHref }) {
    const { t } = useLocale();
    return (
        <div className={workspaceStyles.workspaceHome}>
            <WorkspaceHomeNavbar onSetupPage />
            <main className={styles.page} id="main-content" tabIndex={-1}>
                <section className={styles.panel} aria-label={t("Project access")}>
                    {children}
                    <div className={styles.actions}>
                        <Link href="/workspace-home#my-workspaces" className={`devsphere-button ${styles.workspaceHomeLink}`}>
                            <ArrowLeft size={16} aria-hidden="true" /> {t("Workspace Home")}
                        </Link>
                        {setupHref && <Link href={setupHref} className="devsphere-button devsphere-button-primary">
                            {t("Continue setup")} <ArrowRight size={16} aria-hidden="true" />
                        </Link>}
                    </div>
                </section>
            </main>
        </div>
    );
}

function DemoProjectPage({ slug, section: requestedSection, linkedTaskId, focusLinkedComments, localGanttSubject, openScheduleProposals, session }) {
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

    const demoRole = canEdit ? "PM" : member && project ? projectMemberRole(project, member).toUpperCase() : null;
    const demoRoles = demoRole ? [demoRole] : [];
    if (workspace?.status === "ACTIVE" && project) {
        return (
            <ProjectNavigation key={slug} workspace={workspace} project={project} workspaces={workspaces}
                section={section} canViewBoard={canViewBoard} canViewControlTower={canEdit} roles={demoRoles}>
                {section === "Overview" ? (
                    <ProjectOverview project={project} projectHref={`/w/${encodeURIComponent(slug)}/projects`}
                        backlogCount={readDemoBacklog(storageEmail, slug, isSampleProject, shared).length}
                        roles={demoRoles} />
                ) : section === "Members" ? (
                    <ProjectMembers workspace={workspace} project={project} currentUser={session.user}
                        canManage={canEdit} />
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
                ) : section === "GitHub" ? (
                    <ProjectGitHub slug={slug} canManage={canEdit} roles={demoRoles} />
                ) : section === "Reports" ? (
                    <ProjectReports project={project} slug={slug} />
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
