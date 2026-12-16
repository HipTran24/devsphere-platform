"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { projectHref } from "../project-routes";
import { ArrowUpRight, CalendarRange, CheckCircle2, GitCompareArrows, LockKeyhole, RefreshCw, Search } from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import LoadingState from "../../../components/ui/LoadingState";
import { useLocale } from "../../appearance/LocaleProvider";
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
    const { t, locale } = useLocale();
    const number = new Intl.NumberFormat(locale);
    const [revision, setRevision] = useState(0);
    const [loaded, setLoaded] = useState(null);
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState("");
    const result = loaded?.revision === revision ? loaded : null;

    useEffect(() => {
        const controller = new AbortController();
        apiFetch(path, { signal: controller.signal, cache: "no-store", redirect: "error" }).then(
            (data) => { if (!controller.signal.aborted) setLoaded({ revision, data }); },
            (error) => { if (!controller.signal.aborted) setLoaded({ revision, error }); },
        );
        return () => controller.abort();
    }, [path, revision]);

    function refresh() {
        setRevision((value) => value + 1);
    }

    const status = result?.error?.status;
    const unavailable = status === 403 || status === 404;
    const hasVersion = Boolean(result?.data?.scheduleVersion);
    const displayTimeZone = hasVersion ? browserScheduleTimeZone(result.data.timeZone) : null;
    const entries = result?.data?.entries ?? [];
    const completed = entries.filter(({ status }) => status === "DONE").length;
    const frozen = entries.filter((entry) => entry.frozen).length;

    return (
        <main className={styles.schedule} id="main-content" tabIndex={-1} aria-labelledby="active-schedule-title">
            <header className={styles.heading}>
                <div className={styles.headingIdentity}>
                    <span className={styles.headingIcon}><CalendarRange size={22} aria-hidden="true" /></span>
                    <div>
                        <h1 id="active-schedule-title">{t("Gantt")}</h1>
                        {hasVersion && <p>{t("Schedule version {version}", {
                            version: number.format(result.data.scheduleVersion.number),
                        })} · {displayTimeZone}</p>}
                    </div>
                </div>
                <div className={styles.actions}>
                    {role === "PM" && slug && hasVersion && <Link href={projectHref(slug, "reports") + "#schedule-comparison"}>
                        <GitCompareArrows size={16} aria-hidden="true" /> {t("Compare versions")}
                    </Link>}
                    <button type="button" onClick={refresh} disabled={!result || unavailable}><RefreshCw size={16} aria-hidden="true" /> {t("Refresh")}</button>
                    {planningHref && !unavailable && <Link className={styles.planningLink} href={planningHref}>
                        {t("Open planning")} <ArrowUpRight size={16} aria-hidden="true" />
                    </Link>}
                </div>
            </header>
            {!result ? <LoadingState variant="list" label={t("Loading schedule…")} /> : result.error ? (
                <ErrorState compact title={t(status === 403 ? "Schedule access denied" : "Could not load the schedule")}
                    message={t(status === 401 ? "Sign in again to view your schedule." : unavailable
                        ? "The schedule is unavailable with your current project access."
                        : status === 429 ? "Too many requests. Wait briefly before trying again."
                        : "Check your connection and try again.")}
                    retryLabel={t("Try again")}
                    onRetry={unavailable || status === 401 ? undefined : refresh} />
            ) : !hasVersion ? (
                <EmptyState compact icon={CalendarRange} title={t("No active schedule")}
                    description={t(role === "PM" ? "Apply an approved plan to schedule project tasks." : "An applied plan will show your scheduled tasks here.")} />
            ) : !entries.length ? (
                <EmptyState compact icon={CalendarRange}
                    title={t(role === "PM" ? "No scheduled tasks" : "No scheduled tasks assigned to you")}
                    description={t(role === "PM" ? "The active schedule has no visible work items." : "Tasks appear here when they are assigned to you in the active schedule.")} />
            ) : (
                <>
                    <dl className={styles.summary} aria-label={t("Active schedule summary")}>
                        <div><dt><CalendarRange size={16} aria-hidden="true" /> {t(role === "PM" ? "Scheduled tasks" : "My scheduled tasks")}</dt>
                            <dd>{number.format(entries.length)}</dd></div>
                        <div><dt><CheckCircle2 size={16} aria-hidden="true" /> {t("Completed")}</dt><dd>{number.format(completed)}</dd></div>
                        <div><dt><LockKeyhole size={16} aria-hidden="true" /> {t("Frozen dates")}</dt><dd>{number.format(frozen)}</dd></div>
                    </dl>
                    <ScheduleTable entries={entries} timeZone={displayTimeZone} search={search} setSearch={setSearch}
                        filter={filter} setFilter={setFilter} slug={slug} />
                </>
            )}
        </main>
    );
}

function ScheduleTable({ entries, timeZone, search, setSearch, filter, setFilter, slug }) {
    const { t, locale } = useLocale();
    const number = new Intl.NumberFormat(locale);
    const rows = filterScheduleEntries(entries, filter, search);
    const axis = activeScheduleAxis(entries);
    const formatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone });
    const tickFormatter = axis && new Intl.DateTimeFormat(locale, {
        timeZone, month: "short", day: "numeric",
        ...(axis.showYear && { year: "numeric" }),
        ...(axis.showTime && { hour: "numeric", minute: "2-digit" }),
    });

    return (
        <section className={styles.panel} aria-labelledby="schedule-timeline-title">
            <div className={styles.filters}>
                <div>
                    <h2 id="schedule-timeline-title">{t("Timeline")}</h2>
                    <p className={styles.resultCount} role="status">{t("{shown} of {total} tasks shown", {
                        shown: number.format(rows.length), total: number.format(entries.length),
                    })}</p>
                </div>
                <div className={styles.filterControls}>
                    <label className={styles.search}>
                        <Search size={16} aria-hidden="true" />
                        <input aria-label={t("Find a work item")} placeholder={t("Search tasks")} type="search"
                            value={search} onChange={(event) => setSearch(event.target.value)} />
                    </label>
                    <label className={styles.srOnly} htmlFor="schedule-status-filter">{t("Status and dates")}</label>
                    <select id="schedule-status-filter" value={filter} onChange={(event) => setFilter(event.target.value)}>
                        <option value="">{t("All tasks")}</option>
                        <option value="TO_DO">{t("To do")}</option>
                        <option value="IN_PROGRESS">{t("In progress")}</option>
                        <option value="IN_REVIEW">{t("In review")}</option>
                        <option value="DONE">{t("Done")}</option>
                        <option value="FROZEN">{t("Frozen dates")}</option>
                    </select>
                    {(filter || search) && <button type="button" onClick={() => { setSearch(""); setFilter(""); }}>{t("Clear filters")}</button>}
                </div>
            </div>
            {rows.length > 0 ? (
                <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("Applied schedule timeline")}>
                    <table>
                        <thead>
                            <tr>
                                <th scope="col" className={styles.workItem}>{t("Work item")}</th>
                                <th scope="col" className={styles.axisHead}>
                                    <span className={styles.srOnly}>{t("Timeline")}</span>
                                    {axis && <div className={styles.ticks} aria-hidden="true">
                                        {axis.ticks.map((tick, index) => <span key={index}>{scheduleDate(tick, tickFormatter)}</span>)}
                                    </div>}
                                </th>
                                <th scope="col">{t("Scheduled start")}</th>
                                <th scope="col">{t("Scheduled finish")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((entry) => (
                                <tr key={entry.workItemId} data-status={entry.status}>
                                    <th scope="row" className={styles.workItem}>
                                        <small>{entry.itemKey}</small>
                                        <strong>{slug
                                            ? <Link href={projectHref(slug, "backlog", { task: entry.workItemId })}>{entry.title}</Link>
                                            : entry.title}</strong>
                                        <span className={styles.taskMeta}>
                                            <span className={styles.statusDot}>{t(scheduleStatus(entry.status))}</span>
                                            {entry.frozen && <span className={styles.frozen}><LockKeyhole size={11} aria-hidden="true" /> {t("Frozen")}</span>}
                                        </span>
                                    </th>
                                    <td className={styles.timeline}>
                                        <ScheduleBar entry={entry} axis={axis} />
                                    </td>
                                    <td><time dateTime={entry.startAt}>{scheduleDate(entry.startAt, formatter)}</time></td>
                                    <td><time dateTime={entry.finishAt}>{scheduleDate(entry.finishAt, formatter)}</time></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <EmptyState compact title={t("No matching tasks")} description={t("Change the status filter or search.")} />}
        </section>
    );
}

function ScheduleBar({ entry, axis }) {
    const bar = scheduleBar(entry, axis);
    if (!bar) return null;
    return (
        <span className={styles.track} aria-hidden="true">
            <span className={styles.bar} data-point={bar.point} data-frozen={entry.frozen}
                style={{ insetInlineStart: `${bar.left}%`, width: `${bar.width}%` }} />
        </span>
    );
}
