"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
    ArrowUpRight,
    CalendarDays,
    ChevronDown,
    ChevronRight,
    Eye,
    FilePlus,
    GitCompareArrows,
    RefreshCw,
    Save,
    X,
} from "lucide-react";
import { apiFetch } from "../../../lib/api-client.js";
import { useLocale } from "../../appearance/LocaleProvider";
import ProjectAIAction from "../ai/ProjectAIAction";
import { useActiveAiName } from "../../ai/active-ai";
import ProjectToast from "../ProjectToast";
import { enumLabel, projectToolsAccess, projectToolsPath, reportTitle, toolsPost } from "../tools/tools-api.js";
import { ToolsActionError, ToolsDenied, useToolsAction } from "../tools/tools-ui";
import { loadLiveReportSources, normalizeReportPresentation } from "./live-reports.js";
import {
    alertDay,
    approvalBreakdown,
    approvedWork,
    completedSprints,
    composerReportTypes,
    createReportsSample,
    dateDay,
    dayLabel,
    forecastShiftLabel,
    reportPeriod,
    reportSchedule,
    reportsSampleDate,
    reportTypes,
    scheduleDates,
} from "./report-data.js";
import ReportCharts from "./ReportCharts";
import ReportDatePicker from "./ReportDatePicker";
import { PublishedForecast, ReportDownloads } from "./ReportPublication";
import ReportScheduleComparison from "./ReportScheduleComparison";
import styles from "./ProjectReports.module.css";

const REPORT_STATUS_LABELS = {
    DRAFT: "Draft",
    APPROVED: "Approved",
    PUBLISHED: "Published",
};

const PREVIEW_FIELDS = [
    ["summary", "Internal summary"],
    ["risks", "Risks"],
    ["followUp", "Follow-up"],
];

function formatDate(value, locale, t) {
    const day = dateDay(value);
    return Number.isFinite(day) ? dayLabel(day, true, locale) : t("Unavailable");
}

function formatTime(value, timezone, locale, t) {
    if (!Number.isFinite(Date.parse(value))) return t("Unavailable");
    const day = alertDay(new Date(value), timezone);
    return dayLabel(day, true, locale);
}

function snapshotTime(value, timezone, locale, t) {
    if (!Number.isFinite(Date.parse(value))) return t("Unavailable");
    try {
        return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: timezone,
        }).format(new Date(value));
    } catch {
        return formatTime(value, timezone, locale, t);
    }
}

function scheduleHighlights(schedule) {
    const versions = [...(schedule?.history ?? [])].sort((left, right) => left.number - right.number);
    const baseline = versions.find(({ number }) => number === schedule?.baselineVersion) ?? versions[0];
    let latest = null;
    for (let idx = versions.length - 1; idx >= 0; idx -= 1) {
        if (Number.isFinite(dateDay(versions[idx].date))) {
            latest = versions[idx];
            break;
        }
    }
    const drift = dateDay(latest?.date) - dateDay(baseline?.date);
    return { versions, baseline, latest, drift: Number.isFinite(drift) ? drift : null };
}

function ApprovedWorkDetails({ approved, timezone }) {
    const { locale, t } = useLocale();
    if (!approved.length) {
        return <p className={styles.emptyState}>{t("No task approvals recorded in this period.")}</p>;
    }

    return (
        <details className={styles.details}>
            <summary className={styles.disclosureToggle}>
                <ChevronRight size={14} aria-hidden="true" /> {t("View approved work")}
            </summary>
            <ul className={`${styles.factList} ${styles.scrollableList}`} aria-label={t("Approved work in period")} tabIndex={0}>
                {approved.map((item) => (
                    <li key={item.id}>
                        <span><small>{item.key}</small>{item.title}</span>
                        <time dateTime={item.at}>{formatTime(item.at, timezone, locale, t)}</time>
                    </li>
                ))}
            </ul>
        </details>
    );
}

function PeriodFacts({ facts, timezone, showApprovedWork = true }) {
    const { locale, t } = useLocale();
    const counts = approvalBreakdown(facts.approved);
    const { versions, baseline, latest, drift } = scheduleHighlights(facts.schedule);

    return (
        <section className={styles.panel} aria-label={t("Period facts")}>
            <div className={styles.sectionHeading}>
                <h2>{t("Period facts")}</h2>
                <span>{facts.period?.type?.toUpperCase() || "WEEKLY"}</span>
            </div>
            <dl className={styles.factRows}>
                <div>
                    <dt>{t("Approved items")}</dt>
                    <dd>{facts.approved.length}{!counts.unclassified && ` (${counts.tasks}T / ${counts.bugs}B)`}</dd>
                </div>
                <div>
                    <dt>{t("Schedule revisions")}</dt>
                    <dd>
                        {versions.length
                            ? `${versions.length} (${versions.length === 1
                                ? `v${versions[0].number}`
                                : `v${versions[0].number} → v${versions[versions.length - 1].number}`})`
                            : t("Unavailable")}
                    </dd>
                </div>
                <div>
                    <dt>{t("Forecast coverage")}</dt>
                    <dd>
                        {versions.length
                            ? versions
                                .slice(-3)
                                .reverse()
                                .map(({ number, date, partial }) =>
                                    `v${number} ${!Number.isFinite(dateDay(date)) ? t("missing") : partial ? t("partial") : t("complete")}`)
                                .join(" · ")
                            : t("Unavailable")}
                    </dd>
                </div>
                <div>
                    <dt>{t("Net Forecast shift")}</dt>
                    <dd className={styles.amber}>
                        {t(forecastShiftLabel(drift))}
                        {drift !== null && baseline && latest && (
                            <small>{formatDate(baseline.date, locale, t)} → {formatDate(latest.date, locale, t)}</small>
                        )}
                    </dd>
                </div>
            </dl>
            {showApprovedWork && <ApprovedWorkDetails approved={facts.approved} timezone={timezone} />}
            <h3>{t("Sprint results")}</h3>
            {facts.sprints.length > 0 ? (
                <ul className={`${styles.factList} ${styles.scrollableList}`} aria-label={t("Sprint results")} tabIndex={0}>
                    {facts.sprints.map((sprint) => (
                        <li key={sprint.id}>
                            <span>{sprint.name}</span>
                            <span className={styles.sprintResult}>
                                {sprint.points ?? t("Unavailable")} {t("points completed")}
                                {sprint.committed !== null && ` / ${sprint.committed} ${t("committed")}`}
                                {sprint.carried !== null && <small>{sprint.carried} {t("unfinished")}</small>}
                            </span>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className={styles.emptyState}>{t("No saved Sprint results for this period.")}</p>
            )}
        </section>
    );
}

function CurrentFacts({ facts, timezone, projectHref, loading, onRefresh, activeSprint, inDisclosure = false }) {
    const { locale, t } = useLocale();
    const { alerts, schedule } = facts;
    const dates = [
        ["Committed deadline", schedule.committedDeadline],
        ["Forecast finish", schedule.forecast],
        [schedule.baselineVersion ? `${t("Baseline")} v${schedule.baselineVersion}` : "Baseline finish", schedule.baseline],
    ];
    const { versions, latest, drift } = scheduleHighlights(schedule);
    const missing = versions.filter(({ date }) => !Number.isFinite(dateDay(date)));
    const riskCount = (kind) => (alerts ? alerts.filter((entry) => entry.kind === kind).length : 0);

    return (
        <section className={inDisclosure ? styles.previewStatus : styles.panel} aria-label={t("Current project status")}>
            <div className={styles.sectionHeading}>
                <div>
                    {!inDisclosure && <h2>{t("Current project status")}</h2>}
                    <p className={styles.muted}>{t("Snapshot")} {snapshotTime(facts.asOf, timezone, locale, t)}</p>
                </div>
                {drift !== null && <span className={styles.amber}>{t(forecastShiftLabel(drift))}</span>}
                {projectHref && onRefresh && (
                    <button className={`devsphere-button ${styles.button}`} type="button" disabled={loading} onClick={onRefresh}>
                        <RefreshCw size={14} aria-hidden="true" /> {t("Refresh")}
                    </button>
                )}
            </div>
            {loading && <p className={styles.muted} role="status">{t("Loading schedule and alerts…")}</p>}
            <dl className={styles.factRows}>
                {projectHref && (
                    <div>
                        <dt>{t("Active sprint")}</dt>
                        <dd>{activeSprint ?? t("No active sprint")}</dd>
                    </div>
                )}
                <div>
                    <dt>{t("Latest saved Forecast")}</dt>
                    <dd className={styles.amber}>
                        {latest
                            ? `${formatDate(latest.date, locale, t)} (v${latest.number})${latest.partial ? ` · ${t("Partial")}` : ""}`
                            : "—"}
                    </dd>
                </div>
                <div>
                    <dt>{t("Overdue / Blocked")}</dt>
                    <dd>
                        {alerts
                            ? `${riskCount("overdue")} ${t("overdue")} · ${riskCount("blocked")} ${t("blocked")}`
                            : "—"}
                    </dd>
                </div>
                <div>
                    <dt>{t("Missing Forecast data")}</dt>
                    <dd>
                        {!versions.length
                            ? "—"
                            : missing.length
                                ? missing.map(({ number }) => `v${number}`).join(", ")
                                : t("None")}
                    </dd>
                </div>
                {dates.map(([label, value]) => (
                    <div key={label}>
                        <dt>{t(label)}</dt>
                        <dd>
                            {formatDate(value, locale, t)}
                            {label === "Forecast finish" && schedule.partial && <small>{t("Partial forecast")}</small>}
                        </dd>
                    </div>
                ))}
            </dl>
            {alerts?.length > 0 ? (
                <details className={styles.details}>
                    <summary className={styles.disclosureToggle}>
                        <ChevronRight size={14} aria-hidden="true" /> {t("View affected work")}
                    </summary>
                    <ul className={`${styles.factList} ${styles.scrollableList}`} aria-label={t("Affected work")} tabIndex={0}>
                        {alerts.map((item) => (
                            <li key={item.id}>
                                <span>{item.key && <small>{item.key}</small>}{item.title}</span>
                                <span>{t(item.kind === "blocked" ? "Blocked" : "Overdue")}</span>
                            </li>
                        ))}
                    </ul>
                </details>
            ) : !loading && alerts && (
                <p className={styles.emptyState}>{t("No overdue or blocked work items.")}</p>
            )}
            {projectHref && (
                <div className={styles.sourceLinks}>
                    <Link href={`${projectHref}?section=control-tower`}>
                        {t("Control Tower")} <ArrowUpRight size={13} aria-hidden="true" />
                    </Link>
                    <Link href={`${projectHref}?section=gantt`}>
                        {t("Gantt")} <ArrowUpRight size={13} aria-hidden="true" />
                    </Link>
                </div>
            )}
        </section>
    );
}

function ForecastHistory({ schedule, timezone, loading }) {
    const { locale, t } = useLocale();
    const forecastDates = (schedule?.history ?? []).map(({ date }) => dateDay(date)).filter(Number.isFinite);
    const origin = forecastDates.length ? Math.min(...forecastDates) : 0;
    const span = forecastDates.length ? Math.max(1, Math.max(...forecastDates) - origin) : 1;
    const baseline = dateDay(schedule?.baseline);

    return (
        <details className={`${styles.panel} ${styles.historyPanel}`}>
            <summary className={styles.disclosureToggle}>
                <ChevronRight size={14} aria-hidden="true" /> {t("Forecast history")}
            </summary>
            <div role="region" aria-label={t("Forecast history")}>
                {schedule?.history?.length > 0 ? (
                    <ul className={styles.history}>
                        {schedule.history.map((version) => {
                            const finish = dateDay(version.date);
                            const difference = finish - baseline;
                            return (
                                <li key={version.number}>
                                    <div>
                                        <strong>v{version.number}</strong>
                                        <small>{formatTime(version.savedAt, timezone, locale, t)}</small>
                                    </div>
                                    {Number.isFinite(finish) && (
                                        <span className={styles.historyTrack} aria-hidden="true">
                                            <span style={{ "--forecast-position": `${((finish - origin) / span) * 100}%` }} />
                                        </span>
                                    )}
                                    <div>
                                        <strong>{formatDate(version.date, locale, t)}</strong>
                                        {Number.isFinite(difference) && (
                                            <small>
                                                {difference === 0
                                                    ? t("Same as Baseline")
                                                    : `${Math.abs(difference)}d ${t(difference > 0 ? "later" : "earlier")}`}
                                            </small>
                                        )}
                                        {version.partial && <small>{t("Partial forecast")}</small>}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <p className={styles.emptyState} role="status">
                        {t(loading ? "Loading schedule versions…" : "No schedule versions available.")}
                    </p>
                )}
            </div>
        </details>
    );
}

function ReportPreviewDialog({
    live,
    scope,
    preview,
    fallbackFacts,
    timezone,
    canManage,
    onClose,
    onReportUpdated,
    onFeedback,
    toast,
}) {
    const { locale, t } = useLocale();
    const dialog = useRef(null);
    const heading = useId();
    const action = useToolsAction();
    const [detailReport, setDetailReport] = useState(preview);
    const [confirmPublish, setConfirmPublish] = useState(false);

    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    useEffect(() => {
        if (!live || !scope || !preview.id) return undefined;
        const controller = new AbortController();
        apiFetch(`${scope}/reports/${encodeURIComponent(preview.id)}`, {
            signal: controller.signal,
            cache: "no-store",
            redirect: "error",
        })
            .then((fresh) => {
                if (!controller.signal.aborted && fresh) {
                    const normalized = normalizeReportPresentation(fresh, fallbackFacts);
                    setDetailReport(normalized);
                    onReportUpdated?.(normalized);
                }
            })
            .catch(() => {});
        return () => controller.abort();
    }, [live, scope, preview.id, fallbackFacts, onReportUpdated]);

    const shown = detailReport || preview;

    function runTransition(operation) {
        if (!shown.id) return;
        if (!live) {
            const nextStatus = operation === "approve" ? "APPROVED" : "PUBLISHED";
            const updated = {
                ...shown,
                status: nextStatus,
                visibleToClient: operation === "publish" ? Boolean(shown.text?.clientSummary) : shown.visibleToClient,
                publishedAt: operation === "publish" ? new Date().toISOString() : shown.publishedAt,
                savedAt: new Date().toISOString(),
            };
            setDetailReport(updated);
            setConfirmPublish(false);
            onReportUpdated?.(updated);
            onFeedback?.({ text: operation === "approve" ? "Report approved." : "Report published." });
            return;
        }

        action.run(
            (signal) => toolsPost(scope, `/reports/${encodeURIComponent(shown.id)}/${operation}`, undefined, signal),
            (updatedRaw) => {
                const normalized = normalizeReportPresentation(updatedRaw, fallbackFacts);
                setDetailReport(normalized);
                setConfirmPublish(false);
                onReportUpdated?.(normalized);
                onFeedback?.({ text: operation === "approve" ? "Report approved." : "Report published." });
            },
        );
    }

    return (
        <dialog
            ref={dialog}
            className={styles.preview}
            aria-labelledby={heading}
            onCancel={(event) => {
                event.preventDefault();
                if (!action.pending) onClose();
            }}
        >
            <header className={styles.sectionHeading}>
                <div>
                    <h2 id={heading}>{shown.id ? reportTitle(shown) : t("Report preview")}</h2>
                    <p className={styles.muted}>
                        {shown.period?.label}
                        {shown.status
                            ? ` · ${t(REPORT_STATUS_LABELS[shown.status] || enumLabel(shown.status))} · ${snapshotTime(shown.savedAt, timezone, locale, t)}`
                            : ` · ${t("Unsaved draft")}`}
                    </p>
                </div>
                <button
                    className={`devsphere-button ${styles.button}`}
                    type="button"
                    aria-label={t("Close preview")}
                    disabled={action.pending}
                    onClick={onClose}
                >
                    <X size={17} aria-hidden="true" />
                </button>
            </header>

            <div className={styles.previewBody} role="region" aria-label={t("Report preview content")} tabIndex={0}>
                <section className={`${styles.panel} ${styles.previewNotes}`} aria-label={t("Report notes")}>
                    {PREVIEW_FIELDS.map(([key, label]) => (
                        <div className={styles.previewNote} key={key}>
                            <h3>{t(label)}</h3>
                            {shown.text?.[key]?.trim() ? (
                                <p>{shown.text[key].trim()}</p>
                            ) : (
                                <p className={styles.emptyState}>{t("No notes yet.")}</p>
                            )}
                        </div>
                    ))}
                    {shown.text?.clientSummary?.trim() && (
                        <section className={styles.previewClient} aria-label={t("Client summary")}>
                            <div className={styles.previewNote}>
                                <h3>{t("Client summary")}</h3>
                                <p>{shown.text.clientSummary.trim()}</p>
                            </div>
                            {shown.clientForecast && <PublishedForecast forecast={shown.clientForecast} />}
                        </section>
                    )}

                    {confirmPublish && canManage && shown.status === "APPROVED" && (
                        <div className={styles.notice}>
                            <p>{t("Publishing makes this report visible to project clients.")}</p>
                            <div className={styles.actions} style={{ marginTop: "8px" }}>
                                <button
                                    type="button"
                                    className={`devsphere-button ${styles.button} ${styles.primary}`}
                                    disabled={action.pending}
                                    onClick={() => runTransition("publish")}
                                >
                                    {t(action.pending ? "Publishing…" : "Confirm publication")}
                                </button>
                                <button
                                    type="button"
                                    className={`devsphere-button ${styles.button}`}
                                    disabled={action.pending}
                                    onClick={() => setConfirmPublish(false)}
                                >
                                    {t("Cancel")}
                                </button>
                            </div>
                        </div>
                    )}

                    <ToolsActionError error={action.error} fallback="Could not finish this report action. Try again." />
                </section>

                <div className={styles.previewFacts}>
                    <PeriodFacts facts={shown.facts} timezone={timezone} showApprovedWork={false} />
                </div>

                <div className={styles.previewDetails}>
                    <div className={styles.panel}>
                        <ApprovedWorkDetails approved={shown.facts.approved} timezone={timezone} />
                    </div>
                    <details className={`${styles.panel} ${styles.historyPanel}`}>
                        <summary className={styles.disclosureToggle}>
                            <ChevronRight size={14} aria-hidden="true" /> {t("Current project status")}
                        </summary>
                        <CurrentFacts facts={shown.facts} timezone={timezone} inDisclosure />
                    </details>
                    <ForecastHistory schedule={shown.facts.schedule} timezone={timezone} />
                </div>
            </div>

            <footer className={styles.workflowFooter}>
                {shown.id && (
                    <div className={styles.previewDownloads}>
                        {shown.status === "PUBLISHED" && (
                            <span className={styles.muted}>
                                {t(shown.visibleToClient ? "Visible to clients" : "Internal publication")}
                            </span>
                        )}
                        <ReportDownloads
                            scope={live ? scope : null}
                            id={shown.id}
                            reportData={shown}
                            onFeedback={onFeedback}
                        />
                    </div>
                )}
                <div className={styles.actions}>
                    <button
                        type="button"
                        className={`devsphere-button ${styles.button}`}
                        disabled={action.pending}
                        onClick={onClose}
                    >
                        {t("Close")}
                    </button>
                    {canManage && shown.id && shown.status === "DRAFT" && (
                        <button
                            type="button"
                            className={`devsphere-button ${styles.button} ${styles.primary}`}
                            disabled={action.pending}
                            onClick={() => runTransition("approve")}
                        >
                            {t(action.pending ? "Approving…" : "Approve report")}
                        </button>
                    )}
                    {canManage && shown.id && shown.status === "APPROVED" && !confirmPublish && (
                        <button
                            type="button"
                            className={`devsphere-button ${styles.button} ${styles.primary}`}
                            disabled={action.pending}
                            onClick={() => setConfirmPublish(true)}
                        >
                            {t("Publish")}
                        </button>
                    )}
                </div>
            </footer>
            {toast}
        </dialog>
    );
}

export function LiveProjectReports(props) {
    return <ProjectReports {...props} />;
}

export default function ProjectReports(props) {
    const live = Boolean(props.workspaceId && props.projectId);
    if (!live) {
        return (
            <ReportsWorkspace
                live={false}
                access={{ read: true, contribute: true, manage: true }}
                project={props.project || { projectKey: "DEMO", timezone: "Asia/Ho_Chi_Minh" }}
                slug={props.slug || "devsphere"}
            />
        );
    }
    const access = projectToolsAccess(props.roles, props.workspaceId, props.projectId, props.userId);
    if (!access.read) return <ToolsDenied />;
    return (
        <ReportsWorkspace
            key={access.key}
            live
            scope={projectToolsPath(props.workspaceId, props.projectId)}
            access={access}
            project={props.project || { timezone: "UTC" }}
            slug={props.slug}
        />
    );
}

function ReportsWorkspace({ live, scope, access, project, slug }) {
    const { locale, formatNumber, t } = useLocale();
    const { name: aiName } = useActiveAiName();
    const [demoSample] = useState(() => (!live ? createReportsSample(project?.projectKey || "DEMO") : null));
    const timezone = demoSample?.timezone || project?.timezone || "UTC";
    const projectBaseHref = slug ? `/w/${encodeURIComponent(slug)}/projects` : null;

    const [now, setNow] = useState(() => (demoSample ? new Date(`${reportsSampleDate}T08:00:00Z`) : new Date()));
    const [viewType, setViewType] = useState("weekly");
    const [viewDate, setViewDate] = useState(() => {
        if (demoSample) return reportsSampleDate;
        const day = alertDay(new Date(), timezone);
        return scheduleDates({ start: day, end: day }).plannedStart;
    });
    const [viewSprintId, setViewSprintId] = useState("");

    // Analytics & Saved Reports state
    const [sourcesLoading, setSourcesLoading] = useState(live);
    const [analyticsSources, setAnalyticsSources] = useState(() =>
        demoSample
            ? {
                backlog: { items: demoSample.items, deletedItems: [], sprints: demoSample.sprints },
                snapshot: { forecast: demoSample.forecast, scheduleHistory: demoSample.scheduleHistory },
                alerts: demoSample.alerts,
                asOf: `${reportsSampleDate}T08:00:00Z`,
            }
            : { backlog: { items: [], deletedItems: [], sprints: [] }, snapshot: null, alerts: null, asOf: new Date().toISOString() },
    );
    const [reportsLoading, setReportsLoading] = useState(live);
    const [reportsError, setReportsError] = useState(null);
    const [rawReports, setRawReports] = useState(() => (demoSample ? demoSample.reports : []));
    const [sourceAttempt, setSourceAttempt] = useState(0);
    const [reportAttempt, setReportAttempt] = useState(0);

    // "Create draft" composer form state (periodStart & periodEnd start empty for explicit period entry & ProjectAI validation)
    const [formType, setFormType] = useState("WEEKLY");
    const [title, setTitle] = useState("");
    const [periodStart, setPeriodStart] = useState("");
    const [periodEnd, setPeriodEnd] = useState("");
    const [summary, setSummary] = useState("");
    const [risks, setRisks] = useState("");
    const [followUp, setFollowUp] = useState("");
    const [clientSummary, setClientSummary] = useState("");
    const [aiProvenance, setAiProvenance] = useState({ aiJobId: null, inserted: "" });
    const [focusCounter, setFocusCounter] = useState(0);

    const [feedback, setFeedback] = useState(null);
    const [preview, setPreview] = useState(null);
    const createAction = useToolsAction();
    const composerHeadingRef = useRef(null);

    useEffect(() => {
        if (!live || !scope) return undefined;
        const controller = new AbortController();
        setSourcesLoading(true);
        loadLiveReportSources(scope, timezone, controller.signal)
            .then((loaded) => {
                if (!controller.signal.aborted) {
                    setAnalyticsSources(loaded);
                    setSourcesLoading(false);
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) setSourcesLoading(false);
            });
        return () => controller.abort();
    }, [live, scope, timezone, sourceAttempt]);

    useEffect(() => {
        if (!live || !scope) return undefined;
        const controller = new AbortController();
        setReportsLoading(true);
        setReportsError(null);
        apiFetch(`${scope}/reports`, { signal: controller.signal, cache: "no-store", redirect: "error" })
            .then((rows) => {
                if (!controller.signal.aborted) {
                    setRawReports(Array.isArray(rows) ? rows : []);
                    setReportsLoading(false);
                }
            })
            .catch((error) => {
                if (!controller.signal.aborted) {
                    setReportsError(error);
                    setReportsLoading(false);
                }
            });
        return () => controller.abort();
    }, [live, scope, reportAttempt]);

    useLayoutEffect(() => {
        if (!focusCounter) return;
        composerHeadingRef.current?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
        composerHeadingRef.current?.focus?.({ preventScroll: true });
    }, [focusCounter]);

    useEffect(() => {
        if (!feedback) return undefined;
        const timer = window.setTimeout(() => {
            setFeedback((current) => (current === feedback ? null : current));
        }, feedback.error ? 5000 : 3200);
        return () => window.clearTimeout(timer);
    }, [feedback]);

    const sprints = analyticsSources.backlog.sprints;
    const getSprintId = (sprint) => String(sprint.id ?? sprint.name);
    const selectedSprint = viewType === "sprint"
        ? (viewSprintId
            ? sprints.find((entry) => getSprintId(entry) === viewSprintId)
            : sprints.find((entry) => entry.status === "ACTIVE") ?? sprints[0])
        : null;
    const period = useMemo(
        () => reportPeriod(viewType, viewDate, selectedSprint, locale),
        [viewType, viewDate, selectedSprint, locale],
    );

    const facts = useMemo(() => {
        const keyFor = (item) => item.key || item.itemKey || `${project?.projectKey || "TASK"}-${item.sequence ?? ""}`;
        const history = analyticsSources.snapshot?.scheduleHistory ?? null;
        return {
            period,
            asOf: analyticsSources.asOf ?? now.toISOString(),
            approved: approvedWork(analyticsSources.backlog, period, timezone, keyFor),
            sprints: completedSprints(sprints, period, timezone),
            alerts: analyticsSources.alerts,
            schedule: reportSchedule(
                history,
                analyticsSources.snapshot?.forecast,
                demoSample?.committedDeadline ?? project?.committedDeadline,
            ),
        };
    }, [analyticsSources, period, timezone, sprints, demoSample, project, now]);

    const savedReports = useMemo(
        () => rawReports.map((item) => normalizeReportPresentation(item, facts)),
        [rawReports, facts],
    );

    const updateSavedReport = useCallback((updatedReport) => {
        setRawReports((prev) => [
            updatedReport,
            ...prev.filter((entry) => entry.id !== updatedReport.id),
        ]);
    }, []);

    function openCreateDraft() {
        createAction.clear();
        setFormType("WEEKLY");
        setTitle("");
        setPeriodStart("");
        setPeriodEnd("");
        setSummary("");
        setRisks("");
        setFollowUp("");
        setClientSummary("");
        setAiProvenance({ aiJobId: null, inserted: "" });
        setFocusCounter((count) => count + 1);
    }

    function applyChartPeriodToForm() {
        if (!period) return;
        const dates = scheduleDates({ start: period.start, end: period.end });
        const matchingType = reportTypes.find((entry) => entry.id === viewType)?.code ?? "WEEKLY";
        setFormType(matchingType);
        setPeriodStart(dates.plannedStart);
        setPeriodEnd(dates.plannedEnd);
        setAiProvenance({ aiJobId: null, inserted: "" });
    }

    function handleCreateSubmit(event) {
        event.preventDefault();
        if (!periodStart || !periodEnd || periodStart > periodEnd || createAction.pending) return;

        const trimmedTitle = title.trim();
        const trimmedSummary = summary.trim();
        const trimmedRisks = risks.trim();
        const trimmedFollowUp = followUp.trim();
        const trimmedClientSummary = clientSummary.trim();
        const hasAiProvenance = Boolean(
            aiProvenance.aiJobId && aiProvenance.inserted && trimmedSummary.includes(aiProvenance.inserted),
        );

        const payload = {
            type: formType,
            ...(hasAiProvenance ? { aiJobId: aiProvenance.aiJobId } : {}),
            periodStart,
            periodEnd,
            content: {
                schemaVersion: 1,
                ...(trimmedTitle ? { title: trimmedTitle } : {}),
                ...(trimmedSummary ? { summary: trimmedSummary } : {}),
                ...(trimmedRisks ? { risks: trimmedRisks } : {}),
                ...(trimmedFollowUp ? { followUp: trimmedFollowUp } : {}),
                ...(trimmedClientSummary ? { clientSummary: trimmedClientSummary } : {}),
            },
        };

        if (!live) {
            const created = {
                id: `demo-report-${Date.now()}`,
                ...payload,
                status: "DRAFT",
                visibleToClient: false,
                version: 1,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                facts,
            };
            updateSavedReport(created);
            setFeedback({ text: "Draft saved to project." });
            return;
        }

        createAction.run(
            (signal) => toolsPost(scope, "/reports", payload, signal),
            (created) => {
                updateSavedReport(created);
                setFeedback({ text: "Draft saved to project." });
                setSummary("");
                setRisks("");
                setFollowUp("");
                setClientSummary("");
                setTitle("");
                setAiProvenance({ aiJobId: null, inserted: "" });
            },
        );
    }

    function openDraftPreview() {
        const previewStart = dateDay(periodStart);
        const previewEnd = dateDay(periodEnd);
        const draftPeriod = Number.isFinite(previewStart) && Number.isFinite(previewEnd)
            ? {
                type: formType.toLowerCase(),
                start: previewStart,
                end: previewEnd,
                date: periodStart,
                sprintId: "",
                label: `${periodStart} – ${periodEnd}`,
            }
            : (period ?? { type: "weekly", start: 0, end: 0, date: "", label: t("Unsaved draft") });

        setPreview({
            period: draftPeriod,
            facts: { ...facts, period: draftPeriod },
            text: { title, summary, risks, followUp, clientSummary },
        });
    }

    const validPeriod = Boolean(periodStart && periodEnd && periodStart <= periodEnd);
    const canSummarizeWithAi = Boolean(live && access.manage);
    const activeSprintName = sprints.find((entry) => entry.status === "ACTIVE")?.name;
    const toast = feedback && (
        <ProjectToast
            title={t(feedback.text)}
            tone={feedback.error ? "error" : "success"}
            compact={!feedback.error}
            onDismiss={() => setFeedback(null)}
        />
    );

    return (
        <main className={styles.page} aria-label={t("Reports")} id="main-content" tabIndex={-1}>
            <header className={styles.reportHeader}>
                <div className={styles.reportTitleRow}>
                    <div>
                        <h1>{t("Reports")}</h1>
                        <p className={styles.muted}>{t("Draft, review and publish project reports.")}</p>
                    </div>
                </div>

                <div className={styles.reportControls} role="group" aria-label={t("Report controls")}>
                    <div className={styles.types} role="group" aria-label={t("Analytics period")}>
                        {reportTypes.map(({ id, label }) => (
                            <button
                                type="button"
                                key={id}
                                aria-pressed={id === viewType}
                                onClick={() => setViewType(id)}
                            >
                                {t(label)}
                            </button>
                        ))}
                    </div>

                    {viewType === "sprint" ? (
                        <div className={styles.periodPicker}>
                            <CalendarDays size={15} aria-hidden="true" />
                            <select
                                aria-label={t("Sprint")}
                                value={selectedSprint ? getSprintId(selectedSprint) : ""}
                                disabled={!sprints.length}
                                onChange={(event) => setViewSprintId(event.target.value)}
                            >
                                {!selectedSprint && (
                                    <option value="" disabled>
                                        {t(sprints.length ? "Select a Sprint" : "No sprints available")}
                                    </option>
                                )}
                                {sprints.map((entry) => (
                                    <option key={getSprintId(entry)} value={getSprintId(entry)}>
                                        {entry.name}
                                    </option>
                                ))}
                            </select>
                            <ChevronDown size={14} aria-hidden="true" />
                        </div>
                    ) : (
                        <ReportDatePicker
                            date={viewDate}
                            period={period}
                            today={alertDay(now, timezone)}
                            weekly={viewType === "weekly"}
                            onChange={(value) => setViewDate(value)}
                        />
                    )}

                    <div className={`${styles.actions} ${styles.reportActions}`}>
                        <a className={`devsphere-button ${styles.button}`} href="#schedule-comparison">
                            <GitCompareArrows size={15} aria-hidden="true" /> {t("Compare schedules")}
                        </a>
                        {access.contribute && (
                            <button
                                type="button"
                                className={`devsphere-button ${styles.button} ${styles.primary}`}
                                disabled={createAction.pending}
                                onClick={openCreateDraft}
                            >
                                <FilePlus size={15} aria-hidden="true" /> {t("Create report")}
                            </button>
                        )}
                    </div>
                </div>
            </header>

            <ReportCharts facts={facts} timezone={timezone} loading={sourcesLoading} />

            <div className={styles.factsGrid} role="group" aria-label={t("Report overview")}>
                {period ? (
                    <PeriodFacts facts={facts} timezone={timezone} />
                ) : (
                    <section className={styles.panel}>
                        <h2>{t("Period facts")}</h2>
                        <p className={`${styles.emptyState} ${styles.emptyStateFill}`} role="status">
                            {t(viewType === "sprint" ? "Select a Sprint with valid dates." : "Select a report date.")}
                        </p>
                    </section>
                )}
                <CurrentFacts
                    facts={facts}
                    timezone={timezone}
                    projectHref={projectBaseHref}
                    loading={sourcesLoading}
                    activeSprint={activeSprintName}
                    onRefresh={live ? () => {
                        setNow(new Date());
                        setSourceAttempt((count) => count + 1);
                    } : undefined}
                />
            </div>

            <div className={`${styles.composer} ${!access.contribute ? styles.composerSingle : ""}`}>
                {access.contribute && (
                    <form className={styles.panel} onSubmit={handleCreateSubmit}>
                        <div className={styles.sectionHeading}>
                            <div>
                                <h2 ref={composerHeadingRef} tabIndex={-1}>{t("Create draft")}</h2>
                                <p className={styles.muted}>
                                    {validPeriod
                                        ? `${periodStart} → ${periodEnd}`
                                        : t("Choose a reporting window and record executive notes.")}
                                </p>
                            </div>
                            {period && (
                                <button
                                    type="button"
                                    className={`devsphere-button ${styles.button}`}
                                    onClick={applyChartPeriodToForm}
                                >
                                    {t("Use chart period")}
                                </button>
                            )}
                        </div>

                        <div className={styles.draftFields}>
                            <label className={styles.editorField}>
                                {t("Report type")}
                                <select
                                    name="type"
                                    value={formType}
                                    disabled={createAction.pending}
                                    onChange={(event) => setFormType(event.target.value)}
                                >
                                    {composerReportTypes.map((code) => (
                                        <option key={code} value={code}>{t(enumLabel(code))}</option>
                                    ))}
                                </select>
                            </label>

                            <label className={styles.editorField}>
                                <div>{t("Title")} <span>({t("optional")})</span></div>
                                <input
                                    name="title"
                                    type="text"
                                    maxLength={200}
                                    value={title}
                                    disabled={createAction.pending}
                                    onChange={(event) => setTitle(event.target.value)}
                                />
                            </label>

                            <label className={styles.editorField}>
                                {t("Period start")}
                                <input
                                    name="periodStart"
                                    type="date"
                                    value={periodStart}
                                    disabled={createAction.pending}
                                    onChange={(event) => {
                                        setPeriodStart(event.target.value);
                                        setAiProvenance({ aiJobId: null, inserted: "" });
                                    }}
                                    required
                                />
                            </label>

                            <label className={styles.editorField}>
                                {t("Period end")}
                                <input
                                    name="periodEnd"
                                    type="date"
                                    min={periodStart || undefined}
                                    value={periodEnd}
                                    disabled={createAction.pending}
                                    onChange={(event) => {
                                        setPeriodEnd(event.target.value);
                                        setAiProvenance({ aiJobId: null, inserted: "" });
                                    }}
                                    required
                                />
                            </label>

                            {canSummarizeWithAi && (
                                <div className={styles.aiDraftBox}>
                                    <ProjectAIAction
                                        scope={scope}
                                        type="REPORT_SUMMARY"
                                        periodStart={periodStart}
                                        periodEnd={periodEnd}
                                        disabled={!validPeriod || createAction.pending}
                                        renderActions={(job, close) => (
                                            <button
                                                type="button"
                                                className={`devsphere-button ${styles.button} ${styles.primary}`}
                                                onClick={() => {
                                                    const inserted = (job.outputJson?.summary || "").trim();
                                                    if (inserted) {
                                                        const nextText = summary.includes(inserted)
                                                            ? summary
                                                            : [summary.trim(), inserted].filter(Boolean).join("\n\n");
                                                        setSummary(nextText);
                                                        setAiProvenance({ aiJobId: job.id, inserted });
                                                    }
                                                    close();
                                                }}
                                            >
                                                {t("Add to internal summary")}
                                            </button>
                                        )}
                                    />
                                    {!validPeriod && (
                                        <p className={styles.muted}>{t("Select a reporting period to use {name}.", { name: aiName })}</p>
                                    )}
                                </div>
                            )}

                            <label className={`${styles.editorField} ${styles.wideField}`}>
                                <div>{t("Internal summary")} <span>({t("optional")})</span></div>
                                <textarea
                                    name="summary"
                                    rows={4}
                                    maxLength={4000}
                                    value={summary}
                                    placeholder={t("Describe the results of this period.")}
                                    disabled={createAction.pending}
                                    onChange={(event) => setSummary(event.target.value)}
                                />
                            </label>

                            <label className={styles.editorField}>
                                <div>{t("Risks")} <span>({t("optional")})</span></div>
                                <textarea
                                    name="risks"
                                    rows={3}
                                    maxLength={3000}
                                    value={risks}
                                    placeholder={t("Note any risks the team needs to address.")}
                                    disabled={createAction.pending}
                                    onChange={(event) => setRisks(event.target.value)}
                                />
                            </label>

                            <label className={styles.editorField}>
                                <div>{t("Follow-up")} <span>({t("optional")})</span></div>
                                <textarea
                                    name="followUp"
                                    rows={3}
                                    maxLength={3000}
                                    value={followUp}
                                    placeholder={t("Record the next actions.")}
                                    disabled={createAction.pending}
                                    onChange={(event) => setFollowUp(event.target.value)}
                                />
                            </label>

                            <label className={`${styles.editorField} ${styles.wideField}`}>
                                <div>{t("Client summary")} <span>({t("visible when shared")})</span></div>
                                <textarea
                                    name="clientSummary"
                                    rows={2}
                                    maxLength={4000}
                                    value={clientSummary}
                                    disabled={createAction.pending}
                                    onChange={(event) => setClientSummary(event.target.value)}
                                />
                            </label>
                        </div>

                        <ToolsActionError
                            error={createAction.error}
                            fallback="Could not create this draft. Check the report index before submitting again."
                        />

                        <div className={`${styles.actions} ${styles.draftFooter}`}>
                            <button
                                type="button"
                                className={`devsphere-button ${styles.button}`}
                                disabled={createAction.pending}
                                onClick={openDraftPreview}
                            >
                                <Eye size={15} aria-hidden="true" /> {t("Preview report")}
                            </button>
                            <button
                                type="submit"
                                className={`devsphere-button ${styles.button} ${styles.primary}`}
                                disabled={createAction.pending}
                            >
                                <Save size={15} aria-hidden="true" />{" "}
                                {t(createAction.pending ? "Creating draft…" : "Create draft")}
                            </button>
                        </div>
                    </form>
                )}

                <section className={styles.panel} aria-label={t("Saved reports")}>
                    <div className={styles.sectionHeading}>
                        <h2>{t("Saved reports")}</h2>
                        <span>{t("{count} total", { count: formatNumber(savedReports.length) })}</span>
                        {live && (
                            <button
                                type="button"
                                className={`devsphere-button ${styles.button}`}
                                disabled={reportsLoading}
                                onClick={() => setReportAttempt((count) => count + 1)}
                            >
                                <RefreshCw size={14} aria-hidden="true" /> {t("Refresh reports")}
                            </button>
                        )}
                    </div>

                    {reportsLoading && <p role="status" className={styles.muted}>{t("Loading reports…")}</p>}
                    {!reportsLoading && reportsError && (
                        <p className={styles.errorText} role="alert">
                            {t("Could not load project reports. Try again.")}
                        </p>
                    )}

                    {savedReports.length > 0 ? (
                        <ul className={`${styles.drafts} ${styles.scrollableList}`} aria-label={t("Saved report items")} tabIndex={0}>
                            {savedReports.map((entry) => (
                                <li key={entry.id}>
                                    <div>
                                        <strong>
                                            {reportTitle(entry)} · {entry.periodStart}
                                            {entry.periodEnd && entry.periodEnd !== entry.periodStart ? ` – ${entry.periodEnd}` : ""}
                                        </strong>
                                        <small className={styles.savedMeta}>
                                            <span data-status={entry.status}>
                                                {t(REPORT_STATUS_LABELS[entry.status] || enumLabel(entry.status))}
                                                {entry.status === "PUBLISHED" && (
                                                    entry.visibleToClient ? ` · ${t("Visible to clients")}` : ` · ${t("Internal")}`
                                                )}
                                            </span>
                                            {" · "}
                                            <time dateTime={entry.savedAt}>
                                                {snapshotTime(entry.savedAt, timezone, locale, t)}
                                            </time>
                                        </small>
                                    </div>

                                    <div className={styles.actions}>
                                        <button
                                            type="button"
                                            className={`devsphere-button ${styles.button}`}
                                            onClick={() => {
                                                setFeedback(null);
                                                setPreview(entry);
                                            }}
                                        >
                                            <Eye size={14} aria-hidden="true" /> {t("Preview")}
                                        </button>
                                    </div>

                                    {entry.status === "PUBLISHED" && (
                                        <div className={styles.savedDownloads}>
                                            <ReportDownloads
                                                scope={live ? scope : null}
                                                id={entry.id}
                                                reportData={entry}
                                                onFeedback={setFeedback}
                                            />
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    ) : !reportsLoading && !reportsError ? (
                        <p className={`${styles.emptyState} ${styles.emptyStateFill}`}>
                            {t("No reports saved for this project.")}
                        </p>
                    ) : null}
                </section>
            </div>

            <div className={styles.scheduleGroup} role="group" aria-label={t("Schedule details")}>
                <ForecastHistory schedule={facts.schedule} timezone={timezone} loading={sourcesLoading} />
                <ReportScheduleComparison
                    history={analyticsSources.snapshot?.scheduleHistory}
                    loading={sourcesLoading}
                    timezone={timezone}
                />
            </div>

            {preview ? (
                <ReportPreviewDialog
                    key={preview.id ?? "unsaved-preview"}
                    live={live}
                    scope={scope}
                    preview={preview}
                    fallbackFacts={facts}
                    timezone={timezone}
                    canManage={access.manage}
                    onClose={() => setPreview(null)}
                    onReportUpdated={updateSavedReport}
                    onFeedback={setFeedback}
                    toast={toast}
                />
            ) : (
                toast
            )}
        </main>
    );
}
