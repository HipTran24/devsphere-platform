"use client";

import Link from "next/link";
import { AlertCircle, AtSign, Bell, Check, CheckCheck, ClipboardList, GitPullRequest } from "lucide-react";
import { memo, useMemo, useState, useSyncExternalStore } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import LoadingState from "../../../components/ui/LoadingState";
import { formatUiError } from "../../../components/ui/uiStateHelpers";
import { readDemoValue, writeDemoValue } from "../../auth/demo-store";
import { backlogStorageKey } from "../../project/backlog/sample-backlog";
import { taskMentionMembers } from "../../project/backlog/task-comments";
import { isProjectManager, readProject, receivedPmAssignments, respondToPmAssignment } from "../demo-workspaces";
import styles from "../styles/WorkspaceHomeContent.module.css";

const notificationGroups = [
    {
        label: "Today",
        visibleRows: 2,
        items: [
            {
                id: "workspace-search",
                Icon: ClipboardList,
                title: "Task assigned",
                body: "You were assigned Implement workspace search.",
                workspace: "DevSphere",
                category: "Task",
                time: "10:42",
                unread: true,
            },
            {
                id: "pull-request-42",
                Icon: GitPullRequest,
                title: "Pull request ready for review",
                body: "Your review was requested on PR #42.",
                workspace: "DevSphere",
                category: "GitHub",
                time: "09:15",
                unread: true,
            },
            {
                id: "sprint-plan-ready",
                Icon: ClipboardList,
                title: "Planning proposal ready",
                body: "The revised sprint plan is ready for review.",
                workspace: "DevSphere",
                category: "Planning",
                time: "08:45",
                unread: true,
            },
            {
                id: "deadline-updated",
                Icon: ClipboardList,
                title: "Task deadline updated",
                body: "The deadline for dashboard testing was moved to 24 Nov.",
                workspace: "Client Portal",
                category: "Task",
                time: "08:10",
                unread: false,
            },
        ],
    },
    {
        label: "Earlier",
        visibleRows: 1,
        items: [
            {
                id: "ci-build",
                Icon: AlertCircle,
                title: "CI checks failed",
                body: "The build failed on the Client Portal branch.",
                workspace: "Client Portal",
                category: "GitHub",
                time: "18 Nov",
                unread: false,
            },
            {
                id: "accessibility-task-blocked",
                Icon: AlertCircle,
                title: "Task blocked",
                body: "Accessibility testing is waiting for the updated design.",
                workspace: "Design Library",
                category: "Alerts",
                time: "17 Nov",
                unread: true,
            },
            {
                id: "pull-request-36",
                Icon: GitPullRequest,
                title: "Pull request merged",
                body: "PR #36 was merged into the main branch.",
                workspace: "DevSphere",
                category: "GitHub",
                time: "16 Nov",
                unread: false,
            },
        ],
    },
];

let alertStorageRevision = 0;

function subscribeToAlerts(onChange) {
    function handleStorage(event) {
        if (event.storageArea === window.localStorage) {
            alertStorageRevision += 1;
            onChange();
        }
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
}

const getAlertRevisionSnapshot = () => alertStorageRevision;
const getServerRevisionSnapshot = () => 0;

export default memo(function WorkspaceNotifications({
    currentUser,
    workspaces = [],
    groups: initialGroups = notificationGroups,
    loading = false,
    error = null,
    onRetry,
}) {
    const { t, formatDateTime, formatNumber, translateError } = useLocale();
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [readIds, setReadIds] = useState([]);
    const [localRevision, setLocalRevision] = useState(0);
    const [respondingId, setRespondingId] = useState(null);
    const [assignmentError, setAssignmentError] = useState("");
    const [statusAnnouncement, setStatusAnnouncement] = useState("");
    const email = (currentUser?.email ?? "").trim().toLowerCase();
    const readMentionsKey = `devsphere.demo.read-task-mentions:${email}`;
    const storageRevision = useSyncExternalStore(subscribeToAlerts, getAlertRevisionSnapshot, getServerRevisionSnapshot);
    const alertRevision = storageRevision + localRevision;

    const alerts = useMemo(() => {
        void alertRevision;
        if (!email || !Array.isArray(workspaces) || workspaces.length === 0) return [];
        const readMentions = new Set(readDemoValue(readMentionsKey, true) ?? []);
        return workspaces.flatMap((workspace) => {
            if (workspace.status !== "ACTIVE" || !workspace.ownerEmail) return [];
            const project = readProject(email, workspace.slug);
            if (!project) return [];
            const isManager = isProjectManager(project, workspace, currentUser);
            const canSeeMentions = isManager
                || taskMentionMembers(project, workspace.members).some((member) => member.email === email);
            if (!canSeeMentions) return [];
            const key = backlogStorageKey(workspace.projectStorageEmail ?? workspace.ownerEmail, workspace.slug);
            const backlog = readDemoValue(key, true);
            return [
                ...(isManager ? backlog?.blockerAlerts ?? [] : []),
                ...(backlog?.mentionAlerts ?? []),
            ].filter(({ recipient }) => recipient === email)
                .map((alert) => ({
                    ...alert, workspace: workspace.name, slug: workspace.slug,
                    unread: !alert.taskId || !readMentions.has(alert.id),
                }));
        }).sort((a, b) => b.at.localeCompare(a.at));
    }, [email, workspaces, currentUser, readMentionsKey, alertRevision]);

    const mentionNotifications = useMemo(() => alerts.filter(({ taskId }) => taskId).map((alert) => ({
        id: alert.id,
        Icon: AtSign,
        title: t("Mentioned in {key} · {title}", { key: alert.key, title: alert.title }),
        body: t("{actor} mentioned you in a comment.", { actor: alert.actor }),
        href: `/w/${encodeURIComponent(alert.slug)}/projects?section=backlog&task=${encodeURIComponent(alert.taskId)}`,
        workspace: alert.workspace,
        category: "Task",
        time: formatDateTime(alert.at),
        unread: alert.unread,
    })), [alerts, t, formatDateTime]);

    const blockerNotifications = useMemo(() => alerts.filter(({ taskId }) => !taskId).map((alert) => ({
        id: alert.id,
        Icon: AlertCircle,
        title: t("{key} blocked · {title}", { key: alert.key, title: alert.title }),
        body: alert.kind === "dependency" ? alert.reason : t("{actor} reported a blocker: {reason}", { actor: alert.actor, reason: alert.reason }),
        relatedWorkItem: alert.relatedWorkItem,
        workspace: alert.workspace,
        category: "Alerts",
        time: formatDateTime(alert.at),
        unread: true,
    })), [alerts, t, formatDateTime]);

    const assignments = useMemo(() => {
        void alertRevision;
        return email ? receivedPmAssignments(email) : [];
    }, [email, alertRevision]);

    const visibleAssignments = useMemo(
        () => assignments.filter(({ status }) => !unreadOnly || status === "PENDING"),
        [assignments, unreadOnly],
    );

    function markItemAsRead(id, title, isMention = false) {
        setReadIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
        if (isMention && email) {
            const saved = readDemoValue(readMentionsKey, true) ?? [];
            if (!saved.includes(id)) {
                writeDemoValue(readMentionsKey, [...saved, id], true);
                setLocalRevision((value) => value + 1);
            }
        }
        if (title) setStatusAnnouncement(t("Marked {title} as read.", { title }));
    }

    async function respond(assignment, accept) {
        setRespondingId(assignment.id);
        setAssignmentError("");
        try {
            await respondToPmAssignment(currentUser, assignment.slug, assignment.id, accept);
            setLocalRevision((value) => value + 1);
        } catch (err) {
            setAssignmentError(err.message);
        } finally {
            setRespondingId(null);
        }
    }

    const groups = useMemo(() => [
        { label: "Task mentions", visibleRows: 3, items: mentionNotifications },
        { label: "Blocker alerts", visibleRows: 3, items: blockerNotifications },
        ...initialGroups,
    ].map(({ label, visibleRows, items }) => ({
        label,
        visibleRows,
        items: items.map((item) => ({
            ...item,
            unread: item.unread && !readIds.includes(item.id),
        })),
    })), [mentionNotifications, blockerNotifications, initialGroups, readIds]);

    const unreadItems = useMemo(() => groups.flatMap(({ items }) => items.filter(({ unread }) => unread)), [groups]);
    const unreadCount = unreadItems.length + assignments.filter(({ status }) => status === "PENDING").length;
    const visibleGroups = useMemo(() => groups
        .map(({ label, visibleRows, items }) => ({
            label,
            visibleRows,
            items: unreadOnly ? items.filter(({ unread }) => unread) : items,
        }))
        .filter(({ items }) => items.length > 0), [groups, unreadOnly]);

    function markAllAsRead() {
        if (unreadItems.length === 0) return;
        const idsToMark = unreadItems.map(({ id }) => id);
        setReadIds((previous) => Array.from(new Set([...previous, ...idsToMark])));
        if (email) {
            const mentionIds = unreadItems.filter(({ href }) => Boolean(href)).map(({ id }) => id);
            if (mentionIds.length > 0) {
                const saved = readDemoValue(readMentionsKey, true) ?? [];
                writeDemoValue(readMentionsKey, Array.from(new Set([...saved, ...mentionIds])), true);
                setLocalRevision((value) => value + 1);
            }
        }
        setStatusAnnouncement(t("All notifications marked as read."));
    }

    return (
        <section id="notifications" className={styles.notificationsContent} aria-label={t("Notifications")}>
            <div className={styles.notificationHeader}>
                <div className={styles.notificationFilters} role="group" aria-label={t("Filter notifications")}>
                    <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>
                        {t("All")}
                    </button>
                    <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>
                        {t("Unread")} · {formatNumber(unreadCount)}
                    </button>
                </div>

                {!loading && !error && (
                    <button
                        type="button"
                        className={styles.markAllReadButton}
                        disabled={unreadItems.length === 0}
                        onClick={markAllAsRead}
                    >
                        <CheckCheck size={15} aria-hidden="true" />
                        <span>{t("Mark all as read")}</span>
                    </button>
                )}
            </div>

            <div className={styles.creationAnnouncement} role="status" aria-live="polite" aria-atomic="true">
                {statusAnnouncement}
            </div>

            {assignmentError && <p role="alert">{translateError(assignmentError)}</p>}
            {!loading && !error && visibleAssignments.map((assignment) => (
                <article className={styles.assignmentCard} key={assignment.id}>
                    <h3>{t("Project manager assignment")}</h3>
                    <p>{assignment.projectName} · {assignment.projectKey}</p>
                    <p>{t("Assigned by {name}", { name: assignment.assignedBy })}</p>
                    {assignment.status === "PENDING" ? (
                        <div className={styles.assignmentActions}>
                            <button type="button" className="devsphere-button" disabled={respondingId === assignment.id}
                                onClick={() => respond(assignment, false)}>{t("Decline")}</button>
                            <button type="button" className="devsphere-button devsphere-button-primary" disabled={respondingId === assignment.id}
                                onClick={() => respond(assignment, true)}>{t("Accept PM role")}</button>
                        </div>
                    ) : (
                        <div className={styles.assignmentActions}>
                            <span role="status">{t(assignment.status === "ACCEPTED" ? "PM role accepted" : "PM assignment declined")}</span>
                            {assignment.status === "ACCEPTED" && (
                                <Link className="devsphere-button devsphere-button-primary"
                                    href={`/w/${encodeURIComponent(assignment.slug)}/projects`}>{t("Open project")}</Link>
                            )}
                        </div>
                    )}
                </article>
            ))}

            {loading ? (
                <LoadingState variant="list" label="Loading notifications…" count={3} />
            ) : error ? (
                <ErrorState
                    compact
                    title={formatUiError(error).title}
                    message={formatUiError(error, "Unable to load notifications.").message}
                    code={formatUiError(error).code}
                    onRetry={onRetry}
                    retryLabel="Retry"
                />
            ) : visibleGroups.length === 0 && visibleAssignments.length === 0 ? (
                <EmptyState
                    compact
                    icon={Bell}
                    title={unreadOnly ? "You’re all caught up." : "No notifications yet."}
                    description={
                        unreadOnly
                            ? "All unread notifications have been reviewed."
                            : "Workspace updates and activity alerts will appear here."
                    }
                    actionLabel={unreadOnly ? "Show all notifications" : undefined}
                    onAction={unreadOnly ? () => setUnreadOnly(false) : undefined}
                />
            ) : visibleGroups.length > 0 ? (
                visibleGroups.map(({ label, visibleRows, items }) => (
                    <div className={styles.notificationGroup} key={label}>
                        <h2>{t(label)}</h2>
                        <div
                            className={styles.notificationScroll}
                            style={{ "--notification-visible-rows": visibleRows }}
                            role="region"
                            aria-label={`${t(label)} ${t("notifications")}`}
                            tabIndex={0}
                        >
                            <ul>
                                {items.map(({ id, Icon, title, body, href, relatedWorkItem, workspace, category, time, unread }) => (
                                    <li key={id} className={styles.notificationItem} data-unread={unread}>
                                        <span className={styles.notificationIcon}>
                                            <Icon size={18} aria-hidden="true" />
                                        </span>
                                        <div className={styles.notificationText}>
                                            <h3>{t(title)}</h3>
                                            <p>{t(body)}</p>
                                            {relatedWorkItem && <p>{t("Related work item")} · {relatedWorkItem.key} · {relatedWorkItem.title}</p>}
                                            <small className={styles.notificationContext}>
                                                {workspace}
                                                <span className={styles.notificationSeparator} aria-hidden="true">·</span>
                                                {t(category)}
                                            </small>
                                            {href && <Link href={href} className={styles.notificationTaskLink} onClick={() => markItemAsRead(id, title, true)}>
                                                {t("Open task")}
                                            </Link>}
                                        </div>
                                        <div className={styles.notificationMeta}>
                                            <span>{time}</span>
                                            {unread && (
                                                <button
                                                    type="button"
                                                    aria-label={`${t("Mark as read")}: ${t(title)}`}
                                                    title={t("Mark as read")}
                                                    onClick={() => markItemAsRead(id, title, Boolean(href))}
                                                >
                                                    <Check size={16} aria-hidden="true" />
                                                </button>
                                            )}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                ))
            ) : null}
        </section>
    );
});
