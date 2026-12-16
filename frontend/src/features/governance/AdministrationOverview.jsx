"use client";

import { Activity, ArrowUpRight, Building2, FolderKanban, RefreshCw, UsersRound } from "lucide-react";
import { useCallback, useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import useRefreshableResource from "../../hooks/useRefreshableResource";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import DailyAuditChart from "./DailyAuditChart";
import styles from "./Administration.module.css";

const metrics = [
    ["Accounts", "totalUsers", UsersRound, "teal", "Users"],
    ["Active workspaces", "activeWorkspaces", Building2, "blue", "Resources"],
    ["Projects", "totalProjects", FolderKanban, "violet", "Resources"],
    ["Active sessions", "activeAuthSessions", Activity, "amber", "Users"],
];
const dayMs = 86_400_000;

function AuditChart({ activity, days, setDays }) {
    const { t, formatNumber, formatDateRange } = useLocale();
    const summary = activity.data;
    return <section className={styles.panel} aria-labelledby="audit-chart-title">
        <div className={styles.panelHeader}>
            <div><h2 id="audit-chart-title">{t("Audit activity by day")}</h2><p>{t("Daily event counts in UTC")}</p></div>
            <select className={styles.select} aria-label={t("Audit period")} value={days} onChange={(event) => setDays(Number(event.target.value))}>
                <option value={7}>{t("Last 7 days")}</option>
                <option value={30}>{t("Last 30 days")}</option>
            </select>
        </div>
        <ResourceState resource={activity}>
            {summary && <>
                <div className={styles.chartTotal}>
                    <strong>{formatNumber(summary.totalEvents)}</strong>
                    <div><span>{t("Audit events")}</span><small>{formatDateRange(summary.from, summary.to)}</small></div>
                </div>
                {summary.daily?.length ? <DailyAuditChart days={summary.daily}/>
                    : <p className={styles.chartEmpty}>{t("Daily counts are unavailable.")}</p>}
            </>}
        </ResourceState>
    </section>;
}

function AuditBreakdown({ activity, onOpen }) {
    const { t, formatNumber } = useLocale();
    const summary = activity.data;
    const actions = summary?.actions.slice(0, 5) || [];
    const other = (summary?.totalEvents ?? 0) - actions.reduce((sum, item) => sum + item.count, 0);
    const bars = actions.map(({ action, count }) => ({ key: action, label: t(displayStatus(action)), count }));
    if (other > 0) bars.push({ key: "other", label: t("Other actions"), count: other });
    const max = Math.max(1, ...bars.map(({ count }) => count));
    return <section className={styles.panel} aria-labelledby="audit-breakdown-title">
        <div className={styles.panelHeader}><div><h2 id="audit-breakdown-title">{t("Audit events by action")}</h2>
            {summary && <p>{t("Most frequent actions in the selected period")}</p>}
        </div></div>
        <ResourceState resource={activity} empty={!bars.length} emptyTitle="No audit events in this period.">
            <ul className={styles.barChart} role="list" aria-label={t("Events by action")}>
                {bars.map(({ key, label, count }) => <li key={key} className={styles.barRow}>
                    <span>{label}</span>
                    <div className={styles.barTrack} aria-hidden="true"><div style={{ width: (count / max * 100) + "%" }} /></div>
                    <strong>{formatNumber(count)}</strong>
                </li>)}
            </ul>
        </ResourceState>
        <div className={styles.panelFooter}><button type="button" className={styles.textButton} onClick={onOpen}>
            {t("Open audit log")} <ArrowUpRight size={15} aria-hidden="true"/>
        </button></div>
    </section>;
}

function StatusBarsCard({ title, subtitle, counts, onOpen, actionLabel }) {
    const { t, formatNumber } = useLocale();
    const entries = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]);
    const max = Math.max(1, ...entries.map(([, count]) => count));
    return <section className={styles.panel}>
        <div className={styles.panelHeader}>
            <div><h2>{t(title)}</h2><p>{t(subtitle)}</p></div>
        </div>
        {entries.length ? (
            <ul className={styles.barChart} role="list" aria-label={t(title)}>
                {entries.map(([status, count]) => <li key={status} className={styles.barRow}>
                    <span>{t(displayStatus(status))}</span>
                    <div className={styles.barTrack} aria-hidden="true"><div style={{ width: (count / max * 100) + "%" }} /></div>
                    <strong>{formatNumber(count)}</strong>
                </li>)}
            </ul>
        ) : <p className={styles.chartEmpty}>{t("No data recorded yet.")}</p>}
        {onOpen && <div className={styles.panelFooter}><button type="button" className={styles.textButton} onClick={onOpen}>
            {t(actionLabel)} <ArrowUpRight size={15} aria-hidden="true"/>
        </button></div>}
    </section>;
}

const statusColors = { ACTIVE: "#2dd4bf", PENDING: "#e5bc72", LOCKED: "#f492a8" };
function AccountComposition({ counts = {} }) {
    const { t, formatNumber, formatPercent } = useLocale();
    const statuses = [...Object.keys(statusColors), ...Object.keys(counts).filter((status) => !Object.hasOwn(statusColors, status))];
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    let previous = 0;
    const arc = statuses.filter((status) => counts[status] > 0).map((status) => {
        const end = previous + counts[status] / total * 100;
        const segment = `${statusColors[status] || "#a395ed"} ${previous}% ${end}%`;
        previous = end;
        return segment;
    });
    return <section className={styles.panel} aria-labelledby="account-composition-title">
        <div className={styles.panelHeader}>
            <div><h2 id="account-composition-title">{t("Accounts by status")}</h2><p>{t("Current account distribution")}</p></div>
        </div>
        <div className={styles.composition}>
            <div className={styles.ring} style={arc.length ? { background: `conic-gradient(${arc.join(", ")})` } : undefined}>
                <div><strong>{formatNumber(total)}</strong><span>{t("Accounts")}</span></div>
            </div>
            <dl className={styles.legend}>
                {statuses.map((status) => <div key={status}><dt><i aria-hidden="true" style={{ background: statusColors[status] || "#a395ed" }}/>{t(displayStatus(status))}</dt>
                    <dd>{formatNumber(counts[status] || 0)} <span>({formatPercent(total ? (counts[status] || 0) / total : 0)})</span></dd></div>)}
            </dl>
        </div>
    </section>;
}

export default function AdministrationOverview({ onNavigate }) {
    const { t, formatNumber, formatDateTime } = useLocale();
    const overview = useResource("/api/v1/admin/overview");
    const [days, setDays] = useState(7);
    const load = useCallback((signal) => {
        const to = Date.now();
        const utcMidnight = Math.floor(to / dayMs) * dayMs;
        const range = new URLSearchParams({
            from: new Date(utcMidnight - (days - 1) * dayMs).toISOString(),
            to: new Date(to).toISOString(),
        });
        return apiFetch("/api/v1/admin/audit-logs/summary?" + range, { signal, cache: "no-store" });
    }, [days]);
    const audit = useRefreshableResource(load);
    const activity = { ...audit, pending: audit.loading };
    const record = overview.data;
    const hasRealtime = record?.activeWebSocketSessions != null || record?.activeRealtimeUsers != null;
    const hasPortfolio = Boolean(record?.projectsByStatus || record?.backgroundJobsByStatus);

    function refreshAll() {
        overview.reload();
        audit.reload();
    }

    return <div className={styles.stack}>
        <AuditChart activity={activity} days={days} setDays={setDays}/>
        <section aria-label={t("Platform activity")}>
            <div className={styles.sectionHeading}>
                <h2>{t("Platform activity")}</h2>
                <div className={styles.refresh}>
                    {record?.generatedAt && <time dateTime={record.generatedAt}>{t("Updated {date}", { date: formatDateTime(record.generatedAt) })}</time>}
                    <button type="button" className={styles.iconButton} onClick={refreshAll}
                        title={t("Refresh platform metrics")} aria-label={t("Refresh platform metrics")}>
                        <RefreshCw size={16} aria-hidden="true"/>
                    </button>
                </div>
            </div>
            <ResourceState resource={overview}>
                {record && <dl className={styles.kpis}>
                    {metrics.map(([label, key, Icon, tone, view]) => <div className={styles.kpi} key={key}>
                        <dt>
                            <span className={styles.metricIcon} data-tone={tone}><Icon size={18} aria-hidden="true"/></span>{t(label)}
                            {view && <button className={styles.metricLink} type="button" onClick={() => onNavigate(view)}
                                aria-label={t("Open {view}", { view: t(view) })}><ArrowUpRight size={17} aria-hidden="true"/></button>}
                        </dt>
                        <dd>{formatNumber(record[key])}</dd>
                    </div>)}
                </dl>}
            </ResourceState>
        </section>
        {hasRealtime && <section className={styles.panel} aria-label={t("Realtime telemetry")}>
            <div className={styles.panelHeader}>
                <div><h2>{t("Realtime telemetry")}</h2><p>{t("Live WebSocket connections and active platform workspaces")}</p></div>
            </div>
            <dl className={styles.summaryMetrics}>
                {record.totalWorkspaces != null && <div><dt>{t("Total workspaces")}</dt><dd>{formatNumber(record.totalWorkspaces)}</dd></div>}
                {record.activeWebSocketSessions != null && <div><dt>{t("Active WebSocket sessions")}</dt><dd>{formatNumber(record.activeWebSocketSessions)}</dd></div>}
                {record.activeAuthenticatedWebSocketSessions != null && <div><dt>{t("Authenticated WS sessions")}</dt><dd>{formatNumber(record.activeAuthenticatedWebSocketSessions)}</dd></div>}
                {record.activeRealtimeUsers != null && <div><dt>{t("Active realtime users")}</dt><dd>{formatNumber(record.activeRealtimeUsers)}</dd></div>}
            </dl>
        </section>}
        <div className={styles.charts}>
            <AuditBreakdown activity={activity} onOpen={() => onNavigate("Audit")}/>
            <ResourceState resource={overview}>
                {record && <AccountComposition counts={record.usersByStatus}/>}
            </ResourceState>
        </div>
        {hasPortfolio && <div className={styles.charts}>
            {record.projectsByStatus && <StatusBarsCard
                title="Projects by status"
                subtitle="Portfolio lifecycle distribution"
                counts={record.projectsByStatus}
                onOpen={() => onNavigate("Resources")}
                actionLabel="Open resources"
            />}
            {record.backgroundJobsByStatus && <StatusBarsCard
                title="Background jobs by status"
                subtitle="Queue execution distribution"
                counts={record.backgroundJobsByStatus}
                onOpen={() => onNavigate("Operations")}
                actionLabel="Open operations"
            />}
        </div>}
        {record && <section className={styles.queueBanner} aria-labelledby="queue-title">
            <span className={styles.metricIcon} data-tone={record.deadLetteredJobs ? "amber" : "teal"}><Activity size={20} aria-hidden="true"/></span>
            <div><h2 id="queue-title">{t("Background jobs")}</h2><p>{t("Failed jobs awaiting action")}</p></div>
            <strong>{formatNumber(record.deadLetteredJobs)}</strong>
            <button className={styles.textButton} type="button" onClick={() => onNavigate("Operations")}>
                {t("Open operations")} <ArrowUpRight size={15} aria-hidden="true"/>
            </button>
        </section>}
    </div>;
}
