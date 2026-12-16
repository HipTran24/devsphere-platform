"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import { formatLocaleDate } from "../../appearance/locale";
import styles from "../../workspace-home/styles/WorkspaceHomeContent.module.css";

export const invitationPageSize = 6;

const statusLabels = { PENDING: "Pending", ACCEPTED: "Accepted", DECLINED: "Declined", EXPIRED: "Expired", REVOKED: "Revoked" };

export function filterProjectInvitations(invitations, role, query, getSearchText) {
    const search = query.trim().toLowerCase();
    return invitations.filter((invitation) =>
        (!role || invitation.role === role) && getSearchText(invitation).toLowerCase().includes(search));
}

export function InvitationStatus({ status, className, label = statusLabels[status] }) {
    const { t } = useLocale();
    return <span className={className} data-status={status}>{t(label)}</span>;
}

export function InvitationExpiry({ value, compact = false }) {
    const { locale } = useLocale();
    const expires = new Date(value);
    const fullDate = formatLocaleDate(locale, expires, { dateStyle: "medium", timeZone: "UTC" }, "");
    return (
        <time dateTime={expires.toISOString()} title={compact ? fullDate : undefined}>
            {compact ? formatLocaleDate(locale, expires, { day: "numeric", month: "short", timeZone: "UTC" }, "") : fullDate}
        </time>
    );
}

export function InvitationPagination({ page, pageCount, onPageChange, className = "" }) {
    const { t } = useLocale();
    return (
        <nav className={`${styles.workspacePagination} ${className}`} aria-label={t("Invitation pagination")}>
            <button type="button" className={styles.workspacePageButton} aria-label={t("Previous page")}
                disabled={page === 1} onClick={() => onPageChange(page - 1)}>
                <ChevronLeft size={17} aria-hidden="true" />
            </button>
            <span className={styles.workspaceCurrentPage} aria-live="polite" aria-current="page">{page}</span>
            <button type="button" className={styles.workspacePageButton} aria-label={t("Next page")}
                disabled={page === pageCount} onClick={() => onPageChange(page + 1)}>
                <ChevronRight size={17} aria-hidden="true" />
            </button>
        </nav>
    );
}
