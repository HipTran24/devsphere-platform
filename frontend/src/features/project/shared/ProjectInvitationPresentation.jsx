import { ChevronLeft, ChevronRight } from "lucide-react";
import styles from "../../workspace-home/styles/WorkspaceHomeContent.module.css";

export const invitationPageSize = 6;

const statusLabels = { PENDING: "Pending", ACCEPTED: "Accepted", DECLINED: "Declined", EXPIRED: "Expired", REVOKED: "Revoked" };
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const shortDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function filterProjectInvitations(invitations, role, query, getSearchText) {
    const search = query.trim().toLowerCase();
    return invitations.filter((invitation) =>
        (!role || invitation.role === role) && getSearchText(invitation).toLowerCase().includes(search));
}

export function InvitationStatus({ status, className, label = statusLabels[status] }) {
    return <span className={className} data-status={status}>{label}</span>;
}

export function InvitationExpiry({ value, compact = false }) {
    const expires = new Date(value);
    const fullDate = dateFormat.format(expires);
    return (
        <time dateTime={expires.toISOString()} title={compact ? fullDate : undefined}>
            {compact ? shortDateFormat.format(expires) : fullDate}
        </time>
    );
}

export function InvitationPagination({ page, pageCount, onPageChange, className = "" }) {
    return (
        <nav className={`${styles.workspacePagination} ${className}`} aria-label="Invitation pagination">
            <button type="button" className={styles.workspacePageButton} aria-label="Previous page"
                disabled={page === 1} onClick={() => onPageChange(page - 1)}>
                <ChevronLeft size={17} aria-hidden="true" />
            </button>
            <span className={styles.workspaceCurrentPage} aria-live="polite" aria-current="page">{page}</span>
            <button type="button" className={styles.workspacePageButton} aria-label="Next page"
                disabled={page === pageCount} onClick={() => onPageChange(page + 1)}>
                <ChevronRight size={17} aria-hidden="true" />
            </button>
        </nav>
    );
}
