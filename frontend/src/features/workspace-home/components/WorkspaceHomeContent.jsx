"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import {
    AlertCircle,
    ArrowDown,
    ArrowUp,
    ArrowUpRight,
    AtSign,
    Bell,
    BriefcaseBusiness,
    Check,
    CheckCheck,
    ChevronLeft,
    ChevronRight,
    CircleCheck,
    ClipboardList,
    Clock,
    FolderCode,
    GitPullRequest,
    Inbox,
    KeyRound,
    MailPlus,
    RotateCcw,
    Search,
    ShieldCheck,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { safeNotificationLink } from "../../account/account-api";
import tableDimensions from "../../../styles/WorkspaceTableDimensions.module.css";
import { filterProjectInvitations, InvitationExpiry, InvitationPagination, invitationPageSize, InvitationStatus } from "../../project/shared/ProjectInvitationPresentation";
import { demoPeopleByName, projectRoles, receivedProjectInvitations, respondToProjectInvitation, sampleWorkspaces } from "../demo-workspaces";
import { projectRoleOptions } from "../workspace-project-api";
import WorkspaceNotifications from "./WorkspaceNotifications";
import LoadingState from "../../../components/ui/LoadingState";
import ErrorState from "../../../components/ui/ErrorState";
import EmptyState from "../../../components/ui/EmptyState";
import { formatUiError, resolveViewState } from "../../../components/ui/uiStateHelpers";
import styles from "../styles/WorkspaceHomeContent.module.css";

const menuItems = [
    { href: "#my-workspaces", label: "Workspaces", Icon: BriefcaseBusiness },
    { href: "#invitations", label: "Invites", Icon: Inbox },
    { href: "#notifications", label: "Notifications", Icon: Bell },
];

const workspacesPerPage = 6;

const sampleInvitations = [
    { id: "platform-ops", workspace: "Platform Ops", inviter: "Kieu Tien", role: "Developer", expiresAt: "2026-12-01T18:00:00Z" },
    { id: "research-lab", workspace: "Research Lab", inviter: "Alex Nguyen", role: "Viewer", expiresAt: "2026-12-03T18:00:00Z" },
    { id: "documentation", workspace: "Documentation", inviter: "Minh Tran", role: "Client", expiresAt: "2026-12-05T18:00:00Z" },
    { id: "developer-hub", workspace: "Developer Hub", inviter: "Linh Pham", role: "Developer", expiresAt: "2026-12-08T18:00:00Z" },
];

function resolveRealNotificationVisual(item) {
    const signal = `${item.type || ""} ${item.category || ""} ${item.title || ""}`.toUpperCase();
    if (signal.includes("GITHUB") || signal.includes("PR") || signal.includes("PULL") || signal.includes("COMMIT")) {
        return { Icon: GitPullRequest, category: "GitHub" };
    }
    if (signal.includes("ALERT") || signal.includes("RISK") || signal.includes("BLOCK") || signal.includes("SLA")) {
        return { Icon: AlertCircle, category: "Alerts" };
    }
    if (signal.includes("MENTION") || signal.includes("CHAT") || signal.includes("MESSAGE")) {
        return { Icon: AtSign, category: "Chat" };
    }
    if (signal.includes("PLAN") || signal.includes("SPRINT") || signal.includes("PROPOSAL")) {
        return { Icon: ClipboardList, category: "Planning" };
    }
    if (signal.includes("TASK") || signal.includes("WORK_ITEM") || signal.includes("DEADLINE")) {
        return { Icon: ClipboardList, category: "Task" };
    }
    return { Icon: Bell, category: "Notifications" };
}

function RealWorkspaceNotifications({
    items,
    pmAssignments = [],
    onRespondPmAssignment,
    loading,
    error,
    onRetry,
    onMarkRead,
    onMarkAllRead,
}) {
    const { t, formatDateTime, formatNumber } = useLocale();
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [busy, setBusy] = useState(false);
    const [respondingAssignmentId, setRespondingAssignmentId] = useState(null);
    const [assignmentError, setAssignmentError] = useState("");

    const unreadItemsCount = useMemo(() => items.filter((item) => !item.readAt).length, [items]);
    const pendingAssignmentsCount = useMemo(
        () => pmAssignments.filter((item) => item.status === "PENDING").length,
        [pmAssignments],
    );
    const unreadCount = unreadItemsCount + pendingAssignmentsCount;
    const visibleAssignments = useMemo(
        () => pmAssignments.filter((item) => !unreadOnly || item.status === "PENDING"),
        [pmAssignments, unreadOnly],
    );

    const groups = useMemo(() => {
        const filtered = unreadOnly ? items.filter((item) => !item.readAt) : items;
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const todayMs = startOfToday.getTime();
        const todayItems = [];
        const earlierItems = [];
        for (const item of filtered) {
            const createdMs = item.createdAt ? new Date(item.createdAt).getTime() : 0;
            if (createdMs >= todayMs) todayItems.push(item);
            else earlierItems.push(item);
        }
        return [
            { label: "Today", visibleRows: 3, items: todayItems },
            { label: "Earlier", visibleRows: 2, items: earlierItems },
        ].filter((group) => group.items.length > 0);
    }, [items, unreadOnly]);

    async function handleSingleRead(id) {
        if (!onMarkRead || busy) return;
        setBusy(true);
        try { await onMarkRead(id); } finally { setBusy(false); }
    }

    async function handleAllRead() {
        if (!onMarkAllRead || busy) return;
        setBusy(true);
        try { await onMarkAllRead(); } finally { setBusy(false); }
    }

    async function handleRespondAssignment(assignment, accept) {
        if (!onRespondPmAssignment || respondingAssignmentId) return;
        setRespondingAssignmentId(assignment.id);
        setAssignmentError("");
        try {
            await onRespondPmAssignment(assignment, accept);
        } catch (failure) {
            setAssignmentError(formatUiError(failure, "Unable to load project setup.").message);
        } finally {
            setRespondingAssignmentId(null);
        }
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
                <div className={styles.notificationActionsBar}>
                    {!loading && !error && (
                        <button
                            type="button"
                            className={styles.markAllReadButton}
                            disabled={busy || unreadItemsCount === 0}
                            onClick={handleAllRead}
                        >
                            <CheckCheck size={15} aria-hidden="true" />
                            <span>{t("Mark all as read")}</span>
                        </button>
                    )}
                    <Link href="/notifications" className={styles.markAllReadButton}>
                        {t("View all notifications")}
                    </Link>
                </div>
            </div>

            {assignmentError && <p role="alert">{t(assignmentError)}</p>}
            {!loading && !error && visibleAssignments.map((assignment) => (
                <article className={styles.assignmentCard} key={assignment.id}>
                    <h3>{t("Project manager assignment")}</h3>
                    <p>{assignment.projectName} · {assignment.projectKey}</p>
                    {assignment.workspaceName && <p>{assignment.workspaceName}</p>}
                    {assignment.status === "PENDING" ? (
                        <div className={styles.assignmentActions}>
                            <button
                                type="button"
                                className="devsphere-button"
                                disabled={respondingAssignmentId === assignment.id}
                                onClick={() => handleRespondAssignment(assignment, false)}
                            >
                                {t("Decline")}
                            </button>
                            <button
                                type="button"
                                className="devsphere-button devsphere-button-primary"
                                disabled={respondingAssignmentId === assignment.id}
                                onClick={() => handleRespondAssignment(assignment, true)}
                            >
                                {t("Accept PM role")}
                            </button>
                        </div>
                    ) : (
                        <div className={styles.assignmentActions}>
                            <span role="status">
                                {t(assignment.status === "ACCEPTED" ? "PM role accepted" : "PM assignment declined")}
                            </span>
                            {assignment.status === "ACCEPTED" && assignment.slug && (
                                <Link
                                    className="devsphere-button devsphere-button-primary"
                                    href={`/w/${encodeURIComponent(assignment.slug)}/projects`}
                                >
                                    {t("Open project")}
                                </Link>
                            )}
                        </div>
                    )}
                </article>
            ))}

            {loading ? (
                <LoadingState variant="list" label={t("Loading notifications…")} count={3} />
            ) : error ? (
                <ErrorState
                    compact
                    title={formatUiError(error).title}
                    message={formatUiError(error, "Unable to load notifications.").message}
                    code={formatUiError(error).code}
                    onRetry={onRetry}
                    retryLabel={t("Retry")}
                />
            ) : groups.length === 0 && visibleAssignments.length === 0 ? (
                <EmptyState
                    compact
                    icon={Bell}
                    className={styles.emptyNotifications}
                    title={t(unreadOnly ? "You’re all caught up." : "No notifications yet")}
                    description={t(unreadOnly
                        ? "Unread updates across your projects appear here."
                        : "Activity updates across your workspaces will appear here.")}
                    actionLabel={unreadOnly ? t("Show all notifications") : undefined}
                    onAction={unreadOnly ? () => setUnreadOnly(false) : undefined}
                />
            ) : groups.length > 0 ? (
                groups.map(({ label, visibleRows, items: groupItems }) => (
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
                                {groupItems.map((item) => {
                                    const unread = !item.readAt;
                                    const link = safeNotificationLink(item.deeplink);
                                    const { Icon, category } = resolveRealNotificationVisual(item);
                                    return (
                                        <li key={item.id} className={styles.notificationItem} data-unread={unread}>
                                            <span className={styles.notificationIcon} aria-hidden="true">
                                                <Icon size={18} />
                                            </span>
                                            <div className={styles.notificationText}>
                                                <h3>{item.title}</h3>
                                                <p>{item.body}</p>
                                                <small className={styles.notificationContext}>
                                                    {t(category)}
                                                </small>
                                                {link && (
                                                    <Link
                                                        href={link}
                                                        className={styles.notificationTaskLink}
                                                        onClick={() => unread && handleSingleRead(item.id)}
                                                    >
                                                        {t("View update")}
                                                    </Link>
                                                )}
                                            </div>
                                            <div className={styles.notificationMeta}>
                                                <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
                                                {unread && (
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        aria-label={`${t("Mark as read")}: ${item.title}`}
                                                        title={t("Mark as read")}
                                                        onClick={() => handleSingleRead(item.id)}
                                                    >
                                                        <Check size={16} aria-hidden="true" />
                                                    </button>
                                                )}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    </div>
                ))
            ) : null}
        </section>
    );
}

export default function WorkspaceHomeContent({
    workspaces = sampleWorkspaces,
    currentUser,
    demo = true,
    children,
    pendingInvitations = sampleInvitations,
    loading = false,
    error = null,
    onRetry,
    onCreateWorkspace,
    invitationsLoading = false,
    invitationsError = null,
    onRetryInvitations,
    onRespondRealInvitation,
    projectSummaries,
    realPmAssignments = [],
    onRespondRealPmAssignment,
    realNotifications = [],
    notificationsLoading = false,
    notificationsError = null,
    onRetryNotifications,
    onMarkNotificationRead,
    onMarkAllNotificationsRead,
}) {
    const { t } = useLocale();
    const isAdmin = !demo && currentUser?.systemRole?.toUpperCase() === "ADMIN";
    const availableInviteRoles = useMemo(
        () => (demo ? projectRoles : projectRoleOptions.map(({ name }) => name)),
        [demo],
    );
    const invitationGradientPrefix = useId();
    const workspaceGradientPrefix = useId();
    const [invitationResponses, setInvitationResponses] = useState({});
    const [inviteError, setInviteError] = useState("");
    const [respondingId, setRespondingId] = useState(null);
    const [invitePage, setInvitePage] = useState(1);
    const [inviteFilter, setInviteFilter] = useState("all");
    const [inviteQuery, setInviteQuery] = useState("");
    const [inviteRole, setInviteRole] = useState("");
    const [currentHref, setCurrentHref] = useState(menuItems[0].href);
    const [searchOpen, setSearchOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [nameSort, setNameSort] = useState(null);
    const searchInputRef = useRef(null);
    const searchButtonRef = useRef(null);
    const matchingWorkspaces = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = q ? workspaces.filter(({ name }) => name.toLowerCase().includes(q)) : [...workspaces];
        if (nameSort) {
            list.sort((first, second) =>
                nameSort === "ascending"
                    ? first.name.localeCompare(second.name)
                    : second.name.localeCompare(first.name)
            );
        }
        return list;
    }, [workspaces, query, nameSort]);
    const pageCount = Math.ceil(matchingWorkspaces.length / workspacesPerPage);
    const currentPage = Math.min(page, Math.max(1, pageCount));
    const pageStart = (currentPage - 1) * workspacesPerPage;
    const visibleWorkspaces = useMemo(
        () => matchingWorkspaces.slice(pageStart, pageStart + workspacesPerPage),
        [matchingWorkspaces, pageStart],
    );
    const userEmail = currentUser?.email ?? "";
    const baseInvitations = demo || pendingInvitations !== sampleInvitations ? pendingInvitations : [];
    const invitations = [...(demo && userEmail ? receivedProjectInvitations(userEmail) : []), ...baseInvitations].map((invite) => ({
        ...invite, status: invite.status ?? invitationResponses[invite.id] ?? "PENDING",
    }));
    const awaitingResponse = invitations.filter(({ status }) => status === "PENDING");
    const respondedInvites = invitations.filter(({ status }) => status !== "PENDING");
    const inviteFilters = [
        { key: "all", label: "All", invitations, emptyMessage: "No invitations yet" },
        { key: "pending", label: "Pending", invitations: awaitingResponse, emptyMessage: "No pending invitations" },
        { key: "responded", label: "Responded", invitations: respondedInvites, emptyMessage: "No responded invitations yet" },
    ];
    const selectedInviteFilter = inviteFilters.find(({ key }) => key === inviteFilter);
    const matchingInvites = filterProjectInvitations(selectedInviteFilter.invitations, inviteRole, inviteQuery,
        (invite) => `${invite.workspace} ${invite.inviter}`);
    const invitePageCount = Math.max(1, Math.ceil(matchingInvites.length / invitationPageSize));
    const currentInvitePage = Math.min(invitePage, invitePageCount);
    const inviteStart = (currentInvitePage - 1) * invitationPageSize;
    const visibleInvites = matchingInvites.slice(inviteStart, inviteStart + invitationPageSize);

    function selectInviteFilter(filter) {
        setInviteFilter(filter);
        setInvitePage(1);
    }

    async function respondToInvitation(invite, response) {
        if (invite.real && onRespondRealInvitation) {
            setRespondingId(invite.id);
            setInviteError("");
            try {
                await onRespondRealInvitation(invite.id, response === "ACCEPTED");
            } catch (failure) {
                setInviteError(formatUiError(failure, "Unable to load invitations.").message);
            } finally {
                setRespondingId(null);
            }
            return;
        }
        if (!invite.shared) {
            setInvitationResponses((previous) => ({ ...previous, [invite.id]: response }));
            return;
        }
        setRespondingId(invite.id);
        setInviteError("");
        try {
            await respondToProjectInvitation(currentUser, invite.slug, invite.id, response === "ACCEPTED");
        } catch (error) {
            setInviteError(error.message);
        } finally {
            setRespondingId(null);
        }
    }

    useEffect(() => {
        if (searchOpen) searchInputRef.current?.focus();
    }, [searchOpen]);

    function closeSearch() {
        setSearchOpen(false);
        setQuery("");
        setPage(1);
        searchButtonRef.current?.focus();
    }

    useEffect(() => {
        const sections = menuItems.flatMap(({ href }) => {
            const element = document.getElementById(href.slice(1));
            return element ? [{ href, element }] : [];
        });
        if (!sections.length) return;

        if (typeof IntersectionObserver === "function") {
            const visibleSet = new Set();
            const observer = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    const href = `#${entry.target.id}`;
                    if (entry.isIntersecting) visibleSet.add(href);
                    else visibleSet.delete(href);
                }
                const firstVisible = menuItems.find(({ href }) => visibleSet.has(href));
                if (firstVisible) setCurrentHref(firstVisible.href);
            }, { rootMargin: "-18% 0px -60% 0px", threshold: [0, 0.1] });
            sections.forEach(({ element }) => observer.observe(element));
            return () => observer.disconnect();
        }
    }, []);

    return (
        <section className={`${styles.section} ${tableDimensions.dimensions}`} aria-label={t("Workspace content")}
            style={{ "--table-rows-per-page": workspacesPerPage }}>
            <nav className={styles.sidebar} aria-label={t("Workspace navigation")}>
                <ul className={styles.menu}>
                    {menuItems.map(({ href, label, Icon }) => (
                        <li key={href}>
                            <a
                                href={href}
                                className={styles.menuLink}
                                aria-current={href === currentHref ? "location" : undefined}
                            >
                                <Icon className={styles.menuIcon} size={18} aria-hidden="true" />
                                {t(label)}
                            </a>
                        </li>
                    ))}
                </ul>
            </nav>

            <div className={styles.contentColumn}>
                <div
                    id="my-workspaces"
                    className={styles.workspaceContent}
                >
                    <div className={styles.workspaceToolbar}>
                        {isAdmin && (
                            <Link href="/admin" className={styles.adminToolbarLink}>
                                <ShieldCheck size={15} aria-hidden="true" />
                                <span>{t("System administration")}</span>
                            </Link>
                        )}
                        <div className={styles.workspaceSearch}>
                            <button
                                ref={searchButtonRef}
                                type="button"
                                className={styles.toolbarButton}
                                aria-label={t("Search workspaces")}
                                aria-expanded={searchOpen}
                                onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}
                            >
                                <Search size={18} aria-hidden="true" />
                            </button>
                            {searchOpen && (
                                <input
                                    ref={searchInputRef}
                                    type="search"
                                    aria-label={t("Filter workspaces by name")}
                                    placeholder={t("Search workspaces…")}
                                    value={query}
                                    onChange={(event) => {
                                        setQuery(event.target.value);
                                        setPage(1);
                                    }}
                                    onKeyDown={(event) => {
                                        if (event.key === "Escape") {
                                            event.preventDefault();
                                            event.stopPropagation();
                                            closeSearch();
                                        }
                                    }}
                                />
                            )}
                        </div>
                    </div>

                    {(() => {
                        const workspaceViewState = resolveViewState({
                            loading,
                            error,
                            isEmpty: workspaces.length === 0,
                        });
                        if (workspaceViewState === "loading") {
                            return <LoadingState variant="list" label={t("Loading workspaces…")} count={4} />;
                        }
                        if (workspaceViewState === "error") {
                            const formatted = formatUiError(error, "Unable to load your workspaces.");
                            return (
                                <ErrorState
                                    title={formatted.title}
                                    message={formatted.message}
                                    code={formatted.code}
                                    onRetry={onRetry}
                                    retryLabel={t("Retry")}
                                />
                            );
                        }
                        if (workspaceViewState === "empty") {
                            return (
                                <EmptyState
                                    icon={BriefcaseBusiness}
                                    title={t("No workspaces yet")}
                                    description={t("You don’t have any workspaces yet. Create one to start planning and shipping together.")}
                                    actionLabel={onCreateWorkspace ? t("Create workspace") : undefined}
                                    onAction={onCreateWorkspace}
                                />
                            );
                        }
                        if (visibleWorkspaces.length === 0) {
                            return (
                                <EmptyState
                                    icon={Search}
                                    title={t("No matching workspaces found")}
                                    description={t("No workspaces match “{query}”. Try another keyword or clear your search.", { query: query.trim() })}
                                    actionLabel={t("Clear search")}
                                    onAction={closeSearch}
                                />
                            );
                        }
                        return (
                            <>
                                <div
                                    className={styles.workspaceTableFrame}
                                    style={{ "--workspaces-per-page": workspacesPerPage }}
                                    role="region"
                                    aria-label={t("My Workspaces")}
                                    tabIndex={0}
                                >
                                    <table className={styles.workspaceTable} aria-label={t("My Workspaces")}>
                                        <thead>
                                            <tr>
                                                <th scope="col" aria-sort={nameSort ?? "none"}>
                                                    <button
                                                        type="button"
                                                        className={styles.workspaceSort}
                                                        onClick={() => {
                                                            setNameSort(nameSort === "ascending" ? "descending" : "ascending");
                                                            setPage(1);
                                                        }}
                                                    >
                                                        {t("Workspace")}
                                                        {nameSort === "ascending" ? (
                                                            <ArrowUp size={14} aria-hidden="true" />
                                                        ) : (
                                                            <ArrowDown size={14} aria-hidden="true" />
                                                        )}
                                                    </button>
                                                </th>
                                                <th scope="col">{t("Your role")}</th>
                                                <th scope="col">{t("Created by")}</th>
                                                <th scope="col">{t("Status")}</th>
                                                <th scope="col" className={styles.workspaceActionCell}>{t("Action")}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {visibleWorkspaces.map(({ id: wsId, slug, name, role, createdBy, status }, index) => {
                                                const project = !demo && wsId ? projectSummaries?.[wsId] : null;
                                                const gradientId = `${workspaceGradientPrefix}-${index}`;
                                                const creator = (createdBy === "You" ? currentUser : demo ? demoPeopleByName.get(createdBy) : null)
                                                    ?? { displayName: createdBy };
                                                const inSetup = status === "SETUP_INCOMPLETE";
                                                const StatusIcon = inSetup ? Clock : CircleCheck;
                                                const action = inSetup
                                                    ? role === "Owner" ? "Continue setup" : !demo && "Open"
                                                    : "Open";
                                                const setupLink = action === "Continue setup";
                                                const destination = action && slug ? `/w/${encodeURIComponent(slug)}/${setupLink ? "setup" : "projects"}` : null;

                                                return (
                                                    <tr key={slug ?? name}>
                                                        <th scope="row">
                                                            <span className={styles.workspaceName}>
                                                                <FolderCode
                                                                    className={styles.workspaceAvatar}
                                                                    size={20}
                                                                    stroke={`url(#${gradientId})`}
                                                                    strokeWidth={1.75}
                                                                    aria-hidden="true"
                                                                >
                                                                    <defs>
                                                                        <linearGradient id={gradientId} x1="2" x2="23" y1="0" y2="0" gradientUnits="userSpaceOnUse">
                                                                            <stop offset="0%" stopColor="var(--color-primary)" />
                                                                            <stop offset="100%" stopColor="#38bdf8" />
                                                                        </linearGradient>
                                                                    </defs>
                                                                </FolderCode>
                                                                {destination && !demo ? <Link className={styles.workspaceNameText} href={destination}>{name}</Link>
                                                                    : <span className={styles.workspaceNameText}>{name}</span>}
                                                                {project && <span className={styles.projectKeyBadge}>{project.projectKey}</span>}
                                                            </span>
                                                        </th>
                                                        <td>{t(role)}</td>
                                                        <td className={styles.workspaceCreator}>
                                                            <span className={styles.workspaceCreatorIdentity}>
                                                                <span className={styles.workspaceCreatorAvatar} style={avatarStyle(creator)} aria-hidden="true">
                                                                    {avatarInitials(creator.displayName || creator.email || createdBy)}
                                                                </span>
                                                                {createdBy === "You" ? t("You") : createdBy}
                                                            </span>
                                                        </td>
                                                        <td>
                                                            <span className={styles.workspaceStatus} data-status={status}>
                                                                <StatusIcon size={14} aria-hidden="true" />
                                                                {t(inSetup ? "Setup" : "Active")}
                                                            </span>
                                                        </td>
                                                        <td className={styles.workspaceActionCell}>
                                                            {destination ? (
                                                                <Link
                                                                    href={destination}
                                                                    className={styles.workspaceAction}
                                                                    aria-label={t(setupLink ? "Continue setup for {name}" : "Open project for {name}", { name })}
                                                                    title={t(action)}
                                                                >
                                                                    <ArrowUpRight size={18} aria-hidden="true" />
                                                                </Link>
                                                            ) : action && (
                                                                <ArrowUpRight
                                                                    className={styles.workspaceAction}
                                                                    size={18}
                                                                    role="img"
                                                                    aria-label={t(action)}
                                                                >
                                                                    <title>{t(action)}</title>
                                                                </ArrowUpRight>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {pageCount > 0 && (
                                    <nav className={styles.workspacePagination} aria-label={t("Workspace pagination")}>
                                        <button
                                            type="button"
                                            className={styles.workspacePageButton}
                                            aria-label={t("Previous page")}
                                            disabled={currentPage === 1}
                                            onClick={() => setPage(currentPage - 1)}
                                        >
                                            <ChevronLeft size={17} aria-hidden="true" />
                                        </button>
                                        <span className={styles.workspaceCurrentPage} aria-live="polite" aria-current="page">
                                            {currentPage}
                                        </span>
                                        <button
                                            type="button"
                                            className={styles.workspacePageButton}
                                            aria-label={t("Next page")}
                                            disabled={currentPage === pageCount}
                                            onClick={() => setPage(currentPage + 1)}
                                        >
                                            <ChevronRight size={17} aria-hidden="true" />
                                        </button>
                                    </nav>
                                )}
                            </>
                        );
                    })()}
                </div>

                {children}
                <section id="invitations" className={styles.invitesContent} aria-labelledby="workspace-invitations-title">
                    <div className={styles.inviteIntro}>
                        <div>
                            <h2 id="workspace-invitations-title">{t("My invitations")}</h2>
                            <p>{t("Accept or decline invitations to join a project.")}</p>
                        </div>
                        <div className={styles.inviteSearchFilters}>
                            <input type="search" aria-label={t("Search invitations by project or inviter")}
                                placeholder={t("Search project or inviter…")} value={inviteQuery} onChange={(event) => {
                                    setInviteQuery(event.target.value);
                                    setInvitePage(1);
                                }} />
                            <select aria-label={t("Filter invitations by project role")} value={inviteRole} onChange={(event) => {
                                setInviteRole(event.target.value);
                                setInvitePage(1);
                            }}>
                                <option value="">{t("All roles")}</option>
                                {availableInviteRoles.map((role) => <option key={role} value={role}>{t(role)}</option>)}
                            </select>
                        </div>
                        <div className={styles.inviteFilters} role="group" aria-label={t("Filter invitations")}>
                            {inviteFilters.map(({ key, label, invitations: filteredGroup }) => (
                                <button
                                    key={key}
                                    type="button"
                                    aria-pressed={inviteFilter === key}
                                    onClick={() => selectInviteFilter(key)}
                                >
                                    <strong className={styles.inviteFilterCount}>{filteredGroup.length}</strong>
                                    <span>{t(label)}</span>
                                </button>
                            ))}
                        </div>
                        {!demo && (
                            <Link href="/workspace-invitations" className={styles.inviteCodeLink}>
                                <KeyRound size={14} aria-hidden="true" />
                                <span>{t("Enter a workspace invitation code")}</span>
                            </Link>
                        )}
                    </div>

                    <div className={styles.inviteList}>
                        {inviteError && <p role="alert">{t(inviteError)}</p>}
                        {invitationsLoading ? (
                            <LoadingState variant="list" label={t("Loading invitations…")} count={2} />
                        ) : invitationsError ? (
                            <ErrorState
                                compact
                                headingLevel="h3"
                                title={formatUiError(invitationsError).title}
                                message={formatUiError(invitationsError, "Unable to load invitations.").message}
                                code={formatUiError(invitationsError).code}
                                onRetry={onRetryInvitations}
                                retryLabel={t("Retry")}
                            />
                        ) : matchingInvites.length === 0 ? (
                            <EmptyState
                                compact
                                headingLevel="h3"
                                className={styles.inviteStatePanel}
                                icon={Inbox}
                                title={t(selectedInviteFilter.invitations.length
                                    ? "No invitations match your search or filters"
                                    : selectedInviteFilter.emptyMessage)}
                                description={
                                    invitations.length === 0
                                        ? t("New project invitations will appear here.")
                                        : undefined
                                }
                            />
                        ) : (
                            <>
                                {visibleInvites.map((invite) => {
                                    const { id, workspace, workspaceName, inviter, expiresAt, slug, shared, status } = invite;
                                    const gradientId = `${invitationGradientPrefix}-${id}`;

                                    return (
                                        <article key={id} className={styles.inviteCard}>
                                            <MailPlus
                                                className={styles.inviteSymbol}
                                                size={20}
                                                stroke={`url(#${gradientId})`}
                                                strokeWidth={1.75}
                                                aria-hidden="true"
                                            >
                                                <defs>
                                                    <linearGradient id={gradientId} x1="2" x2="23" y1="0" y2="0" gradientUnits="userSpaceOnUse">
                                                        <stop offset="0%" stopColor="var(--color-primary)" />
                                                        <stop offset="100%" stopColor="#38bdf8" />
                                                    </linearGradient>
                                                </defs>
                                            </MailPlus>
                                            <div className={styles.inviteInfo}>
                                                <div className={styles.inviteTitle}>
                                                    <h3>{t("Join {workspace}", { workspace })}</h3>
                                                    <InvitationStatus status={status} className={styles.inviteStatus} />
                                                </div>
                                                <p>
                                                    {t("Invited by {inviter}", { inviter })}
                                                    {workspaceName ? ` · ${workspaceName}` : ""}
                                                </p>
                                            </div>

                                            <div className={styles.inviteDetails}>
                                                <dl className={styles.inviteFacts}>
                                                    <div>
                                                        <dt>{t("Role")}</dt>
                                                        <dd>{t(invite.role ?? "Member")}</dd>
                                                    </div>
                                                    <div>
                                                        <dt>{t("Expires")}</dt>
                                                        <dd><InvitationExpiry value={expiresAt} /></dd>
                                                    </div>
                                                </dl>

                                                <footer className={styles.inviteFooter}>
                                                    {status === "PENDING" && (
                                                        <>
                                                            <button type="button" className={`devsphere-button ${styles.inviteAccept}`}
                                                                disabled={respondingId !== null} onClick={() => respondToInvitation(invite, "ACCEPTED")}>
                                                                {t("Accept")}
                                                            </button>
                                                            <button type="button" className={`devsphere-button ${styles.inviteDecline}`}
                                                                disabled={respondingId !== null} onClick={() => respondToInvitation(invite, "DECLINED")}>
                                                                {t("Decline")}
                                                            </button>
                                                        </>
                                                    )}
                                                    {status !== "PENDING" && (!shared || status === "ACCEPTED") && (
                                                        <div className={styles.inviteResponse}>
                                                            {shared && status === "ACCEPTED" && slug && (
                                                                <Link className="devsphere-button" href={`/w/${encodeURIComponent(slug)}/projects`}>{t("Open Project")}</Link>
                                                            )}
                                                            {!shared && <button
                                                                type="button"
                                                                className={`devsphere-button ${styles.inviteUndo}`}
                                                                onClick={() => respondToInvitation(invite, null)}
                                                            >
                                                                <RotateCcw size={12} aria-hidden="true" />
                                                                {t("Undo")}
                                                            </button>}
                                                        </div>
                                                    )}
                                                </footer>
                                            </div>
                                        </article>
                                    );
                                })}
                                <InvitationPagination page={currentInvitePage} pageCount={invitePageCount} onPageChange={setInvitePage} />
                            </>
                        )}
                    </div>
                </section>

                {demo ? <WorkspaceNotifications
                    currentUser={currentUser}
                    workspaces={workspaces}
                    loading={notificationsLoading}
                    error={notificationsError}
                    onRetry={onRetryNotifications}
                /> : (
                    <RealWorkspaceNotifications
                        items={realNotifications}
                        pmAssignments={realPmAssignments}
                        onRespondPmAssignment={onRespondRealPmAssignment}
                        loading={notificationsLoading}
                        error={notificationsError}
                        onRetry={onRetryNotifications}
                        onMarkRead={onMarkNotificationRead}
                        onMarkAllRead={onMarkAllNotificationsRead}
                    />
                )}
            </div>
        </section>
    );
}
