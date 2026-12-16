"use client";

import {
    ArrowDown,
    ArrowUp,
    ArrowUpRight,
    Bell,
    BriefcaseBusiness,
    ChevronLeft,
    ChevronRight,
    CircleCheck,
    Clock,
    FolderCode,
    Inbox,
    MailPlus,
    RotateCcw,
    Search,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import tableDimensions from "../../../styles/WorkspaceTableDimensions.module.css";
import { isAuthMock } from "../../auth/api";
import { filterProjectInvitations, InvitationExpiry, InvitationPagination, invitationPageSize, InvitationStatus } from "../../project/shared/ProjectInvitationPresentation";
import { demoPeopleByName, projectRoles, receivedProjectInvitations, respondToProjectInvitation, sampleWorkspaces } from "../demo-workspaces";
import WorkspaceNotifications from "./WorkspaceNotifications";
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

export default function WorkspaceHomeContent({ workspaces = sampleWorkspaces, currentUser }) {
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
    const matchingWorkspaces = workspaces.filter(({ name }) =>
        name.toLowerCase().includes(query.trim().toLowerCase())
    );
    if (nameSort) {
        matchingWorkspaces.sort((first, second) =>
            nameSort === "ascending"
                ? first.name.localeCompare(second.name)
                : second.name.localeCompare(first.name)
        );
    }
    const pageCount = Math.ceil(matchingWorkspaces.length / workspacesPerPage);
    const currentPage = Math.min(page, Math.max(1, pageCount));
    const pageStart = (currentPage - 1) * workspacesPerPage;
    const visibleWorkspaces = matchingWorkspaces.slice(pageStart, pageStart + workspacesPerPage);
    const invitations = [...receivedProjectInvitations(currentUser.email), ...(isAuthMock ? sampleInvitations : [])].map((invite) => ({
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
        let frameId = null;

        function syncCurrentItem() {
            frameId = null;
            let activeHref = menuItems[0].href;

            for (const { href, element } of sections) {
                const scrollOffset = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
                if (element.getBoundingClientRect().top <= scrollOffset + 24) {
                    activeHref = href;
                }
            }

            setCurrentHref(activeHref);
        }

        function scheduleSync() {
            if (frameId === null) frameId = requestAnimationFrame(syncCurrentItem);
        }

        const observer = new ResizeObserver(scheduleSync);
        sections.forEach(({ element }) => observer.observe(element));
        window.addEventListener("scroll", scheduleSync, { passive: true });
        window.addEventListener("resize", scheduleSync);
        window.addEventListener("hashchange", scheduleSync);
        scheduleSync();

        return () => {
            observer.disconnect();
            if (frameId !== null) cancelAnimationFrame(frameId);
            window.removeEventListener("scroll", scheduleSync);
            window.removeEventListener("resize", scheduleSync);
            window.removeEventListener("hashchange", scheduleSync);
        };
    }, []);

    return (
        <section className={`${styles.section} ${tableDimensions.dimensions}`} aria-label="Workspace content"
            style={{ "--table-rows-per-page": workspacesPerPage }}>
            <nav className={styles.sidebar} aria-label="Workspace navigation">
                <ul className={styles.menu}>
                    {menuItems.map(({ href, label, Icon }) => (
                        <li key={href}>
                            <a
                                href={href}
                                className={styles.menuLink}
                                aria-current={href === currentHref ? "location" : undefined}
                            >
                                <Icon className={styles.menuIcon} size={18} aria-hidden="true" />
                                {label}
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
                        <div className={styles.workspaceSearch}>
                            <button
                                ref={searchButtonRef}
                                type="button"
                                className={styles.toolbarButton}
                                aria-label="Search workspaces"
                                aria-expanded={searchOpen}
                                onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}
                            >
                                <Search size={18} aria-hidden="true" />
                            </button>
                            {searchOpen && (
                                <input
                                    ref={searchInputRef}
                                    type="search"
                                    aria-label="Filter workspaces by name"
                                    placeholder="Search workspaces…"
                                    value={query}
                                    onChange={(event) => {
                                        setQuery(event.target.value);
                                        setPage(1);
                                    }}
                                    onKeyDown={(event) => {
                                        if (event.key === "Escape") closeSearch();
                                    }}
                                />
                            )}
                        </div>
                    </div>

                    <div
                        className={styles.workspaceTableFrame}
                        role="region"
                        aria-label="My Workspaces"
                        tabIndex={0}
                    >
                        <table className={styles.workspaceTable} aria-label="My Workspaces">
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
                                            Workspace
                                            {nameSort === "ascending" ? (
                                                <ArrowUp size={14} aria-hidden="true" />
                                            ) : (
                                                <ArrowDown size={14} aria-hidden="true" />
                                            )}
                                        </button>
                                    </th>
                                    <th scope="col">Your role</th>
                                    <th scope="col">Created by</th>
                                    <th scope="col">Status</th>
                                    <th scope="col" className={styles.workspaceActionCell}>Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleWorkspaces.map(({ slug, name, role, createdBy, status, projectRole }, index) => {
                                    const gradientId = `${workspaceGradientPrefix}-${index}`;
                                    const creator = (createdBy === "You" ? currentUser : demoPeopleByName.get(createdBy))
                                        ?? { displayName: createdBy };
                                    const inSetup = status === "SETUP_INCOMPLETE";
                                    const StatusIcon = inSetup ? Clock : CircleCheck;
                                    const client = !inSetup && projectRole === "Client";
                                    const action = inSetup
                                        ? role === "Owner" && "Continue setup"
                                        : client ? "Open Client Portal" : "Open";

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
                                                    <span className={styles.workspaceNameText}>{name}</span>
                                                </span>
                                            </th>
                                            <td>{role}</td>
                                            <td className={styles.workspaceCreator}>
                                                <span className={styles.workspaceCreatorIdentity}>
                                                    <span className={styles.workspaceCreatorAvatar} style={avatarStyle(creator)} aria-hidden="true">
                                                        {avatarInitials(creator.displayName || creator.email)}
                                                    </span>
                                                    {createdBy}
                                                </span>
                                            </td>
                                            <td>
                                                <span className={styles.workspaceStatus} data-status={status}>
                                                    <StatusIcon size={14} aria-hidden="true" />
                                                    {inSetup ? "Setup" : "Active"}
                                                </span>
                                            </td>
                                            <td className={styles.workspaceActionCell}>
                                                {action && slug ? (
                                                    <Link
                                                        href={`/w/${encodeURIComponent(slug)}/${inSetup ? "setup" : client ? "client" : "projects"}`}
                                                        className={styles.workspaceAction}
                                                        aria-label={inSetup ? `Continue setup for ${name}` :
                                                            client ? `Open Client Portal for ${name}` : `Open project for ${name}`}
                                                        title={action}
                                                    >
                                                        <ArrowUpRight size={18} aria-hidden="true" />
                                                    </Link>
                                                ) : action && (
                                                    <ArrowUpRight
                                                        className={styles.workspaceAction}
                                                        size={18}
                                                        role="img"
                                                        aria-label={action}
                                                    >
                                                        <title>{action}</title>
                                                    </ArrowUpRight>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                                {visibleWorkspaces.length === 0 && (
                                    <tr>
                                        <td colSpan={5} className={styles.workspaceEmptyCell}>
                                            <span role="status">
                                                {workspaces.length === 0
                                                    ? "You don’t have any workspaces yet."
                                                    : "No matching workspaces found."}
                                            </span>
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    {pageCount > 0 && (
                        <nav className={styles.workspacePagination} aria-label="Workspace pagination">
                            <button
                                type="button"
                                className={styles.workspacePageButton}
                                aria-label="Previous page"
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
                                aria-label="Next page"
                                disabled={currentPage === pageCount}
                                onClick={() => setPage(currentPage + 1)}
                            >
                                <ChevronRight size={17} aria-hidden="true" />
                            </button>
                        </nav>
                    )}
                </div>

                <section id="invitations" className={styles.invitesContent} aria-labelledby="workspace-invitations-title">
                    <div className={styles.inviteIntro}>
                        <div>
                            <h2 id="workspace-invitations-title">My invitations</h2>
                            <p>Accept or decline invitations to join a project.</p>
                        </div>
                        <div className={styles.inviteSearchFilters}>
                            <input type="search" aria-label="Search invitations by project or inviter"
                                placeholder="Search project or inviter…" value={inviteQuery} onChange={(event) => {
                                    setInviteQuery(event.target.value);
                                    setInvitePage(1);
                                }} />
                            <select aria-label="Filter invitations by project role" value={inviteRole} onChange={(event) => {
                                setInviteRole(event.target.value);
                                setInvitePage(1);
                            }}>
                                <option value="">All roles</option>
                                {projectRoles.map((role) => <option key={role}>{role}</option>)}
                            </select>
                        </div>
                        <div className={styles.inviteFilters} role="group" aria-label="Filter invitations">
                            {inviteFilters.map(({ key, label, invitations }) => (
                                <button
                                    key={key}
                                    type="button"
                                    aria-pressed={inviteFilter === key}
                                    onClick={() => selectInviteFilter(key)}
                                >
                                    <strong className={styles.inviteFilterCount}>{invitations.length}</strong>
                                    <span>{label}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className={styles.inviteList}>
                        {inviteError && <p role="alert">{inviteError}</p>}
                        {matchingInvites.length === 0 && (
                            <div className={styles.emptyInvites}>
                                <Inbox size={28} strokeWidth={1.5} aria-hidden="true" />
                                <h3 role="status">{selectedInviteFilter.invitations.length
                                    ? "No invitations match your search or filters" : selectedInviteFilter.emptyMessage}</h3>
                                {invitations.length === 0 && <p>New project invitations will appear here.</p>}
                            </div>
                        )}
                        {visibleInvites.map((invite) => {
                            const { id, workspace, inviter, expiresAt, slug, shared, status } = invite;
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
                                            <h3>Join {workspace}</h3>
                                            <InvitationStatus status={status} className={styles.inviteStatus} />
                                        </div>
                                        <p>Invited by {inviter}</p>
                                    </div>

                                    <div className={styles.inviteDetails}>
                                        <dl className={styles.inviteFacts}>
                                            <div>
                                                <dt>Role</dt>
                                                <dd>{invite.role ?? "Member"}</dd>
                                            </div>
                                            <div>
                                                <dt>Expires</dt>
                                                <dd><InvitationExpiry value={expiresAt} /></dd>
                                            </div>
                                        </dl>

                                        <footer className={styles.inviteFooter}>
                                            {status === "PENDING" && (
                                                <>
                                                    <button type="button" className={`devsphere-button ${styles.inviteAccept}`}
                                                        disabled={respondingId !== null} onClick={() => respondToInvitation(invite, "ACCEPTED")}>
                                                        Accept
                                                    </button>
                                                    <button type="button" className={`devsphere-button ${styles.inviteDecline}`}
                                                        disabled={respondingId !== null} onClick={() => respondToInvitation(invite, "DECLINED")}>
                                                        Decline
                                                    </button>
                                                </>
                                            )}
                                            {status !== "PENDING" && (!shared || status === "ACCEPTED") && (
                                                <div className={styles.inviteResponse}>
                                                    {shared && status === "ACCEPTED" && (
                                                        <Link className="devsphere-button" href={`/w/${encodeURIComponent(slug)}/${invite.role === "Client" ? "client" : "projects"}`}>
                                                            {invite.role === "Client" ? "Open Client Portal" : "Open Project"}
                                                        </Link>
                                                    )}
                                                    {!shared && <button
                                                        type="button"
                                                        className={`devsphere-button ${styles.inviteUndo}`}
                                                        onClick={() => respondToInvitation(invite, null)}
                                                    >
                                                        <RotateCcw size={12} aria-hidden="true" />
                                                        Undo
                                                    </button>}
                                                </div>
                                            )}
                                        </footer>
                                    </div>
                                </article>
                            );
                        })}
                        <InvitationPagination page={currentInvitePage} pageCount={invitePageCount} onPageChange={setInvitePage} />
                    </div>
                </section>

                <WorkspaceNotifications currentUser={currentUser} workspaces={workspaces} />
            </div>
        </section>
    );
}
