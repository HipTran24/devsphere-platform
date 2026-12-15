"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { projectHref } from "../project-routes";
import { CalendarRange, RefreshCw } from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import LoadingState from "../../../components/ui/LoadingState";
import { activeScheduleAxis, browserScheduleTimeZone, filterScheduleEntries, scheduleBar, scheduleDate, scheduleRole, scheduleStatus } from "./active-schedule.js";
import styles from "./ProjectSchedule.module.css";

export default function ProjectSchedule({ workspaceId, projectId, userId, roles, planningHref, slug }) {
    const role = scheduleRole(roles);
    if (!role || !userId || !workspaceId || !projectId) {
        return <main className={styles.schedule} id="main-content" tabIndex={-1}>
            <EmptyState compact title="Schedule access required" description="The project schedule is available to project managers and developers." />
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

    return (
        <main className={styles.schedule} id="main-content" tabIndex={-1} aria-labelledby="active-schedule-title">
            <header className={styles.heading}>
                <div>
                    <h1 id="active-schedule-title">Gantt</h1>
                    {hasVersion && <p>Schedule version {result.data.scheduleVersion.number} · {displayTimeZone}</p>}
                </div>
                <div className={styles.actions}>
                    {planningHref && !unavailable && <Link href={planningHref}>Open planning</Link>}
                    <button type="button" onClick={refresh} disabled={!result || unavailable}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
                </div>
            </header>
            {!result ? <LoadingState variant="list" label="Loading schedule…" /> : result.error ? (
                <ErrorState compact title={status === 403 ? "Schedule access denied" : "Could not load the schedule"}
                    message={status === 401 ? "Sign in again to view your schedule." : unavailable
                        ? "The schedule is unavailable with your current project access."
                        : status === 429 ? "Too many requests. Wait briefly before trying again."
                        : "Check your connection and try again."}
                    onRetry={unavailable || status === 401 ? undefined : refresh} />
            ) : !hasVersion ? (
                <EmptyState compact icon={CalendarRange} title="No active schedule"
                    description={role === "PM" ? "Apply an approved plan to schedule project tasks." : "An applied plan will show your scheduled tasks here."} />
            ) : result.data.entries.length === 0 ? (
                <EmptyState compact icon={CalendarRange}
                    title={role === "PM" ? "No scheduled tasks" : "No scheduled tasks assigned to you"}
                    description={role === "PM" ? "The active schedule has no visible work items." : "Tasks appear here when they are assigned to you in the active schedule."} />
            ) : (
                <ScheduleTable entries={result.data.entries} timeZone={displayTimeZone} search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} slug={slug} />
            )}
        </main>
    );
}

function ScheduleTable({ entries, timeZone, search, setSearch, filter, setFilter, slug }) {
    const rows = filterScheduleEntries(entries, filter, search);
    const axis = activeScheduleAxis(entries);
    const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone });
    const tickFormatter = axis && new Intl.DateTimeFormat(undefined, {
        timeZone, month: "short", day: "numeric",
        ...(axis.showYear && { year: "numeric" }),
        ...(axis.showTime && { hour: "numeric", minute: "2-digit" }),
    });

    return (
        <div className={styles.panel}>
            <div className={styles.filters}>
                <label>Find a work item<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
                <label>Status and dates
                    <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                        <option value="">All tasks</option>
                        <option value="TO_DO">To do</option>
                        <option value="IN_PROGRESS">In progress</option>
                        <option value="IN_REVIEW">In review</option>
                        <option value="DONE">Done</option>
                        <option value="FROZEN">Frozen dates</option>
                    </select>
                </label>
            </div>
            {rows.length > 0 ? (
                <div className={styles.scroll} tabIndex={0} role="region" aria-label="Applied schedule timeline">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Work item</th>
                                <th scope="col">Status</th>
                                <th scope="col">Scheduled start</th>
                                <th scope="col">Scheduled finish</th>
                                <th scope="col" className={styles.axisHead}>
                                    <span className={styles.srOnly}>Timeline</span>
                                    {axis && <div className={styles.ticks} aria-hidden="true">
                                        {axis.ticks.map((tick, index) => <span key={index}>{scheduleDate(tick, tickFormatter)}</span>)}
                                    </div>}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((entry) => (
                                <tr key={entry.workItemId} data-done={entry.status === "DONE"}>
                                    <th scope="row"><small>{entry.itemKey}</small><strong>{slug
                                        ? <Link href={projectHref(slug, "backlog", { task: entry.workItemId })}>{entry.title}</Link>
                                        : entry.title}</strong></th>
                                    <td>{scheduleStatus(entry.status)}{entry.frozen && <small className={styles.frozen}>Dates frozen</small>}</td>
                                    <td><time dateTime={entry.startAt}>{scheduleDate(entry.startAt, formatter)}</time></td>
                                    <td><time dateTime={entry.finishAt}>{scheduleDate(entry.finishAt, formatter)}</time></td>
                                    <td className={styles.timeline}>
                                        <ScheduleBar entry={entry} axis={axis} />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <EmptyState compact title="No matching tasks" description="Change the status filter or search." />}
        </div>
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
