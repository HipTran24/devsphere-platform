"use client";

import { ArrowDown, ArrowUp, Badge, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, ListFilter, Mail, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import tableDimensions from "../../../styles/WorkspaceTableDimensions.module.css";
import { isAuthMock } from "../../auth/api";
import {
    invitationStatus, inviteProjectMember, loadSampleProjectInvitations, loadSampleProjectMembers, manageProjectMember,
    projectInvitations, projectMemberRole, projectRoles, revokeProjectInvitation,
} from "../../workspace-home/demo-workspaces";
import dialogStyles from "../../workspace-home/styles/CreateWorkspaceDialog.module.css";
import workspaceStyles from "../../workspace-home/styles/WorkspaceHomeContent.module.css";
import backlogStyles from "../backlog/ProjectBacklogTree.module.css";
import styles from "./ProjectMembers.module.css";
import listStyles from "../requirements/ProjectRequirements.module.css";
import { filterProjectInvitations, InvitationExpiry, InvitationPagination, invitationPageSize, InvitationStatus } from "../shared/ProjectInvitationPresentation";
import { changeMemberRole, changeProjectInvite, displayRole, listProjectInvites, removeProjectMember, sendProjectInvite } from "./project-invitations-api";
import { projectRoleOptions } from "../../workspace-home/workspace-project-api";
import { useLocale } from "../../appearance/LocaleProvider";

const primaryButton = "devsphere-button devsphere-button-primary";
const invitationNoticeDuration = 3000;
const secondaryButton = `devsphere-button ${styles.secondary}`;
const dialogTitles = { invite: "Invite member", role: isAuthMock ? "Change project role" : "Grant project role", revokeRole: "Revoke project role", remove: "Remove member", revoke: "Cancel invite", resend: "Resend invite" };
const submitLabels = { invite: "Send invite", role: "Save role", revokeRole: "Revoke role", remove: "Remove member", revoke: "Cancel invite", resend: "Resend invite" };
const deliveryLabels = { QUEUED: "Email queued", SENT: "Accepted by mail provider", FAILED: "Email failed", CANCELLED: "Email canceled" };
const realRoles = projectRoleOptions.map(({ name }) => name);
const filterableRoles = isAuthMock ? projectRoles : realRoles;
const roleFilters = ["", "PM", ...filterableRoles];
const invitationRoleFilters = ["", ...filterableRoles];
const rowsPerPage = 6;

function FilterOptions({ options, selection, onSelect }) {
    return options.map((value) => (
        <button key={value} type="button" aria-pressed={selection === value} onClick={(event) => {
            event.currentTarget.closest("[popover]").hidePopover();
            onSelect(value);
        }}>
            {value || "All roles"}
            {selection === value && <CheckCircle2 size={13} aria-hidden="true" />}
        </button>
    ));
}

function LabeledCell({ label, children }) {
    return (
        <td className={styles.labeledCell}>
            <span className={styles.mobileLabel} aria-hidden="true">{label}</span>
            {children}
        </td>
    );
}

function ProjectRole({ role, position }) {
    const { t } = useLocale();
    return (
        <span className={styles.memberRole} data-role={role}>
            <Badge size={14} aria-hidden="true" />
            {position ? <span>{position} <small>({t(role)})</small></span> : t(role)}
        </span>
    );
}

function SortHeading({ label, direction, onToggle }) {
    const Arrow = direction === "ascending" ? ArrowUp : ArrowDown;
    return (
        <th scope="col" aria-sort={direction}>
            <button type="button" className={workspaceStyles.workspaceSort} onClick={onToggle}>
                {label}
                <Arrow size={14} aria-hidden="true" />
            </button>
        </th>
    );
}

function RowActions({ label, actions }) {
    const menuId = useId();

    return (
        <>
            <button type="button" className={styles.rowMenuTrigger} popoverTarget={menuId} aria-label={`Actions for ${label}`}>
                <Ellipsis size={18} aria-hidden="true" />
            </button>
            <div id={menuId} popover="auto" className={`${backlogStyles.itemOptionMenu} ${styles.rowActionMenu}`}>
                {actions.map(({ name, onSelect }) => (
                    <button key={name} type="button" aria-haspopup="dialog" onClick={(event) => {
                        event.currentTarget.parentElement.hidePopover();
                        onSelect();
                    }}>{name}</button>
                ))}
            </div>
        </>
    );
}

export default function ProjectMembers({ workspace, project, currentUser, canManage, connection, connect,
    connectionMessage, previewInvitesSlug, onMemberRemoved }) {
    const { t } = useLocale();
    const { slug } = workspace;
    const email = currentUser.email.toLowerCase();
    const [connected, setConnected] = useState(null);
    const [savedInvites, setSavedInvites] = useState(null);
    const [loadIssue, setLoadIssue] = useState("");
    const [removedMembers, setRemovedMembers] = useState([]);
    const activeConnection = connection || connected;
    const canInvite = canManage || Boolean(activeConnection?.isOwner);
    const serverWorkspaceId = activeConnection?.workspace.id;
    const serverKey = activeConnection?.project.id;
    const samplePerson = canManage
        ? { ...currentUser, role: "Owner", projectRole: "PM" }
        : { displayName: project.pmAssignment?.displayName ?? currentUser.displayName, projectRole: project.pmAssignment ? "PM" : "Viewer" };
    const members = activeConnection ? activeConnection.members.filter((member) => !removedMembers.includes(member.id))
        : (workspace.members?.length ? workspace.members : [samplePerson]).map((member) => ({
            ...member, projectRole: projectMemberRole(project, member),
        }));
    const localInvites = canManage && (isAuthMock || previewInvitesSlug)
        ? projectInvitations(currentUser, slug).toReversed().map((invite) => ({ ...invite, status: invitationStatus(invite) })) : [];
    const realInvites = (savedInvites && savedInvites.key === serverKey ? savedInvites.rows : [])
        .map((invite) => ({ ...invite, role: displayRole(invite.role) }));
    const previewInvites = !isAuthMock ? localInvites.filter((invite) => invite.status === "PENDING"
        && !realInvites.some((real) => real.email.toLowerCase() === invite.email.toLowerCase()))
        .map((invite) => ({ ...invite, previewOnly: true })) : [];
    const invitations = isAuthMock ? localInvites : [...realInvites, ...previewInvites];
    const pendingCount = invitations.filter((invite) => invite.status === "PENDING").length;

    const dialogRef = useRef(null);
    const mounted = useRef(false);
    const invitationVersion = useRef(0);
    const roleFilterId = useId();
    const roleFieldId = useId();
    const roleFieldRef = useRef(null);
    const [tab, setTab] = useState("members");
    const [page, setPage] = useState(1);
    const [query, setQuery] = useState("");
    const [memberSort, setMemberSort] = useState("none");
    const [role, setRole] = useState("");
    const [invitationQuery, setInvitationQuery] = useState("");
    const [invitationSort, setInvitationSort] = useState("none");
    const [invitationRole, setInvitationRole] = useState("");
    const [dialog, setDialog] = useState(null);
    const [draftRole, setDraftRole] = useState("");
    const [roleMenuOpen, setRoleMenuOpen] = useState(false);
    const [feedback, setFeedback] = useState("");
    const [invitationNotice, setInvitationNotice] = useState(0);
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const [loadingSamples, setLoadingSamples] = useState(false);

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    useEffect(() => {
        if (!serverWorkspaceId || !serverKey || !canInvite || tab !== "invitations") return;
        const destination = { workspace: { id: serverWorkspaceId }, project: { id: serverKey } };
        let active = true;
        let timeout;
        function refresh() {
            const version = invitationVersion.current;
            listProjectInvites(destination).then(
                (rows) => {
                    if (!active || version !== invitationVersion.current) return;
                    setSavedInvites({ key: serverKey, rows, checkedAt: Date.now() });
                    setLoadIssue("");
                },
                (failure) => { if (active && version === invitationVersion.current) setLoadIssue(failure.message); },
            ).finally(() => {
                if (active) timeout = window.setTimeout(refresh, 5000);
            });
        }
        refresh();
        return () => { active = false; window.clearTimeout(timeout); };
    }, [serverWorkspaceId, canInvite, serverKey, tab]);

    useEffect(() => {
        if (dialog && canInvite) {
            dialogRef.current.showModal();
            const firstField = ["role", "revokeRole"].includes(dialog.type)
                ? roleFieldRef.current : dialogRef.current.querySelector("input:not([type=hidden]), select");
            firstField?.focus();
        } else {
            dialogRef.current?.close();
        }
    }, [dialog, canInvite]);

    useEffect(() => {
        if (!invitationNotice) return;
        const timeout = window.setTimeout(() => setInvitationNotice(0), invitationNoticeDuration);
        return () => window.clearTimeout(timeout);
    }, [invitationNotice]);

    function openDialog(next) {
        setError("");
        if (["role", "revokeRole", "invite"].includes(next.type)) {
            const initialRole = next.member?.projectRole || next.invite?.role;
            setDraftRole((!canManage || next.invite?.position) && next.type === "invite" ? "Other"
                : (isAuthMock ? projectRoles : realRoles).includes(initialRole) ? initialRole : "");
            setRoleMenuOpen(false);
        }
        setDialog(next);
    }

    function clearInvitationFilters() {
        setInvitationQuery("");
        setInvitationRole("");
    }

    async function loadSampleMembers() {
        setLoadingSamples(true);
        try {
            await loadSampleProjectMembers(currentUser, slug);
            setQuery("");
            setRole("");
            setFeedback("Sample members loaded.");
            setPage(1);
        } catch (failure) {
            setFeedback(failure.message);
        } finally {
            setLoadingSamples(false);
        }
    }

    async function submit(event) {
        event.preventDefault();
        if (saving) return;
        const fields = new FormData(event.currentTarget);
        const other = dialog.type === "invite" && draftRole === "Other";
        const selectedRole = other ? fields.get("baseRole") : draftRole;
        const position = other ? fields.get("position").trim() : undefined;
        if (showRoleField && (!(isAuthMock ? projectRoles : realRoles).includes(selectedRole) || (other && !position))) {
            setError(t("Select a project role."));
            roleFieldRef.current?.focus();
            return;
        }
        setSaving(true);
        setError("");
        try {
            if (dialog.type === "invite") {
                const recipient = fields.get("email").trim();
                if (isAuthMock) await inviteProjectMember(currentUser, slug, recipient, selectedRole);
                else {
                    const isCurrent = () => mounted.current;
                    const destination = dialog.invite?.previewOnly || !activeConnection
                        ? await connect(isCurrent)
                        : activeConnection;
                    if (!isCurrent()) return;
                    if (!connection) setConnected(destination);
                    const invitation = await sendProjectInvite(destination, recipient, selectedRole, position);
                    invitationVersion.current += 1;
                    setSavedInvites((previous) => ({ key: destination.project.id, rows: [
                        invitation, ...(previous?.key === destination.project.id ? previous.rows.filter((row) => row.id !== invitation.id) : []),
                    ] }));
                }
                setFeedback("");
                setInvitationNotice((notice) => notice + 1);
                clearInvitationFilters();
                setTab("invitations");
                setPage(1);
            } else if (dialog.type === "revoke" || dialog.type === "resend") {
                if (isAuthMock) await revokeProjectInvitation(currentUser, slug, dialog.invite.id);
                else {
                    const updated = await changeProjectInvite(activeConnection, dialog.invite.id, dialog.type === "resend");
                    invitationVersion.current += 1;
                    setSavedInvites((previous) => ({ key: serverKey, rows: (previous?.rows || []).map((row) => row.id === updated.id ? updated : row) }));
                }
                setFeedback(dialog.type === "resend" ? "Invitation email queued." : `Invite canceled for ${dialog.invite.email}.`);
            } else if (!isAuthMock && (dialog.type === "role" || dialog.type === "revokeRole")) {
                await changeMemberRole(activeConnection, dialog.member.id, selectedRole, dialog.type === "revokeRole");
                onMemberRemoved?.();
                setFeedback(`Project roles updated for ${dialog.member.displayName}.`);
            } else {
                if (isAuthMock) await manageProjectMember(currentUser, slug, dialog.member.id, dialog.type, selectedRole);
                else {
                    await removeProjectMember(activeConnection, dialog.member.id);
                    if (onMemberRemoved) onMemberRemoved();
                    else setRemovedMembers((previous) => [...previous, dialog.member.id]);
                }
                setFeedback(dialog.type === "role"
                    ? `Project role updated for ${dialog.member.displayName}.`
                    : `${dialog.member.displayName} was removed from the project.`);
            }
            dialogRef.current?.close();
        } catch (failure) {
            setError(failure.retryAfterSeconds > 0
                ? `Try again in ${failure.retryAfterSeconds} seconds.` : failure.message);
        } finally {
            setSaving(false);
        }
    }

    const visibleMembers = members.filter((member) =>
        (!role || (member.roles || [member.projectRole]).includes(role))
        && `${member.displayName} ${member.email ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
    if (memberSort !== "none") {
        const direction = memberSort === "ascending" ? 1 : -1;
        visibleMembers.sort((first, second) => direction * first.displayName.localeCompare(second.displayName));
    }
    const visibleInvitations = filterProjectInvitations(invitations, invitationRole, invitationQuery, (invite) => invite.email);
    if (invitationSort !== "none") {
        const direction = invitationSort === "ascending" ? 1 : -1;
        visibleInvitations.sort((first, second) => direction * first.email.localeCompare(second.email));
    }
    const showInvitations = canInvite && tab === "invitations";
    const showRoleField = ["role", "revokeRole", "invite"].includes(dialog?.type);
    const roleChoices = isAuthMock ? projectRoles
        : dialog?.type === "invite" ? (canManage ? [...realRoles, "Other"] : ["Other"])
            : dialog?.type === "revokeRole" ? (dialog.member.roles ?? []).filter((item) => item !== "PM")
                : realRoles.filter((item) => !dialog?.member?.roles?.includes(item));
    const roleInvalid = showRoleField && !draftRole && Boolean(error);
    const showSampleMembersAction = isAuthMock && canManage && !showInvitations
        && members.length === 1 && !workspace.sampleMembersLoaded;
    const selectedRoleFilter = showInvitations ? invitationRole : role;
    const totalRows = showInvitations ? visibleInvitations.length : visibleMembers.length;
    const pageSize = showInvitations ? invitationPageSize : rowsPerPage;
    const pageCount = Math.max(1, Math.ceil(totalRows / pageSize));
    const currentPage = Math.min(page, pageCount);
    const pageStart = (currentPage - 1) * pageSize;
    const pageEnd = pageStart + pageSize;

    function selectTab(nextTab) {
        if (nextTab === tab) return;
        setTab(nextTab);
        setPage(1);
        if (nextTab === "invitations" && isAuthMock && canManage
            && invitations.length === 0 && !workspace.sampleInvitationsLoaded) {
            loadSampleProjectInvitations(currentUser, slug).catch((failure) => setFeedback(failure.message));
        }
    }

    function applyFilter(setFilter, value) {
        setFilter(value);
        setPage(1);
    }

    return (
        <main className={`${listStyles.page} ${styles.page} ${tableDimensions.dimensions}`}
            id="main-content" tabIndex={-1}
            aria-labelledby="project-members-title"
            style={{ "--table-rows-per-page": rowsPerPage }}>
            <h1 id="project-members-title" className={styles.pageTitle}>Project Members</h1>
            {connectionMessage && <p role="status">{connectionMessage}</p>}
            {showInvitations && loadIssue && <p role="alert">{loadIssue}</p>}
            <div className={`${listStyles.toolbar} ${styles.toolbar}`}>
                <label className={`${listStyles.search} ${styles.search}`}>
                    <Search size={16} aria-hidden="true" />
                    <input type="search" aria-label={showInvitations ? "Search invitations by email" : "Search by name or email"}
                        placeholder={showInvitations ? "Search by email…" : "Search by name or email…"}
                        value={showInvitations ? invitationQuery : query}
                        onChange={(event) => applyFilter(showInvitations ? setInvitationQuery : setQuery, event.target.value)} />
                </label>
                <div className={styles.toolbarActions}>
                    <button type="button" className={`devsphere-button ${backlogStyles.filterTrigger} ${styles.roleFilterTrigger}`}
                        popoverTarget={roleFilterId}>
                        <ListFilter size={16} aria-hidden="true" /> Filters
                        {selectedRoleFilter && <span className={backlogStyles.filterCount} aria-label="1 active filter">1</span>}
                    </button>
                    <div id={roleFilterId} popover="auto" role="group" aria-label={showInvitations ? "Filter invitations" : "Filter project roles"}
                        className={backlogStyles.itemOptionMenu}>
                        <FilterOptions options={showInvitations ? invitationRoleFilters : roleFilters} selection={selectedRoleFilter}
                            onSelect={(value) => applyFilter(showInvitations ? setInvitationRole : setRole, value)} />
                    </div>
                    {canInvite && (
                        <button type="button" className={`${primaryButton} ${styles.inviteButton}`} aria-haspopup="dialog" onClick={() => openDialog({ type: "invite" })}>
                            <Plus size={16} aria-hidden="true" /> Invite member
                        </button>
                    )}
                </div>
            </div>
            <p className={styles.announcement} role="status">{feedback}</p>
            {canInvite && (
                <div className={styles.tabs} role="group" aria-label="Project members and invitations">
                    <button type="button" className={`devsphere-button ${backlogStyles.filterTrigger}`} aria-pressed={!showInvitations}
                        onClick={() => selectTab("members")}>Members <span>{members.length}</span></button>
                    <button type="button" className={`devsphere-button ${backlogStyles.filterTrigger}`} aria-pressed={showInvitations}
                        onClick={() => selectTab("invitations")}>Sent invites <span>· {pendingCount} pending</span></button>
                </div>
            )}

            <div className={styles.results} style={{ "--members-per-page": rowsPerPage }}>
                <div className={styles.tableFrame} data-view={showInvitations ? "invitations" : "members"}
                    role={showInvitations ? undefined : "region"} aria-label={showInvitations ? undefined : "Project member list"}
                    tabIndex={showInvitations ? undefined : 0}>
                    {showInvitations ? (
                        <table className={styles.table} aria-label="Project invitations">
                            <thead>
                                <tr>
                                    <SortHeading label="Email" direction={invitationSort} onToggle={() => {
                                        setInvitationSort(invitationSort === "ascending" ? "descending" : "ascending");
                                        setPage(1);
                                    }} />
                                    <th scope="col">Role</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Expires</th>
                                    <th scope="col" className={styles.actionHeading}>Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleInvitations.slice(pageStart, pageEnd).map((invite) => {
                                    const { status } = invite;
                                    return (
                                        <tr key={invite.id}>
                                            <th scope="row">
                                                <span className={styles.inviteEmail}>
                                                    <Mail size={14} aria-hidden="true" />
                                                    <span className={styles.rowName} title={invite.email}>{invite.email}</span>
                                                </span>
                                            </th>
                                            <LabeledCell label="Role"><ProjectRole role={invite.role} position={invite.position} /></LabeledCell>
                                            <LabeledCell label="Status">
                                                <InvitationStatus status={status} className={styles.inviteStatus}
                                                    label={status === "REVOKED" ? "Canceled" : undefined} />
                                                {invite.previewOnly && <small> Preview only</small>}
                                                {invite.deliveryStatus && <small> · {deliveryLabels[invite.deliveryStatus]}</small>}
                                            </LabeledCell>
                                            <LabeledCell label="Expires"><InvitationExpiry value={invite.expiresAt} compact /></LabeledCell>
                                            <td className={styles.rowAction}>
                                                {status === "PENDING" && (
                                                    <RowActions label={invite.email} actions={invite.previewOnly
                                                        ? [{ name: "Send email", onSelect: () => openDialog({ type: "invite", invite }) }]
                                                        : [
                                                            { name: "Cancel", onSelect: () => openDialog({ type: "revoke", invite }) },
                                                            ...(!isAuthMock && invite.deliveryStatus !== "QUEUED" && Date.parse(invite.resendAt) <= (savedInvites?.checkedAt ?? 0)
                                                                ? [{ name: "Resend email", onSelect: () => openDialog({ type: "resend", invite }) }] : []),
                                                        ]} />
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                                {visibleInvitations.length === 0 && (
                                    <tr className={styles.emptyRow}>
                                        <td colSpan={5} className={styles.empty}>
                                            {invitations.length ? "No invitations match your search or filters." : "No invitations yet."}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    ) : (
                        <table className={styles.table} aria-label="Project members">
                            <thead>
                                <tr>
                                    <SortHeading label="Member" direction={memberSort} onToggle={() => {
                                        setMemberSort(memberSort === "ascending" ? "descending" : "ascending");
                                        setPage(1);
                                    }} />
                                    <th scope="col">Project role</th>
                                    {canManage && <th scope="col" className={styles.actionHeading}>Action</th>}
                                </tr>
                            </thead>
                            <tbody>
                                {visibleMembers.slice(pageStart, pageEnd).map((member) => (
                                    <tr key={member.id ?? member.displayName}>
                                        <th scope="row">
                                            <div className={styles.identity}>
                                                <span className={workspaceStyles.workspaceCreatorAvatar} style={avatarStyle(member)} aria-hidden="true">
                                                    {avatarInitials(member.displayName)}
                                                </span>
                                                <span>
                                                    <strong className={styles.rowName} title={member.displayName}>
                                                        {member.displayName}{member.email?.toLowerCase() === email ? " (you)" : ""}
                                                    </strong>
                                                    {(member.email || member.role === "Owner") && (
                                                        <small title={member.email}>
                                                            {member.email}
                                                            {member.email && member.role === "Owner" && <span aria-hidden="true"> · </span>}
                                                            {member.role === "Owner" && <span>Workspace owner</span>}
                                                        </small>
                                                    )}
                                                </span>
                                            </div>
                                        </th>
                                        <LabeledCell label="Project role">{(member.roles || [member.projectRole])
                                            .map((value, index) => <ProjectRole key={value}
                                                role={value} position={member.positions?.[member.roleCodes?.[index]]} />)}</LabeledCell>
                                        {canManage && (
                                            <td className={styles.rowAction}>
                                                {(isAuthMock ? member.projectRole !== "PM" : activeConnection) && (
                                                    <RowActions label={member.displayName} actions={[
                                                        ...(isAuthMock ? [{ name: "Change role", onSelect: () => openDialog({ type: "role", member }) }] : []),
                                                        ...(!isAuthMock && realRoles.some((item) => !member.roles?.includes(item))
                                                            ? [{ name: "Grant role", onSelect: () => openDialog({ type: "role", member }) }] : []),
                                                        ...(!isAuthMock && member.roles?.some((item) => item !== "PM")
                                                            ? [{ name: "Revoke role", onSelect: () => openDialog({ type: "revokeRole", member }) }] : []),
                                                        ...(member.role !== "Owner" && !member.roles?.includes("PM") ? [
                                                            { name: "Remove member", onSelect: () => openDialog({ type: "remove", member }) },
                                                        ] : []),
                                                    ]} />
                                                )}
                                            </td>
                                        )}
                                    </tr>
                                ))}
                                {visibleMembers.length === 0 && (
                                    <tr className={styles.emptyRow}><td colSpan={canManage ? 3 : 2} className={styles.empty}>No members match your search.</td></tr>
                                )}
                            </tbody>
                        </table>
                    )}
                </div>
                <div className={styles.paginationRow}>
                    {showInvitations ? (
                        <InvitationPagination page={currentPage} pageCount={pageCount} onPageChange={setPage} />
                    ) : (
                        <nav className={workspaceStyles.workspacePagination} aria-label="Member pagination">
                            <button type="button" className={workspaceStyles.workspacePageButton} aria-label="Previous page"
                                disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>
                                <ChevronLeft size={17} aria-hidden="true" />
                            </button>
                            <span className={workspaceStyles.workspaceCurrentPage} aria-live="polite" aria-current="page">{currentPage}</span>
                            <button type="button" className={workspaceStyles.workspacePageButton} aria-label="Next page"
                                disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>
                                <ChevronRight size={17} aria-hidden="true" />
                            </button>
                        </nav>
                    )}
                    <div className={styles.invitationNotice} role="status"
                        style={{ "--invitation-notice-duration": `${invitationNoticeDuration}ms` }}>
                        {showInvitations && invitationNotice > 0 && (
                            <div key={invitationNotice} className={styles.invitationNoticeBody}>
                                <CheckCircle2 size={17} aria-hidden="true" />
                                {isAuthMock ? "Invitation sent" : "Invitation email queued"}
                            </div>
                        )}
                    </div>
                </div>
                {showSampleMembersAction && (
                    <div className={styles.sampleAction}>
                        <button type="button" className={secondaryButton} disabled={loadingSamples} onClick={loadSampleMembers}>
                            {loadingSamples ? "Loading…" : "Load sample members"}
                        </button>
                    </div>
                )}
            </div>

            <dialog ref={dialogRef} className={dialogStyles.dialog} aria-labelledby="project-members-dialog-title"
                onClose={() => setDialog(null)} onCancel={(event) => { if (saving) event.preventDefault(); }}>
                <div className={dialogStyles.header}>
                    <div className={styles.dialogHeading}>
                        <h2 id="project-members-dialog-title">{t(dialogTitles[dialog?.type])}</h2>
                        {["role", "revokeRole"].includes(dialog?.type) && (
                            <div className={styles.memberTag}>
                                <span className={workspaceStyles.workspaceCreatorAvatar} style={avatarStyle(dialog.member)} aria-hidden="true">
                                    {avatarInitials(dialog.member.displayName)}
                                </span>
                                <span>{dialog.member.displayName}</span>
                            </div>
                        )}
                    </div>
                    <button type="button" className="devsphere-button" aria-label="Close dialog" disabled={saving}
                        onClick={() => dialogRef.current.close()}><X size={20} aria-hidden="true" /></button>
                </div>
                {dialog && (
                    <form className={dialogStyles.form} onSubmit={submit}>
                        {dialog.type === "invite" && (
                            <div className={`${listStyles.editorFields} ${backlogStyles.sprintFields} ${styles.roleEditor}`}>
                                <label className={styles.emailField}>Email
                                    <input className={styles.editorEmail} name="email" type="email"
                                        placeholder="name@example.com" maxLength={254} defaultValue={dialog.invite?.email || ""} required />
                                </label>
                            </div>
                        )}
                        {dialog.type === "invite" && !isAuthMock && !activeConnection && (
                            <label className={styles.dialogNote}>
                                <input type="checkbox" required /> Connect my workspace and project to send this invitation. Browser-only project content stays local.
                            </label>
                        )}
                        {showRoleField && (
                            <div className={`${listStyles.editorFields} ${backlogStyles.sprintFields} ${styles.roleEditor}`}
                                onBlur={(event) => {
                                    if (!event.currentTarget.contains(event.relatedTarget)) setRoleMenuOpen(false);
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === "Escape" && roleMenuOpen) {
                                        event.preventDefault();
                                        setRoleMenuOpen(false);
                                        roleFieldRef.current?.focus();
                                    }
                                }}>
                                <label id={`${roleFieldId}-label`} htmlFor={roleFieldId}>{t("Project role")}</label>
                                <input type="hidden" name="role" value={draftRole} />
                                <button ref={roleFieldRef} id={roleFieldId} type="button" className={styles.roleSelect}
                                    aria-controls={`${roleFieldId}-options`} aria-expanded={roleMenuOpen} disabled={saving}
                                    onClick={() => setRoleMenuOpen((open) => !open)}
                                    aria-labelledby={`${roleFieldId}-label ${roleFieldId}-value`}
                                    data-invalid={roleInvalid || undefined} aria-describedby={roleInvalid ? `${roleFieldId}-error` : undefined}>
                                    <span id={`${roleFieldId}-value`}>{t(draftRole || "Select a role")}</span>
                                    <ChevronDown size={16} aria-hidden="true" />
                                </button>
                                <div id={`${roleFieldId}-options`} hidden={!roleMenuOpen} role="group" aria-label={t("Project role options")}
                                    className={`${backlogStyles.itemOptionMenu} ${styles.roleEditorMenu}`}>
                                    {roleChoices.map((value) => (
                                        <button key={value} type="button" aria-pressed={draftRole === value} onClick={() => {
                                            setDraftRole(value);
                                            setError("");
                                            setRoleMenuOpen(false);
                                            roleFieldRef.current?.focus();
                                        }}>
                                            {t(value)}
                                            {draftRole === value && <CheckCircle2 size={13} aria-hidden="true" />}
                                        </button>
                                    ))}
                                </div>
                                {roleInvalid && <p id={`${roleFieldId}-error`} className={dialogStyles.error} role="alert">{error}</p>}
                            </div>
                        )}
                        {dialog.type === "invite" && draftRole === "Other" && (
                            <div className={`${listStyles.editorFields} ${backlogStyles.sprintFields} ${styles.roleEditor}`}>
                                <label className={styles.emailField}>{t("Position name")}
                                    <input name="position" maxLength={80} pattern={String.raw`.*\S.*`} required defaultValue={dialog.invite?.position || ""}
                                        className={styles.editorEmail} />
                                </label>
                                <label className={styles.emailField}>{t("Permission profile")}
                                    <select name="baseRole" className={styles.editorEmail} required defaultValue={dialog.invite?.role || ""}>
                                        <option value="">{t("Choose permissions")}</option>
                                        {realRoles.map((item) => <option key={item} value={item}>{t(item)}</option>)}
                                    </select>
                                </label>
                            </div>
                        )}
                        {dialog.type === "remove" && <p className={styles.dialogNote}>Remove {dialog.member.displayName} from this project?</p>}
                        {dialog.type === "revoke" && <p className={styles.dialogNote}>Cancel the invite for {dialog.invite.email}?</p>}
                        {dialog.type === "resend" && <p className={styles.dialogNote}>Resend the invite to {dialog.invite.email}?</p>}
                        {error && !roleInvalid && <p className={dialogStyles.error} role="alert">{error}</p>}
                        <div className={dialogStyles.actions}>
                            <button type="button" className={secondaryButton} disabled={saving} onClick={() => dialogRef.current.close()}>
                                {dialog.type === "revoke" ? "Keep invite" : "Cancel"}
                            </button>
                            <button type="submit" className={primaryButton} disabled={saving}>{saving ? "Saving…" : submitLabels[dialog.type]}</button>
                        </div>
                    </form>
                )}
            </dialog>
        </main>
    );
}
