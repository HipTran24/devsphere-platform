"use client";

import { Activity, ArrowUpRight, Building2, Database, FolderKanban, RefreshCw, UsersRound } from "lucide-react";
import { useCallback, useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import useRefreshableResource from "../../hooks/useRefreshableResource";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import DailyAuditChart from "./DailyAuditChart";
import {
    DonutBreakdownChart,
    formatStorageBytes,
    HorizontalBarBreakdown,
    SegmentedComparisonCard,
} from "./AdministrationCharts";
import styles from "./Administration.module.css";

const dayMs = 86_400_000;

function AuditChart({ activity, days, setDays }) {
    const { t, formatNumber, formatDateRange } = useLocale();
    const summary = activity.data;
    return (
        <section className={styles.panel} aria-labelledby="audit-chart-title">
            <div className={styles.panelHeader}>
                <div>
                    <h2 id="audit-chart-title">{t("Audit activity by day")}</h2>
                    <p>{t("Daily event counts in UTC")}</p>
                </div>
                <select
                    className={styles.select}
                    aria-label={t("Audit period")}
                    value={days}
                    onChange={(event) => setDays(Number(event.target.value))}
                >
                    <option value={7}>{t("Last 7 days")}</option>
                    <option value={30}>{t("Last 30 days")}</option>
                </select>
            </div>
            <ResourceState resource={activity}>
                {summary && <>
                    <div className={styles.chartTotal}>
                        <strong>{formatNumber(summary.totalEvents)}</strong>
                        <div>
                            <span>{t("Audit events")}</span>
                            <small>{formatDateRange(summary.from, summary.to)}</small>
                        </div>
                    </div>
                    {summary.daily?.length
                        ? <DailyAuditChart days={summary.daily} />
                        : <p className={styles.chartEmpty}>{t("Daily counts are unavailable.")}</p>}
                </>}
            </ResourceState>
        </section>
    );
}

function AuditBreakdown({ activity, onOpen }) {
    const { t } = useLocale();
    const summary = activity.data;
    const actions = summary?.actions?.slice(0, 6) || [];
    const other = (summary?.totalEvents ?? 0) - actions.reduce((sum, item) => sum + item.count, 0);
    const counts = {};
    for (const { action, count } of actions) {
        counts[action] = count;
    }
    if (other > 0) counts.OTHER_ACTIONS = other;

    return (
        <ResourceState resource={activity} empty={Object.keys(counts).length === 0} emptyTitle="No audit events in this period.">
            <HorizontalBarBreakdown
                title="Audit events by action"
                subtitle="Most frequent actions in the selected period"
                headingId="audit-breakdown-title"
                counts={counts}
                emptyText="No audit events in this period."
                labelFormatter={(key, translate) => (key === "OTHER_ACTIONS" ? translate("Other actions") : translate(displayStatus(key)))}
                footer={
                    <button type="button" className={styles.textButton} onClick={onOpen}>
                        {t("Open audit log")} <ArrowUpRight size={15} aria-hidden="true" />
                    </button>
                }
            />
        </ResourceState>
    );
}

const resourceLabels = {
    workspaces: "Workspaces",
    projects: "Projects",
    requirements: "Requirements",
    workItems: "Work items",
    sprints: "Sprints",
    milestones: "Milestones",
    reports: "Reports",
    files: "Files",
    repositories: "GitHub repositories",
    channels: "Chat channels",
    aiJobs: "AI jobs",
    backgroundJobs: "Background jobs",
};

export default function AdministrationOverview({ onNavigate }) {
    const { t, formatNumber, formatPercent, formatDateTime } = useLocale();
    const overview = useResource("/api/v1/admin/overview");
    const resources = useResource("/api/v1/admin/resources?page=0", { interval: 0 });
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
    const inventory = resources.data;

    const hasRealtime = record?.activeWebSocketSessions != null || record?.activeRealtimeUsers != null;
    const hasPortfolio = Boolean(record?.projectsByStatus || record?.backgroundJobsByStatus);

    function refreshAll() {
        overview.reload();
        audit.reload();
        resources.reload();
    }

    const activeUsersCount = record?.usersByStatus?.ACTIVE ?? 0;
    const activeUsersRatio = record?.totalUsers ? activeUsersCount / record.totalUsers : 0;
    const totalWs = record?.totalWorkspaces ?? record?.activeWorkspaces ?? 0;
    const activeWsRatio = totalWs ? (record?.activeWorkspaces ?? 0) / totalWs : (record?.activeWorkspaces ? 1 : 0);
    const activeProjectsCount = record?.projectsByStatus?.ACTIVE ?? record?.totalProjects ?? 0;
    const activeProjectsRatio = record?.totalProjects ? activeProjectsCount / record.totalProjects : 0;
    const sessionRatio = record?.totalUsers ? Math.min(1, (record?.activeAuthSessions ?? 0) / Math.max(1, record.totalUsers)) : 0;

    const kpiCards = record ? [
        {
            key: "totalUsers",
            label: "Accounts",
            value: record.totalUsers,
            Icon: UsersRound,
            tone: "teal",
            view: "Users",
            ratio: activeUsersRatio,
            meta: `${formatNumber(activeUsersCount)} ${t("Active").toLowerCase()} (${formatPercent(activeUsersRatio)})`,
        },
        {
            key: "activeWorkspaces",
            label: "Active workspaces",
            value: record.activeWorkspaces,
            Icon: Building2,
            tone: "blue",
            view: "Resources",
            ratio: activeWsRatio,
            meta: totalWs ? `${formatNumber(record.activeWorkspaces)} / ${formatNumber(totalWs)} ${t("Workspaces").toLowerCase()}` : t("Tenant containers"),
        },
        {
            key: "totalProjects",
            label: "Projects",
            value: record.totalProjects,
            Icon: FolderKanban,
            tone: "violet",
            view: "Resources",
            ratio: activeProjectsRatio,
            meta: `${formatPercent(activeProjectsRatio)} ${t("Active").toLowerCase()}`,
        },
        {
            key: "activeAuthSessions",
            label: "Active sessions",
            value: record.activeAuthSessions,
            Icon: Activity,
            tone: "amber",
            view: "Users",
            ratio: sessionRatio,
            meta: record.activeRealtimeUsers != null
                ? `${formatNumber(record.activeRealtimeUsers)} ${t("Active realtime users").toLowerCase()}`
                : t("Authenticated tokens"),
        },
    ] : [];

    const entityFootprintCounts = {};
    if (Array.isArray(inventory?.counts)) {
        for (const item of inventory.counts) {
            entityFootprintCounts[item.key] = item.count;
        }
    }

    return (
        <div className={styles.stack}>
            <section aria-label={t("Platform activity")}>
                <div className={styles.sectionHeading}>
                    <h2>{t("Platform activity")}</h2>
                    <div className={styles.refresh}>
                        {record?.generatedAt && (
                            <time dateTime={record.generatedAt}>
                                {t("Updated {date}", { date: formatDateTime(record.generatedAt) })}
                            </time>
                        )}
                        <button
                            type="button"
                            className={styles.iconButton}
                            onClick={refreshAll}
                            title={t("Refresh platform metrics")}
                            aria-label={t("Refresh platform metrics")}
                        >
                            <RefreshCw size={16} aria-hidden="true" />
                        </button>
                    </div>
                </div>
                <ResourceState resource={overview}>
                    {record && (
                        <dl className={styles.kpis}>
                            {kpiCards.map(({ key, label, value, Icon, tone, view, ratio, meta }) => (
                                <div className={styles.kpi} key={key}>
                                    <dt>
                                        <span className={styles.metricIcon} data-tone={tone}>
                                            <Icon size={18} aria-hidden="true" />
                                        </span>
                                        {t(label)}
                                        {view && (
                                            <button
                                                className={styles.metricLink}
                                                type="button"
                                                onClick={() => onNavigate(view)}
                                                aria-label={t("Open {view}", { view: t(view) })}
                                            >
                                                <ArrowUpRight size={17} aria-hidden="true" />
                                            </button>
                                        )}
                                    </dt>
                                    <dd>{formatNumber(value)}</dd>
                                    <div className={styles.kpiBar} aria-hidden="true">
                                        <span style={{ width: `${Math.max(4, Math.round(ratio * 100))}%` }} />
                                    </div>
                                    <div className={styles.kpiSub}>
                                        <span>{meta}</span>
                                    </div>
                                </div>
                            ))}
                        </dl>
                    )}
                </ResourceState>
            </section>

            <AuditChart activity={activity} days={days} setDays={setDays} />

            <div className={styles.charts}>
                <AuditBreakdown activity={activity} onOpen={() => onNavigate("Audit")} />
                <ResourceState resource={overview}>
                    {record && (
                        <DonutBreakdownChart
                            title="Accounts by status"
                            subtitle="Current account distribution"
                            headingId="account-composition-title"
                            counts={record.usersByStatus || { ACTIVE: 0, PENDING: 0, LOCKED: 0 }}
                            centerLabel="Accounts"
                            footer={
                                <button type="button" className={styles.textButton} onClick={() => onNavigate("Users")}>
                                    {t("Manage accounts")} <ArrowUpRight size={15} aria-hidden="true" />
                                </button>
                            }
                        />
                    )}
                </ResourceState>
            </div>

            {hasRealtime && record && (
                <SegmentedComparisonCard
                    title="Realtime & session distribution"
                    subtitle="Live WebSocket connections compared against authenticated sessions"
                    items={[
                        { label: "Active sessions", value: record.activeAuthSessions ?? 0, color: "#38bdf8" },
                        { label: "Active WebSocket sessions", value: record.activeWebSocketSessions ?? 0, color: "#818cf8" },
                        { label: "Authenticated WS sessions", value: record.activeAuthenticatedWebSocketSessions ?? 0, color: "#34d399" },
                        { label: "Active realtime users", value: record.activeRealtimeUsers ?? 0, color: "#fbbf24" },
                    ]}
                />
            )}

            {hasPortfolio && (
                <div className={styles.chartsEqual}>
                    {record.projectsByStatus && (
                        <DonutBreakdownChart
                            title="Projects by status"
                            subtitle="Portfolio lifecycle distribution"
                            counts={record.projectsByStatus}
                            centerLabel="Projects"
                            footer={
                                <button type="button" className={styles.textButton} onClick={() => onNavigate("Resources")}>
                                    {t("Open resources")} <ArrowUpRight size={15} aria-hidden="true" />
                                </button>
                            }
                        />
                    )}
                    {record.backgroundJobsByStatus && (
                        <HorizontalBarBreakdown
                            title="Background jobs by status"
                            subtitle="Queue execution distribution"
                            counts={record.backgroundJobsByStatus}
                            footer={
                                <button type="button" className={styles.textButton} onClick={() => onNavigate("Operations")}>
                                    {t("Open operations")} <ArrowUpRight size={15} aria-hidden="true" />
                                </button>
                            }
                        />
                    )}
                </div>
            )}

            {Object.keys(entityFootprintCounts).length > 0 && (
                <HorizontalBarBreakdown
                    title="System data inventory across all tenants"
                    subtitle="Total records stored across platform tables"
                    counts={entityFootprintCounts}
                    labelFormatter={(key, translate) => translate(resourceLabels[key] || displayStatus(key))}
                    footer={
                        <div className={styles.row} style={{ justifyContent: "space-between", width: "100%" }}>
                            {inventory?.totalStorageBytes != null && (
                                <small style={{ color: "var(--text-muted)" }}>
                                    <Database size={13} aria-hidden="true" style={{ verticalAlign: "-2px", marginInlineEnd: 5 }} />
                                    {t("Total attachment storage")}: <strong>{formatStorageBytes(inventory.totalStorageBytes, formatNumber)}</strong>
                                </small>
                            )}
                            <button type="button" className={styles.textButton} onClick={() => onNavigate("Resources")}>
                                {t("Explore all system resources")} <ArrowUpRight size={15} aria-hidden="true" />
                            </button>
                        </div>
                    }
                />
            )}

            {record && (
                <section className={styles.queueBanner} aria-labelledby="queue-title">
                    <span className={styles.metricIcon} data-tone={record.deadLetteredJobs ? "amber" : "teal"}>
                        <Activity size={20} aria-hidden="true" />
                    </span>
                    <div>
                        <h2 id="queue-title">{t("Background jobs")}</h2>
                        <p>{t("Failed jobs awaiting action")}</p>
                    </div>
                    <strong>{formatNumber(record.deadLetteredJobs)}</strong>
                    <button className={styles.textButton} type="button" onClick={() => onNavigate("Operations")}>
                        {t("Open operations")} <ArrowUpRight size={15} aria-hidden="true" />
                    </button>
                </section>
            )}
        </div>
    );
}
