"use client";

import Link from "next/link";
import { Activity, ClipboardList, GitFork, ShieldCheck, Sparkles, UsersRound } from "lucide-react";
import { useRef, useState } from "react";
import BrandMark from "../../components/ui/BrandMark";
import { useLocale } from "../appearance/LocaleProvider";
import { useAuth } from "../auth/components/AuthProvider";
import { apiFetch } from "../../lib/api-client";
import useResource from "./useResource";
import { displayDate, displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";
import consoleStyles from "./Administration.module.css";

const tabs = [
    ["Overview", Activity], ["Users", UsersRound], ["Audit", ClipboardList],
    ["Operations", ShieldCheck], ["Webhooks", GitFork], ["AI usage", Sparkles],
];

const admin = "/api/v1/admin";
function countMap(data, property) {
    return data[property] && typeof data[property] === "object" ? data[property] : {};
}

function Metric({ title, value }) {
    const { locale, t } = useLocale();
    return <div><dt>{t(title)}</dt><dd>{typeof value === "number" ? new Intl.NumberFormat(locale).format(value) : (value ?? t("Unavailable"))}</dd></div>;
}

function StatusChart({ counts, title, id }) {
    const { locale, t } = useLocale();
    const entries = Object.entries(counts);
    const max = Math.max(1, ...entries.map(([, value]) => value));
    return <section className={consoleStyles.chart} aria-labelledby={id}>
        <h2 id={id}>{t(title)}</h2>
        {entries.length ? <ul>{entries.map(([status, count]) => <li key={status} data-account-status={status}>
            <span>{t(displayStatus(status))}</span>
            <div className={consoleStyles.barTrack} aria-hidden="true"><span style={{width: `${(count / max) * 100}%`}} /></div>
            <strong>{new Intl.NumberFormat(locale).format(count)}</strong>
        </li>)}</ul> : <p className={styles.muted}>{t("No status counts are available.")}</p>}
    </section>;
}

function Summary({ view }) {
    const { locale, t } = useLocale();
    const path = { Overview: "/overview", Operations: "/operations/health", Webhooks: "/webhooks/stats", "AI usage": "/ai/usage" }[view];
    const data = useResource(admin + path);
    const queue = useResource(view === "Operations" ? admin + "/operations/jobs?size=10" : null);
    const record = data.data;
    return <ResourceState resource={data}>{record && <div className={styles.stack}>
        {view === "Overview" && <div className={consoleStyles.overview}>
            <section className={consoleStyles.platform}>
                <h2>{t("Platform activity")}</h2>
                <dl className={styles.metrics}>
                    <Metric title="Accounts" value={record.totalUsers}/>
                    <Metric title="Active workspaces" value={record.activeWorkspaces}/>
                    <Metric title="Projects" value={record.totalProjects}/>
                    <Metric title="Active sessions" value={record.activeAuthSessions}/>
                    <Metric title="Failed jobs awaiting action" value={record.deadLetteredJobs}/>
                </dl>
            </section>
            <div className={consoleStyles.chartStack}>
                <StatusChart counts={countMap(record, "usersByStatus")} title="Account status distribution" id="admin-accounts-status" />
                <StatusChart counts={countMap(record, "backgroundJobsByStatus")} title="Background job status" id="admin-jobs-status" />
            </div>
        </div>}
        {view === "Operations" && <>
            <section className={styles.panel}><h2>{t("Service checks")}</h2><dl className={styles.metrics}>
                {Object.entries(record).filter(([, value]) => value !== null && ["boolean", "number", "string"].includes(typeof value))
                    .map(([name, value]) => <Metric key={name} title={name.replace(/([A-Z])/g, " $1")} value={String(value)}/>)}
            </dl></section>
            <section className={styles.stack}>
                <h2>{t("Recent background jobs")}</h2>
                <ResourceState resource={queue} empty={queue.data?.items?.length === 0} emptyTitle={t("No jobs found")}>
                    <ul>{queue.data?.items?.map((item) => <li key={item.id}>{t(displayStatus(item.jobKind))} · {t(displayStatus(item.status))}</li>)}</ul>
                </ResourceState>
            </section>
        </>}
        {view === "Webhooks" && <section className={styles.panel}><h2>{t("GitHub webhook delivery")}</h2><dl className={styles.metrics}>
            <Metric title="Events" value={record.totalEvents}/>
            <Metric title="Failed" value={record.failedEvents}/>
            <Metric title="Active repositories" value={record.activeRepositories}/>
            <Metric title="Stale repositories" value={record.staleRepositories}/>
        </dl></section>}
        {view === "AI usage" && <>
            <section className={styles.panel}><h2>{t("Model usage")}</h2><dl className={styles.metrics}>
                <Metric title="Jobs" value={record.totalJobs}/><Metric title="Input tokens" value={record.totalTokensIn}/>
                <Metric title="Output tokens" value={record.totalTokensOut}/><Metric title="Enabled connections" value={record.enabledConnectionsCount}/>
            </dl></section>
            <section className={styles.panel}><h2>{t("Validation outcomes")}</h2><dl className={styles.metrics}>
                {Object.entries(countMap(record, "countsByValidationStatus")).map(([name, count]) => <Metric key={name} title={displayStatus(name)} value={count}/>)}
            </dl></section>
        </>}
        {record.generatedAt && <p className={styles.muted}>{t("Observed {date}", { date: displayDate(record.generatedAt, locale) })}</p>}
    </div>}</ResourceState>;
}

function RecordList({ audit, userId }) {
    const { locale, t } = useLocale();
    const [page, setPage] = useState(0);
    const [filter, setFilter] = useState("");
    const [status, setStatus] = useState("");
    const [action, setAction] = useState(null);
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
            dialog.current.close();
            setMessage("Account action saved.");
            record.reload();
        } catch (failure) {
            setError(failure.message);
        } finally {
            lock.current = false;
            setSaving(false);
        }
    }

    return <section className={styles.stack} aria-label={t(audit ? "Audit events" : "User accounts")}>
        <form className={styles.row} onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setFilter(fields.get("search").trim());
            setStatus(fields.get("status") || "");
            setPage(0);
        }}>
            <label>{t(audit ? "Action" : "Name or email")}<input name="search" maxLength={128} type="search"/></label>
            {!audit && <label>{t("Status")}<select name="status"><option value="">{t("All statuses")}</option>
                <option value="ACTIVE">{t("Active")}</option><option value="LOCKED">{t("Locked")}</option><option value="PENDING">{t("Pending")}</option>
            </select></label>}
            <button type="submit" className="devsphere-button devsphere-button-primary">{t("Filter")}</button>
        </form>
        <ResourceState resource={record} empty={records.length === 0} emptyTitle={t(audit ? "No audit events found" : "No accounts found")}>
            <div className={styles.tableFrame}><table className={styles.table} aria-label={t(audit ? "Audit log" : "Accounts")}>
                <thead><tr>{(audit ? ["Action", "Entity", "Date"] : ["Account", "State", "Role", "Actions"]).map((name) => <th key={name} scope="col">{t(name)}</th>)}</tr></thead>
                <tbody>{records.map((row) => audit ? <tr key={row.id}>
                    <td>{t(displayStatus(row.action))}</td><td>{t(displayStatus(row.entityType))}</td><td>{displayDate(row.occurredAt, locale)}</td>
                </tr> : <tr key={row.id}>
                    <td><strong>{row.displayName || row.email}</strong><br/><small>{row.email}</small></td>
                    <td>{t(displayStatus(row.status))}</td><td>{t(displayStatus(row.systemRole))}</td>
                    <td>{row.id !== userId && <div className={styles.row}>
                        {["ACTIVE", "LOCKED"].includes(row.status) && <button type="button" className="devsphere-button"
                            onClick={() => prepare(row, row.status === "LOCKED" ? "Unlock account" : "Lock account")}>
                            {t(row.status === "LOCKED" ? "Unlock" : "Lock")}</button>}
                        {row.status === "ACTIVE" && <button type="button" className="devsphere-button" onClick={() => prepare(row, "Revoke sessions")}>{t("Revoke sessions")}</button>}
                    </div>}</td>
                </tr>)}</tbody>
            </table></div>
        </ResourceState>
        {record.data?.totalPages > 1 && <nav className={styles.row} aria-label={t("Account result pages")}>
            <button type="button" className="devsphere-button" disabled={page === 0} onClick={() => setPage(page - 1)}>{t("Previous")}</button>
            <span>{t("Page {number} of {total}", { number: page + 1, total: record.data.totalPages })}</span>
            <button type="button" className="devsphere-button" disabled={page + 1 >= record.data.totalPages} onClick={() => setPage(page + 1)}>{t("Next")}</button>
        </nav>}
        <p role="status" className={styles.status}>{t(message)}</p>
        <dialog ref={dialog} className={styles.dialog} aria-labelledby="account-operation" onCancel={(event) => { if (saving) event.preventDefault(); }}>
            <form onSubmit={submit} className={styles.stack}>
                <h2 id="account-operation">{t(action?.operation)}</h2>
                <p>{action?.user.displayName || action?.user.email}</p>
                {error && <p role="alert" className={styles.error}>{error}</p>}
                <div className={styles.row}>
                    <button type="button" className="devsphere-button" disabled={saving} onClick={() => dialog.current.close()}>{t("Cancel")}</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={saving}>{t(saving ? "Saving…" : "Confirm")}</button>
                </div>
            </form>
        </dialog>
    </section>;
}

export default function Administration() {
    const { t } = useLocale();
    const { session } = useAuth();
    const [view, setView] = useState("Overview");
    if (!session.isReal || session.user.systemRole !== "ADMIN") {
        return <main className={styles.page} id="main-content" tabIndex={-1}>
            <div className={styles.top}><h1>{t("Access denied")}</h1><Link href="/workspace-home" className="devsphere-button">{t("Workspaces")}</Link></div>
            <p>{t("Administration requires a system administrator account.")}</p>
        </main>;
    }
    return <main className={`${styles.page} ${consoleStyles.console}`} id="main-content" tabIndex={-1}>
        <aside className={consoleStyles.sidebar}>
            <div className={consoleStyles.brand}><BrandMark />DevSphere</div>
            <nav className={consoleStyles.navigation} aria-label={t("Administration views")}>
                {tabs.map(([name, Icon]) => <button key={name} type="button" aria-current={view === name ? "page" : undefined}
                    onClick={() => setView(name)}><Icon size={16} aria-hidden="true"/>{t(name)}</button>)}
            </nav>
            <Link href="/workspace-home" className="devsphere-button">{t("Workspaces")}</Link>
        </aside>
        <div className={consoleStyles.content}>
            <header className={consoleStyles.heading}><h1>{t("Administration")}</h1><p>{t(view === "Overview" ? "Platform accounts and operations" : view)}</p></header>
            {view === "Users" || view === "Audit" ? <RecordList key={view} audit={view === "Audit"} userId={session.user.id}/> : <Summary key={view} view={view}/>}
        </div>
    </main>;
}
