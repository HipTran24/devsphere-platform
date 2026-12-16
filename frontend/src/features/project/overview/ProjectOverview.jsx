"use client";

import { useEffect, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { apiFetch } from "../../../lib/api-client";
import { ArrowRight, CalendarRange, CheckCircle2, Info, Kanban, ListChecks, MessageSquare, ShieldAlert, Sparkles, Target, Users } from "lucide-react";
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

function normalizeList(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.content)) return payload.content;
    if (Array.isArray(payload?.items)) return payload.items;
    if (Array.isArray(payload?.entries)) return payload.entries;
    return [];
}

const ALERT_SEVERITY_LABELS = {
    CRITICAL: "Critical",
    HIGH: "High",
    MEDIUM: "Medium",
    LOW: "Low",
};

const MILESTONE_STATUS_LABELS = {
    ACHIEVED: "Achieved",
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

export default function ProjectOverview({ project, projectHref, backlogCount, sectionLinks, hasProjectManager, roles, workspaceId, projectId, members = [] }) {
    const { t, formatDate, formatNumber } = useLocale();
    const [liveOverview, setLiveOverview] = useState(null);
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

    useEffect(() => {
        if (!workspaceId || !projectId) {
            setLiveOverview(null);
            return;
        }
        const controller = new AbortController();
        const base = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
        const readJson = (suffix) => apiFetch(`${base}${suffix}`, { signal: controller.signal, cache: "no-store" });

        (async () => {
            const [itemsRes, sprintsRes, milestonesRes, alertsRes, scheduleRes, channelsRes] = await Promise.allSettled([
                readJson("/work-items"),
                readJson("/sprints"),
                readJson("/milestones"),
                readJson("/alerts"),
                readJson("/schedule"),
                readJson("/chat/channels"),
            ]);
            if (controller.signal.aborted) return;

            const channels = channelsRes.status === "fulfilled" ? normalizeList(channelsRes.value) : [];
            const primaryChannel = channels.find((channel) => channel.type === "PROJECT") ?? channels[0] ?? null;
            let recentMessages = [];
            if (primaryChannel?.id) {
                try {
                    const messagesRes = await readJson(
                        `/chat/channels/${encodeURIComponent(primaryChannel.id)}/messages?page=0&size=4&sort=sentAt,desc`,
                    );
                    recentMessages = normalizeList(messagesRes);
                } catch {
                    recentMessages = [];
                }
            }
            if (controller.signal.aborted) return;

            setLiveOverview({
                items: itemsRes.status === "fulfilled" ? normalizeList(itemsRes.value) : [],
                sprints: sprintsRes.status === "fulfilled" ? normalizeList(sprintsRes.value) : [],
                milestones: milestonesRes.status === "fulfilled" ? normalizeList(milestonesRes.value) : [],
                alerts: alertsRes.status === "fulfilled" ? normalizeList(alertsRes.value) : null,
                scheduleEntries: scheduleRes.status === "fulfilled" ? normalizeList(scheduleRes.value) : null,
                primaryChannel,
                recentMessages,
            });
        })();

        return () => controller.abort();
    }, [workspaceId, projectId]);

    const effectiveBacklogCount = liveOverview ? liveOverview.items.length : backlogCount;
    const activeSprint = liveOverview?.sprints.find((sprint) => sprint.status === "ACTIVE")
        ?? liveOverview?.sprints[0]
        ?? null;
    const statusSummary = liveOverview ? liveOverview.items.reduce((acc, item) => {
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
    const sortedMilestones = liveOverview
        ? [...liveOverview.milestones].sort((a, b) => String(a.dueDate || "").localeCompare(String(b.dueDate || ""))).slice(0, 4)
        : [];
    const quickLinks = isPm
        ? [
            ganttHref && { label: "Gantt schedule", href: ganttHref, icon: CalendarRange },
            planningHref && { label: "AI Planning", href: planningHref, icon: Sparkles },
            controlTowerHref && { label: "Control Tower", href: controlTowerHref, icon: ShieldAlert },
            milestonesHref && { label: "Milestones", href: milestonesHref, icon: Target },
            capacityHref && { label: "Capacity", href: capacityHref, icon: Users },
            membersHref && { label: "Members", href: membersHref, icon: Users },
        ].filter(Boolean)
        : [
            boardHref && { label: "Board", href: boardHref, icon: Kanban },
            ganttHref && { label: "My schedule", href: ganttHref, icon: CalendarRange },
            backlogHref && { label: "Backlog", href: backlogHref, icon: ListChecks },
            controlTowerHref && { label: "Control Tower", href: controlTowerHref, icon: ShieldAlert },
        ].filter(Boolean);

    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <section className={styles.block} aria-labelledby="overview-project">
                <div className={styles.header}>
                    <h1 id="overview-project">{project.projectKey} · {project.name}</h1>
                    <div className={styles.badges}>
                        {roleLabel && <span className={styles.rolePill}>{roleLabel}</span>}
                        <span className={styles.status}>{project.status === "PLANNING" ? t("Planning") : t(project.status)}</span>
                    </div>
                </div>
                {project.description && <p>{project.description}</p>}
            </section>

            <div className={styles.columns}>
                <section className={styles.block} aria-labelledby="overview-objective">
                    <h2 id="overview-objective"><Target size={16} aria-hidden="true" /> {t("Project objective")}</h2>
                    <p>{project.objective || t("No objective added yet.")}</p>
                </section>
                <section className={styles.block} aria-labelledby="overview-details">
                    <h2 id="overview-details"><Info size={16} aria-hidden="true" /> {t("Project details")}</h2>
                    <dl className={styles.details}>
                        <div><dt>{t("Project manager")}</dt><dd>{project.pmAssignment?.displayName || t(hasProjectManager ? "Assigned" : "Not set")}</dd></div>
                        <div><dt>{t("Planned start")}</dt><dd>{formatOverviewDate(project.plannedStart)}</dd></div>
                        <div><dt>{t("Committed deadline")}</dt><dd>{formatOverviewDate(project.committedDeadline)}</dd></div>
                    </dl>
                </section>
            </div>

            {quickLinks.length > 0 && (
                <section className={styles.block} aria-labelledby="overview-workbench">
                    <h2 id="overview-workbench">{t(isPm ? "PM scheduling & governance" : "Execution workbench")}</h2>
                    <div className={styles.quickGrid}>
                        {quickLinks.map(({ label, href, icon: Icon }) => (
                            <Link key={label} href={href} className={`devsphere-button ${styles.quickCard}`}>
                                <Icon size={16} aria-hidden="true" />
                                <span>{t(label)}</span>
                                <ArrowRight size={14} aria-hidden="true" />
                            </Link>
                        ))}
                    </div>
                </section>
            )}

            {(requirementsHref || backlogHref) && <section className={styles.block} aria-labelledby="overview-start">
                <h2 id="overview-start"><ListChecks size={16} aria-hidden="true" /> {t("Get started")}</h2>
                {requirementsHref && <div className={styles.step}>
                    <div>
                        <h3>{t("Define project requirements")}</h3>
                        <p>{t("Capture the project scope before breaking it down into work items.")}</p>
                    </div>
                    <Link href={requirementsHref} className="devsphere-button">
                        {t("Open Requirements")} <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>}
                {backlogHref && <div className={styles.step}>
                    <div>
                        <h3>{t("Backlog")}</h3>
                        {effectiveBacklogCount !== undefined && <p>{effectiveBacklogCount ? t(effectiveBacklogCount === 1 ? "{count} work item" : "{count} work items", { count: formatNumber(effectiveBacklogCount) }) : t("No backlog items yet.")}</p>}
                    </div>
                    <Link href={backlogHref} className="devsphere-button">
                        {t("Open Backlog")} <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>}
            </section>}

            {liveOverview && <>
                <section className={styles.liveStrip} aria-label={t("Live project metrics")}>
                    <article className={styles.liveStatCard}>
                        <span className={styles.liveStatLabel}>{t("Delivery progress")}</span>
                        <strong className={styles.liveStatValue}>{formatNumber(donePercent)}%</strong>
                        <span className={styles.liveStatMeta}>
                            {t("{done} of {total} done", { done: formatNumber(statusSummary.done), total: formatNumber(statusSummary.total) })}
                        </span>
                    </article>
                    <article className={styles.liveStatCard}>
                        <span className={styles.liveStatLabel}>{t("Active sprint")}</span>
                        <strong className={styles.liveStatValue}>{activeSprint ? activeSprint.name : t("None")}</strong>
                        <span className={styles.liveStatMeta}>
                            {activeSprint?.endDate ? `${t("Ends")} ${formatDate(activeSprint.endDate, undefined, t("Not set"))}` : t("Ready to plan")}
                        </span>
                    </article>
                    <article className={styles.liveStatCard}>
                        <span className={styles.liveStatLabel}>{liveOverview.scheduleEntries !== null ? t("Scheduled blocks") : t("Milestones")}</span>
                        <strong className={styles.liveStatValue}>
                            {liveOverview.scheduleEntries !== null
                                ? formatNumber(liveOverview.scheduleEntries.length)
                                : formatNumber(liveOverview.milestones.length)}
                        </strong>
                        <span className={styles.liveStatMeta}>
                            {liveOverview.scheduleEntries !== null
                                ? t("{count} milestones tracked", { count: formatNumber(liveOverview.milestones.length) })
                                : t("Timeline checkpoints")}
                        </span>
                    </article>
                    {openAlerts !== null && <article className={styles.liveStatCard}>
                        <span className={styles.liveStatLabel}>{t("Open alerts")}</span>
                        <strong className={styles.liveStatValue}>{formatNumber(openAlerts.length)}</strong>
                        <span className={styles.liveStatMeta}>
                            {openAlerts.length > 0 ? t("Needs review in Control Tower") : t("All signals clear")}
                        </span>
                    </article>}
                </section>

                <div className={styles.liveGrid}>
                    <section className={styles.liveCard} aria-labelledby="overview-delivery">
                        <div className={styles.liveCardHead}>
                            <h2 id="overview-delivery"><Kanban size={16} aria-hidden="true" /> {t("Delivery pulse")}</h2>
                            {(boardHref || sprintsHref) && <Link className={styles.liveCardLink} href={boardHref || sprintsHref}>
                                {t(boardHref ? "Open Board" : "View Sprints")} <ArrowRight size={14} aria-hidden="true" />
                            </Link>}
                        </div>
                        <div className={styles.progressWrap}>
                            <div className={styles.progressMeta}>
                                <span>{t("Work items completed")}</span>
                                <strong>{formatNumber(statusSummary.done)} / {formatNumber(statusSummary.total)}</strong>
                            </div>
                            <div className={styles.progressTrack} role="progressbar" aria-valuenow={donePercent} aria-valuemin={0} aria-valuemax={100}>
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
                    </section>

                    <section className={styles.liveCard} aria-labelledby="overview-milestones">
                        <div className={styles.liveCardHead}>
                            <h2 id="overview-milestones"><Target size={16} aria-hidden="true" /> {t("Milestones & schedule")}</h2>
                            {(ganttHref || milestonesHref) && <Link className={styles.liveCardLink} href={ganttHref || milestonesHref}>
                                {t(ganttHref ? "Open Gantt" : "Milestones")} <ArrowRight size={14} aria-hidden="true" />
                            </Link>}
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
                                        <span className={styles.severityBadge} data-tone={milestone.status === "ACHIEVED" || milestone.status === "ON_TRACK" ? "good" : milestone.status === "AT_RISK" ? "warn" : milestone.status === "MISSED" ? "bad" : "neutral"}>
                                            {t(MILESTONE_STATUS_LABELS[milestone.status] ?? milestone.status ?? "Pending")}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className={styles.liveEmpty}>{t("No milestones created yet.")}</p>
                        )}
                    </section>

                    <section className={styles.liveCard} aria-labelledby="overview-chat">
                        <div className={styles.liveCardHead}>
                            <h2 id="overview-chat">
                                <MessageSquare size={16} aria-hidden="true" /> {t("Recent messages")}
                                {liveOverview.primaryChannel?.name && <span className={styles.channelTag}>#{liveOverview.primaryChannel.name}</span>}
                            </h2>
                            {chatHref && <Link className={styles.liveCardLink} href={chatHref}>
                                {t("Open Chat")} <ArrowRight size={14} aria-hidden="true" />
                            </Link>}
                        </div>
                        {liveOverview.recentMessages.length > 0 ? (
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
                            <p className={styles.liveEmpty}>{t("No messages in this channel yet.")}</p>
                        )}
                    </section>

                    {openAlerts !== null && <section className={styles.liveCard} aria-labelledby="overview-alerts">
                        <div className={styles.liveCardHead}>
                            <h2 id="overview-alerts"><ShieldAlert size={16} aria-hidden="true" /> {t("Active alerts")}</h2>
                            {controlTowerHref && <Link className={styles.liveCardLink} href={controlTowerHref}>
                                {t("Control Tower")} <ArrowRight size={14} aria-hidden="true" />
                            </Link>}
                        </div>
                        {openAlerts.length > 0 ? (
                            <ul className={styles.liveList}>
                                {openAlerts.slice(0, 4).map((alert) => (
                                    <li className={styles.liveListItem} key={alert.id}>
                                        <div className={styles.liveItemMain}>
                                            <span className={styles.liveItemTitle}>{alert.title}</span>
                                            <span className={styles.liveItemMeta}>{t(ALERT_STATUS_LABELS[alert.status] ?? alert.status)}</span>
                                        </div>
                                        <span className={styles.severityBadge} data-tone={alert.severity === "CRITICAL" || alert.severity === "HIGH" ? "bad" : alert.severity === "MEDIUM" ? "warn" : "neutral"}>
                                            {t(ALERT_SEVERITY_LABELS[alert.severity] ?? alert.severity ?? "Medium")}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className={styles.liveEmptyOk}><CheckCircle2 size={15} aria-hidden="true" /> {t("No open schedule or delivery alerts.")}</p>
                        )}
                    </section>}
                </div>
            </>}
        </main>
    );
}
