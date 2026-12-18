"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarCheck2, FileCheck2, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import BrandMark from "../../../components/ui/BrandMark";
import LoadingState from "../../../components/ui/LoadingState";
import ThemeControl from "../../appearance/ThemeControl";
import { useLocale } from "../../appearance/LocaleProvider";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import WorkspaceHomeContent from "./WorkspaceHomeContent";
import WorkspaceHomeNavbar from "./WorkspaceHomeNavbar";
import WorkspaceHomeFooter from "./WorkspaceHomeFooter";
import WorkspaceAccountDropdown from "./WorkspaceAccountDropdown";
import { useAuth } from "../../auth/components/AuthProvider";
import { apiFetch, fetchProjects, getProject } from "../../../lib/api-client";
import { getNotifications, markAllNotificationsRead, markNotificationRead } from "../../account/account-api";
import {
    acceptProjectPm,
    createWorkspace,
    declineProjectPm,
    displayRole,
    getCurrentProjectPmAssignment,
    listAccountWorkspaces,
    listReceivedProjectInvitations,
    respondReceivedProjectInvitation,
} from "../workspace-project-api";
import { createDemoWorkspace, workspaceList } from "../demo-workspaces";
import { listPersonalProjectPreviews } from "../useWorkspaceProject";
import useWorkspaceUpdates from "../useWorkspaceUpdates";
import { displayStatus } from "../../governance/WorkflowState";
import WorkspaceHomeHero from "./WorkspaceHomeHero";
import navbarStyles from "../styles/WorkspaceHomeNavbar.module.css";
import styles from "../styles/WorkspaceHomeContent.module.css";
import clientStyles from "../../governance/ClientPortal.module.css";

export default function WorkspaceHomeMain({ children }) {
    const { session } = useAuth();
    const Home = session.isReal ? RealWorkspaceHome : DemoWorkspaceHome;
    return <Home key={session.user.id} user={session.user}>{children}</Home>;
}

function loadRealNotifications(signal) {
    return getNotifications({ page: 0, unreadOnly: false, signal });
}

function loadRealReceivedInvitations(signal) {
    return listReceivedProjectInvitations({ signal });
}

async function loadClientPortfolio(signal) {
    try {
        return await apiFetch("/api/v1/client-portal/portfolio", { signal, cache: "no-store" });
    } catch {
        return { clientOnlyAccount: false, contracts: [] };
    }
}

function ClientContractPortfolio({ contracts }) {
    const { locale, setLocale, t, formatDate, formatNumber, formatPercent } = useLocale();
    return (
        <div className={clientStyles.portfolioShell}>
            <header className={clientStyles.topbar}>
                <div className={clientStyles.topbarLeft}>
                    <span className={clientStyles.brandLink}>
                        <BrandMark size={26} />
                        <span>DevSphere</span>
                    </span>
                    <span className={clientStyles.portalBadge}>
                        <ShieldCheck size={13} aria-hidden="true" />
                        {t("Client Delivery Portal")}
                    </span>
                </div>
                <div className={clientStyles.topbarRight}>
                    <div className={clientStyles.localeSwitch} role="group" aria-label={t("Display language")}>
                        <button type="button" aria-pressed={locale === "en"} onClick={() => setLocale("en")}>EN</button>
                        <button type="button" aria-pressed={locale === "vi"} onClick={() => setLocale("vi")}>VI</button>
                    </div>
                    <ThemeControl inline />
                    <WorkspaceAccountDropdown notificationsHref="/notifications" hideWorkspaceItems />
                </div>
            </header>

            <main id="main-content" tabIndex={-1} className={clientStyles.portfolioMain}>
                <div className={clientStyles.portfolioHeader}>
                    <span className={clientStyles.eyebrow}>{t("External stakeholder view")}</span>
                    <h1>{t("Contracted projects")}</h1>
                    <p>{t("Select a contracted project to track delivery milestones, inspect progress charts, review deliverables, and communicate directly with your Project Manager.")}</p>
                </div>

                <div className={clientStyles.portfolioGrid}>
                    {contracts.map((contract) => {
                        const ratio = (contract.contractCompletionPercent || 0) / 100;
                        const portalHref = `/w/${encodeURIComponent(contract.workspaceSlug)}/projects?section=client`;
                        return (
                            <article key={contract.projectId} className={clientStyles.portfolioCard}>
                                <div className={clientStyles.portfolioCardTop}>
                                    <div className={clientStyles.badgeRow}>
                                        <span className={clientStyles.keyPill}>{contract.projectKey}</span>
                                        <span className={clientStyles.statusPill}>{t(displayStatus(contract.status))}</span>
                                    </div>
                                    <span className={clientStyles.workspaceTag}>{contract.workspaceName}</span>
                                </div>
                                <h2>{contract.projectName}</h2>
                                {contract.objective && <p className={clientStyles.portfolioObjective}>{contract.objective}</p>}
                                <div className={clientStyles.portfolioProgressBlock}>
                                    <div className={clientStyles.portfolioProgressLabel}>
                                        <span>{t("Accepted milestones")}</span>
                                        <strong>{formatPercent(ratio, 0)}</strong>
                                    </div>
                                    <div className={clientStyles.barTrack} aria-hidden="true">
                                        <div className={clientStyles.barFillTeal} style={{ width: `${Math.round(ratio * 100)}%` }} />
                                    </div>
                                </div>
                                <dl className={clientStyles.portfolioMetaGrid}>
                                    <div>
                                        <dt><FileCheck2 size={13} aria-hidden="true" /> {t("Accepted milestones")}</dt>
                                        <dd>{formatNumber(contract.acceptedMilestonesCount)} / {formatNumber(contract.publishedMilestonesCount)}</dd>
                                    </div>
                                    <div>
                                        <dt><CalendarCheck2 size={13} aria-hidden="true" /> {t("Committed deadline")}</dt>
                                        <dd>{contract.committedDeadline ? formatDate(contract.committedDeadline) : "—"}</dd>
                                    </div>
                                </dl>
                                <Link href={portalHref} className={clientStyles.primaryAction}>
                                    <span>{t("Open client portal")}</span>
                                    <ArrowRight size={15} aria-hidden="true" />
                                </Link>
                            </article>
                        );
                    })}
                </div>
            </main>
        </div>
    );
}

function RealWorkspaceHome({ children, user }) {
    const { t } = useLocale();
    const router = useRouter();
    const portfolio = useRefreshableResource(loadClientPortfolio, { interval: 0 });
    const resource = useRefreshableResource(loadWorkspaces);
    const invitesResource = useRefreshableResource(loadRealReceivedInvitations);
    const notifResource = useRefreshableResource(loadRealNotifications);
    const [announcement, setAnnouncement] = useState("");
    const [projectSummaries, setProjectSummaries] = useState({});
    const [pmAssignments, setPmAssignments] = useState([]);

    const isClientOnlyAccount = Boolean(portfolio.data?.clientOnlyAccount);
    const clientContracts = useMemo(() => portfolio.data?.contracts ?? [], [portfolio.data]);
    const singleClientContract = isClientOnlyAccount && clientContracts.length === 1 ? clientContracts[0] : null;

    useEffect(() => {
        if (!singleClientContract) return;
        router.replace(`/w/${encodeURIComponent(singleClientContract.workspaceSlug)}/projects?section=client`);
    }, [router, singleClientContract]);

    const [recentWorkspaceId] = useState(() => {
        try { return sessionStorage.getItem(`devsphere.recent-workspace.${user.id}`); } catch { return null; }
    });
    const workspaces = useMemo(() => {
        const rows = (resource.data ?? []).map((row) => ({
            ...row,
            role: row.ownerId === user.id ? "Owner" : "Member",
            createdBy: row.ownerId === user.id ? "You" : "Workspace owner",
        }));
        const recent = rows.findIndex((row) => row.id === recentWorkspaceId);
        if (recent > 0) rows.unshift(...rows.splice(recent, 1));
        return rows;
    }, [resource.data, user.id, recentWorkspaceId]);

    const workspaceIdsKey = useMemo(
        () => (isClientOnlyAccount ? "" : workspaces.map((ws) => ws.id).filter(Boolean).slice(0, 8).join(",")),
        [isClientOnlyAccount, workspaces],
    );

    useEffect(() => {
        if (!workspaceIdsKey) return;
        const controller = new AbortController();
        const ids = workspaceIdsKey.split(",");
        Promise.allSettled(ids.map(async (id) => [id, await fetchProjects(id, { signal: controller.signal })])).then(async (results) => {
            if (controller.signal.aborted) return;
            const next = {};
            const discovered = [];
            for (const res of results) {
                if (res.status === "fulfilled") {
                    const [id, projects] = res.value;
                    if (Array.isArray(projects) && projects.length > 0) {
                        next[id] = projects[0];
                        discovered.push([id, projects[0]]);
                    }
                }
            }
            setProjectSummaries(next);
            const assignmentChecks = await Promise.allSettled(
                discovered.map(async ([wsId, proj]) => {
                    const current = await getCurrentProjectPmAssignment(wsId, proj.id, { signal: controller.signal });
                    return current && current.candidateUserId === user.id ? { wsId, proj, current } : null;
                }),
            );
            if (controller.signal.aborted) return;
            const matched = [];
            for (const check of assignmentChecks) {
                if (check.status === "fulfilled" && check.value) {
                    const { wsId, proj, current } = check.value;
                    const ws = workspaces.find((item) => item.id === wsId);
                    matched.push({
                        id: current.id,
                        workspaceId: wsId,
                        slug: ws?.slug ?? "",
                        workspaceName: ws?.name ?? "",
                        projectId: proj.id,
                        projectName: proj.name,
                        projectKey: proj.projectKey,
                        status: current.status,
                    });
                }
            }
            setPmAssignments(matched);
        });
        return () => controller.abort();
    }, [workspaceIdsKey, user.id, workspaces]);

    const realInvitations = useMemo(
        () => (invitesResource.data ?? []).map((item) => ({
            id: item.id,
            workspace: item.projectName,
            workspaceName: item.workspaceName,
            slug: item.workspaceSlug,
            inviter: item.inviterName,
            role: displayRole(item.role),
            position: item.position,
            status: item.status,
            expiresAt: item.expiresAt,
            shared: true,
            real: true,
        })),
        [invitesResource.data],
    );

    const handleRespondRealInvitation = useCallback(async (invitationId, accept) => {
        await respondReceivedProjectInvitation(invitationId, accept);
        invitesResource.reload();
        if (accept) resource.reload();
    }, [invitesResource, resource]);

    const handleRespondRealPmAssignment = useCallback(async (assignment, accept) => {
        if (accept) {
            const latest = await getProject(assignment.workspaceId, assignment.projectId);
            await acceptProjectPm(assignment.workspaceId, assignment.projectId, assignment.id, {
                expectedVersion: latest.version,
            });
        } else {
            await declineProjectPm(assignment.workspaceId, assignment.projectId, assignment.id);
        }
        setPmAssignments((prev) => prev.map((item) => (
            item.id === assignment.id ? { ...item, status: accept ? "ACCEPTED" : "DECLINED" } : item
        )));
        resource.reload();
        notifResource.reload();
    }, [resource, notifResource]);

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

    if (portfolio.loading && !portfolio.data) {
        return (
            <main id="main-content" tabIndex={-1} className={clientStyles.redirectScreen}>
                <LoadingState label="Loading workspace access…" />
            </main>
        );
    }

    if (singleClientContract) {
        return (
            <main id="main-content" tabIndex={-1} className={clientStyles.redirectScreen}>
                <LoadingState label="Opening Client Delivery Portal…" />
            </main>
        );
    }

    if (isClientOnlyAccount) {
        return <ClientContractPortfolio contracts={clientContracts} />;
    }

    return (
        <div className={navbarStyles.workspaceHome}>
            <WorkspaceHomeNavbar />
            <main id="main-content" tabIndex={-1}>
                <WorkspaceHomeHero workspaces={workspaces} onCreate={saveWorkspace} demo={false} />
                <div className={styles.creationAnnouncement} role="status">{announcement}</div>
                <WorkspaceHomeContent workspaces={workspaces} currentUser={user} demo={false}
                    loading={resource.loading} error={resource.error} onRetry={resource.reload}
                    onCreateWorkspace={undefined}
                    pendingInvitations={realInvitations}
                    invitationsLoading={invitesResource.loading}
                    invitationsError={invitesResource.error}
                    onRetryInvitations={invitesResource.reload}
                    onRespondRealInvitation={handleRespondRealInvitation}
                    projectSummaries={projectSummaries}
                    realPmAssignments={pmAssignments}
                    onRespondRealPmAssignment={handleRespondRealPmAssignment}
                    realNotifications={notifResource.data ?? []}
                    notificationsLoading={notifResource.loading}
                    notificationsError={notifResource.error}
                    onRetryNotifications={notifResource.reload}
                    onMarkNotificationRead={handleMarkNotificationRead}
                    onMarkAllNotificationsRead={handleMarkAllNotificationsRead}>
                    <PersonalPreviews user={user} />
                </WorkspaceHomeContent>
                {children}
            </main>
            <WorkspaceHomeFooter />
        </div>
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
        <div className={navbarStyles.workspaceHome}>
            <WorkspaceHomeNavbar />
            <main id="main-content" tabIndex={-1}>
                <WorkspaceHomeHero workspaces={workspaces} onCreate={saveWorkspace} />
                <div className={styles.creationAnnouncement} role="status">{announcement}</div>
                {children}
                <WorkspaceHomeContent workspaces={workspaces} currentUser={user} />
            </main>
            <WorkspaceHomeFooter />
        </div>
    );
}
