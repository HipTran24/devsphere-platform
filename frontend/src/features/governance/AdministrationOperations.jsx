"use client";

import { useRef, useState } from "react";
import { Eraser, Play, RotateCw, ShieldCheck, Trash2, Zap } from "lucide-react";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import { useToolsAction } from "../project/tools/tools-ui";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import { DonutBreakdownChart, RadialGaugeCard } from "./AdministrationCharts";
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
    const hasOutbox = Boolean(outbox.data?.totalsByStatus && Object.keys(outbox.data.totalsByStatus).length);
    const hasQuartz = Boolean(quartz.data?.length);
    if (!hasResilience && !hasCache && !hasOutbox && !hasQuartz) return null;

    const hits = Number(cache.data?.totalHits) || 0;
    const misses = Number(cache.data?.totalMisses) || 0;
    const totalLookups = hits + misses;
    const hitRatio = totalLookups > 0 ? hits / totalLookups : 0;

    return (
        <>
            {(hasCache || hasOutbox) && (
                <div className={styles.chartsEqual}>
                    {hasCache && (
                        <RadialGaugeCard
                            title="Cache statistics"
                            subtitle={cache.data.redisEnabled ? "Redis distributed cache active" : "In-memory cache telemetry"}
                            ratio={hitRatio}
                            secondaryText="Hit rate"
                            tone="#38bdf8"
                            action={
                                <button
                                    type="button"
                                    className={styles.button}
                                    onClick={() => onPrepare({
                                        title: "Evict all caches",
                                        path: "/api/v1/admin/operations/cache/evict",
                                        success: "Cache eviction completed.",
                                        onDone: refreshTelemetry,
                                    })}
                                >
                                    <Trash2 size={14} aria-hidden="true" />
                                    {t("Evict caches")}
                                </button>
                            }
                            segments={[
                                { label: "Redis cache", value: t(cache.data.redisEnabled ? "Enabled" : "Disabled"), color: cache.data.redisEnabled ? "#34d399" : "#94a3b8" },
                                { label: "Hits", value: hits, color: "#38bdf8" },
                                { label: "Misses", value: misses, color: "#fbbf24" },
                                { label: "Evictions", value: Number(cache.data.totalEvictions) || 0, color: "#818cf8" },
                            ]}
                        />
                    )}
                    {hasOutbox && (
                        <DonutBreakdownChart
                            title="Outbox queue breakdown"
                            subtitle="Transactional outbox state distribution"
                            counts={outbox.data.totalsByStatus}
                            centerLabel="Background jobs"
                        />
                    )}
                </div>
            )}

            {hasResilience && (
                <section className={styles.panel} aria-label={t("Circuit breakers")}>
                    <div className={styles.panelHeader}>
                        <div>
                            <h2>{t("Circuit breakers")}</h2>
                            <p>{t("Concurrency saturation and fault-isolation counters")}</p>
                        </div>
                    </div>
                    <ul className={styles.jobs} role="list">
                        {resilience.data.breakers.map((breaker) => {
                            const maxCalls = Math.max(1, Number(breaker.maxConcurrentCalls) || 1);
                            const activeCalls = Number(breaker.activeCalls) || 0;
                            const loadPct = Math.min(100, Math.round((activeCalls / maxCalls) * 100));
                            return (
                                <li key={breaker.name}>
                                    <div className={styles.jobDetails} style={{ flex: 1 }}>
                                        <strong>{breaker.name}</strong>
                                        <span>
                                            {t("Active calls")}: {formatNumber(activeCalls)} / {formatNumber(breaker.maxConcurrentCalls)}
                                            {" · "}
                                            {t("Successes")}: {formatNumber(breaker.totalSuccesses)}
                                            {" · "}
                                            {t("Failures")}: {formatNumber(breaker.totalFailures)}
                                        </span>
                                        <div className={styles.barTrack} aria-hidden="true" style={{ marginTop: 4, maxWidth: 320 }}>
                                            <div
                                                style={{
                                                    width: `${Math.max(3, loadPct)}%`,
                                                    background: breaker.state === "CLOSED" ? "#34d399" : "#fb7185",
                                                }}
                                            />
                                        </div>
                                    </div>
                                    <div className={styles.row}>
                                        <span
                                            className={styles.badge}
                                            data-tone={breaker.state === "CLOSED" ? "teal" : breaker.state === "HALF_OPEN" ? "amber" : "danger"}
                                        >
                                            <i aria-hidden="true" />
                                            {t(displayStatus(breaker.state))}
                                        </span>
                                        {breaker.state !== "CLOSED" && (
                                            <button
                                                type="button"
                                                className={styles.button}
                                                onClick={() => onPrepare({
                                                    title: "Reset circuit breaker",
                                                    name: breaker.name,
                                                    path: `/api/v1/admin/operations/resilience/${encodeURIComponent(breaker.name)}/reset`,
                                                    success: "Circuit breaker reset.",
                                                    onDone: refreshTelemetry,
                                                })}
                                            >
                                                <RotateCw size={14} aria-hidden="true" />
                                                {t("Reset")}
                                            </button>
                                        )}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            )}

            {hasQuartz && (
                <section className={styles.panel} aria-label={t("Scheduled Quartz triggers")}>
                    <div className={styles.panelHeader}>
                        <div>
                            <h2>{t("Scheduled Quartz triggers")}</h2>
                            <p>{t("Automated platform cron schedules and manual execution")}</p>
                        </div>
                    </div>
                    <ul className={styles.jobs} role="list">
                        {quartz.data.map((trigger) => (
                            <li key={trigger.jobName}>
                                <div className={styles.jobDetails}>
                                    <strong>{trigger.jobName}</strong>
                                    {trigger.description && <span>{trigger.description}</span>}
                                    <span>
                                        {trigger.cronExpression}
                                        {trigger.nextFireTime ? ` · ${t("Next run")}: ${formatDateTime(trigger.nextFireTime)}` : ""}
                                    </span>
                                </div>
                                <div className={styles.row}>
                                    <span className={styles.badge} data-tone="blue">
                                        <i aria-hidden="true" />
                                        {t(displayStatus(trigger.state))}
                                    </span>
                                    <button
                                        type="button"
                                        className={styles.button}
                                        onClick={() => onPrepare({
                                            title: "Trigger scheduled job",
                                            name: trigger.jobName,
                                            path: `/api/v1/admin/operations/quartz/triggers/${encodeURIComponent(trigger.jobName)}/trigger`,
                                            success: "Scheduled job triggered.",
                                            onDone: refreshTelemetry,
                                        })}
                                    >
                                        <Play size={14} aria-hidden="true" />
                                        {t("Trigger now")}
                                    </button>
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </>
    );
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

    return (
        <>
            {!webhooks && (
                <section className={styles.panel}>
                    <div className={styles.panelHeader}>
                        <div>
                            <h2>{t("Backup verification & maintenance")}</h2>
                            <p>{t("Encrypted PostgreSQL backup integrity, queue dispatch, and retention controls")}</p>
                        </div>
                        <div className={styles.row}>
                            <button
                                type="button"
                                className={styles.button}
                                onClick={() => prepare({
                                    title: "Verify backup",
                                    success: "Backup check requested.",
                                    path: "/api/v1/admin/operations/backups/verify",
                                })}
                            >
                                <ShieldCheck size={16} aria-hidden="true" />
                                {t("Verify backup")}
                            </button>
                            <button
                                type="button"
                                className={styles.button}
                                onClick={() => prepare({
                                    title: "Dispatch queued jobs",
                                    success: "Queue dispatch requested.",
                                    path: "/api/v1/admin/operations/jobs/dispatch",
                                })}
                            >
                                <Zap size={15} aria-hidden="true" />
                                {t("Dispatch queue")}
                            </button>
                            <button
                                type="button"
                                className={styles.button}
                                onClick={() => prepare({
                                    title: "Purge expired operational data",
                                    success: "Retention purge completed.",
                                    path: "/api/v1/admin/operations/maintenance/purge-expired",
                                })}
                            >
                                <Eraser size={15} aria-hidden="true" />
                                {t("Purge expired")}
                            </button>
                        </div>
                    </div>
                    <ResourceState resource={backup}>
                        {backup.data && (
                            <div className={styles.healthGrid}>
                                <div className={styles.healthCard}>
                                    <span>{t("Status")}</span>
                                    <span
                                        className={styles.badge}
                                        data-tone={backup.data.status === "VERIFIED" || backup.data.status === "HEALTHY" ? "teal" : "amber"}
                                    >
                                        <i aria-hidden="true" />
                                        {t(displayStatus(backup.data.status))}
                                    </span>
                                </div>
                                <div className={styles.healthCard}>
                                    <span>{t("Latest encrypted backup")}</span>
                                    <strong>
                                        {backup.data.latestBackupAt ? formatDateTime(backup.data.latestBackupAt) : t("Unavailable")}
                                    </strong>
                                </div>
                                <div className={styles.healthCard}>
                                    <span>{t("Database tables")}</span>
                                    <strong>
                                        {backup.data.tableCount == null ? "—" : formatNumber(backup.data.tableCount)}
                                    </strong>
                                </div>
                            </div>
                        )}
                    </ResourceState>
                </section>
            )}

            <section className={styles.panel} aria-labelledby="operations-results">
                <div className={styles.panelHeader}>
                    <h2 id="operations-results" ref={listTitle} tabIndex={-1}>
                        {t(webhooks ? "Recent webhook deliveries" : "Recent background jobs")}
                    </h2>
                    <select
                        className={styles.select}
                        aria-label={t("Filter by status")}
                        value={statusFilter}
                        onChange={(event) => {
                            setPage(0);
                            setStatusFilter(event.target.value);
                        }}
                    >
                        <option value="">{t("All statuses")}</option>
                        <option value="FAILED">{t("Failed")}</option>
                        {!webhooks ? (
                            <>
                                <option value="QUEUED">{t("Queued")}</option>
                                <option value="RUNNING">{t("Running")}</option>
                                <option value="SUCCEEDED">{t("Succeeded")}</option>
                            </>
                        ) : (
                            <>
                                <option value="PROCESSED">{t("Processed events")}</option>
                                <option value="RECEIVED">{t("Received events")}</option>
                                <option value="IGNORED">{t("Ignored events")}</option>
                            </>
                        )}
                    </select>
                </div>

                <p ref={noticeRegion} tabIndex={-1} role="status" className={styles.status}>{t(notice)}</p>

                <ResourceState
                    resource={list}
                    empty={list.data?.items?.length === 0}
                    emptyTitle={webhooks ? "No deliveries found" : "No jobs found"}
                >
                    <ul className={styles.jobs} role="list">
                        {list.data?.items?.map((item) => {
                            const status = webhooks ? item.processStatus : item.status;
                            const name = t(displayStatus(webhooks ? item.eventType : item.jobKind));
                            const time = webhooks ? item.receivedAt : item.createdAt;
                            const labelId = `operations-item-${item.id}`;
                            const tone = status === "FAILED" ? "danger" : status === "SUCCEEDED" || status === "SUCCESS" || status === "PROCESSED" ? "teal" : status === "RUNNING" || status === "RECEIVED" ? "blue" : "amber";
                            return (
                                <li key={item.id}>
                                    <div className={styles.jobDetails}>
                                        <strong id={labelId}>{name}</strong>
                                        {webhooks && item.repositoryFullName && <span>{item.repositoryFullName}</span>}
                                        {time && <time dateTime={time}>{formatDateTime(time)}</time>}
                                    </div>
                                    <div className={styles.row}>
                                        <span className={styles.badge} data-tone={tone}>
                                            <i aria-hidden="true" />
                                            {t(displayStatus(status))}
                                        </span>
                                        {status === "FAILED" && (
                                            <button
                                                type="button"
                                                className={styles.button}
                                                aria-describedby={labelId}
                                                onClick={() => prepare({
                                                    title: webhooks ? "Retry delivery" : "Retry job",
                                                    name,
                                                    itemId: item.id,
                                                    path: `${endpoint}/${encodeURIComponent(item.id)}/${webhooks ? "retry" : "requeue"}`,
                                                    success: "Retry requested.",
                                                })}
                                            >
                                                <RotateCw size={14} aria-hidden="true" />
                                                {t("Retry")}
                                            </button>
                                        )}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </ResourceState>

                {(page > 0 || list.data?.totalPages > 1) && (
                    <nav className={styles.pagination} aria-label={t("Result pages")}>
                        <button
                            type="button"
                            className={styles.button}
                            disabled={page === 0 || list.pending}
                            onClick={() => {
                                listTitle.current?.focus();
                                setPage(page - 1);
                            }}
                        >
                            {t("Previous")}
                        </button>
                        {list.data && (
                            <span>
                                {t("Page {page} of {total}", {
                                    page: formatNumber(page + 1),
                                    total: formatNumber(Math.max(page + 1, list.data.totalPages)),
                                })}
                            </span>
                        )}
                        <button
                            type="button"
                            className={styles.button}
                            disabled={list.pending || !list.data || page + 1 >= list.data.totalPages}
                            onClick={() => {
                                listTitle.current?.focus();
                                setPage(page + 1);
                            }}
                        >
                            {t("Next")}
                        </button>
                    </nav>
                )}
            </section>

            {!webhooks && <OptionalOperationsTelemetry onPrepare={prepare} reloadSignal={onChange} />}

            <dialog
                ref={dialog}
                className={styles.dialog}
                aria-labelledby="operations-action"
                onCancel={(event) => {
                    if (action.pending) event.preventDefault();
                }}
            >
                <form className={styles.stack} onSubmit={submit}>
                    <h2 id="operations-action">{t(selection?.title || "")}</h2>
                    {selection?.name && <p>{selection.name}</p>}
                    {action.error && <p role="alert" className={styles.error}>{action.error.message}</p>}
                    <div className={styles.row}>
                        <button type="button" className={styles.button} disabled={action.pending} onClick={() => dialog.current.close()}>
                            {t("Cancel")}
                        </button>
                        <button type="submit" className={styles.primaryButton} disabled={action.pending}>
                            {t(action.pending ? "Saving…" : "Confirm")}
                        </button>
                    </div>
                </form>
            </dialog>
        </>
    );
}
