"use client";

import { useRef, useState } from "react";
import { Play, RotateCw, ShieldCheck, Trash2 } from "lucide-react";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import { useToolsAction } from "../project/tools/tools-ui";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Administration.module.css";

function OptionalOperationsTelemetry({ onPrepare, reloadSignal }) {
    const { t, formatDateTime, formatNumber } = useLocale();
    const resilience = useResource("/api/v1/admin/operations/resilience", { interval: 0 });
    const cache = useResource("/api/v1/admin/operations/cache/stats", { interval: 0 });
    const outbox = useResource("/api/v1/admin/operations/outbox/stats", { interval: 0 });
    const quartz = useResource("/api/v1/admin/operations/quartz/triggers", { interval: 0 });

    const refreshTelemetry = () => {
        resilience.reload();
        cache.reload();
        outbox.reload();
        quartz.reload();
        reloadSignal?.();
    };

    const hasResilience = Boolean(resilience.data?.breakers?.length);
    const hasCache = Boolean(cache.data);
    const hasOutbox = Boolean(outbox.data?.totalsByStatus);
    const hasQuartz = Boolean(quartz.data?.length);
    if (!hasResilience && !hasCache && !hasOutbox && !hasQuartz) return null;

    return <>
        {hasResilience && <section className={styles.panel} aria-label={t("Circuit breakers")}>
            <div className={styles.panelHeader}><h2>{t("Circuit breakers")}</h2></div>
            <ul className={styles.jobs} role="list">
                {resilience.data.breakers.map((breaker) => <li key={breaker.name}>
                    <div className={styles.jobDetails}>
                        <strong>{breaker.name}</strong>
                        <span>{t("Active calls")}: {formatNumber(breaker.activeCalls)} / {formatNumber(breaker.maxConcurrentCalls)} · {t("Successes")}: {formatNumber(breaker.totalSuccesses)} · {t("Failures")}: {formatNumber(breaker.totalFailures)}</span>
                    </div>
                    <div className={styles.row}>
                        <span className={styles.badge} data-tone={breaker.state === "CLOSED" ? "teal" : breaker.state === "HALF_OPEN" ? "amber" : "danger"}><i aria-hidden="true"/>{t(displayStatus(breaker.state))}</span>
                        {breaker.state !== "CLOSED" && <button type="button" className={styles.button} onClick={() => onPrepare({
                            title: "Reset circuit breaker", name: breaker.name,
                            path: `/api/v1/admin/operations/resilience/${encodeURIComponent(breaker.name)}/reset`,
                            success: "Circuit breaker reset.", onDone: refreshTelemetry,
                        })}><RotateCw size={14} aria-hidden="true"/>{t("Reset")}</button>}
                    </div>
                </li>)}
            </ul>
        </section>}
        {hasCache && <section className={styles.panel} aria-label={t("Cache statistics")}>
            <div className={styles.panelHeader}>
                <h2>{t("Cache statistics")}</h2>
                <button type="button" className={styles.button} onClick={() => onPrepare({
                    title: "Evict all caches",
                    path: "/api/v1/admin/operations/cache/evict",
                    success: "Cache eviction completed.", onDone: refreshTelemetry,
                })}><Trash2 size={14} aria-hidden="true"/>{t("Evict caches")}</button>
            </div>
            <dl className={styles.summaryMetrics}>
                <div><dt>{t("Redis cache")}</dt><dd>{t(cache.data.redisEnabled ? "Enabled" : "Disabled")}</dd></div>
                <div><dt>{t("Hits")}</dt><dd>{formatNumber(cache.data.totalHits)}</dd></div>
                <div><dt>{t("Misses")}</dt><dd>{formatNumber(cache.data.totalMisses)}</dd></div>
                <div><dt>{t("Evictions")}</dt><dd>{formatNumber(cache.data.totalEvictions)}</dd></div>
            </dl>
        </section>}
        {hasOutbox && <section className={styles.panel} aria-label={t("Outbox queue breakdown")}>
            <div className={styles.panelHeader}><h2>{t("Outbox queue breakdown")}</h2></div>
            <dl className={styles.summaryMetrics}>
                {Object.entries(outbox.data.totalsByStatus).map(([state, count]) => (
                    <div key={state}><dt>{t(displayStatus(state))}</dt><dd>{formatNumber(count)}</dd></div>
                ))}
            </dl>
        </section>}
        {hasQuartz && <section className={styles.panel} aria-label={t("Scheduled Quartz triggers")}>
            <div className={styles.panelHeader}><h2>{t("Scheduled Quartz triggers")}</h2></div>
            <ul className={styles.jobs} role="list">
                {quartz.data.map((trigger) => <li key={trigger.jobName}>
                    <div className={styles.jobDetails}>
                        <strong>{trigger.jobName}</strong>
                        {trigger.description && <span>{trigger.description}</span>}
                        <span>{trigger.cronExpression}{trigger.nextFireTime ? ` · ${t("Next run")}: ${formatDateTime(trigger.nextFireTime)}` : ""}</span>
                    </div>
                    <div className={styles.row}>
                        <span>{t(displayStatus(trigger.state))}</span>
                        <button type="button" className={styles.button} onClick={() => onPrepare({
                            title: "Trigger scheduled job", name: trigger.jobName,
                            path: `/api/v1/admin/operations/quartz/triggers/${encodeURIComponent(trigger.jobName)}/trigger`,
                            success: "Scheduled job triggered.", onDone: refreshTelemetry,
                        })}><Play size={14} aria-hidden="true"/>{t("Trigger now")}</button>
                    </div>
                </li>)}
            </ul>
        </section>}
    </>;
}

export default function AdministrationOperations({ webhooks, onChange }) {
    const { t, formatDateTime, formatNumber } = useLocale();
    const [page, setPage] = useState(0);
    const [statusFilter, setStatusFilter] = useState("");
    const endpoint = webhooks ? "/api/v1/admin/webhooks" : "/api/v1/admin/operations/jobs";
    const query = new URLSearchParams({ page, size: 20 });
    if (statusFilter) query.set("status", statusFilter);
    const list = useResource(`${endpoint}?${query}`);
    const backup = useResource(webhooks ? null : "/api/v1/admin/operations/backups");
    const [selection, setSelection] = useState(null);
    const [notice, setNotice] = useState("");
    const dialog = useRef(null);
    const listTitle = useRef(null);
    const noticeRegion = useRef(null);
    const action = useToolsAction();

    function prepare(next) {
        action.clear();
        setNotice("");
        setSelection(next);
        dialog.current.showModal();
    }

    function submit(event) {
        event.preventDefault();
        if (!selection) return;
        action.run((signal) => apiFetch(selection.path, { method: "POST", signal }), () => {
            dialog.current?.close();
            setNotice(selection.success);
            noticeRegion.current?.focus();
            if (selection.onDone) {
                selection.onDone();
                return;
            }
            if (selection.itemId && statusFilter && list.data?.items.length === 1 && page > 0) {
                setPage(page - 1);
            } else {
                list.reload();
            }
            if (!webhooks) backup.reload();
            onChange();
        });
    }

    return <>
        {!webhooks && <section className={styles.panel}>
            <div className={styles.panelHeader}><h2>{t("Backup verification")}</h2>
                <button type="button" className={styles.button} onClick={() => prepare({
                    title: "Verify backup", success: "Backup check requested.", path: "/api/v1/admin/operations/backups/verify",
                })}><ShieldCheck size={16} aria-hidden="true"/>{t("Verify backup")}</button>
            </div>
            <ResourceState resource={backup}>
                {backup.data && <dl className={styles.summaryMetrics}>
                    <div><dt>{t("Status")}</dt><dd>{t(displayStatus(backup.data.status))}</dd></div>
                    <div><dt>{t("Latest encrypted backup")}</dt><dd>{backup.data.latestBackupAt
                        ? formatDateTime(backup.data.latestBackupAt) : t("Unavailable")}</dd></div>
                    <div><dt>{t("Database tables")}</dt><dd>{backup.data.tableCount == null
                        ? "—" : formatNumber(backup.data.tableCount)}</dd></div>
                </dl>}
            </ResourceState>
        </section>}
        <section className={styles.panel} aria-labelledby="operations-results">
            <div className={styles.panelHeader}>
                <h2 id="operations-results" ref={listTitle} tabIndex={-1}>{t(webhooks ? "Recent webhook deliveries" : "Recent background jobs")}</h2>
                <select className={styles.select} aria-label={t("Filter by status")} value={statusFilter} onChange={(event) => {
                    setPage(0);
                    setStatusFilter(event.target.value);
                }}>
                    <option value="">{t("All statuses")}</option>
                    <option value="FAILED">{t("Failed")}</option>
                    {!webhooks ? <>
                        <option value="QUEUED">{t("Queued")}</option>
                        <option value="RUNNING">{t("Running")}</option>
                        <option value="SUCCEEDED">{t("Succeeded")}</option>
                    </> : <>
                        <option value="PROCESSED">{t("Processed")}</option>
                        <option value="RECEIVED">{t("Received")}</option>
                        <option value="IGNORED">{t("Ignored")}</option>
                    </>}
                </select>
            </div>
            <p ref={noticeRegion} tabIndex={-1} role="status" className={styles.status}>{t(notice)}</p>
            <ResourceState resource={list} empty={list.data?.items?.length === 0} emptyTitle={webhooks ? "No deliveries found" : "No jobs found"}>
                <ul className={styles.jobs} role="list">{list.data?.items?.map((item) => {
                    const status = webhooks ? item.processStatus : item.status;
                    const name = t(displayStatus(webhooks ? item.eventType : item.jobKind));
                    const time = webhooks ? item.receivedAt : item.createdAt;
                    const labelId = `operations-item-${item.id}`;
                    return <li key={item.id}>
                        <div className={styles.jobDetails}>
                            <strong id={labelId}>{name}</strong>
                            {webhooks && item.repositoryFullName && <span>{item.repositoryFullName}</span>}
                            {time && <time dateTime={time}>{formatDateTime(time)}</time>}
                        </div>
                        <div className={styles.row}>
                            <span>{t(displayStatus(status))}</span>
                            {status === "FAILED" && <button type="button" className={styles.button} aria-describedby={labelId} onClick={() => prepare({
                                title: webhooks ? "Retry delivery" : "Retry job", name, itemId: item.id,
                                path: `${endpoint}/${encodeURIComponent(item.id)}/${webhooks ? "retry" : "requeue"}`,
                                success: "Retry requested.",
                            })}><RotateCw size={14} aria-hidden="true"/>{t("Retry")}</button>}
                        </div>
                    </li>;
                })}</ul>
            </ResourceState>
            {(page > 0 || list.data?.totalPages > 1) && <nav className={styles.pagination} aria-label={t("Result pages")}>
                <button type="button" className={styles.button} disabled={page === 0 || list.pending} onClick={() => {
                    listTitle.current?.focus();
                    setPage(page - 1);
                }}>{t("Previous")}</button>
                {list.data && <span>{t("Page {page} of {total}", {
                    page: formatNumber(page + 1), total: formatNumber(Math.max(page + 1, list.data.totalPages)),
                })}</span>}
                <button type="button" className={styles.button} disabled={list.pending || !list.data || page + 1 >= list.data.totalPages} onClick={() => {
                    listTitle.current?.focus();
                    setPage(page + 1);
                }}>{t("Next")}</button>
            </nav>}
        </section>
        {!webhooks && <OptionalOperationsTelemetry onPrepare={prepare} reloadSignal={onChange} />}
        <dialog ref={dialog} className={styles.dialog} aria-labelledby="operations-action" onCancel={(event) => {
            if (action.pending) event.preventDefault();
        }}>
            <form className={styles.stack} onSubmit={submit}>
                <h2 id="operations-action">{t(selection?.title || "")}</h2>
                {selection?.name && <p>{selection.name}</p>}
                {action.error && <p role="alert" className={styles.error}>{action.error.message}</p>}
                <div className={styles.row}>
                    <button type="button" className={styles.button} disabled={action.pending} onClick={() => dialog.current.close()}>{t("Cancel")}</button>
                    <button type="submit" className={styles.primaryButton} disabled={action.pending}>{t(action.pending ? "Saving…" : "Confirm")}</button>
                </div>
            </form>
        </dialog>
    </>;
}
