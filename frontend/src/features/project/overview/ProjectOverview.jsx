"use client";

import ProjectAIAction from "../ai/ProjectAIAction";

import { useCallback } from "react";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import { projectToolsPath } from "../tools/tools-api";
import { loadOverview } from "./overview-data";
import { useLocale } from "../../appearance/LocaleProvider";
import { apiFetch } from "../../../lib/api-client";
import {
    Activity, ArrowRight, CalendarClock, CalendarRange, CheckCircle2, FileText,
    Info, Kanban, ListChecks, MessageSquare, ShieldAlert, Sparkles, Target, TrendingUp, Users,
} from "lucide-react";
import Link from "next/link";
import styles from "./ProjectOverview.module.css";

const ROLE_LABELS = {
    PM: "Project Manager",
    DEVELOPER: "Developer",
    QA: "QA Engineer",
    PO: "Product Owner",
    BA: "Business Analyst",
    SCRUM_MASTER: "Scrum Master",
    VIEWER: "Viewer",
    CLIENT: "Client",
};

const ALERT_SEVERITY_LABELS = {
    CRITICAL: "Critical",
    HIGH: "High",
    MEDIUM: "Medium",
    LOW: "Low",
};

const MILESTONE_STATUS_LABELS = {
    ACHIEVED: "Achieved",
    ACCEPTED: "Accepted",
    READY_FOR_ACCEPTANCE: "Ready for acceptance",
    PLANNED: "Planned",
    IN_PROGRESS: "In progress",
    ON_TRACK: "On track",
    AT_RISK: "At risk",
    MISSED: "Missed",
    PENDING: "Pending",
};

const ALERT_STATUS_LABELS = {
    OPEN: "Open",
    ACKNOWLEDGED: "Acknowledged",
    INVESTIGATING: "Investigating",
    RESOLVED: "Resolved",
};

function resolveSenderName(message, members, t) {
    if (message.senderKind === "AI") return "ProjectAI";
    if (message.senderKind === "SYSTEM") return t("System");
    if (message.senderDisplayName || message.senderName) {
        return message.senderDisplayName || message.senderName;
    }
    const member = Array.isArray(members)
        ? members.find((entry) => (entry.userId ?? entry.id) === message.senderId)
        : null;
    return member?.displayName || member?.name || member?.email || t("Team member");
}

export default function ProjectOverview({
    project,
    projectHref,
    backlogCount,
    sectionLinks,
    hasProjectManager,
    roles,
    workspaceId,
    projectId,
    members = [],
}) {
    const { t, formatDate, formatNumber } = useLocale();
    const isPm = Array.isArray(roles) && roles.includes("PM");
    const primaryRole = Array.isArray(roles)
        ? (isPm ? "PM" : roles.find(Boolean) ?? null)
        : null;
    const roleLabel = primaryRole ? t(ROLE_LABELS[primaryRole] ?? primaryRole) : null;
    const formatOverviewDate = (value) => (value ? formatDate(value, undefined, t("Not set")) : t("Not set"));
    const requirementsHref = sectionLinks ? sectionLinks.Requirements : `${projectHref}?section=requirements`;
    const backlogHref = sectionLinks ? sectionLinks.Backlog : `${projectHref}?section=backlog`;
    const ganttHref = sectionLinks ? sectionLinks.Gantt : null;
    const boardHref = sectionLinks ? sectionLinks.Board : null;
    const sprintsHref = sectionLinks ? sectionLinks.Sprints : null;
    const chatHref = sectionLinks ? sectionLinks.Chat : null;
    const planningHref = sectionLinks ? sectionLinks["AI Planning"] : null;
    const controlTowerHref = sectionLinks ? sectionLinks["Control Tower"] : null;
    const milestonesHref = sectionLinks ? sectionLinks.Milestones : null;
    const capacityHref = sectionLinks ? sectionLinks.Capacity : null;
    const membersHref = sectionLinks ? sectionLinks.Members : `${projectHref}?section=members`;

    const load = useCallback((signal) => {
        const base = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
        const read = (suffix) => apiFetch(base + suffix, { signal, cache: "no-store" });
        return loadOverview(read, { schedule: Boolean(ganttHref), milestones: Boolean(milestonesHref) });
    }, [workspaceId, projectId, ganttHref, milestonesHref]);
    const { data: liveOverview, reload } = useRefreshableResource(workspaceId && projectId ? load : null, { interval: 0 });
    const effectiveBacklogCount = liveOverview ? liveOverview.items?.length : backlogCount;
    const { activeSprint, issues = {} } = liveOverview ?? {};
    const pmName = members.find((member) => member.roles?.includes("PM"))?.displayName;
    const statusSummary = liveOverview?.items ? liveOverview.items.reduce((acc, item) => {
        acc.total += 1;
        if (item.status === "DONE") acc.done += 1;
        else if (item.status === "IN_REVIEW") acc.review += 1;
        else if (item.status === "IN_PROGRESS") acc.progress += 1;
        else acc.todo += 1;
        if (item.isBlocked || item.blocked) acc.blocked += 1;
        return acc;
    }, { total: 0, todo: 0, progress: 0, review: 0, done: 0, blocked: 0 }) : null;
    const donePercent = statusSummary && statusSummary.total > 0
        ? Math.round((statusSummary.done / statusSummary.total) * 100)
        : 0;
    const openAlerts = Array.isArray(liveOverview?.alerts)
        ? liveOverview.alerts.filter((alert) => alert.status !== "RESOLVED" && alert.status !== "DISMISSED")
        : null;
    const sortedMilestones = liveOverview?.milestones
        ? [...liveOverview.milestones].sort((a, b) => String(a.dueDate || "").localeCompare(String(b.dueDate || ""))).slice(0, 4)
        : [];

    const scheduleCount = liveOverview?.scheduleEntries?.length;
    const milestonesCount = liveOverview?.milestones?.length;
    const membersCount = Array.isArray(members) && members.length > 0 ? members.length : null;

    const quickLinks = isPm
        ? [
            ganttHref && {
                label: "Gantt schedule",
                description: scheduleCount !== undefined && scheduleCount !== null
                    ? t("{count} scheduled timeline blocks", { count: formatNumber(scheduleCount) })
                    : t("Interactive timeline, dependencies, and critical path"),
                href: ganttHref,
                icon: CalendarRange,
                tone: "teal",
            },
            planningHref && {
                label: "AI Planning",
                description: t("Optimize sprint assignments and deadlines with CP-SAT"),
                href: planningHref,
                icon: Sparkles,
                tone: "violet",
            },
            controlTowerHref && {
                label: "Control Tower",
                description: openAlerts !== null
                    ? (openAlerts.length > 0
                        ? t("{count} active alerts awaiting review", { count: formatNumber(openAlerts.length) })
                        : t("All delivery & schedule signals healthy"))
                    : t("Monitor delivery risks, blockers, and SLA health"),
                href: controlTowerHref,
                icon: ShieldAlert,
                tone: openAlerts?.length > 0 ? "amber" : "emerald",
            },
            milestonesHref && {
                label: "Milestones",
                description: milestonesCount !== undefined
                    ? t("{count} release & contract checkpoints", { count: formatNumber(milestonesCount) })
                    : t("Track release gates and client publications"),
                href: milestonesHref,
                icon: Target,
                tone: "blue",
            },
            capacityHref && {
                label: "Capacity",
                description: t("Configure developer hours, skills, and availability"),
                href: capacityHref,
                icon: Activity,
                tone: "cyan",
            },
            membersHref && {
                label: "Members",
                description: membersCount
                    ? t("{count} active project members", { count: formatNumber(membersCount) })
                    : t("Manage project roles, invitations, and permissions"),
                href: membersHref,
                icon: Users,
                tone: "teal",
            },
        ].filter(Boolean)
        : [
            boardHref && {
                label: "Board",
                description: t("Update active sprint cards and submit review evidence"),
                href: boardHref,
                icon: Kanban,
                tone: "teal",
            },
            ganttHref && {
                label: "My schedule",
                description: t("Inspect your scheduled work blocks and deadlines"),
                href: ganttHref,
                icon: CalendarRange,
                tone: "blue",
            },
            backlogHref && {
                label: "Backlog",
                description: effectiveBacklogCount !== undefined
                    ? t(effectiveBacklogCount === 1 ? "{count} work item" : "{count} work items", { count: formatNumber(effectiveBacklogCount) })
                    : t("Browse epics, user stories, tasks, and subtasks"),
                href: backlogHref,
                icon: ListChecks,
                tone: "violet",
            },
            controlTowerHref && {
                label: "Control Tower",
                description: t("Inspect blockers, overdue items, and risk signals"),
                href: controlTowerHref,
                icon: ShieldAlert,
                tone: "amber",
            },
        ].filter(Boolean);

    const statusLabel = project.status === "PLANNING"
        ? t("Planning")
        : project.status === "ACTIVE"
            ? t("Active")
            : t(project.status);

    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <section className={styles.heroPanel} aria-labelledby="overview-project">
                <div className={styles.heroMain}>
                    <div className={styles.header}>
                        <div className={styles.titleBlock}>
                            <div className={styles.badges}>
                                <span className={styles.keyBadge}>{project.projectKey}</span>
                                {roleLabel && <span className={styles.rolePill}>{roleLabel}</span>}
                                <span className={styles.status}>{statusLabel}</span>
                            </div>
                            <h1 id="overview-project">{project.projectKey} · {project.name}</h1>
                        </div>
                        {workspaceId && projectId && (isPm || roles?.includes("DEVELOPER")) && (
                            <ProjectAIAction scope={projectToolsPath(workspaceId, projectId)} type="PROGRESS_EXPLAIN" />
                        )}
                    </div>
                    {project.description && <p className={styles.heroDescription}>{project.description}</p>}

                    <div className={styles.objectiveBox} aria-labelledby="overview-objective">
                        <h2 id="overview-objective"><Target size={16} aria-hidden="true" /> {t("Project objective")}</h2>
                        <p>{project.objective || t("No objective added yet.")}</p>
                    </div>
                </div>

                <aside className={styles.detailsCard} aria-labelledby="overview-details">
                    <h2 id="overview-details"><Info size={16} aria-hidden="true" /> {t("Project details")}</h2>
                    <dl className={styles.details}>
                        <div className={styles.detailRow}>
                            <dt>{t("Project manager")}</dt>
                            <dd>{pmName || project.pmAssignment?.displayName || t(hasProjectManager ? "Assigned" : "Not set")}</dd>
                        </div>
                        <div className={styles.detailRow}>
                            <dt>{t("Planned start")}</dt>
                            <dd>{formatOverviewDate(project.plannedStart)}</dd>
                        </div>
                        <div className={styles.detailRow}>
                            <dt>{t("Committed deadline")}</dt>
                            <dd>{formatOverviewDate(project.committedDeadline)}</dd>
                        </div>
                    </dl>
                </aside>
            </section>

            {liveOverview && (
                <section className={styles.liveStrip} aria-label={t("Live project metrics")}>
                    <article className={styles.liveStatCard}>
                        <div className={styles.liveStatHead}>
                            <span className={styles.liveStatLabel}>{t("Completion rate")}</span>
                            <span className={styles.statIcon} data-tone="teal" aria-hidden="true"><TrendingUp size={15} /></span>
                        </div>
                        {!statusSummary ? <span className={styles.liveStatMeta}>{t(issues.items)}</span> : <>
                            <strong className={styles.liveStatValue}>{formatNumber(donePercent)}%</strong>
                            <div className={styles.miniTrack} aria-hidden="true">
                                <div className={styles.miniFill} style={{ width: `${donePercent}%` }} />
                            </div>
                            <span className={styles.liveStatMeta}>
                                {t("{done} of {total} done", { done: formatNumber(statusSummary.done), total: formatNumber(statusSummary.total) })}
                            </span>
                        </>}
                    </article>

                    <article className={styles.liveStatCard}>
                        <div className={styles.liveStatHead}>
                            <span className={styles.liveStatLabel}>{t("Active sprint")}</span>
                            <span className={styles.statIcon} data-tone="blue" aria-hidden="true"><Kanban size={15} /></span>
                        </div>
                        <strong className={styles.liveStatValue}>{activeSprint?.name ?? t(issues.sprints || "None")}</strong>
                        <span className={styles.liveStatMeta}>
                            {issues.sprints ? null : activeSprint?.endDate ? `${t("Ends")} ${formatDate(activeSprint.endDate, undefined, t("Not set"))}` : t("Ready to plan")}
                        </span>
                    </article>

                    <article className={styles.liveStatCard}>
                        <div className={styles.liveStatHead}>
                            <span className={styles.liveStatLabel}>{t(ganttHref ? "Scheduled blocks" : "Milestones")}</span>
                            <span className={styles.statIcon} data-tone="violet" aria-hidden="true"><CalendarClock size={15} /></span>
                        </div>
                        <strong className={styles.liveStatValue}>
                            {ganttHref
                                ? (issues.schedule ? t(issues.schedule) : formatNumber(scheduleCount))
                                : (issues.milestones ? t(issues.milestones) : formatNumber(milestonesCount))}
                        </strong>
                        {ganttHref && <span className={styles.liveStatMeta}>
                            {issues.milestones ? t("Milestones") + " · " + t(issues.milestones)
                                : t(milestonesCount === 1 ? "{count} milestone tracked" : "{count} milestones tracked",
                                    { count: formatNumber(milestonesCount) })}
                        </span>}
                    </article>

                    {openAlerts === null ? (
                        <article className={styles.liveStatCard}>
                            <span className={styles.liveStatLabel}>{t("Open alerts")}</span>
                            <span className={styles.liveStatMeta}>{t(issues.alerts)}</span>
                        </article>
                    ) : (
                        <article className={styles.liveStatCard}>
                            <div className={styles.liveStatHead}>
                                <span className={styles.liveStatLabel}>{t("Open alerts")}</span>
                                <span className={styles.statIcon} data-tone={openAlerts.length > 0 ? "amber" : "emerald"} aria-hidden="true">
                                    <ShieldAlert size={15} />
                                </span>
                            </div>
                            <strong className={styles.liveStatValue}>{formatNumber(openAlerts.length)}</strong>
                            <span className={styles.liveStatMeta}>
                                {openAlerts.length > 0 ? t("Needs review in Control Tower") : t("All signals clear")}
                            </span>
                        </article>
                    )}
                </section>
            )}

            {Object.values(issues).includes("Could not load data") && (
                <button className="devsphere-button" onClick={reload} type="button">{t("Try again")}</button>
            )}

            {quickLinks.length > 0 && (
                <section className={styles.sectionPanel} aria-labelledby="overview-workbench">
                    <div className={styles.sectionHeader}>
                        <div>
                            <h2 id="overview-workbench">{t(isPm ? "PM scheduling & governance" : "Execution workbench")}</h2>
                            <p className={styles.sectionSubtitle}>
                                {t(isPm
                                    ? "Direct access to project scheduling, AI optimization, risk monitoring, and team capacity."
                                    : "Jump directly into your active sprint board, personal schedule, and backlog items.")}
                            </p>
                        </div>
                    </div>

                    <div className={styles.quickGrid} data-count={quickLinks.length}>
                        {quickLinks.map(({ label, description, href, icon: Icon, tone }) => (
                            <Link key={label} href={href} className={styles.quickCard}>
                                <span className={styles.quickIconWrap} data-tone={tone} aria-hidden="true">
                                    <Icon size={18} />
                                </span>
                                <span className={styles.quickCardBody}>
                                    <span className={styles.quickCardTitle}>{t(label)}</span>
                                    {description && <span className={styles.quickCardDesc}>{description}</span>}
                                </span>
                                <span className={styles.quickCardArrow} aria-hidden="true">
                                    <ArrowRight size={15} />
                                </span>
                            </Link>
                        ))}
                    </div>
                </section>
            )}

            {(requirementsHref || backlogHref) && (
                <section className={styles.sectionPanel} aria-labelledby="overview-start">
                    <div className={styles.sectionHeader}>
                        <div>
                            <h2 id="overview-start"><ListChecks size={17} aria-hidden="true" /> {t("Get started")}</h2>
                            <p className={styles.sectionSubtitle}>
                                {t("Manage structured requirements and product backlog hierarchy.")}
                            </p>
                        </div>
                    </div>

                    <div className={styles.startGrid}>
                        {requirementsHref && (
                            <div className={styles.startCard}>
                                <div className={styles.startCardTop}>
                                    <span className={styles.quickIconWrap} data-tone="blue" aria-hidden="true">
                                        <FileText size={18} />
                                    </span>
                                    <div className={styles.startCardText}>
                                        <h3>{t("Define project requirements")}</h3>
                                        <p>{t("Capture the project scope before breaking it down into work items.")}</p>
                                    </div>
                                </div>
                                <Link href={requirementsHref} className={styles.actionBtn}>
                                    <span>{t("Open Requirements")}</span>
                                    <ArrowRight size={15} aria-hidden="true" />
                                </Link>
                            </div>
                        )}

                        {backlogHref && (
                            <div className={styles.startCard}>
                                <div className={styles.startCardTop}>
                                    <span className={styles.quickIconWrap} data-tone="teal" aria-hidden="true">
                                        <ListChecks size={18} />
                                    </span>
                                    <div className={styles.startCardText}>
                                        <h3>{t("Backlog")}</h3>
                                        <p>
                                            {issues.items ? t(issues.items) : effectiveBacklogCount !== undefined
                                                ? (effectiveBacklogCount
                                                    ? t(effectiveBacklogCount === 1 ? "{count} work item" : "{count} work items", { count: formatNumber(effectiveBacklogCount) })
                                                    : t("No backlog items yet."))
                                                : t("Organize epics, stories, tasks, and dependencies.")}
                                        </p>
                                    </div>
                                </div>
                                <Link href={backlogHref} className={styles.actionBtn}>
                                    <span>{t("Open Backlog")}</span>
                                    <ArrowRight size={15} aria-hidden="true" />
                                </Link>
                            </div>
                        )}
                    </div>
                </section>
            )}

            {liveOverview && (
                <div className={styles.liveGrid}>
                    <section className={styles.liveCard} aria-labelledby="overview-delivery">
                        <div className={styles.liveCardHead}>
                            <h2 id="overview-delivery"><Kanban size={16} aria-hidden="true" /> {t("Delivery pulse")}</h2>
                            {(boardHref || sprintsHref) && (
                                <Link className={styles.liveCardLink} href={boardHref || sprintsHref}>
                                    {t(boardHref ? "Open Board" : "View Sprints")} <ArrowRight size={14} aria-hidden="true" />
                                </Link>
                            )}
                        </div>
                        {!statusSummary ? <p className={styles.liveEmpty}>{t(issues.items)}</p> : <>
                            <div className={styles.progressWrap}>
                                <div className={styles.progressMeta}>
                                    <span>{t("Work items completed")}</span>
                                    <strong>{formatNumber(statusSummary.done)} / {formatNumber(statusSummary.total)}</strong>
                                </div>
                                <div className={styles.progressTrack} role="progressbar" aria-label={t("Completion rate")} aria-valuenow={donePercent} aria-valuemin={0} aria-valuemax={100}>
                                    <div className={styles.progressFill} style={{ width: `${donePercent}%` }} />
                                </div>
                            </div>
                            <div className={styles.statusGrid}>
                                <div className={styles.statusChip}><span className={styles.statusDot} data-tone="muted" /> {t("To do")} <strong>{formatNumber(statusSummary.todo)}</strong></div>
                                <div className={styles.statusChip}><span className={styles.statusDot} data-tone="accent" /> {t("In progress")} <strong>{formatNumber(statusSummary.progress)}</strong></div>
                                <div className={styles.statusChip}><span className={styles.statusDot} data-tone="warn" /> {t("In review")} <strong>{formatNumber(statusSummary.review)}</strong></div>
                                <div className={styles.statusChip}><span className={styles.statusDot} data-tone="good" /> {t("Done")} <strong>{formatNumber(statusSummary.done)}</strong></div>
                                {statusSummary.blocked > 0 && <div className={styles.statusChip}><span className={styles.statusDot} data-tone="bad" /> {t("Blocked")} <strong>{formatNumber(statusSummary.blocked)}</strong></div>}
                            </div>
                        </>}
                    </section>

                    <section className={styles.liveCard} aria-labelledby="overview-milestones">
                        <div className={styles.liveCardHead}>
                            <h2 id="overview-milestones"><Target size={16} aria-hidden="true" /> {t("Milestones & schedule")}</h2>
                            {(ganttHref || milestonesHref) && (
                                <Link className={styles.liveCardLink} href={ganttHref || milestonesHref}>
                                    {t(ganttHref ? "Open Gantt" : "Milestones")} <ArrowRight size={14} aria-hidden="true" />
                                </Link>
                            )}
                        </div>
                        {sortedMilestones.length > 0 ? (
                            <ul className={styles.liveList}>
                                {sortedMilestones.map((milestone) => (
                                    <li className={styles.liveListItem} key={milestone.id}>
                                        <div className={styles.liveItemMain}>
                                            <span className={styles.liveItemTitle}>{milestone.name}</span>
                                            <span className={styles.liveItemMeta}>
                                                {milestone.dueDate ? formatDate(milestone.dueDate, undefined, t("Not set")) : t("Not set")}
                                            </span>
                                        </div>
                                        <span
                                            className={styles.severityBadge}
                                            data-tone={
                                                milestone.status === "ACHIEVED" || milestone.status === "ACCEPTED" || milestone.status === "ON_TRACK"
                                                    ? "good"
                                                    : milestone.status === "AT_RISK" || milestone.status === "READY_FOR_ACCEPTANCE"
                                                        ? "warn"
                                                        : milestone.status === "MISSED"
                                                            ? "bad"
                                                            : "neutral"
                                            }
                                        >
                                            {t(MILESTONE_STATUS_LABELS[milestone.status] ?? milestone.status ?? "Pending")}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className={styles.liveEmpty}>{t(issues.milestones || "No milestones created yet.")}</p>
                        )}
                    </section>

                    <section className={styles.liveCard} aria-labelledby="overview-chat">
                        <div className={styles.liveCardHead}>
                            <h2 id="overview-chat">
                                <MessageSquare size={16} aria-hidden="true" /> {t("Recent messages")}
                                {liveOverview.primaryChannel?.name && <span className={styles.channelTag}>#{liveOverview.primaryChannel.name}</span>}
                            </h2>
                            {chatHref && (
                                <Link className={styles.liveCardLink} href={chatHref}>
                                    {t("Open Chat")} <ArrowRight size={14} aria-hidden="true" />
                                </Link>
                            )}
                        </div>
                        {liveOverview.recentMessages?.length > 0 ? (
                            <ul className={styles.liveList}>
                                {liveOverview.recentMessages.map((msg) => (
                                    <li className={styles.liveListItem} key={msg.id}>
                                        <div className={styles.liveItemMain}>
                                            <div className={styles.chatAuthorRow}>
                                                <span className={styles.liveItemTitle}>{resolveSenderName(msg, members, t)}</span>
                                                <span className={styles.liveItemMeta}>{msg.sentAt || msg.createdAt ? formatDate(msg.sentAt || msg.createdAt, undefined, "") : ""}</span>
                                            </div>
                                            <p className={styles.chatSnippet}>{msg.body}</p>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className={styles.liveEmpty}>{t(issues.messages || "No messages in this channel yet.")}</p>
                        )}
                    </section>

                    {openAlerts !== null && (
                        <section className={styles.liveCard} aria-labelledby="overview-alerts">
                            <div className={styles.liveCardHead}>
                                <h2 id="overview-alerts"><ShieldAlert size={16} aria-hidden="true" /> {t("Active alerts")}</h2>
                                {controlTowerHref && (
                                    <Link className={styles.liveCardLink} href={controlTowerHref}>
                                        {t("Control Tower")} <ArrowRight size={14} aria-hidden="true" />
                                    </Link>
                                )}
                            </div>
                            {openAlerts.length > 0 ? (
                                <ul className={styles.liveList}>
                                    {openAlerts.slice(0, 4).map((alert) => (
                                        <li className={styles.liveListItem} key={alert.id}>
                                            <div className={styles.liveItemMain}>
                                                <span className={styles.liveItemTitle}>{alert.title}</span>
                                                <span className={styles.liveItemMeta}>{t(ALERT_STATUS_LABELS[alert.status] ?? alert.status)}</span>
                                            </div>
                                            <span
                                                className={styles.severityBadge}
                                                data-tone={alert.severity === "CRITICAL" || alert.severity === "HIGH" ? "bad" : alert.severity === "MEDIUM" ? "warn" : "neutral"}
                                            >
                                                {t(ALERT_SEVERITY_LABELS[alert.severity] ?? alert.severity ?? "Medium")}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className={styles.liveEmptyOk}><CheckCircle2 size={15} aria-hidden="true" /> {t("No open schedule or delivery alerts.")}</p>
                            )}
                        </section>
                    )}
                </div>
            )}
        </main>
    );
}
