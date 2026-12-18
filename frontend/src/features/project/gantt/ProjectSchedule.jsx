"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { projectHref } from "../project-routes";
import { CalendarRange, CircleAlert, ClipboardList, ExternalLink, LoaderCircle, LockKeyhole, RefreshCw, Search } from "lucide-react";
import EdgeDetailDrawer, { EdgeDetailStage } from "../../../components/ui/EdgeDetailDrawer";
import { useLocale } from "../../appearance/LocaleProvider";
import { apiFetch } from "../../../lib/api-client";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import LoadingState from "../../../components/ui/LoadingState";
import { activeScheduleAxis, browserScheduleTimeZone, filterScheduleEntries, scheduleBar, scheduleDate, scheduleRole, scheduleStatus } from "./active-schedule.js";
import styles from "./ProjectSchedule.module.css";

export default function ProjectSchedule({ workspaceId, projectId, userId, roles, planningHref, slug }) {
    const { t } = useLocale();
    const role = scheduleRole(roles);
    if (!role || !userId || !workspaceId || !projectId) {
        return <main className={styles.schedule} id="main-content" tabIndex={-1}>
            <EmptyState compact title={t("Schedule access required")} description={t("The project schedule is available to project managers and developers.")} />
        </main>;
    }
    return (
        <ActiveSchedule
            key={JSON.stringify([workspaceId, projectId, userId, role])}
            path={`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/schedule`}
            role={role}
            planningHref={role === "PM" ? planningHref : undefined}
            slug={slug}
        />
    );
}

function ActiveSchedule({ path, role, planningHref, slug }) {
    const { t, locale, formatNumber } = useLocale();
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState("");
    const [zoom, setZoom] = useState("fit");
    const [selectedId, setSelectedId] = useState(null);
    const [nowMs, setNowMs] = useState(() => Date.now());
    const load = useCallback(async (signal) => {
        const schedule = await apiFetch(path, { signal, cache: "no-store", redirect: "error" });
        if (!signal.aborted) setNowMs(Date.now());
        return schedule;
    }, [path]);
    const result = useRefreshableResource(load);
    const status = result.error?.status;
    const unavailable = status === 403 || status === 404;
    const hasVersion = Boolean(result.data?.scheduleVersion);
    const displayTimeZone = hasVersion ? browserScheduleTimeZone(result.data.timeZone) : null;
    const summary = useMemo(() => {
        const list = result.data?.entries ?? [];
        return list.reduce((acc, item) => {
            acc.total += 1;
            if (item.frozen) acc.frozen += 1;
            if (item.status === "IN_PROGRESS") acc.inProgress += 1;
            const finishMs = Date.parse(item.finishAt);
            if (item.status !== "DONE" && Number.isFinite(finishMs) && finishMs < nowMs) acc.overdue += 1;
            return acc;
        }, { total: 0, inProgress: 0, frozen: 0, overdue: 0 });
    }, [result.data?.entries, nowMs]);

    const selectedEntry = useMemo(
        () => (result.data?.entries ?? []).find((entry) => entry.workItemId === selectedId) ?? null,
        [result.data?.entries, selectedId],
    );
    const langTag = locale === "vi" ? "vi-VN" : "en-GB";
    const detailFormatter = useMemo(
        () => (displayTimeZone ? new Intl.DateTimeFormat(langTag, { dateStyle: "medium", timeStyle: "short", timeZone: displayTimeZone }) : null),
        [displayTimeZone, langTag],
    );

    return (
        <main className={styles.schedule} id="main-content" tabIndex={-1} aria-labelledby="active-schedule-title">
            <EdgeDetailStage open={Boolean(selectedEntry)} wide>
                <header className={styles.heading}>
                    <div>
                        <div className={styles.titleRow}>
                            <h1 id="active-schedule-title">{t("Gantt")}</h1>
                            <span className={styles.roleTag} data-role={role}>
                                {t(role === "PM" ? "Full project schedule (PM)" : "My assigned schedule (Developer)")}
                            </span>
                        </div>
                        {hasVersion && <p>{t("Schedule version {number} · {timeZone}", {
                            number: formatNumber(result.data.scheduleVersion.number),
                            timeZone: displayTimeZone,
                        })}</p>}
                    </div>
                    <div className={styles.actions}>
                        {planningHref && !unavailable && <Link href={planningHref}>{t("Open planning")}</Link>}
                        <button type="button" onClick={result.reload} disabled={result.loading || unavailable}><RefreshCw size={16} aria-hidden="true" /> {t("Refresh")}</button>
                    </div>
                </header>
                {hasVersion && result.data.entries.length > 0 && (
                    <section className={styles.summaryRow} aria-label={t("Schedule metrics")}>
                        <article className={styles.summaryCard}><ClipboardList size={18} aria-hidden="true" /><span>{t("Scheduled tasks")}</span><strong>{formatNumber(summary.total)}</strong></article>
                        <article className={styles.summaryCard}><LoaderCircle size={18} aria-hidden="true" /><span>{t("In progress")}</span><strong>{formatNumber(summary.inProgress)}</strong></article>
                        <article className={styles.summaryCard}><LockKeyhole size={18} aria-hidden="true" /><span>{t("Frozen dates")}</span><strong>{formatNumber(summary.frozen)}</strong></article>
                        <article className={styles.summaryCard} data-alert={summary.overdue > 0}><CircleAlert size={18} aria-hidden="true" /><span>{t("Overdue")}</span><strong>{formatNumber(summary.overdue)}</strong></article>
                    </section>
                )}
                {result.loading ? <LoadingState variant="list" label={t("Loading schedule…")} /> : result.error ? (
                    <ErrorState compact title={t(status === 403 ? "Schedule access denied" : "Could not load the schedule")}
                        message={t(status === 401 ? "Sign in again to view your schedule." : unavailable
                            ? "The schedule is unavailable with your current project access."
                            : status === 429 ? "Too many requests. Wait briefly before trying again."
                            : "Check your connection and try again.")}
                        onRetry={unavailable || status === 401 ? undefined : result.reload} />
                ) : !hasVersion ? (
                    <EmptyState compact icon={CalendarRange} title={t("No active schedule")}
                        description={t(role === "PM" ? "Apply an approved plan to schedule project tasks." : "An applied plan will show your scheduled tasks here.")} />
                ) : result.data.entries.length === 0 ? (
                    <EmptyState compact icon={CalendarRange}
                        title={t(role === "PM" ? "No scheduled tasks" : "No scheduled tasks assigned to you")}
                        description={t(role === "PM" ? "The active schedule has no visible work items." : "Tasks appear here when they are assigned to you in the active schedule.")} />
                ) : (
                    <ScheduleTable entries={result.data.entries} timeZone={displayTimeZone} locale={locale} nowMs={nowMs}
                        search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} zoom={zoom} setZoom={setZoom} slug={slug}
                        selectedId={selectedId} onSelect={(id) => setSelectedId((prev) => (prev === id ? null : id))} />
                )}

                <EdgeDetailDrawer
                    open={Boolean(selectedEntry)}
                    onClose={() => setSelectedId(null)}
                    badge={selectedEntry?.itemKey || t("Gantt")}
                    caption={t("Scheduled block details")}
                    ariaLabel="Scheduled task details panel"
                >
                    {selectedEntry && (
                        <section className={styles.scheduleDrawer} aria-label={t("Scheduled block details")}>
                            <h2>{selectedEntry.title}</h2>
                            <dl className={styles.scheduleMetaList}>
                                <div>
                                    <dt>{t("Work item")}</dt>
                                    <dd>{selectedEntry.itemKey}</dd>
                                </div>
                                <div>
                                    <dt>{t("Status")}</dt>
                                    <dd>{t(scheduleStatus(selectedEntry.status))}</dd>
                                </div>
                                <div>
                                    <dt>{t("Scheduled start")}</dt>
                                    <dd>{detailFormatter ? scheduleDate(selectedEntry.startAt, detailFormatter) : selectedEntry.startAt}</dd>
                                </div>
                                <div>
                                    <dt>{t("Scheduled finish")}</dt>
                                    <dd>{detailFormatter ? scheduleDate(selectedEntry.finishAt, detailFormatter) : selectedEntry.finishAt}</dd>
                                </div>
                                {selectedEntry.remainingMinutesSnapshot != null && (
                                    <div>
                                        <dt>{t("Remaining estimate")}</dt>
                                        <dd>{formatNumber(selectedEntry.remainingMinutesSnapshot)} min</dd>
                                    </div>
                                )}
                                <div>
                                    <dt>{t("Schedule lock")}</dt>
                                    <dd>{t(selectedEntry.frozen ? "Dates frozen" : "Flexible")}</dd>
                                </div>
                            </dl>
                            {slug && (
                                <Link className={styles.backlogActionLink} href={projectHref(slug, "backlog", { task: selectedEntry.workItemId })}>
                                    <span>{t("Open in Backlog")}</span>
                                    <ExternalLink size={15} aria-hidden="true" />
                                </Link>
                            )}
                        </section>
                    )}
                </EdgeDetailDrawer>
            </EdgeDetailStage>
        </main>
    );
}

function ScheduleTable({ entries, timeZone, locale, nowMs, search, setSearch, filter, setFilter, zoom, setZoom, slug, selectedId, onSelect }) {
    const { t } = useLocale();
    const rows = useMemo(() => filterScheduleEntries(entries, filter, search), [entries, filter, search]);
    const axis = useMemo(() => activeScheduleAxis(entries), [entries]);
    const langTag = locale === "vi" ? "vi-VN" : "en-GB";
    const formatter = useMemo(() => new Intl.DateTimeFormat(langTag, { dateStyle: "medium", timeStyle: "short", timeZone }), [langTag, timeZone]);
    const dayFormat = useMemo(() => new Intl.DateTimeFormat(langTag, { dateStyle: "medium", timeZone }), [langTag, timeZone]);
    const clockFormat = useMemo(() => new Intl.DateTimeFormat(langTag, { timeStyle: "short", timeZone }), [langTag, timeZone]);
    const tickFormatter = useMemo(() => axis && new Intl.DateTimeFormat(langTag, {
        timeZone, month: "short", day: "numeric",
        ...(axis.showYear && { year: "numeric" }),
        ...(axis.showTime && { hour: "numeric", minute: "2-digit" }),
    }), [axis, langTag, timeZone]);
    const todayPercent = useMemo(() => {
        if (!axis) return null;
        const start = Date.parse(axis.start);
        const end = Date.parse(axis.end);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || nowMs < start || nowMs > end) return null;
        return ((nowMs - start) / (end - start)) * 100;
    }, [axis, nowMs]);

    return (
        <div className={styles.panel}>
            <div className={styles.filters}>
                <label>{t("Find a work item")}
                    <span className={styles.search}>
                        <Search size={16} aria-hidden="true" />
                        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
                    </span>
                </label>
                <label>{t("Status and dates")}
                    <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                        <option value="">{t("All tasks")}</option>
                        <option value="TO_DO">{t("To do")}</option>
                        <option value="IN_PROGRESS">{t("In progress")}</option>
                        <option value="IN_REVIEW">{t("In review")}</option>
                        <option value="DONE">{t("Done")}</option>
                        <option value="FROZEN">{t("Frozen dates")}</option>
                    </select>
                </label>
                <label>{t("Timeline scale")}
                    <select value={zoom} onChange={(event) => setZoom(event.target.value)}>
                        <option value="fit">{t("Fit overview")}</option>
                        <option value="weeks">{t("Weeks")}</option>
                        <option value="days">{t("Days")}</option>
                    </select>
                </label>
            </div>
            {rows.length > 0 ? (
                <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("Applied schedule timeline")} data-zoom={zoom}>
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">{t("Work item")}</th>
                                <th scope="col">{t("Status")}</th>
                                <th scope="col">{t("Scheduled start")}</th>
                                <th scope="col">{t("Scheduled finish")}</th>
                                <th scope="col" className={styles.axisHead}>
                                    <span className={styles.srOnly}>{t("Timeline")}</span>
                                    {axis && <div className={styles.ticks} data-detailed={axis.showTime || axis.showYear} aria-hidden="true">
                                        {axis.ticks.map((tick, index) => <span key={index}>{scheduleDate(tick, tickFormatter)}</span>)}
                                    </div>}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((entry) => (
                                <tr
                                    key={entry.workItemId}
                                    className={styles.scheduleRow}
                                    data-done={entry.status === "DONE"}
                                    data-status={entry.status}
                                    data-selected={selectedId === entry.workItemId ? "true" : undefined}
                                    onClick={(event) => {
                                        if (event.target.closest("a")) return;
                                        onSelect?.(entry.workItemId);
                                    }}
                                >
                                    <th scope="row"><small>{entry.itemKey}</small><strong>{slug
                                        ? <Link href={projectHref(slug, "backlog", { task: entry.workItemId })}>{entry.title}</Link>
                                        : entry.title}</strong></th>
                                    <td><span className={styles.taskState}>{t(scheduleStatus(entry.status))}</span>{entry.frozen && <small className={styles.frozen}>{t("Dates frozen")}</small>}</td>
                                    {[[entry.startAt, "Scheduled start"], [entry.finishAt, "Scheduled finish"]].map(([value, label]) => (
                                        <td key={label}>
                                            <span className={styles.mobileLabel} aria-hidden="true">{t(label)}</span>
                                            <time dateTime={value}>
                                                {scheduleDate(value, dayFormat)}
                                                {Number.isFinite(Date.parse(value)) && <span> {scheduleDate(value, clockFormat)}</span>}
                                            </time>
                                        </td>
                                    ))}
                                    <td className={styles.timeline}>
                                        <ScheduleBar entry={entry} axis={axis} todayPercent={todayPercent} formatter={formatter} statusText={t(scheduleStatus(entry.status))} />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <EmptyState compact title={t("No matching tasks")} description={t("Change the status filter or search.")} />}
        </div>
    );
}

function ScheduleBar({ entry, axis, todayPercent, formatter, statusText }) {
    const bar = scheduleBar(entry, axis);
    if (!bar) return null;
    const tip = `${entry.itemKey} · ${entry.title}\n${statusText}\n${scheduleDate(entry.startAt, formatter)} → ${scheduleDate(entry.finishAt, formatter)}`;
    return (
        <span className={styles.track} aria-hidden="true" title={tip}>
            {todayPercent != null && (
                <span className={styles.todayLine} style={{ insetInlineStart: `${todayPercent}%` }} />
            )}
            <span className={styles.bar} data-point={bar.point} data-frozen={entry.frozen} data-status={entry.status}
                style={{ insetInlineStart: `${bar.left}%`, width: `${bar.width}%` }} />
        </span>
    );
}
