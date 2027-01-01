"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    Activity, AlertTriangle, CheckCircle2, ChevronRight, ClipboardList, Cpu, Database, Download, Eye, GitFork,
    LayoutDashboard, Lock, LogOut, Search, ShieldCheck, Sparkles, TrendingUp, UsersRound, Zap,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import BrandMark from "../../components/ui/BrandMark";
import ThemeControl from "../appearance/ThemeControl";
import { useLocale } from "../appearance/LocaleProvider";
import { useAuth } from "../auth/components/AuthProvider";
import { apiFetch } from "../../lib/api-client";
import useRefreshableResource from "../../hooks/useRefreshableResource";
import { saveReportDownload } from "../project/tools/tools-api";
import AdministrationAiProviders from "./AdministrationAiProviders";
import AdministrationAiUsageLogs from "./AdministrationAiUsageLogs";
import AdministrationOperations from "./AdministrationOperations";
import AdministrationResources from "./AdministrationResources";
import FileRetention from "./FileRetention";
import AdministrationOverview from "./AdministrationOverview";
import AdministrationSystemAi from "./AdministrationSystemAi";
import DailyAuditChart from "./DailyAuditChart";
import {
    DonutBreakdownChart,
    HorizontalBarBreakdown,
    MetricScorecardStrip,
    RadialGaugeCard,
    SegmentedComparisonCard,
} from "./AdministrationCharts";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Administration.module.css";

const groups = [
    ["Platform", [["Overview", LayoutDashboard], ["Resources", Database], ["Users", UsersRound], ["Audit", ClipboardList]]],
    ["Runtime & integrations", [["Operations", Activity], ["Webhooks", GitFork], ["AI usage", Sparkles]]],
];

const descriptions = {
    Overview: "System-wide telemetry, account governance, resource inventory, and operational queues.",
    Resources: "Manage and inspect all workspaces, projects, tasks, storage volumes, and platform entities.",
    Users: "Search accounts, inspect workspace footprint, manage account states, and revoke sessions.",
    Audit: "Analyze security and administrative actions recorded across the entire system.",
    Operations: "Monitor infrastructure health, job queues, caches, circuit breakers, and encrypted backups.",
    Webhooks: "Track GitHub webhook delivery reliability, repository health, and retry failed events.",
    "AI usage": "Visualize model token consumption, validation pass rates, and workspace AI policies.",
};

const admin = "/api/v1/admin";
const dayMs = 86_400_000;

function OperationsSummaryView() {
    const { t, formatNumber, formatDateTime } = useLocale();
    const data = useResource(admin + "/operations/health");
    const record = data.data;
    const observed = record?.checkedAt || record?.generatedAt;

    const scheduled = Number(record?.scheduledJobs) || 0;
    const queued = Number(record?.queuedJobs) || 0;
    const running = Number(record?.runningJobs) || 0;
    const failed = Number(record?.failedJobs) || 0;
    const deadLettered = Number(record?.deadLetteredJobs) || 0;
    const expired = Number(record?.expiredLeases) || 0;
    const totalQueueLoad = Math.max(1, scheduled + queued + running + failed);
    const checksPassed = record
        ? [record.status === "UP", Boolean(record.databaseUp), Boolean(record.schedulerStarted), !record.schedulerInStandby]
            .filter(Boolean).length
        : 0;

    const queueCounts = record ? {
        "Scheduled jobs": scheduled,
        "Queued jobs": queued,
        "Running jobs": running,
        "Failed jobs": failed,
        "Failed jobs awaiting action": deadLettered,
        "Expired leases": expired,
    } : {};

    const queueHealthComposition = record ? {
        SCHEDULED: scheduled,
        RUNNING: running,
        QUEUED: queued,
        FAILED: failed,
    } : {};

    return (
        <div className={styles.stack}>
            <ResourceState resource={data}>
                {record && (
                    <>
                        <MetricScorecardStrip
                            ariaLabel="Operations summary metrics"
                            cards={[
                                {
                                    key: "health",
                                    label: "Service checks",
                                    formatted: `${checksPassed} / 4`,
                                    Icon: CheckCircle2,
                                    tone: checksPassed === 4 ? "teal" : "amber",
                                    ratio: checksPassed / 4,
                                    meta: `${t("Status")}: ${t(displayStatus(record.status))}`,
                                },
                                {
                                    key: "scheduled",
                                    label: "Scheduled jobs",
                                    value: scheduled + running,
                                    Icon: Zap,
                                    tone: "blue",
                                    ratio: (scheduled + running) / totalQueueLoad,
                                    meta: `${formatNumber(running)} ${t("Running").toLowerCase()}`,
                                },
                                {
                                    key: "queued",
                                    label: "Queued jobs",
                                    value: queued,
                                    Icon: Activity,
                                    tone: "violet",
                                    ratio: queued / totalQueueLoad || 0.08,
                                    meta: `${formatNumber(expired)} ${t("Expired leases").toLowerCase()}`,
                                },
                                {
                                    key: "failed",
                                    label: "Failed jobs",
                                    value: failed,
                                    Icon: AlertTriangle,
                                    tone: failed > 0 || deadLettered > 0 ? "danger" : "teal",
                                    ratio: failed / totalQueueLoad || 0.08,
                                    meta: `${formatNumber(deadLettered)} ${t("Failed jobs awaiting action").toLowerCase()}`,
                                },
                            ]}
                        />

                        <section className={styles.panel}>
                            <div className={styles.panelHeader}>
                                <div>
                                    <h2>{t("Service checks")}</h2>
                                    <p>{t("Core database, background scheduler, and runtime readiness")}</p>
                                </div>
                                {observed && (
                                    <time dateTime={observed}>
                                        {t("Updated {date}", { date: formatDateTime(observed) })}
                                    </time>
                                )}
                            </div>
                            <div className={styles.healthGrid}>
                                <div className={styles.healthCard}>
                                    <span>{t("Status")}</span>
                                    <span className={styles.badge} data-tone={record.status === "UP" ? "teal" : "danger"}>
                                        <i aria-hidden="true" />
                                        {t(displayStatus(record.status))}
                                    </span>
                                </div>
                                <div className={styles.healthCard}>
                                    <span>{t("Database available")}</span>
                                    <span className={styles.badge} data-tone={record.databaseUp ? "teal" : "danger"}>
                                        <i aria-hidden="true" />
                                        {t(record.databaseUp ? "Yes" : "No")}
                                    </span>
                                </div>
                                <div className={styles.healthCard}>
                                    <span>{t("Scheduler started")}</span>
                                    <span className={styles.badge} data-tone={record.schedulerStarted ? "teal" : "amber"}>
                                        <i aria-hidden="true" />
                                        {t(record.schedulerStarted ? "Yes" : "No")}
                                    </span>
                                </div>
                                <div className={styles.healthCard}>
                                    <span>{t("Scheduler in standby")}</span>
                                    <span className={styles.badge} data-tone={record.schedulerInStandby ? "amber" : "blue"}>
                                        <i aria-hidden="true" />
                                        {t(record.schedulerInStandby ? "Yes" : "No")}
                                    </span>
                                </div>
                            </div>
                        </section>

                        <div className={styles.chartsEqual}>
                            <HorizontalBarBreakdown
                                title="Job queue pipeline"
                                subtitle="Live distribution of scheduled, running, and failed background tasks"
                                counts={queueCounts}
                                labelFormatter={(key, translate) => translate(key)}
                            />
                            <DonutBreakdownChart
                                title="Queue workload composition"
                                subtitle="Proportion of active, queued, and failed jobs"
                                counts={queueHealthComposition}
                                centerLabel="Background jobs"
                            />
                        </div>
                    </>
                )}
            </ResourceState>
            <AdministrationOperations webhooks={false} onChange={data.reload} />
        </div>
    );
}

function WebhooksSummaryView() {
    const { t, formatNumber, formatPercent, formatDateTime } = useLocale();
    const data = useResource(admin + "/webhooks/stats");
    const record = data.data;
    const total = Number(record?.totalEvents) || 0;
    const failed = Number(record?.failedEvents) || 0;
    const succeeded = Math.max(0, total - failed);
    const successRatio = total > 0 ? succeeded / total : 1;
    const activeRepos = Number(record?.activeRepositories) || 0;
    const staleRepos = Number(record?.staleRepositories) || 0;
    const totalRepos = Math.max(1, activeRepos + staleRepos);

    const statusCounts = record?.countsByStatus && Object.keys(record.countsByStatus).length > 0
        ? record.countsByStatus
        : (total > 0 ? { PROCESSED: succeeded, FAILED: failed } : {});

    return (
        <div className={styles.stack}>
            <ResourceState resource={data}>
                {record && (
                    <>
                        <MetricScorecardStrip
                            ariaLabel="Webhook summary metrics"
                            cards={[
                                {
                                    key: "events",
                                    label: "Events",
                                    value: total,
                                    Icon: GitFork,
                                    tone: "blue",
                                    ratio: 1,
                                    meta: `${formatNumber(succeeded)} ${t("Processed").toLowerCase()}`,
                                },
                                {
                                    key: "rate",
                                    label: "Success rate",
                                    formatted: formatPercent(successRatio),
                                    Icon: CheckCircle2,
                                    tone: failed > 0 ? "amber" : "teal",
                                    ratio: successRatio,
                                    meta: `${formatNumber(succeeded)} / ${formatNumber(total)}`,
                                },
                                {
                                    key: "failed",
                                    label: "Failed",
                                    value: failed,
                                    Icon: AlertTriangle,
                                    tone: failed > 0 ? "danger" : "teal",
                                    ratio: total > 0 ? failed / total : 0.06,
                                    meta: record.oldestFailedAt ? formatDateTime(record.oldestFailedAt) : t("All signals clear"),
                                },
                                {
                                    key: "repos",
                                    label: "Active repositories",
                                    value: activeRepos,
                                    Icon: Database,
                                    tone: "violet",
                                    ratio: activeRepos / totalRepos,
                                    meta: `${formatNumber(staleRepos)} ${t("Stale repositories").toLowerCase()}`,
                                },
                            ]}
                        />

                        <div className={styles.chartsEqual}>
                            <RadialGaugeCard
                                title="GitHub webhook delivery"
                                subtitle="Overall event processing reliability"
                                ratio={successRatio}
                                secondaryText="Success rate"
                                tone={failed > 0 ? "#fbbf24" : "#34d399"}
                                segments={[
                                    { label: "Events", value: total, color: "#38bdf8" },
                                    { label: "Processed", value: succeeded, color: "#34d399" },
                                    { label: "Failed", value: failed, color: "#fb7185" },
                                ]}
                            />
                            <SegmentedComparisonCard
                                title="Connected GitHub repositories"
                                subtitle={record.oldestFailedAt
                                    ? `${t("Oldest failed event")}: ${formatDateTime(record.oldestFailedAt)}`
                                    : "Repository synchronization health"}
                                items={[
                                    { label: "Active repositories", value: activeRepos, color: "#34d399" },
                                    { label: "Stale repositories", value: staleRepos, color: "#fbbf24" },
                                ]}
                            />
                        </div>
                        {Object.keys(statusCounts).length > 0 && (
                            <HorizontalBarBreakdown
                                title="Deliveries by status"
                                subtitle="Webhook event counts grouped by processing outcome"
                                counts={statusCounts}
                            />
                        )}
                    </>
                )}
            </ResourceState>
            <AdministrationOperations webhooks onChange={data.reload} />
        </div>
    );
}

function AiUsageSummaryView() {
    const { t, formatNumber, formatPercent } = useLocale();
    const data = useResource(admin + "/ai/usage");
    const record = data.data;
    const totalJobs = Number(record?.totalJobs) || 0;
    const tokensIn = Number(record?.totalTokensIn) || 0;
    const tokensOut = Number(record?.totalTokensOut) || 0;
    const totalTokens = tokensIn + tokensOut;
    const avgTokens = totalJobs > 0 ? Math.round(totalTokens / totalJobs) : 0;
    const configured = Number(record?.configuredConnectionsCount ?? record?.enabledConnectionsCount) || 0;
    const enabled = Number(record?.enabledConnectionsCount) || 0;
    const connectionRatio = configured > 0 ? enabled / configured : (enabled > 0 ? 1 : 0);

    return (
        <div className={styles.stack}>
            <AdministrationSystemAi />
            <AdministrationAiProviders />
            <ResourceState resource={data}>
                {record && (
                    <>
                        <MetricScorecardStrip
                            ariaLabel="AI usage summary metrics"
                            cards={[
                                {
                                    key: "jobs",
                                    label: "Jobs",
                                    value: totalJobs,
                                    Icon: Sparkles,
                                    tone: "violet",
                                    ratio: Math.min(1, totalJobs / 10 || 0.25),
                                    meta: t("Model usage"),
                                },
                                {
                                    key: "tokens",
                                    label: "Total tokens",
                                    value: totalTokens,
                                    Icon: Cpu,
                                    tone: "blue",
                                    ratio: totalTokens > 0 ? tokensOut / totalTokens : 0.5,
                                    meta: `${formatNumber(tokensIn)} in · ${formatNumber(tokensOut)} out`,
                                },
                                {
                                    key: "avg",
                                    label: "Average tokens per job",
                                    value: avgTokens,
                                    Icon: TrendingUp,
                                    tone: "teal",
                                    ratio: Math.min(1, avgTokens / 1500 || 0.35),
                                    meta: `${formatPercent(totalTokens > 0 ? tokensIn / totalTokens : 0)} prompt`,
                                },
                                {
                                    key: "connections",
                                    label: "Enabled connections",
                                    value: enabled,
                                    Icon: Zap,
                                    tone: "amber",
                                    ratio: connectionRatio || 0.1,
                                    meta: record.configuredConnectionsCount != null
                                        ? `${formatNumber(enabled)} / ${formatNumber(configured)} ${t("Configured connections").toLowerCase()}`
                                        : t("Connections ready"),
                                },
                            ]}
                        />

                        <div className={styles.chartsEqual}>
                            <SegmentedComparisonCard
                                title="Model usage"
                                subtitle="Prompt input tokens compared with generated completion tokens"
                                unitLabel="tokens"
                                items={[
                                    { label: "Input tokens", value: tokensIn, color: "#38bdf8" },
                                    { label: "Output tokens", value: tokensOut, color: "#818cf8" },
                                ]}
                            />
                            <RadialGaugeCard
                                title="AI provider readiness"
                                subtitle="Active model connections and total AI executions"
                                ratio={connectionRatio}
                                secondaryText="Connections ready"
                                tone="#34d399"
                                segments={[
                                    { label: "Jobs", value: totalJobs, color: "#38bdf8" },
                                    { label: "Enabled connections", value: enabled, color: "#34d399" },
                                    ...(record.configuredConnectionsCount != null
                                        ? [{ label: "Configured connections", value: configured, color: "#818cf8" }]
                                        : []),
                                ]}
                            />
                        </div>

                        <div className={styles.chartsEqual}>
                            <DonutBreakdownChart
                                title="Validation outcomes"
                                subtitle="Schema and safety gate results across AI responses"
                                counts={record.countsByValidationStatus || {}}
                                centerLabel="Jobs"
                                emptyText="No validation results yet."
                            />
                            {record.countsByJobType && Object.keys(record.countsByJobType).length > 0 ? (
                                <HorizontalBarBreakdown
                                    title="AI jobs by type"
                                    subtitle="Workload share by AI capability"
                                    counts={record.countsByJobType}
                                />
                            ) : (
                                <HorizontalBarBreakdown
                                    title="AI jobs by status"
                                    subtitle="Execution completion breakdown"
                                    counts={record.countsByStatus || {}}
                                />
                            )}
                        </div>

                        {(Object.keys(record.countsByStatus || {}).length > 0 || Object.keys(record.workspacesByPrivacyPolicy || {}).length > 0) && (
                            <div className={styles.chartsEqual}>
                                {Object.keys(record.countsByStatus || {}).length > 0 && (
                                    <HorizontalBarBreakdown
                                        title="AI jobs by status"
                                        subtitle="Execution completion breakdown"
                                        counts={record.countsByStatus}
                                    />
                                )}
                                {Object.keys(record.workspacesByPrivacyPolicy || {}).length > 0 && (
                                    <DonutBreakdownChart
                                        title="Workspace AI privacy policies"
                                        subtitle="Tenant AI data governance levels"
                                        counts={record.workspacesByPrivacyPolicy}
                                        centerLabel="Workspaces"
                                    />
                                )}
                            </div>
                        )}

                        {Object.keys(record.countsByErrorCode || {}).length > 0 && (
                            <HorizontalBarBreakdown
                                title="AI error breakdown"
                                subtitle="Failure codes observed across model invocations"
                                counts={record.countsByErrorCode}
                            />
                        )}
                    </>
                )}
            </ResourceState>
            <AdministrationAiUsageLogs />
        </div>
    );
}

const tones = {
    ACTIVE: "teal",
    LOCKED: "danger",
    PENDING: "amber",
    FAILED: "danger",
    SUCCEEDED: "teal",
    RUNNING: "blue",
    QUEUED: "amber",
};

function Status({ value }) {
    const { t } = useLocale();
    return (
        <span className={styles.badge} data-tone={tones[value]}>
            <i aria-hidden="true" />
            {t(displayStatus(value))}
        </span>
    );
}

function UserInspectionDialog({ inspectUserId, onClose }) {
    const { t, formatDateTime } = useLocale();
    const detail = useResource(inspectUserId ? `${admin}/users/${encodeURIComponent(inspectUserId)}` : null, { interval: 0 });
    const sessions = useResource(inspectUserId ? `${admin}/users/${encodeURIComponent(inspectUserId)}/sessions` : null, { interval: 0 });
    const dialogRef = useRef(null);

    useEffect(() => {
        if (inspectUserId) dialogRef.current?.showModal();
        else if (dialogRef.current?.open) dialogRef.current.close();
    }, [inspectUserId]);

    const profile = detail.data;
    const footprintCounts = profile ? {
        "Active sessions": profile.activeSessionCount ?? 0,
        "Active workspaces": profile.activeWorkspaceCount ?? 0,
        "Owned workspaces": profile.ownedWorkspaceCount ?? 0,
        "Active projects": profile.activeProjectCount ?? 0,
    } : {};

    return (
        <dialog ref={dialogRef} className={styles.dialogWide} aria-labelledby="inspect-user-title" onClose={onClose}>
            <div className={styles.stack}>
                <div className={styles.panelHeader}>
                    <div>
                        <h2 id="inspect-user-title">{t("Account inspection")}</h2>
                        {profile && (
                            <p>
                                <strong>{profile.displayName || profile.email}</strong> ({profile.email})
                            </p>
                        )}
                    </div>
                    <button type="button" className={styles.button} onClick={onClose}>{t("Close")}</button>
                </div>
                <ResourceState resource={detail}>
                    {profile && (
                        <>
                            <HorizontalBarBreakdown
                                title="Account resource footprint"
                                counts={footprintCounts}
                                labelFormatter={(key, translate) => translate(key)}
                            />
                            <small style={{ color: "var(--text-muted)" }}>
                                {t("Email verified")}:{" "}
                                {profile.emailVerifiedAt ? formatDateTime(profile.emailVerifiedAt) : t("Not verified")}
                            </small>
                        </>
                    )}
                </ResourceState>
                <ResourceState resource={sessions} empty={sessions.data?.length === 0} emptyTitle="No active sessions">
                    {sessions.data?.length > 0 && (
                        <ul className={styles.jobs} role="list" aria-label={t("Active sessions")}>
                            {sessions.data.map((item) => (
                                <li key={item.sessionId}>
                                    <div className={styles.jobDetails}>
                                        <strong>{item.ipAddress || t("Unknown IP")}</strong>
                                        <span>{item.userAgent || t("Unknown device")}</span>
                                        <time dateTime={item.expiresAt}>
                                            {t("Expires {date}", { date: formatDateTime(item.expiresAt) })}
                                        </time>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </ResourceState>
            </div>
        </dialog>
    );
}

function UsersOverviewCharts({ records }) {
    const { t, formatNumber, formatPercent } = useLocale();
    const overview = useResource("/api/v1/admin/overview", { interval: 0 });
    const record = overview.data;
    if (!record) return null;

    const total = Number(record.totalUsers) || 0;
    const active = Number(record.usersByStatus?.ACTIVE) || 0;
    const locked = Number(record.usersByStatus?.LOCKED) || 0;
    const pending = Number(record.usersByStatus?.PENDING) || 0;

    const roleCounts = {};
    for (const row of records || []) {
        const r = row.systemRole || "USER";
        roleCounts[r] = (roleCounts[r] || 0) + 1;
    }

    return (
        <>
            <MetricScorecardStrip
                ariaLabel="Account summary metrics"
                cards={[
                    {
                        key: "total",
                        label: "Accounts",
                        value: total,
                        Icon: UsersRound,
                        tone: "blue",
                        ratio: 1,
                        meta: `${formatNumber(pending)} ${t("Pending").toLowerCase()}`,
                    },
                    {
                        key: "active",
                        label: "Active",
                        value: active,
                        Icon: CheckCircle2,
                        tone: "teal",
                        ratio: total ? active / total : 0,
                        meta: formatPercent(total ? active / total : 0),
                    },
                    {
                        key: "locked",
                        label: "Locked",
                        value: locked,
                        Icon: Lock,
                        tone: locked > 0 ? "danger" : "teal",
                        ratio: total ? locked / total : 0.06,
                        meta: formatPercent(total ? locked / total : 0),
                    },
                    {
                        key: "sessions",
                        label: "Active sessions",
                        value: record.activeAuthSessions ?? 0,
                        Icon: Activity,
                        tone: "amber",
                        ratio: Math.min(1, (record.activeAuthSessions ?? 0) / Math.max(1, total)),
                        meta: `${formatNumber(record.activeWorkspaces ?? 0)} ${t("Active workspaces").toLowerCase()}`,
                    },
                ]}
            />
            <div className={Object.keys(roleCounts).length > 0 ? styles.chartsTriple : styles.chartsEqual}>
                <DonutBreakdownChart
                    title="Accounts by status"
                    subtitle="Platform-wide account states"
                    counts={record.usersByStatus || { ACTIVE: 0, PENDING: 0, LOCKED: 0 }}
                    centerLabel="Accounts"
                />
                {Object.keys(roleCounts).length > 0 && (
                    <DonutBreakdownChart
                        title="Accounts by system role"
                        subtitle="Loaded accounts split between administrators and standard users"
                        counts={roleCounts}
                        centerLabel="Accounts"
                    />
                )}
                <SegmentedComparisonCard
                    title="Session & tenant activity"
                    subtitle="Authenticated sessions versus active workspaces and projects"
                    items={[
                        { label: "Accounts", value: total, color: "#38bdf8" },
                        { label: "Active sessions", value: record.activeAuthSessions ?? 0, color: "#34d399" },
                        { label: "Active workspaces", value: record.activeWorkspaces ?? 0, color: "#818cf8" },
                        { label: "Projects", value: record.totalProjects ?? 0, color: "#fbbf24" },
                    ]}
                />
            </div>
        </>
    );
}

function AuditOverviewCharts({ records }) {
    const { t, formatNumber, formatDateRange } = useLocale();
    const load = useCallback((signal) => {
        const to = Date.now();
        const utcMidnight = Math.floor(to / dayMs) * dayMs;
        const range = new URLSearchParams({
            from: new Date(utcMidnight - 6 * dayMs).toISOString(),
            to: new Date(to).toISOString(),
        });
        return apiFetch("/api/v1/admin/audit-logs/summary?" + range, { signal, cache: "no-store" });
    }, []);
    const audit = useRefreshableResource(load);
    const summary = audit.data;
    if (!summary) return null;

    const totalEvents = Number(summary.totalEvents) || 0;
    const dailyList = summary.daily || [];
    const avgDaily = dailyList.length ? Math.round(totalEvents / dailyList.length) : 0;
    const peakDay = dailyList.reduce((best, item) => (!best || item.count > best.count ? item : best), null);

    const actionCounts = {};
    for (const item of summary.actions?.slice(0, 6) || []) {
        actionCounts[item.action] = item.count;
    }

    const entityCounts = {};
    for (const row of records || []) {
        if (row.entityType) {
            entityCounts[row.entityType] = (entityCounts[row.entityType] || 0) + 1;
        }
    }

    return (
        <>
            <MetricScorecardStrip
                ariaLabel="Audit summary metrics"
                cards={[
                    {
                        key: "total",
                        label: "Audit events",
                        value: totalEvents,
                        Icon: ClipboardList,
                        tone: "blue",
                        ratio: 1,
                        meta: t("Last 7 days"),
                    },
                    {
                        key: "avg",
                        label: "Daily average",
                        value: avgDaily,
                        Icon: Activity,
                        tone: "teal",
                        ratio: peakDay?.count ? avgDaily / peakDay.count : 0.5,
                        meta: t("Daily event counts in UTC"),
                    },
                    {
                        key: "peak",
                        label: "Peak daily volume",
                        value: peakDay?.count ?? 0,
                        Icon: TrendingUp,
                        tone: "violet",
                        ratio: 1,
                        meta: peakDay?.date || "—",
                    },
                    {
                        key: "types",
                        label: "Distinct actions",
                        value: summary.actions?.length ?? 0,
                        Icon: ShieldCheck,
                        tone: "amber",
                        ratio: Math.min(1, (summary.actions?.length ?? 0) / 12 || 0.25),
                        meta: t("Top recorded actions"),
                    },
                ]}
            />
            <div className={styles.charts}>
                <section className={styles.panel}>
                    <div className={styles.panelHeader}>
                        <div>
                            <h2>{t("7-day audit velocity")}</h2>
                            <p>{formatDateRange(summary.from, summary.to)}</p>
                        </div>
                        <strong className={styles.panelTotalBadge}>{formatNumber(totalEvents)}</strong>
                    </div>
                    {dailyList.length ? <DailyAuditChart days={dailyList} /> : null}
                </section>
                <HorizontalBarBreakdown
                    title="Top recorded actions"
                    subtitle="Most frequent security and administrative events"
                    counts={actionCounts}
                />
            </div>
            {Object.keys(entityCounts).length > 0 && (
                <DonutBreakdownChart
                    title="Events by entity type"
                    subtitle="Distribution of inspected audit records across domain entities"
                    counts={entityCounts}
                    centerLabel="Audit events"
                />
            )}
        </>
    );
}

function RecordList({ audit, userId }) {
    const { t, formatDateTime, formatNumber } = useLocale();
    const [page, setPage] = useState(0);
    const [filter, setFilter] = useState("");
    const [status, setStatus] = useState("");
    const [roleFilter, setRoleFilter] = useState("");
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
    if (!audit && roleFilter) query.set("role", roleFilter);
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
                await apiFetch(path + "/status", {
                    method: "PATCH",
                    body: {
                        status: action.operation === "Lock account" ? "LOCKED" : "ACTIVE",
                        expectedVersion: action.user.version,
                    },
                });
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

    return (
        <div className={styles.stack}>
            {audit ? <AuditOverviewCharts records={records} /> : <UsersOverviewCharts records={records} />}
            <section className={styles.panel} aria-label={t(audit ? "Audit events" : "User accounts")}>
                <form
                    className={styles.filters}
                    onSubmit={(event) => {
                        event.preventDefault();
                        const fields = new FormData(event.currentTarget);
                        setFilter(fields.get("search").trim());
                        setStatus(fields.get("status") || "");
                        setRoleFilter(fields.get("role") || "");
                        setPage(0);
                    }}
                >
                    <label>
                        {t(audit ? "Action" : "Name or email")}
                        <span className={styles.search}>
                            <Search size={16} aria-hidden="true" />
                            <input name="search" maxLength={128} type="search" />
                        </span>
                    </label>
                    {!audit && (
                        <>
                            <label>
                                {t("Status")}
                                <select className={styles.select} name="status">
                                    <option value="">{t("All statuses")}</option>
                                    <option value="ACTIVE">{t("Active")}</option>
                                    <option value="LOCKED">{t("Locked")}</option>
                                    <option value="PENDING">{t("Pending")}</option>
                                </select>
                            </label>
                            <label>
                                {t("Role")}
                                <select className={styles.select} name="role">
                                    <option value="">{t("All roles")}</option>
                                    <option value="USER">{t("User")}</option>
                                    <option value="ADMIN">{t("Admin")}</option>
                                </select>
                            </label>
                        </>
                    )}
                    <button type="submit" className={styles.primaryButton}>{t("Filter")}</button>
                    {audit && (
                        <div className={styles.row}>
                            <button type="button" className={styles.button} disabled={exporting} onClick={() => exportLogs("csv")}>
                                <Download size={14} aria-hidden="true" />
                                {t("Export CSV")}
                            </button>
                            <button type="button" className={styles.button} disabled={exporting} onClick={() => exportLogs("json")}>
                                <Download size={14} aria-hidden="true" />
                                {t("Export JSON")}
                            </button>
                        </div>
                    )}
                </form>

                <ResourceState
                    resource={record}
                    empty={records.length === 0}
                    emptyTitle={audit ? "No audit events found" : "No accounts found"}
                >
                    <div className={styles.tableFrame} tabIndex={0} role="region" aria-label={t(audit ? "Audit log" : "Accounts")}>
                        <table className={styles.table} aria-label={t(audit ? "Audit log" : "Accounts")}>
                            <thead>
                                <tr>
                                    {(audit ? ["Action", "Entity", "Date"] : ["Account", "State", "Role", "Actions"]).map((name) => (
                                        <th key={name} scope="col">{t(name)}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {records.map((row) => (audit ? (
                                    <tr key={row.id}>
                                        <td>
                                            <strong>{t(displayStatus(row.action))}</strong>
                                            {row.traceId && <><br /><small>{row.traceId}</small></>}
                                        </td>
                                        <td>
                                            {t(displayStatus(row.entityType))}
                                            {row.entityId && <><br /><small>{row.entityId.slice(0, 8)}</small></>}
                                        </td>
                                        <td><time dateTime={row.occurredAt}>{formatDateTime(row.occurredAt)}</time></td>
                                    </tr>
                                ) : (
                                    <tr key={row.id}>
                                        <td>
                                            <strong>{row.displayName || row.email}</strong>
                                            <br />
                                            <small>{row.email}</small>
                                        </td>
                                        <td><Status value={row.status} /></td>
                                        <td>
                                            <span className={styles.badge} data-tone={row.systemRole === "ADMIN" ? "blue" : "teal"}>
                                                <i aria-hidden="true" />
                                                {t(displayStatus(row.systemRole))}
                                            </span>
                                        </td>
                                        <td>
                                            <div className={styles.row}>
                                                <button type="button" className={styles.button} onClick={() => setInspectUserId(row.id)}>
                                                    <Eye size={14} aria-hidden="true" />
                                                    {t("Inspect")}
                                                </button>
                                                {row.id !== userId && (
                                                    <>
                                                        {["ACTIVE", "LOCKED"].includes(row.status) && (
                                                            <button
                                                                type="button"
                                                                className={styles.button}
                                                                onClick={() => prepare(row, row.status === "LOCKED" ? "Unlock account" : "Lock account")}
                                                            >
                                                                {t(row.status === "LOCKED" ? "Unlock" : "Lock")}
                                                            </button>
                                                        )}
                                                        {row.status === "ACTIVE" && (
                                                            <button
                                                                type="button"
                                                                className={styles.button}
                                                                onClick={() => prepare(row, "Revoke sessions")}
                                                            >
                                                                {t("Revoke sessions")}
                                                            </button>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                )))}
                            </tbody>
                        </table>
                    </div>
                </ResourceState>

                {record.data?.totalPages > 1 && (
                    <nav className={styles.pagination} aria-label={t("Result pages")}>
                        <button type="button" className={styles.button} disabled={page === 0} onClick={() => setPage(page - 1)}>
                            {t("Previous")}
                        </button>
                        <span>
                            {t("Page {page} of {total}", {
                                page: formatNumber(page + 1),
                                total: formatNumber(record.data.totalPages),
                            })}
                        </span>
                        <button type="button" className={styles.button} disabled={page + 1 >= record.data.totalPages} onClick={() => setPage(page + 1)}>
                            {t("Next")}
                        </button>
                    </nav>
                )}

                {!audit && <UserInspectionDialog inspectUserId={inspectUserId} onClose={() => setInspectUserId(null)} />}
                <p role="status" className={styles.status}>{t(message)}</p>

                <dialog
                    ref={dialog}
                    className={styles.dialog}
                    aria-labelledby="account-operation"
                    onCancel={(event) => {
                        if (saving) event.preventDefault();
                    }}
                >
                    <form onSubmit={submit} className={styles.stack}>
                        <div>
                            <h2 id="account-operation">{t(action?.operation)}</h2>
                            <p>{action?.user.displayName || action?.user.email}</p>
                        </div>
                        {error && <p role="alert" className={styles.error}>{error}</p>}
                        <div className={styles.row}>
                            <button type="button" className={styles.button} disabled={saving} onClick={() => dialog.current.close()}>
                                {t("Cancel")}
                            </button>
                            <button type="submit" className={styles.primaryButton} disabled={saving}>
                                {t(saving ? "Saving…" : "Confirm")}
                            </button>
                        </div>
                    </form>
                </dialog>
            </section>
        </div>
    );
}

export default function Administration() {
    const { locale, setLocale, t } = useLocale();
    const { session, logout } = useAuth();
    const router = useRouter();
    const [view, setView] = useState("Overview");
    const title = useRef(null);
    const focusTitle = useRef(false);
    const user = session.user;
    const isAdmin = Boolean(session.isReal && user.systemRole === "ADMIN");
    const health = useResource(isAdmin ? "/api/v1/admin/operations/health" : null, { interval: 0 });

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

    if (!isAdmin) {
        return (
            <main className={styles.denied} id="main-content" tabIndex={-1}>
                <ShieldCheck size={30} aria-hidden="true" />
                <h1>{t("Access denied")}</h1>
                <p>{t("Administration requires a system administrator account.")}</p>
                <Link href="/workspace-home" className={styles.button}>{t("Workspaces")}</Link>
            </main>
        );
    }

    const degraded = health.data && (health.data.status !== "UP" || !health.data.databaseUp);

    return (
        <div className={styles.shell}>
            <header className={styles.header}>
                <button
                    type="button"
                    className={styles.brandButton}
                    onClick={() => navigate("Overview")}
                    aria-label={t("System Control Plane")}
                >
                    <BrandMark size={30} />
                    <span>DevSphere</span>
                </button>
                <span className={styles.controlPlaneBadge}>
                    <ShieldCheck size={13} aria-hidden="true" />
                    {t("Control plane")}
                </span>
                <div className={styles.headerContext}>
                    <span>{t("Administration")}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                    <span>{t(view)}</span>
                </div>
                <div className={styles.headerActions}>
                    {health.data && (
                        <span className={styles.healthBeacon} data-degraded={degraded ? "true" : undefined}>
                            <i aria-hidden="true" />
                            {t(degraded ? "Attention required" : "All systems operational")}
                        </span>
                    )}
                    <div className={styles.localeToggle} role="group" aria-label={t("Display language")}>
                        <button
                            type="button"
                            aria-pressed={locale === "en"}
                            onClick={() => setLocale("en")}
                        >
                            EN
                        </button>
                        <button
                            type="button"
                            aria-pressed={locale === "vi"}
                            onClick={() => setLocale("vi")}
                        >
                            VI
                        </button>
                    </div>
                    <ThemeControl inline />
                    <Link href="/account/profile" className={styles.identity} title={t("Account settings")}>
                        <span className={styles.avatar} aria-hidden="true">
                            {Array.from(user.displayName || "A")[0].toLocaleUpperCase()}
                        </span>
                        <span className={styles.identityName}>
                            {user.displayName}
                            <small>{t("System administrator")}</small>
                        </span>
                        <span className={styles.srOnly}>{t("Account settings")}</span>
                    </Link>
                    <button
                        type="button"
                        className={styles.iconButton}
                        onClick={signOut}
                        aria-label={t("Sign out")}
                        title={t("Sign out")}
                    >
                        <LogOut size={18} aria-hidden="true" />
                    </button>
                </div>
            </header>

            <aside className={styles.sidebar}>
                <nav aria-label={t("Administration views")}>
                    {groups.map(([group, items]) => (
                        <div className={styles.navGroup} key={group}>
                            <p>{t(group)}</p>
                            {items.map(([name, Icon]) => (
                                <button
                                    key={name}
                                    type="button"
                                    aria-current={view === name ? "page" : undefined}
                                    onClick={() => navigate(name)}
                                >
                                    <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                                    {t(name)}
                                </button>
                            ))}
                        </div>
                    ))}
                </nav>
                <div className={styles.sidebarFooter}>
                    <div className={styles.sidebarFooterRow}>
                        <ShieldCheck size={15} aria-hidden="true" />
                        <span>{t("System Control Plane")}</span>
                    </div>
                    <small>{t("Dedicated platform administration without user workspaces.")}</small>
                </div>
            </aside>

            <main className={styles.main} id="main-content" tabIndex={-1}>
                <div className={styles.heading}>
                    <div className={styles.headingMain}>
                        <div className={styles.breadcrumb}>
                            <span>{t("System Control Plane")}</span>
                            <ChevronRight size={14} aria-hidden="true" />
                            <span>{t(view)}</span>
                        </div>
                        <h1 ref={title} tabIndex={-1}>{t(view === "Overview" ? "Administration" : view)}</h1>
                        <p>{t(descriptions[view])}</p>
                    </div>
                </div>

                {view === "Overview" ? <AdministrationOverview onNavigate={navigate} />
                    : view === "Resources" ? <div className={styles.stack}><FileRetention /><AdministrationResources /></div>
                    : view === "Users" || view === "Audit" ? <RecordList key={view} audit={view === "Audit"} userId={user.id} />
                    : view === "Operations" ? <OperationsSummaryView />
                    : view === "Webhooks" ? <WebhooksSummaryView />
                    : <AiUsageSummaryView />}
            </main>
        </div>
    );
}
