"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import { ArrowUpRight, CalendarDays, ChevronDown, ChevronRight, Eye, FilePlus, GitCompareArrows, RefreshCw, Save, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import ProjectToast from "../ProjectToast";
import { backlogStorageKey, legacySprintStorageKey, readBacklogState } from "../backlog/sample-backlog";
import { sprintStatus } from "../backlog/sprint-lifecycle";
import { requestControlTowerAlerts } from "../control-tower/control-tower-alerts-backend";
import { alertDay } from "../control-tower/work-item-alerts";
import { requestGanttSchedule, usesGanttBackend } from "../gantt/gantt-backend";
import { dateDay, dayLabel, scheduleDates, scheduleLabel } from "../gantt/gantt-schedule";
import { approvalBreakdown, approvedWork, completedSprints, readReportDrafts, reportAlerts, reportPeriod, reportSchedule, reportTypes } from "./report-data";
import { requestReports, savedProjectReport } from "./reports-api";
import ReportCharts from "./ReportCharts";
import ReportDatePicker from "./ReportDatePicker";
import ReportScheduleComparison from "./ReportScheduleComparison";
import { loadLiveReportSources, liveReportPresentation, requestLiveReports } from "./live-reports";
import { PublishedForecast, ReportDownloads } from "./ReportPublication";
import { forecastShiftLabel } from "./schedule-comparison";
import { createReportsSample, reportsSampleDate } from "./reports-sample";
import styles from "./ProjectReports.module.css";

const emptyText = { summary: "", risks: "", followUp: "" };
const fields = [
    ["summary", "Summary", "Describe the results of this period."],
    ["risks", "Risks", "Note any risks the team needs to address."],
    ["followUp", "Follow-up", "Record the next actions."],
];

function formatDate(value, locale) {
    const day = dateDay(value);
    return Number.isFinite(day) ? dayLabel(day, true, locale) : "Unavailable";
}

function formatTime(value, timezone, locale) {
    if (!Number.isFinite(Date.parse(value))) return "Unavailable";
    const day = alertDay(new Date(value), timezone);
    return dayLabel(day, true, locale);
}

function snapshotTime(value, timezone, locale) {
    try {
        return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: timezone })
            .format(new Date(value));
    } catch {
        return formatTime(value, timezone, locale);
    }
}

function periodLabel(period, locale) {
    if (locale !== "vi") return period.label;
    const label = scheduleLabel(period, true, locale);
    return period.sprintName ? `${period.sprintName} · ${label}` : label;
}

function scheduleHighlights(schedule) {
    const versions = schedule.history.toSorted((left, right) => left.number - right.number);
    const baseline = versions.find(({ number }) => number === schedule.baselineVersion);
    const latest = versions.findLast(({ date }) => Number.isFinite(dateDay(date)));
    const drift = dateDay(latest?.date) - dateDay(baseline?.date);
    return { versions, baseline, latest, drift: Number.isFinite(drift) ? drift : null };
}

function ApprovedWorkDetails({ approved, timezone }) {
    const { locale } = useLocale();
    if (!approved.length) return <p className={styles.emptyState}>No task approvals recorded in this period.</p>;

    return <details className={styles.details}>
        <summary className={styles.disclosureToggle}>
            <ChevronRight size={14} aria-hidden="true" /> View approved work
        </summary>
        <ul className={`${styles.factList} ${styles.scrollableList}`} aria-label="Approved work in period" tabIndex={0}>
            {approved.map((item) => <li key={item.id}>
                <span><small>{item.key}</small>{item.title}</span><time dateTime={item.at}>{formatTime(item.at, timezone, locale)}</time>
            </li>)}
        </ul>
    </details>;
}

function PeriodFacts({ facts, timezone, showApprovedWork = true }) {
    const { t, locale } = useLocale();
    const counts = approvalBreakdown(facts.approved);
    const { versions, baseline, latest, drift } = scheduleHighlights(facts.schedule);
    return <section className={styles.panel} aria-label={t("Period facts")}>
        <div className={styles.sectionHeading}><h2>{t("Period facts")}</h2><span>{facts.period.type.toUpperCase()}</span></div>
        <dl className={styles.factRows}>
            <div><dt>Approved items</dt><dd>{facts.approved.length}{!counts.unclassified && ` (${counts.tasks}T / ${counts.bugs}B)`}</dd></div>
            <div><dt>Schedule revisions</dt><dd>{versions.length ? `${versions.length} (${versions.length === 1
                ? `v${versions[0].number}` : `v${versions[0].number} → v${versions.at(-1).number}`})` : "Unavailable"}</dd></div>
            <div><dt>Forecast coverage</dt><dd>{versions.length ? versions.slice(-3).reverse().map(({ number, date, partial }) =>
                `v${number} ${!Number.isFinite(dateDay(date)) ? "missing" : partial ? "partial" : "complete"}`).join(" · ") : "Unavailable"}</dd></div>
            <div><dt>Net Forecast shift</dt><dd className={styles.amber}>{forecastShiftLabel(drift)}
                {drift !== null && <small>{formatDate(baseline.date, locale)} → {formatDate(latest.date, locale)}</small>}</dd></div>
        </dl>
        <p className={styles.visuallyHidden}>{facts.period.label}</p>
        {showApprovedWork && <ApprovedWorkDetails approved={facts.approved} timezone={timezone} />}
        <h3>{t("Sprint results")}</h3>
        {facts.sprints.length ? <ul className={`${styles.factList} ${styles.scrollableList}`} aria-label={t("Sprint results")} tabIndex={0}>
            {facts.sprints.map((sprint) => <li key={sprint.id}>
            <span>{sprint.name}</span><span className={styles.sprintResult}>{sprint.points ?? "Unavailable"} points completed
                {sprint.committed !== null && ` / ${sprint.committed} committed`}
                {sprint.carried !== null && <small>{sprint.carried} unfinished</small>}</span>
        </li>)}</ul> : <p className={styles.emptyState}>No saved Sprint results for this period.</p>}
    </section>;
}

function CurrentFacts({ facts, timezone, projectHref, loading, problems, onRefresh, activeSprint, inDisclosure = false }) {
    const { t, locale } = useLocale();
    const { alerts, schedule } = facts;
    const dates = [
        ["Committed deadline", schedule.committedDeadline], ["Forecast finish", schedule.forecast],
        [schedule.baselineVersion ? `Baseline v${schedule.baselineVersion} finish` : "Baseline finish", schedule.baseline],
    ];
    const { versions, latest, drift } = scheduleHighlights(schedule);
    const missing = versions.filter(({ date }) => !Number.isFinite(dateDay(date)));
    const riskCount = (kind) => new Set(alerts?.filter((entry) => entry.kind === kind).map(({ key }) => key)).size;
    return <section className={inDisclosure ? styles.previewStatus : styles.panel} aria-label={t("Current project status")}>
            <div className={styles.sectionHeading}>
                <div>{!inDisclosure && <h2>{t("Current project status")}</h2>}<p className={styles.muted}>Snapshot {snapshotTime(facts.asOf, timezone, locale)}</p></div>
                {drift !== null && <span className={styles.amber}>{forecastShiftLabel(drift)} vs baseline</span>}
                {projectHref && onRefresh && <button className={`devsphere-button ${styles.button}`} type="button" disabled={loading} onClick={onRefresh}>
                    <RefreshCw size={14} aria-hidden="true" /> {t("Refresh")}
                </button>}
            </div>
            {loading && <p className={styles.muted} role="status">Loading schedule and alerts…</p>}
            {problems?.length > 0 && <div className={styles.notice} role="alert">{problems.map((problem) => <p key={problem}>{problem}</p>)}</div>}
            <dl className={styles.factRows}>
                {projectHref && <div><dt>Active sprint</dt><dd>{activeSprint ?? "No active sprint"}</dd></div>}
                <div><dt>Latest saved Forecast</dt><dd className={styles.amber}>{latest
                    ? `${formatDate(latest.date, locale)} (v${latest.number})${latest.partial ? " · Partial" : ""}` : "—"}</dd></div>
                <div><dt>Overdue / Blocked</dt><dd>{alerts ? `${riskCount("overdue")} overdue · ${riskCount("blocked")} blocked` : "—"}</dd></div>
                <div><dt>Missing Forecast data</dt><dd>{!versions.length ? "—" : missing.length
                    ? missing.map(({ number }) => `v${number}`).join(", ") : "None"}</dd></div>
                {dates.map(([label, value]) => <div key={label}>
                    <dt>{t(label)}</dt><dd>{formatDate(value, locale)}{label === "Forecast finish" && schedule.partial && <small>Partial forecast</small>}</dd>
                </div>)}
            </dl>
            {facts.alertSource && <p className={styles.muted}>Risk counts from {facts.alertSource}.</p>}
            {alerts?.length > 0 ? <details className={styles.details}>
                <summary className={styles.disclosureToggle}>
                    <ChevronRight size={14} aria-hidden="true" /> View affected work
                </summary>
                <ul className={`${styles.factList} ${styles.scrollableList}`} aria-label="Affected work" tabIndex={0}>
                    {alerts.map((item) => <li key={item.id}>
                        <span><small>{item.key}</small>{item.title}</span><span>{item.kind === "blocked" ? "Blocked" : "Overdue"}</span>
                    </li>)}
                </ul>
            </details> : !loading && alerts && <p className={styles.emptyState}>No overdue or blocked work items.</p>}
            {projectHref && <div className={styles.sourceLinks}>
                <Link href={`${projectHref}?section=control-tower`}>{t("Control Tower")} <ArrowUpRight size={13} aria-hidden="true" /></Link>
                <Link href={`${projectHref}?section=gantt`}>{t("Gantt")} <ArrowUpRight size={13} aria-hidden="true" /></Link>
            </div>}
    </section>;
}

function ForecastHistory({ schedule, timezone, loading, scheduleFailed }) {
    const { t, locale } = useLocale();
    const forecastDates = schedule.history.map(({ date }) => dateDay(date)).filter(Number.isFinite);
    const origin = forecastDates.length ? Math.min(...forecastDates) : 0;
    const span = forecastDates.length ? Math.max(1, Math.max(...forecastDates) - origin) : 1;
    const baseline = dateDay(schedule.baseline);
    return <details className={`${styles.panel} ${styles.historyPanel}`}>
            <summary className={styles.disclosureToggle}>
                <ChevronRight size={14} aria-hidden="true" /> {t("Forecast history")}
            </summary>
            <div role="region" aria-label={t("Forecast history")}>
            {schedule.history.length ? <ul className={styles.history}>
                {schedule.history.map((version) => {
                    const finish = dateDay(version.date);
                    const difference = finish - baseline;
                    return <li key={version.number}>
                        <div><strong>v{version.number}</strong><small>{formatTime(version.savedAt, timezone, locale)}</small></div>
                        {Number.isFinite(finish) && <span className={styles.historyTrack} aria-hidden="true">
                            <span style={{ "--forecast-position": `${((finish - origin) / span) * 100}%` }} />
                        </span>}
                        <div><strong>{formatDate(version.date, locale)}</strong>
                            {Number.isFinite(difference) && <small>{difference === 0 ? "Same as Baseline" : `${Math.abs(difference)}d ${difference > 0 ? "later" : "earlier"} than Baseline`}</small>}
                            {version.partial && <small>Partial forecast</small>}
                        </div>
                    </li>;
                })}
            </ul> : <p className={styles.emptyState} role="status">{loading ? "Loading schedule versions…"
                : scheduleFailed ? "Forecast history is unavailable." : "No schedule versions available."}</p>}
            </div>
    </details>;
}

const reportStatuses = { DRAFT: "Draft", APPROVED: "Approved", PUBLISHED: "Published" };

function ForecastPublicationFields({ versions, before, after, enabled, onEnabled, onBefore, onAfter, busy }) {
    const { locale } = useLocale();
    function option(version) {
        return <option key={version.number} value={version.number}>
            v{version.number} · {formatDate(version.date, locale)}{version.partial ? " (Partial)" : ""}
        </option>;
    }

    return <div className={styles.publishSettings}>
        <label className={styles.publishToggle}>
            <input type="checkbox" checked={enabled && versions.length >= 2} disabled={busy || versions.length < 2}
                onChange={(event) => onEnabled(event.target.checked)} /> Share Forecast comparison
        </label>
        {versions.length < 2 && <p className={styles.muted}>Two versions with saved Forecast dates are needed.</p>}
        {enabled && before && after && <>
            <div className={styles.publishVersions}>
                <label className={styles.filterField}>Forecast before version
                    <select value={before.number} disabled={busy} onChange={(event) => onBefore(Number(event.target.value))}>
                        {versions.filter(({ number }) => number < after.number).map(option)}
                    </select>
                </label>
                <label className={styles.filterField}>Forecast after version
                    <select value={after.number} disabled={busy} onChange={(event) => onAfter(Number(event.target.value))}>
                        {versions.filter(({ number }) => number > before.number).map(option)}
                    </select>
                </label>
            </div>
            <PublishedForecast title="Client Forecast preview" forecast={{ before: { ...before, version: before.number },
                after: { ...after, version: after.number }, differenceDays: dateDay(after.date) - dateDay(before.date) }} />
        </>}
    </div>;
}

function ReportPreview({ slug, scope, preview, timezone, onClose, onTransition, busy, onFeedback, toast }) {
    const { t, locale } = useLocale();
    const dialog = useRef(null);
    const heading = useId();
    const [share, setShare] = useState(false);
    const [clientSummary, setClientSummary] = useState("");
    const [shareForecast, setShareForecast] = useState(false);
    const [beforeVersion, setBeforeVersion] = useState(null);
    const [afterVersion, setAfterVersion] = useState(null);
    const versions = preview.facts.schedule.history.filter(({ date }) => Number.isFinite(dateDay(date)))
        .toSorted((left, right) => left.number - right.number);
    const after = versions.find(({ number }) => number === afterVersion) ?? versions.at(-1);
    const earlier = versions.filter(({ number }) => number < after?.number);
    const before = earlier.find(({ number }) => number === beforeVersion)
        ?? earlier.find(({ number }) => number === preview.facts.schedule.baselineVersion) ?? earlier[0];
    const forecast = share && shareForecast && before && after
        ? { beforeVersion: before.number, afterVersion: after.number } : undefined;
    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);
    return <dialog ref={dialog} className={styles.preview} aria-labelledby={heading}
        onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
        <header className={styles.sectionHeading}>
            <div>
                <h2 id={heading}>{t("Report preview")}</h2>
                <p className={styles.muted}>{periodLabel(preview.period, locale)} · {preview.status
                    ? `${t(reportStatuses[preview.status])} · ${snapshotTime(preview.savedAt, timezone, locale)}`
                    : preview.savedAt ? `Browser draft saved ${snapshotTime(preview.savedAt, timezone, locale)}` : "Unsaved draft"}</p>
            </div>
            <button className={`devsphere-button ${styles.button}`} type="button" aria-label={t("Close preview")} disabled={busy} onClick={onClose}>
                <X size={17} aria-hidden="true" />
            </button>
        </header>
        <div className={styles.previewBody} role="region" aria-label={t("Report preview content")} tabIndex={0}>
            <section className={`${styles.panel} ${styles.previewNotes}`} aria-label={t("Report notes")}>
                {fields.map(([key, label]) => <div className={styles.previewNote} key={key}>
                    <h3>{t(label)}</h3>
                    {preview.text[key]?.trim() ? <p>{preview.text[key].trim()}</p>
                        : <p className={styles.emptyState}>{t("No notes yet.")}</p>}
                </div>)}
                {preview.status === "PUBLISHED" && preview.visibleToClient && <section className={styles.previewClient} aria-label={t("Shared Client summary")}>
                    <div className={styles.previewNote}><h3>{t("Shared Client summary")}</h3><p>{preview.clientSummary}</p></div>
                    {preview.clientForecast && <PublishedForecast forecast={preview.clientForecast} />}
                </section>}
            </section>
            <div className={styles.previewFacts}>
                {preview.status === "APPROVED" && <section className={`${styles.panel} ${styles.publishSettings}`} aria-label={t("Publication settings")}>
                    <h3>{t("Publication settings")}</h3>
                    <label className={styles.publishToggle}><input type="checkbox" checked={share} disabled={busy}
                        onChange={(event) => setShare(event.target.checked)} /> {t("Share with Client")}</label>
                    {share ? <>
                        <label className={styles.editorField}>{t("Client summary")}
                            <textarea rows={2} maxLength={3000} value={clientSummary} disabled={busy} onChange={(event) => setClientSummary(event.target.value)} />
                        </label>
                        <ForecastPublicationFields versions={versions} before={before} after={after} enabled={shareForecast}
                            onEnabled={setShareForecast} onBefore={setBeforeVersion} onAfter={setAfterVersion} busy={busy} />
                    </> : <p className={styles.muted}>{scope
                        ? "Internal project members can view this publication."
                        : "Only project managers can view this publication."}</p>}
                </section>}
                <PeriodFacts facts={preview.facts} timezone={timezone} showApprovedWork={false} />
            </div>
            <div className={styles.previewDetails}>
                <div className={styles.panel}>
                    <ApprovedWorkDetails approved={preview.facts.approved} timezone={timezone} />
                </div>
                <details className={`${styles.panel} ${styles.historyPanel}`}>
                    <summary className={styles.disclosureToggle}>
                        <ChevronRight size={14} aria-hidden="true" /> {t("Current project status")}
                    </summary>
                    <CurrentFacts facts={preview.facts} timezone={timezone} inDisclosure />
                </details>
                <ForecastHistory schedule={preview.facts.schedule} timezone={timezone} />
            </div>
        </div>
        <footer className={styles.workflowFooter}>
            {preview.status === "PUBLISHED" && <div className={styles.previewDownloads}>
                <span className={styles.muted}>{preview.visibleToClient ? "Shared with Client" : "Internal publication"}</span>
                <ReportDownloads slug={slug} scope={scope} id={preview.id} onFeedback={onFeedback} />
            </div>}
            <div className={styles.actions}>
                <button type="button" className={`devsphere-button ${styles.button}`} disabled={busy} onClick={onClose}>{t("Close")}</button>
                {preview.status === "DRAFT" && <button type="button" className={`devsphere-button ${styles.button} ${styles.primary}`}
                    disabled={busy || !preview.text.summary?.trim()} onClick={() => onTransition("approve")}>{t("Approve report")}</button>}
                {preview.status === "APPROVED" && <button type="button" className={`devsphere-button ${styles.button} ${styles.primary}`}
                    disabled={busy || (share && !clientSummary.trim())}
                    onClick={() => onTransition("publish", { visibleToClient: share, clientSummary: clientSummary.trim(), forecast })}>{t("Publish report")}</button>}
            </div>
        </footer>
        {toast}
    </dialog>;
}

export function LiveProjectReports({ workspaceId, projectId, project, slug, userEmail }) {
    const scope = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
    return <ProjectReports key={scope} project={project} email={userEmail || ""} slug={slug} scope={scope} />;
}

export default function ProjectReports({ project, email, storageEmail, slug, shared, isSampleProject, localBackend, reportsPreview, scope }) {
    const { t, locale } = useLocale();
    const numbers = new Intl.NumberFormat(locale);
    const [sample] = useState(() => reportsPreview === "sample" ? createReportsSample(project.projectKey || "DEMO") : null);
    const timezone = sample?.timezone || project.timezone || "UTC";
    const prefix = `devsphere.${sample ? "reports-sample" : "reports"}:${encodeURIComponent(email.toLowerCase())}:${encodeURIComponent(slug)}:`;
    const projectHref = `/w/${encodeURIComponent(slug)}/projects`;
    const connected = Boolean(scope || (!sample && (localBackend || usesGanttBackend(slug))));
    const [now, setNow] = useState(() => sample ? new Date(`${reportsSampleDate}T08:00:00Z`) : new Date());
    const [date, setDate] = useState(() => {
        if (sample) return reportsSampleDate;
        const day = alertDay(new Date(), timezone);
        return scheduleDates({ start: day, end: day }).plannedStart;
    });
    const [backlog, setBacklog] = useState(() => sample
        ? { items: sample.items, deletedItems: [], sprints: sample.sprints, scheduleHistory: { baselineVersion: 1, versions: sample.versions } }
        : scope ? { items: [], deletedItems: [], sprints: [] } : readBacklogState(storageEmail, slug, isSampleProject, shared));
    const [type, setType] = useState("daily");
    const [sprintId, setSprintId] = useState("");
    const [drafts, setDrafts] = useState(() => scope ? [] : readReportDrafts(prefix));
    const [editing, setEditing] = useState(null);
    const [notes, setNotes] = useState(emptyText);
    const [feedback, setFeedback] = useState(null);
    const [preview, setPreview] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const [sources, setSources] = useState(null);
    const [reportAttempt, setReportAttempt] = useState(0);
    const [reportSource, setReportSource] = useState(null);
    const [saving, setSaving] = useState(false);
    const [draftFocusRequest, requestDraftFocus] = useState(0);
    const inputId = useId();
    const editor = useRef(null);
    const summaryField = useRef(null);
    const newReportId = useRef(null);
    const writing = useRef(false);
    const getSprintId = (sprint) => String(sprint.id ?? sprint.name);
    const sprint = type === "sprint" && (sprintId ? backlog.sprints.find((entry) => getSprintId(entry) === sprintId)
        : backlog.sprints.find((entry) => entry.status === (sample ? "COMPLETED" : "ACTIVE")) ?? backlog.sprints[0]);
    const period = reportPeriod(type, date, sprint);
    const loading = connected && sources?.attempt !== attempt;
    const reportsLoading = connected && reportSource?.attempt !== reportAttempt;
    const browserOnly = !scope && (!connected || reportSource?.status === 404);
    const projectReports = reportSource?.items ?? [];
    const savedReports = [...projectReports, ...drafts.filter(({ id }) => !projectReports.some((report) => report.id === id)),
        ...(sample?.drafts ?? []).filter(({ id }) => !drafts.some((draft) => draft.id === id))];

    useLayoutEffect(() => {
        if (!draftFocusRequest) return;
        editor.current?.scrollIntoView({ block: "start", behavior: "instant" });
        summaryField.current?.focus({ preventScroll: true });
    }, [draftFocusRequest]);

    useEffect(() => {
        if (!feedback) return;
        const timeout = window.setTimeout(() => {
            setFeedback((current) => current === feedback ? null : current);
        }, feedback.error ? 5000 : 3000);
        return () => window.clearTimeout(timeout);
    }, [feedback]);

    useEffect(() => {
        if (scope) return;
        const backlogKeys = [backlogStorageKey(storageEmail, slug), legacySprintStorageKey(storageEmail, slug)];
        function onStorage(event) {
            if (!sample && (!event.key || backlogKeys.includes(event.key))) setBacklog(readBacklogState(storageEmail, slug, isSampleProject, shared));
            if (!event.key || event.key.startsWith(prefix)) setDrafts(readReportDrafts(prefix));
        }
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, [storageEmail, slug, shared, isSampleProject, prefix, sample, scope]);

    useEffect(() => {
        if (!connected) return;
        const controller = new AbortController();
        if (scope) {
            loadLiveReportSources(scope, timezone, controller.signal).then(({ backlog: currentBacklog, ...result }) => {
                if (controller.signal.aborted) return;
                setBacklog(currentBacklog);
                setSources({ attempt, ...result });
            });
            return () => controller.abort();
        }
        Promise.allSettled([requestGanttSchedule(slug, { signal: controller.signal }), requestControlTowerAlerts(slug, controller.signal)])
            .then(([schedule, alerts]) => {
                if (controller.signal.aborted) return;
                const snapshot = schedule.status === "fulfilled" ? schedule.value.snapshot : null;
                const alertRows = alerts.status === "fulfilled" && Array.isArray(alerts.value.alerts) ? alerts.value.alerts : null;
                const useLocalAlerts = Boolean(snapshot && alerts.status === "fulfilled" && alerts.value.status === 404);
                setSources({ attempt, snapshot, alerts: alertRows, useLocalAlerts, asOf: new Date().toISOString(), problems: [
                    ...(!snapshot ? ["Could not load Gantt schedule."] : []),
                    ...(!alertRows && !useLocalAlerts ? ["Could not load Control Tower alerts."] : []),
                ] });
            });
        return () => controller.abort();
    }, [attempt, connected, scope, slug, timezone]);

    useEffect(() => {
        if (!connected) return;
        const controller = new AbortController();
        const request = scope ? requestLiveReports(scope, { signal: controller.signal }) : requestReports(slug, { signal: controller.signal });
        request.then((result) => {
            if (controller.signal.aborted) return;
            setReportSource({ attempt: reportAttempt, status: result.status, error: result.error,
                items: Array.isArray(result.data) ? result.data.map(scope ? liveReportPresentation : savedProjectReport) : [] });
        }).catch(() => {
            if (!controller.signal.aborted) setReportSource({ attempt: reportAttempt, error: "Could not load project reports. Try again.", items: [] });
        });
        return () => controller.abort();
    }, [connected, reportAttempt, scope, slug]);

    const keyFor = ({ key, sequence }) => key ?? `${isSampleProject ? "SCRUM" : project.projectKey}-${sequence}`;
    const localAlerts = !connected || sources?.useLocalAlerts;
    const history = connected ? sources?.snapshot?.scheduleHistory : backlog.scheduleHistory;
    const facts = {
        period, asOf: sources?.asOf ?? now.toISOString(),
        approved: approvedWork(backlog, period, timezone, keyFor),
        sprints: completedSprints(backlog.sprints, period, timezone),
        alerts: reportAlerts(backlog, sources?.alerts, !localAlerts, now, timezone, keyFor),
        alertSource: localAlerts ? "Backlog" : sources?.alerts ? "Control Tower" : null,
        schedule: reportSchedule(history, sources?.snapshot?.forecast, sample?.committedDeadline ?? project.committedDeadline),
    };

    function changePeriod(change) {
        change();
        setEditing(null);
        newReportId.current = null;
        setFeedback(null);
    }

    function refresh() {
        setNow(new Date());
        if (!scope) setBacklog(readBacklogState(storageEmail, slug, isSampleProject, shared));
        setAttempt((value) => value + 1);
    }

    function rememberReport(report) {
        setReportSource((previous) => ({ ...previous, items: [
            report, ...previous.items.filter(({ id }) => id !== report.id),
        ] }));
    }

    async function saveDraft(event) {
        event.preventDefault();
        if (!period || loading || reportsLoading || saving || writing.current) return;
        if (!browserOnly) {
            await saveToProject();
            return;
        }
        const id = editing?.id ?? crypto.randomUUID();
        try {
            const persisted = editing && (JSON.parse(localStorage.getItem(prefix + id)) ?? sample?.drafts.find((draft) => draft.id === id));
            if (editing && persisted?.revision !== editing.revision) {
                setEditing(null);
                setFeedback({ error: true, text: "This draft changed in another tab. Save again to keep your notes in a new draft." });
                return;
            }
            const draft = { id, revision: crypto.randomUUID(), period, facts, text: notes, savedAt: new Date().toISOString() };
            localStorage.setItem(prefix + id, JSON.stringify(draft));
            setEditing({ id, revision: draft.revision });
            setDrafts(readReportDrafts(prefix));
            setFeedback({ text: "Draft saved in this browser." });
        } catch {
            setFeedback({ error: true, text: "Could not save the draft. Your notes are still here." });
        }
    }

    async function saveToProject() {
        writing.current = true;
        const id = editing?.server ? editing.id : (newReportId.current ??= crypto.randomUUID());
        setSaving(true);
        setFeedback(null);
        const request = scope ? requestLiveReports : requestReports;
        const mapReport = scope ? liveReportPresentation : savedProjectReport;
        try {
            const { period: savedPeriod, ...snapshot } = facts;
            const current = savedReports.find((report) => report.id === id);
            const result = await request(scope || slug, { method: "PUT", id: editing?.server ? id : undefined, body: {
                id, existing: Boolean(editing?.server), milestoneId: current?.milestoneId, aiJobId: current?.aiJobId, expectedRevision: editing?.server ? editing.revision : 0,
                ...(scope && current && { reportType: current.type, previousContent: current.content }),
                content: { period: savedPeriod, facts: snapshot, text: notes },
            } });
            if (result.latest) {
                rememberReport(mapReport(result.latest));
                setEditing(null);
                newReportId.current = null;
                setFeedback({ error: true, text: "This report changed in another session. Your notes are still here. Save again to keep them in a new draft." });
            } else if (result.data) {
                const report = mapReport(result.data);
                rememberReport(report);
                setEditing({ id: report.id, revision: report.revision, server: true });
                newReportId.current = null;
                setFeedback({ text: "Draft saved to project." });
            } else setFeedback({ error: true, text: result.error });
        } catch {
            setFeedback({ error: true, text: "Could not confirm saving. Your notes are still here. Try again." });
        } finally {
            writing.current = false;
            setSaving(false);
        }
    }

    async function transitionReport(action, options) {
        if (writing.current) return;
        writing.current = true;
        setSaving(true);
        setFeedback(null);
        try {
            const request = scope ? requestLiveReports : requestReports;
            const mapReport = scope ? liveReportPresentation : savedProjectReport;
            const result = await request(scope || slug, { method: "POST", id: preview.id, action,
                body: { expectedRevision: preview.revision, ...options } });
            if (result.data || result.latest) {
                const report = mapReport(result.data ?? result.latest);
                rememberReport(report);
                setPreview(report);
                if (editing?.id === report.id) setEditing(null);
                setFeedback(result.latest ? { error: true, text: result.error }
                    : { text: action === "approve" ? "Report approved." : "Report published." });
            } else setFeedback({ error: true, text: result.error });
        } catch {
            setFeedback({ error: true, text: "Could not confirm the update. Try again." });
        } finally {
            writing.current = false;
            setSaving(false);
        }
    }

    function startDraft(draft) {
        setEditing(draft ? { id: draft.id, revision: draft.revision, server: Boolean(draft.status) } : null);
        newReportId.current = null;
        setNotes(draft?.text ?? emptyText);
        setFeedback(null);
        if (draft) {
            setType(draft.period.type);
            setDate(draft.period.date);
            setSprintId(String(draft.period.sprintId));
        }
        requestDraftFocus((request) => request + 1);
    }

    function openPreview() {
        const saved = savedReports.find(({ id, revision }) => id === editing?.id && revision === editing.revision);
        setFeedback(null);
        setPreview(saved && fields.every(([key]) => saved.text[key] === notes[key])
            ? saved : { period, facts, text: notes });
    }

    const toast = feedback && <ProjectToast title={t(feedback.text)} tone={feedback.error ? "error" : "success"}
        compact={!feedback.error} onDismiss={() => setFeedback(null)} />;

    return <main className={styles.page} aria-label={t("Reports")} id="main-content" tabIndex={-1}>
        <header className={styles.reportHeader}>
            <div className={styles.reportControls} role="group" aria-label={t("Report controls")}>
                <div className={styles.types} role="group" aria-label={t("Report type")}>
                    {reportTypes.map(({ id, label }) => <button type="button" key={id} aria-pressed={id === type} disabled={saving}
                        onClick={() => { if (type !== id) changePeriod(() => setType(id)); }}>{t(label)}</button>)}
                </div>
                {type === "sprint" ? <div className={styles.periodPicker}>
                    <CalendarDays size={15} aria-hidden="true" />
                    <select aria-label="Sprint" value={sprint ? getSprintId(sprint) : ""} disabled={saving || !backlog.sprints.length}
                        onChange={(event) => changePeriod(() => setSprintId(event.target.value))}>
                        {!sprint && <option value="" disabled>{backlog.sprints.length ? "Select a Sprint" : "No sprints available"}</option>}
                        {backlog.sprints.map((entry) => <option key={getSprintId(entry)} value={getSprintId(entry)}>{entry.name}</option>)}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" />
                </div> : <ReportDatePicker date={date} period={period} today={alertDay(now, timezone)}
                    weekly={type === "weekly"} disabled={saving} onChange={(value) => changePeriod(() => setDate(value))} />}
                <div className={`${styles.actions} ${styles.reportActions}`}>
                    <a className={`devsphere-button ${styles.button}`} href="#schedule-comparison"><GitCompareArrows size={15} aria-hidden="true" /> {t("Compare schedules")}</a>
                    <button type="button" className={`devsphere-button ${styles.button} ${styles.primary}`} disabled={saving} onClick={() => startDraft()}>
                        <FilePlus size={15} aria-hidden="true" /> {t("New draft")}
                    </button>
                </div>
            </div>
        </header>
        {sample && <p className={styles.notice}>Sample data · Draft changes are saved separately in this browser.{" "}
            <Link className={styles.sampleBack} href={`${projectHref}?section=reports&sample=0`}>Back to project reports</Link>
        </p>}
        <ReportCharts facts={facts} timezone={timezone} loading={loading} scheduleFailed={connected && !sources?.snapshot} />
        <div className={styles.factsGrid} role="group" aria-label={t("Report overview")}>
                {period ? <PeriodFacts facts={facts} timezone={timezone} /> : <section className={styles.panel}>
                    <h2>{t("Period facts")}</h2><p className={`${styles.emptyState} ${styles.emptyStateFill}`} role="status">
                        {type === "sprint" ? "Select a Sprint with valid dates." : "Select a report date."}
                    </p>
                </section>}
                <CurrentFacts facts={facts} timezone={timezone} projectHref={projectHref} loading={loading}
                    activeSprint={backlog.sprints.find((entry) => sprintStatus(entry) === "ACTIVE")?.name}
                    problems={loading ? [] : sources?.problems} onRefresh={sample ? undefined : refresh} />
        </div>
            <aside className={styles.composer} aria-label={t("Report drafts")}>
                <form className={styles.panel} onSubmit={saveDraft}>
                    <div className={styles.sectionHeading}><div><h2 ref={editor} tabIndex={-1}>{t("Report draft")}</h2>
                        {period && <p className={styles.muted}>{periodLabel(period, locale)} · {t(editing ? "Editing saved draft" : "Draft")}</p>}</div>
                        <span>{t(browserOnly ? "Browser only" : "Project storage")}</span></div>
                    <div className={styles.draftFields}>
                    {fields.map(([key, label, placeholder]) => <div key={key} className={styles.editorField}>
                        <label htmlFor={`${inputId}-${key}`}>{t(label)}</label>
                        <textarea ref={key === "summary" ? summaryField : undefined} id={`${inputId}-${key}`} rows={key === "summary" ? 4 : 3}
                            maxLength={3000} value={notes[key]} placeholder={t(placeholder)} disabled={saving}
                            onChange={(event) => {
                                setNotes((current) => ({ ...current, [key]: event.target.value }));
                                setFeedback(null);
                            }} />
                    </div>)}
                    </div>
                    <div className={`${styles.actions} ${styles.draftFooter}`}>
                        <button type="submit" className={`devsphere-button ${styles.button}`}
                            disabled={!period || loading || saving || reportsLoading || (!browserOnly && Boolean(reportSource?.error))}>
                            <Save size={15} aria-hidden="true" /> {t("Save draft")}
                        </button>
                        <button type="button" className={`devsphere-button ${styles.button} ${styles.primary}`} disabled={!period || loading}
                            onClick={openPreview}><Eye size={15} aria-hidden="true" /> {t("Preview report")}</button>
                    </div>
                </form>
                <section className={styles.panel} aria-label={t(connected ? "Saved reports" : "Saved drafts")}>
                    <div className={styles.sectionHeading}><h2>{t(connected ? "Saved reports" : "Saved drafts")}</h2>
                        <span>{t("{count} total", { count: numbers.format(savedReports.length) })}</span>
                        {connected && <button type="button" className={`devsphere-button ${styles.button}`}
                            disabled={reportsLoading || saving} onClick={() => setReportAttempt((count) => count + 1)}>{t("Refresh reports")}</button>}
                    </div>
                    {reportsLoading && <p role="status" className={styles.muted}>{t("Loading reports…")}</p>}
                    {!reportsLoading && reportSource?.error && <p className={styles.muted}
                        role={browserOnly ? "status" : "alert"}>{reportSource.error}</p>}
                    {savedReports.length ? <ul className={`${styles.drafts} ${styles.scrollableList}`}
                        aria-label={t("Saved report items")} tabIndex={0}>
                        {savedReports.map((draft) => <li key={draft.id} aria-current={editing?.id === draft.id ? "true" : undefined}>
                            <div><strong>{draft.type ? draft.type.toLowerCase().replaceAll("_", " ")
                                : t(reportTypes.find(({ id }) => id === draft.period.type)?.label)} PM report · {periodLabel(draft.period, locale)}</strong>
                            <small className={styles.savedMeta}><span data-status={draft.status}>{t(reportStatuses[draft.status] ?? "Browser draft")}
                                {draft.status === "PUBLISHED" && (draft.visibleToClient ? " · Shared with Client" : " · Internal")}
                            </span> · <time dateTime={draft.savedAt}>{snapshotTime(draft.savedAt, timezone, locale)}</time></small></div>
                            <div className={styles.actions}>
                                {(!draft.status || draft.status === "DRAFT") && <button type="button" className={`devsphere-button ${styles.button}`}
                                    disabled={saving} onClick={() => startDraft(draft)}>{t("Edit draft")}</button>}
                                <button type="button" className={`devsphere-button ${styles.button}`} aria-label={t(draft.status ? "View report" : "View draft")} onClick={() => {
                                    setFeedback(null);
                                    setPreview(draft);
                                }}>{t("Preview")}</button>
                            </div>
                            {draft.status === "PUBLISHED" && <div className={styles.savedDownloads}>
                                <ReportDownloads slug={slug} scope={scope} id={draft.id} onFeedback={setFeedback} />
                            </div>}
                        </li>)}
                    </ul> : !reportsLoading && !reportSource?.error &&
                        <p className={`${styles.emptyState} ${styles.emptyStateFill}`}>
                            {connected ? "No reports saved for this project." : "No drafts saved for this project."}
                        </p>}
                </section>
            </aside>
        <div className={styles.scheduleGroup} role="group" aria-label={t("Schedule details")}>
        <ForecastHistory schedule={facts.schedule} timezone={timezone} loading={loading} scheduleFailed={connected && !sources?.snapshot} />
        <ReportScheduleComparison history={history} loading={loading} timezone={timezone} scheduleFailed={connected && !sources?.snapshot} />
        </div>
        {preview ? <ReportPreview key={preview.id ?? "preview"} slug={slug} scope={scope} preview={preview} timezone={timezone} onClose={() => setPreview(null)}
            toast={toast} onFeedback={setFeedback} busy={saving} onTransition={transitionReport} /> : toast}
    </main>;
}
