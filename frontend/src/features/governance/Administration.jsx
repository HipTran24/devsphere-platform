"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    Activity, ArrowUpRight, ChevronRight, ClipboardList, Database, Download, Eye, GitFork, LayoutDashboard,
    LogOut, Search, ShieldCheck, Sparkles, UsersRound,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import BrandMark from "../../components/ui/BrandMark";
import { useLocale } from "../appearance/LocaleProvider";
import { useAuth } from "../auth/components/AuthProvider";
import { apiFetch } from "../../lib/api-client";
import { saveReportDownload } from "../project/tools/tools-api";
import AdministrationOperations from "./AdministrationOperations";
import AdministrationResources from "./AdministrationResources";
import AdministrationOverview from "./AdministrationOverview";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Administration.module.css";

const groups = [
    ["Platform", [["Overview", LayoutDashboard], ["Users", UsersRound], ["Resources", Database], ["Audit", ClipboardList], ["Operations", Activity]]],
    ["Integrations", [["Webhooks", GitFork], ["AI usage", Sparkles]]],
];

const descriptions = {
    Overview: "Monitor accounts, platform activity, and background jobs.",
    Users: "Search accounts, manage their status, and revoke sessions.",
    Resources: "Inspect the services and resources registered across all workspaces.",
    Audit: "Review actions recorded across the platform.",
    Operations: "Inspect service health and recent background jobs.",
    Webhooks: "Monitor GitHub delivery and connected repositories.",
    "AI usage": "Review model usage and validation results.",
};

const summaryViews = {
    Operations: ["/operations/health", "Service checks", [
        ["Status", "status"], ["Database available", "databaseUp"], ["Scheduler started", "schedulerStarted"],
        ["Scheduler in standby", "schedulerInStandby"], ["Scheduled jobs", "scheduledJobs"], ["Queued jobs", "queuedJobs"],
        ["Running jobs", "runningJobs"], ["Failed jobs", "failedJobs"],
        ["Failed jobs awaiting action", "deadLetteredJobs"], ["Expired leases", "expiredLeases"],
    ]],
    Webhooks: ["/webhooks/stats", "GitHub webhook delivery", [
        ["Events", "totalEvents"], ["Failed", "failedEvents"],
        ["Active repositories", "activeRepositories"], ["Stale repositories", "staleRepositories"],
    ]],
    "AI usage": ["/ai/usage", "Model usage", [
        ["Jobs", "totalJobs"], ["Input tokens", "totalTokensIn"],
        ["Output tokens", "totalTokensOut"], ["Enabled connections", "enabledConnectionsCount"],
    ]],
};

const admin = "/api/v1/admin";

function MetricBreakdownPanel({ title, counts, format }) {
    const { t } = useLocale();
    const entries = Object.entries(counts || {});
    if (!entries.length) return null;
    return <section className={styles.panel}>
        <div className={styles.panelHeader}><h2>{t(title)}</h2></div>
        <dl className={styles.summaryMetrics}>
            {entries.map(([name, count]) => <div key={name}><dt>{t(displayStatus(name))}</dt><dd>{format(count)}</dd></div>)}
        </dl>
    </section>;
}

function Summary({ view }) {
    const { t, formatNumber, formatDateTime } = useLocale();
    const [path, title, fields] = summaryViews[view];
    const data = useResource(admin + path);
    const record = data.data;
    const observed = record?.generatedAt || record?.checkedAt;
    function format(value) {
        if (typeof value === "number") return formatNumber(value);
        if (typeof value === "boolean") return t(value ? "Yes" : "No");
        return t(value ? displayStatus(value) : "Unavailable");
    }

    return <div className={styles.stack}>
        <ResourceState resource={data}>{record && <>
            <section className={styles.panel}>
                <div className={styles.panelHeader}><h2>{t(title)}</h2>
                    {observed && <time dateTime={observed}>{t("Updated {date}", { date: formatDateTime(observed) })}</time>}
                </div>
                <dl className={styles.summaryMetrics}>{fields.map(([label, key]) =>
                    <div key={key}><dt>{t(label)}</dt><dd>{format(record[key])}</dd></div>)}
                    {view === "AI usage" && record.configuredConnectionsCount != null && (
                        <div><dt>{t("Configured connections")}</dt><dd>{format(record.configuredConnectionsCount)}</dd></div>
                    )}
                    {view === "Webhooks" && record.oldestFailedAt && (
                        <div><dt>{t("Oldest failed event")}</dt><dd>{formatDateTime(record.oldestFailedAt)}</dd></div>
                    )}
                </dl>
            </section>
            {view === "Webhooks" && <MetricBreakdownPanel title="Deliveries by status" counts={record.countsByStatus} format={format} />}
            {view === "AI usage" && <>
                <section className={styles.panel}>
                    <div className={styles.panelHeader}><h2>{t("Validation outcomes")}</h2></div>
                    {Object.keys(record.countsByValidationStatus || {}).length ? <dl className={styles.summaryMetrics}>
                        {Object.entries(record.countsByValidationStatus).map(([name, count]) =>
                            <div key={name}><dt>{t(displayStatus(name))}</dt><dd>{format(count)}</dd></div>)}
                    </dl> : <p>{t("No validation results yet.")}</p>}
                </section>
                <MetricBreakdownPanel title="AI jobs by type" counts={record.countsByJobType} format={format} />
                <MetricBreakdownPanel title="AI jobs by status" counts={record.countsByStatus} format={format} />
                <MetricBreakdownPanel title="Workspace AI privacy policies" counts={record.workspacesByPrivacyPolicy} format={format} />
                <MetricBreakdownPanel title="AI error breakdown" counts={record.countsByErrorCode} format={format} />
            </>}
        </>}</ResourceState>
        {(view === "Operations" || view === "Webhooks") &&
            <AdministrationOperations webhooks={view === "Webhooks"} onChange={data.reload}/>}
    </div>;
}

const tones = {
    ACTIVE: "teal", LOCKED: "danger", PENDING: "amber", FAILED: "danger",
    SUCCEEDED: "teal", RUNNING: "blue", QUEUED: "amber",
};

function Status({ value }) {
    const { t } = useLocale();
    return <span className={styles.badge} data-tone={tones[value]}><i aria-hidden="true"/>{t(displayStatus(value))}</span>;
}

function UserInspectionDialog({ inspectUserId, onClose }) {
    const { t, formatDateTime, formatNumber } = useLocale();
    const detail = useResource(inspectUserId ? `${admin}/users/${encodeURIComponent(inspectUserId)}` : null, { interval: 0 });
    const sessions = useResource(inspectUserId ? `${admin}/users/${encodeURIComponent(inspectUserId)}/sessions` : null, { interval: 0 });
    const dialogRef = useRef(null);

    useEffect(() => {
        if (inspectUserId) dialogRef.current?.showModal();
        else if (dialogRef.current?.open) dialogRef.current.close();
    }, [inspectUserId]);

    const profile = detail.data;
    return (
        <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="inspect-user-title" onClose={onClose}>
            <div className={styles.stack}>
                <div className={styles.panelHeader}>
                    <h2 id="inspect-user-title">{t("Account inspection")}</h2>
                    <button type="button" className={styles.button} onClick={onClose}>{t("Close")}</button>
                </div>
                <ResourceState resource={detail}>
                    {profile && <>
                        <p><strong>{profile.displayName || profile.email}</strong><br/><small>{profile.email}</small></p>
                        <dl className={styles.summaryMetrics}>
                            <div><dt>{t("Active sessions")}</dt><dd>{formatNumber(profile.activeSessionCount)}</dd></div>
                            <div><dt>{t("Active workspaces")}</dt><dd>{formatNumber(profile.activeWorkspaceCount)}</dd></div>
                            <div><dt>{t("Owned workspaces")}</dt><dd>{formatNumber(profile.ownedWorkspaceCount)}</dd></div>
                            <div><dt>{t("Active projects")}</dt><dd>{formatNumber(profile.activeProjectCount)}</dd></div>
                        </dl>
                        <small>{t("Email verified")}: {profile.emailVerifiedAt ? formatDateTime(profile.emailVerifiedAt) : t("Not verified")}</small>
                    </>}
                </ResourceState>
                <ResourceState resource={sessions} empty={sessions.data?.length === 0} emptyTitle="No active sessions">
                    {sessions.data?.length > 0 && <ul className={styles.jobs} role="list" aria-label={t("Active sessions")}>
                        {sessions.data.map((item) => <li key={item.sessionId}>
                            <div className={styles.jobDetails}>
                                <strong>{item.ipAddress || t("Unknown IP")}</strong>
                                <span>{item.userAgent || t("Unknown device")}</span>
                                <time dateTime={item.expiresAt}>{t("Expires {date}", { date: formatDateTime(item.expiresAt) })}</time>
                            </div>
                        </li>)}
                    </ul>}
                </ResourceState>
            </div>
        </dialog>
    );
}

function RecordList({ audit, userId }) {
    const { t, formatDateTime, formatNumber } = useLocale();
    const [page, setPage] = useState(0);
    const [filter, setFilter] = useState("");
    const [status, setStatus] = useState("");
    const [action, setAction] = useState(null);
    const [inspectUserId, setInspectUserId] = useState(null);
    const [exporting, setExporting] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const lock = useRef(false);
    const dialog = useRef(null);

    const query = new URLSearchParams({ page: String(page), size: "20" });
    if (filter) query.set(audit ? "action" : "q", filter);
    if (!audit && status) query.set("status", status);
    const record = useResource(admin + (audit ? "/audit-logs?" : "/users?") + query);
    const records = record.data?.items || [];

    function prepare(user, operation) {
        setAction({ user, operation });
        setError("");
        setMessage("");
        dialog.current.showModal();
    }

    async function submit(event) {
        event.preventDefault();
        if (!action || lock.current) return;
        lock.current = true;
        setSaving(true);
        setError("");
        try {
            const path = admin + "/users/" + encodeURIComponent(action.user.id);
            if (action.operation === "Revoke sessions") {
                await apiFetch(path + "/sessions/revoke", { method: "POST" });
            } else {
                await apiFetch(path + "/status", { method: "PATCH", body: {
                    status: action.operation === "Lock account" ? "LOCKED" : "ACTIVE",
                    expectedVersion: action.user.version,
                } });
            }
            dialog.current?.close();
            setMessage("Account action saved.");
            record.reload();
        } catch (failure) {
            setError(failure.message);
        } finally {
            lock.current = false;
            setSaving(false);
        }
    }

    async function exportLogs(format) {
        if (exporting) return;
        setExporting(true);
        setError("");
        try {
            const exportQuery = new URLSearchParams({ format });
            if (filter) exportQuery.set("action", filter);
            const response = await apiFetch(`${admin}/audit-logs/export?${exportQuery}`, {
                responseType: "response",
                cache: "no-store",
            });
            saveReportDownload({ blob: await response.blob(), filename: `devsphere-audit-logs.${format}` });
            setMessage(`Exported ${format.toUpperCase()}.`);
        } catch (failure) {
            setError(failure.message);
        } finally {
            setExporting(false);
        }
    }

    return <section className={styles.panel} aria-label={t(audit ? "Audit events" : "User accounts")}>
        <form className={styles.filters} onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setFilter(fields.get("search").trim());
            setStatus(fields.get("status") || "");
            setPage(0);
        }}>
            <label>{t(audit ? "Action" : "Name or email")}
                <span className={styles.search}><Search size={16} aria-hidden="true"/><input name="search" maxLength={128} type="search"/></span>
            </label>
            {!audit && <label>{t("Status")}<select className={styles.select} name="status"><option value="">{t("All statuses")}</option>
                <option value="ACTIVE">{t("Active")}</option><option value="LOCKED">{t("Locked")}</option><option value="PENDING">{t("Pending")}</option>
            </select></label>}
            <button type="submit" className={styles.primaryButton}>{t("Filter")}</button>
            {audit && <div className={styles.row}>
                <button type="button" className={styles.button} disabled={exporting} onClick={() => exportLogs("csv")}>
                    <Download size={14} aria-hidden="true"/>{t("Export CSV")}
                </button>
                <button type="button" className={styles.button} disabled={exporting} onClick={() => exportLogs("json")}>
                    <Download size={14} aria-hidden="true"/>{t("Export JSON")}
                </button>
            </div>}
        </form>
        <ResourceState resource={record} empty={records.length === 0} emptyTitle={audit ? "No audit events found" : "No accounts found"}>
            <div className={styles.tableFrame} tabIndex={0} role="region" aria-label={t(audit ? "Audit log" : "Accounts")}>
                <table className={styles.table} aria-label={t(audit ? "Audit log" : "Accounts")}>
                    <thead><tr>{(audit ? ["Action", "Entity", "Date"] : ["Account", "State", "Role", "Actions"]).map((name) =>
                        <th key={name} scope="col">{t(name)}</th>)}</tr></thead>
                    <tbody>{records.map((row) => audit ? <tr key={row.id}>
                        <td>{t(displayStatus(row.action))}{row.traceId && <><br/><small>{row.traceId}</small></>}</td>
                        <td>{t(displayStatus(row.entityType))}{row.entityId && <><br/><small>{row.entityId.slice(0, 8)}</small></>}</td>
                        <td><time dateTime={row.occurredAt}>{formatDateTime(row.occurredAt)}</time></td>
                    </tr> : <tr key={row.id}>
                        <td><strong>{row.displayName || row.email}</strong><br/><small>{row.email}</small></td>
                        <td><Status value={row.status}/></td><td>{t(displayStatus(row.systemRole))}</td>
                        <td><div className={styles.row}>
                            <button type="button" className={styles.button} onClick={() => setInspectUserId(row.id)}>
                                <Eye size={14} aria-hidden="true"/>{t("Inspect")}
                            </button>
                            {row.id !== userId && <>
                                {["ACTIVE", "LOCKED"].includes(row.status) && <button type="button" className={styles.button}
                                    onClick={() => prepare(row, row.status === "LOCKED" ? "Unlock account" : "Lock account")}>
                                    {t(row.status === "LOCKED" ? "Unlock" : "Lock")}</button>}
                                {row.status === "ACTIVE" && <button type="button" className={styles.button} onClick={() => prepare(row, "Revoke sessions")}>{t("Revoke sessions")}</button>}
                            </>}
                        </div></td>
                    </tr>)}</tbody>
                </table>
            </div>
        </ResourceState>
        {record.data?.totalPages > 1 && <nav className={styles.pagination} aria-label={t("Result pages")}>
            <button type="button" className={styles.button} disabled={page === 0} onClick={() => setPage(page - 1)}>{t("Previous")}</button>
            <span>{t("Page {page} of {total}", { page: formatNumber(page + 1), total: formatNumber(record.data.totalPages) })}</span>
            <button type="button" className={styles.button} disabled={page + 1 >= record.data.totalPages} onClick={() => setPage(page + 1)}>{t("Next")}</button>
        </nav>}
        {!audit && <UserInspectionDialog inspectUserId={inspectUserId} onClose={() => setInspectUserId(null)} />}
        <p role="status" className={styles.status}>{t(message)}</p>
        <dialog ref={dialog} className={styles.dialog} aria-labelledby="account-operation" onCancel={(event) => { if (saving) event.preventDefault(); }}>
            <form onSubmit={submit} className={styles.stack}>
                <div><h2 id="account-operation">{t(action?.operation)}</h2><p>{action?.user.displayName || action?.user.email}</p></div>
                {error && <p role="alert" className={styles.error}>{error}</p>}
                <div className={styles.row}>
                    <button type="button" className={styles.button} disabled={saving} onClick={() => dialog.current.close()}>{t("Cancel")}</button>
                    <button type="submit" className={styles.primaryButton} disabled={saving}>{t(saving ? "Saving…" : "Confirm")}</button>
                </div>
            </form>
        </dialog>
    </section>;
}

export default function Administration() {
    const { t } = useLocale();
    const { session, logout } = useAuth();
    const router = useRouter();
    const [view, setView] = useState("Overview");
    const title = useRef(null);
    const focusTitle = useRef(false);
    const user = session.user;

    useEffect(() => {
        if (focusTitle.current) {
            title.current?.focus();
            focusTitle.current = false;
        }
    }, [view]);

    function navigate(next) {
        if (next === view) return;
        focusTitle.current = true;
        setView(next);
    }

    async function signOut() {
        await logout();
        router.replace("/login");
    }

    if (!session.isReal || user.systemRole !== "ADMIN") {
        return <main className={styles.denied} id="main-content" tabIndex={-1}>
            <ShieldCheck size={30} aria-hidden="true"/>
            <h1>{t("Access denied")}</h1>
            <p>{t("Administration requires a system administrator account.")}</p>
            <Link href="/workspace-home" className={styles.button}>{t("Workspaces")}</Link>
        </main>;
    }

    return <div className={styles.shell}>
        <header className={styles.header}>
            <Link href="/workspace-home" className={styles.brand} aria-label={t("DevSphere Workspace Home")}>
                <BrandMark size={32}/><span>DevSphere</span>
            </Link>
            <div className={styles.headerContext}><ChevronRight size={15} aria-hidden="true"/><span>{t("Administration")}</span></div>
            <div className={styles.headerActions}>
                <Link href="/workspace-home" className={styles.button}>{t("Workspaces")}<ArrowUpRight size={15} aria-hidden="true"/></Link>
                <Link href="/account/profile" className={styles.identity} title={t("Account settings")}>
                    <span className={styles.avatar} aria-hidden="true">{Array.from(user.displayName || "A")[0].toLocaleUpperCase()}</span>
                    <span className={styles.identityName}>{user.displayName}<small>{t("System administrator")}</small></span>
                    <span className={styles.srOnly}>{t("Account settings")}</span>
                </Link>
                <button type="button" className={styles.iconButton} onClick={signOut} aria-label={t("Sign out")} title={t("Sign out")}><LogOut size={18} aria-hidden="true"/></button>
            </div>
        </header>
        <aside className={styles.sidebar}>
            <nav aria-label={t("Administration views")}>
                {groups.map(([group, items]) => <div className={styles.navGroup} key={group}>
                    <p>{t(group)}</p>
                    {items.map(([name, Icon]) => <button key={name} type="button" aria-current={view === name ? "page" : undefined}
                        onClick={() => navigate(name)}><Icon size={18} strokeWidth={1.8} aria-hidden="true"/>{t(name)}</button>)}
                </div>)}
            </nav>
            <div className={styles.sidebarFooter}><ShieldCheck size={16} aria-hidden="true"/>{t("System administrator")}</div>
        </aside>
        <main className={styles.main} id="main-content" tabIndex={-1}>
            <div className={styles.heading}>
                <div className={styles.breadcrumb}><span>{t("Administration")}</span><ChevronRight size={14} aria-hidden="true"/><span>{t(view)}</span></div>
                <h1 ref={title} tabIndex={-1}>{t(view === "Overview" ? "Administration" : view)}</h1>
                <p>{t(descriptions[view])}</p>
            </div>
            {view === "Overview" ? <AdministrationOverview onNavigate={navigate}/>
                : view === "Resources" ? <AdministrationResources/>
                : view === "Users" || view === "Audit" ? <RecordList key={view} audit={view === "Audit"} userId={user.id}/>
                : <Summary key={view} view={view}/>}
        </main>
    </div>;
}
