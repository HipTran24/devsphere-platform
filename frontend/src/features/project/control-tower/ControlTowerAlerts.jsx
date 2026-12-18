import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, Calendar, Check, Clock, History, RefreshCw, UserRound, WandSparkles, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import ProjectAIAction from "../ai/ProjectAIAction";
import WorkDetailPicker from "../backlog/WorkDetailPicker";
import { requestGanttCriticalPath, requestGanttSchedule, requestScheduleProposal } from "../gantt/gantt-backend";
import { dateDay, dayLabel } from "../gantt/gantt-schedule";
import { alertSeverities, alertStatuses, alertTypes } from "./alert-lifecycle";
import { alertScheduleInput } from "./alert-schedule-input";
import { workItemAncestors } from "./graph-filters";
import styles from "./ControlTowerAlerts.module.css";

const blankFilters = {
    type: "", severity: "", sprint: "", epic: "", story: "", assignee: "",
    taskStatus: "", alertStatus: "", task: "", dueFrom: "", dueTo: "",
};
const option = (value) => ({ value, label: value });
const impactExclusionLabels = {
    cycle: "Circular dependency",
    unavailable: "Missing task or predecessor",
    unscheduled: "Incomplete dates in dependency chain",
    "fixed-conflict": "Conflicting frozen dates",
};

function formatDate(date, locale = "en") {
    const day = dateDay(date);
    return Number.isFinite(day) ? dayLabel(day, true, locale) : "Unavailable";
}

function SelectFilter({ label, value, options, onChange, t }) {
    return (
        <label>
            {t(label)}
            <select value={value} onChange={(event) => onChange(event.target.value)}>
                <option value="">{t("All")}</option>
                {options.map(({ value: optValue, label: optLabel }) => (
                    <option key={optValue} value={optValue}>{optLabel}</option>
                ))}
            </select>
        </label>
    );
}

function AlertCard({ itemKey, title, label, severity, assignee, avatar, status, selected, onClick }) {
    const bars = { Low: 1, Medium: 2, High: 3, Critical: 3 }[severity] ?? 0;
    return (
        <button type="button" className={styles.alertCard} aria-current={selected ? "true" : undefined} onClick={onClick}>
            <span className={styles.cardMark} aria-hidden="true">+</span>
            <span className={styles.cardMark} aria-hidden="true">+</span>
            <span className={styles.cardHeader}>
                <span className={styles.cardIdentity}>{itemKey} <span aria-hidden="true">·</span> <strong>{label}</strong></span>
                <span className={styles.cardSeverity}>
                    <span className={styles.cardBars} aria-hidden="true">
                        {[1, 2, 3].map((bar) => <span key={bar} data-filled={bar <= bars} />)}
                    </span>
                    {severity}
                </span>
            </span>
            <strong className={styles.cardTitle} title={title}>{title}</strong>
            <span className={styles.cardFooter}>
                <span className={styles.cardAssignee}>
                    {avatar}
                    <span className={styles.cardAssigneeName} title={assignee}>{assignee}</span>
                </span>
                <span className={styles.cardStatus}>{status}</span>
            </span>
        </button>
    );
}

function LiveAlertCard({
    row,
    itemKey,
    assignee,
    avatar,
    status,
    selected,
    aiScope,
    canExplainAlerts,
    canManageAlerts,
    quickPendingId,
    onSelect,
    onQuickStatus,
    t,
}) {
    const bars = { Low: 1, Medium: 2, High: 3, Critical: 3 }[row.severity] ?? 0;
    const alertTitle = row.alertTitle ?? row.item.title;
    const busy = quickPendingId === row.id;

    return (
        <article className={`${styles.alertCard} ${styles.liveAlertCard}`} aria-current={selected ? "true" : undefined}>
            <span className={styles.cardMark} aria-hidden="true">+</span>
            <span className={styles.cardMark} aria-hidden="true">+</span>
            <div className={styles.cardHeader}>
                <span className={styles.cardIdentity}>{itemKey} <span aria-hidden="true">·</span> <strong>{row.label}</strong></span>
                <span className={styles.cardSeverity}>
                    <span className={styles.cardBars} aria-hidden="true">
                        {[1, 2, 3].map((bar) => <span key={bar} data-filled={bar <= bars} />)}
                    </span>
                    {t(row.severity)}
                </span>
            </div>
            <h3 className={styles.cardTitle} title={alertTitle}>{alertTitle}</h3>
            <div className={styles.cardFooter}>
                <span className={styles.cardAssignee}>
                    {avatar}
                    <span className={styles.cardAssigneeName} title={assignee}>{assignee}</span>
                </span>
                <span className={styles.cardStatus}>{t(status)}</span>
            </div>
            <div className={styles.liveCardActions}>
                <button type="button" onClick={onSelect}>{t("Inspect alert")}</button>
                {canManageAlerts && row.rawStatus === "NEW" && (
                    <button type="button" disabled={busy} onClick={() => onQuickStatus?.(row, "ACKNOWLEDGED")}>
                        {t("Acknowledge")}
                    </button>
                )}
                {canManageAlerts && row.rawStatus !== "RESOLVED" && (
                    <button type="button" disabled={busy} onClick={() => onQuickStatus?.(row, "RESOLVED")}>
                        {t("Resolve")}
                    </button>
                )}
                {canExplainAlerts && aiScope && (
                    <ProjectAIAction scope={aiScope} type="ALERT_EXPLAIN" targetId={row.alertId} />
                )}
            </div>
        </article>
    );
}

function AlertList({
    rows,
    log,
    items,
    assignees,
    sprints,
    keyFor,
    onSelect,
    selectedId,
    filters,
    setFilters,
    live = false,
    aiScope,
    canExplainAlerts = false,
    canManageAlerts = false,
    quickPendingId = null,
    onQuickStatus,
}) {
    const { t } = useLocale();
    const byId = new Map(items.map((item) => [item.id, item]));
    const change = (field) => (value) => setFilters((previous) => ({ ...previous, [field]: value }));
    const workItemOptions = (type) => items.filter((item) => item.type === type)
        .map((item) => ({ value: item.id, label: `${keyFor(item)} · ${item.title}` }));
    const severityList = live ? ["Low", "Medium", "High", "Critical"] : Object.values(alertSeverities);
    const controls = [
        ["type", "Alert type", Object.entries(alertTypes).map(([value, label]) => ({ value, label: t(label) }))],
        ["severity", "Severity", severityList.map((val) => ({ value: val, label: t(val) }))],
        ["sprint", "Sprint", sprints.map(({ name }) => option(name))],
        ["epic", "Epic", workItemOptions("Epic")],
        ["story", "Story", workItemOptions("Story")],
        ["assignee", "Assignee", [{ value: "unassigned", label: t("Unassigned") },
            ...assignees.choices.map((person) => ({ value: person.id, label: person.displayName }))]],
        ["taskStatus", "Task status", [...new Set(rows.map(({ item }) => item.status || "To do"))].map(option)],
        ["alertStatus", "Alert status", alertStatuses.map((st) => ({ value: st, label: t(st) }))],
    ];
    const query = filters.task.trim().toLowerCase();
    const filtered = rows.filter((row) => {
        const { id, item, type, severity, alertTitle } = row;
        const parents = workItemAncestors(item, byId);
        return (!query || `${keyFor(item)} ${item.title} ${alertTitle ?? ""}`.toLowerCase().includes(query))
            && (!filters.type || filters.type === type)
            && (!filters.severity || filters.severity === severity)
            && (!filters.sprint || filters.sprint === item.sprint)
            && (!filters.epic || filters.epic === parents.get("Epic"))
            && (!filters.story || filters.story === parents.get("Story"))
            && (!filters.assignee || filters.assignee === (assignees.idFor(item) ?? "unassigned"))
            && (!filters.taskStatus || filters.taskStatus === (item.status || "To do"))
            && (!filters.alertStatus || filters.alertStatus === (log[id]?.status ?? "New"))
            && (!filters.dueFrom || (item.dueDate && item.dueDate >= filters.dueFrom))
            && (!filters.dueTo || (item.dueDate && item.dueDate <= filters.dueTo));
    });

    return (
        <>
            <label className={styles.field}>
                {t("Task")}
                <input
                    type="search"
                    placeholder={t("Search by name or ID")}
                    value={filters.task}
                    onChange={(event) => change("task")(event.target.value)}
                />
            </label>
            <details className={styles.filterBox}>
                <summary>{t("Filters")}</summary>
                <div className={styles.fields}>
                    {controls.map(([field, label, options]) => (
                        <SelectFilter key={field} label={label} value={filters[field]} options={options} onChange={change(field)} t={t} />
                    ))}
                    <label>{t("Due from")}<input type="date" value={filters.dueFrom} onChange={(event) => change("dueFrom")(event.target.value)} /></label>
                    <label>{t("Due to")}<input type="date" value={filters.dueTo} onChange={(event) => change("dueTo")(event.target.value)} /></label>
                </div>
                <button type="button" className={styles.button} onClick={() => setFilters(blankFilters)}>{t("Clear filters")}</button>
            </details>
            {filtered.length ? (
                <ul className={styles.list}>
                    {filtered.map((row) => {
                        const { item, id, label, severity, active } = row;
                        const person = assignees.byId.get(assignees.idFor(item));
                        const assigneeName = person?.displayName || item.assignee;
                        const avatar = (
                            <span
                                className={styles.cardAvatar}
                                aria-hidden="true"
                                style={assigneeName ? avatarStyle(person ?? { displayName: assigneeName }) : undefined}
                            >
                                {assigneeName ? avatarInitials(assigneeName) : <UserRound size={11} />}
                            </span>
                        );
                        const statusText = `${log[id]?.status ?? "New"}${active ? "" : " · Cleared"}`;
                        return (
                            <li key={id}>
                                {live ? (
                                    <LiveAlertCard
                                        row={row}
                                        itemKey={keyFor(item)}
                                        assignee={assigneeName || t("Unassigned")}
                                        avatar={avatar}
                                        status={log[id]?.status ?? "New"}
                                        selected={id === selectedId}
                                        aiScope={aiScope}
                                        canExplainAlerts={canExplainAlerts}
                                        canManageAlerts={canManageAlerts}
                                        quickPendingId={quickPendingId}
                                        onSelect={() => onSelect(row)}
                                        onQuickStatus={onQuickStatus}
                                        t={t}
                                    />
                                ) : (
                                    <AlertCard
                                        itemKey={keyFor(item)}
                                        title={item.title}
                                        label={label}
                                        severity={severity}
                                        assignee={assigneeName || "Unassigned"}
                                        avatar={avatar}
                                        selected={id === selectedId}
                                        status={statusText}
                                        onClick={() => onSelect(row)}
                                    />
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className={styles.muted}>
                    {t(rows.length ? "No alerts match these filters." : "No alerts in this project.")}
                </p>
            )}
        </>
    );
}

function LiveAlertImpact({ row, path, byId, keyFor, slug, planningHref, canManageAlerts, liveApi, onSelectTask }) {
    const { locale, t, formatNumber } = useLocale();
    const router = useRouter();
    const [analysis, setAnalysis] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [optimizing, setOptimizing] = useState(false);
    const [optimizeError, setOptimizeError] = useState("");
    const [proposalResult, setProposalResult] = useState(null);

    const workItemId = !row.item._virtual ? row.item.id : null;
    const baseProposalHref = planningHref || `/w/${encodeURIComponent(slug)}/projects?section=planning`;

    useEffect(() => {
        if (!liveApi || !workItemId) return undefined;
        const controller = new AbortController();
        setLoading(true);
        setError("");
        liveApi.analyzeImpact(workItemId, 480, controller.signal).then((data) => {
            if (!controller.signal.aborted) setAnalysis(data);
        }).catch((err) => {
            if (!controller.signal.aborted && err?.status !== 404) {
                setError(err?.message || t("Schedule analysis could not be loaded."));
            }
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, [liveApi, workItemId, t]);

    async function handleOptimize() {
        if (!liveApi || !canManageAlerts || optimizing) return;
        setOptimizing(true);
        setOptimizeError("");
        try {
            const res = await liveApi.reschedule();
            setProposalResult(res);
            if (res?.proposalId) {
                const separator = baseProposalHref.includes("?") ? "&" : "?";
                router.push(`${baseProposalHref}${separator}proposal=${encodeURIComponent(res.proposalId)}`);
            }
        } catch (err) {
            setOptimizeError(err?.message || t("A schedule draft could not be created. Try again."));
        } finally {
            setOptimizing(false);
        }
    }

    return (
        <section className={styles.section} aria-label={t("Impact")}>
            <h3>{t("Impact")}</h3>
            {path?.edges?.length ? (
                <ul className={styles.path}>
                    {path.edges.map(({ from, to }) => {
                        const fromItem = byId.get(from);
                        const toItem = byId.get(to);
                        if (!fromItem || !toItem) return null;
                        return (
                            <li key={JSON.stringify([from, to])}>
                                <span>{keyFor(fromItem)} →</span>
                                <button className={styles.button} type="button" onClick={() => onSelectTask(to)}>
                                    {keyFor(toItem)} · {toItem.title}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className={styles.muted}>{t("No downstream tasks.")}</p>
            )}
            {loading && <p className={styles.muted} role="status">{t("Loading schedule analysis…")}</p>}
            {analysis && (
                <dl className={styles.impactMetrics} aria-label={t("Schedule analysis")}>
                    <div>
                        <dt>{t("Task slack")}</dt>
                        <dd>{formatNumber(analysis.targetTotalSlackMinutes ?? 0)} min</dd>
                    </div>
                    <div>
                        <dt>{t("Project finish delay")}</dt>
                        <dd>{formatNumber(analysis.projectEtaDelayMinutes ?? 0)} min</dd>
                    </div>
                    <div className={styles.impactMetricWide}>
                        <dt>{t("Shifts deadline")}</dt>
                        <dd>{t(analysis.shiftsProjectDeadline ? "Yes" : "No")}</dd>
                    </div>
                    {Array.isArray(analysis.affectedTasks) && analysis.affectedTasks.length > 0 && (
                        <div className={styles.impactMetricWide}>
                            <dt>{t("Affected tasks")}</dt>
                            <dd>{analysis.affectedTasks.map((task) => task.itemKey).join(", ")}</dd>
                        </div>
                    )}
                </dl>
            )}
            {error && <p role="status" className={styles.muted}>{error}</p>}
            {optimizeError && <p role="alert" className={styles.syncProblem}>{optimizeError}</p>}
            {proposalResult && (
                <p role="status" className={styles.muted}>
                    {t("Forecast finish")}: {proposalResult.forecastFinish ? formatDate(String(proposalResult.forecastFinish).slice(0, 10), locale) : t("Unavailable")}
                </p>
            )}
            <div className={styles.impactActions}>
                {canManageAlerts && row.active && (
                    <button
                        type="button"
                        className={`${styles.button} ${styles.primaryAction}`}
                        disabled={optimizing}
                        onClick={handleOptimize}
                    >
                        <WandSparkles size={14} aria-hidden="true" />
                        {t(optimizing ? "Optimizing…" : "Optimize schedule")}
                    </button>
                )}
                <Link className={styles.impactProposalLink} href={baseProposalHref}>
                    {t("Schedule proposals")} <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
            </div>
        </section>
    );
}

function AlertImpact({ row, path, byId, keyFor, slug, connected, onSelectTask, items, sprints, assignees, today }) {
    const router = useRouter();
    const [analysisState, setAnalysisState] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const [working, setWorking] = useState(false);
    const [optimizationError, setOptimizationError] = useState("");
    const optimizationRequest = useRef(null);
    const result = connected && analysisState?.path === path ? analysisState.result : null;
    const loading = connected && !result;
    const hasMetrics = Boolean(result?.slack || result?.forecast?.finish || result?.milestones?.length || result?.draftImpact);
    const { id } = row.item;
    const proposalHref = `/w/${encodeURIComponent(slug)}/projects?section=gantt&focus=proposals`;
    useEffect(() => () => optimizationRequest.current?.abort(), []);

    useEffect(() => {
        if (!connected) return undefined;
        const controller = new AbortController();
        const signal = controller.signal;
        const receive = (res) => { if (!signal.aborted) setAnalysisState({ path, result: res }); };
        async function load() {
            try {
                const { snapshot, error } = await requestGanttSchedule(slug, { signal });
                if (!snapshot) {
                    receive({ error: error || "Schedule analysis could not be loaded." });
                    return;
                }
                if (!snapshot.criticalPathImpact || !snapshot.tasks.some((task) => task.id === id)) {
                    receive({ unavailable: true });
                    return;
                }
                const [analysis, proposal] = await Promise.allSettled([
                    requestGanttCriticalPath(slug, snapshot.revision, snapshot.tasks.map((task) => task.id), signal),
                    snapshot.scheduleProposals ? requestScheduleProposal(slug, undefined, undefined, signal) : null,
                ]);
                if (signal.aborted) return;
                const draft = proposal.status === "fulfilled" && proposal.value?.revision === snapshot.revision
                    ? proposal.value.draft : null;
                const affectedMilestoneIds = new Set(snapshot.tasks.filter((task) => path.ids.has(task.id)).map((task) => task.milestoneId));
                const calculation = analysis.status === "fulfilled" ? analysis.value : null;
                const scheduleKeys = new Map(snapshot.tasks.map((task) => [task.id, task.key]));
                const exclusions = calculation?.result?.analysis.excluded ?? [];
                receive({
                    snapshot: snapshot.scheduleProposals ? snapshot : null,
                    analysisVersion: calculation?.result?.version,
                    analysisRevision: calculation?.result?.revision,
                    error: calculation?.error ?? (!calculation?.result ? "Schedule analysis could not be loaded." : null),
                    slack: calculation?.result?.analysis.items[id],
                    missingDates: snapshot.tasks.filter((task) => !task.plannedStart || !task.plannedEnd).map((task) => task.key),
                    exclusions: exclusions.map(({ reason, itemIds }) => ({
                        reason, keys: itemIds.map((itemId) => scheduleKeys.get(itemId) ?? itemId),
                    })),
                    forecast: snapshot.forecast,
                    milestones: (snapshot.milestones ?? []).filter((milestone) => affectedMilestoneIds.has(milestone.id)),
                    draftImpact: draft?.baseRevision === snapshot.revision && draft.rows.some((task) => path.ids.has(task.taskId))
                        ? draft.impact : null,
                });
            } catch {
                receive({ error: "Schedule analysis could not be loaded." });
            }
        }
        void load();
        return () => controller.abort();
    }, [attempt, connected, id, path, slug]);

    async function optimize() {
        if (!result?.snapshot || optimizationRequest.current || !row.active) return;
        const input = alertScheduleInput({ taskId: id, today, snapshot: result.snapshot, items, sprints, assignees });
        if (input.error) {
            setOptimizationError(input.error);
            return;
        }
        const controller = new AbortController();
        optimizationRequest.current = controller;
        setOptimizationError("");
        setWorking(true);
        try {
            const proposal = await requestScheduleProposal(slug, "optimize-proposal", input, controller.signal);
            if (controller.signal.aborted) return;
            if (proposal.draft) {
                router.push(proposalHref);
                return;
            }
            setOptimizationError(proposal.error || "A schedule draft could not be created. Try again.");
            if (proposal.snapshot && proposal.snapshot.revision !== result.snapshot.revision) {
                setAnalysisState(null);
                setAttempt((previous) => previous + 1);
            }
        } catch {
            if (!controller.signal.aborted) setOptimizationError("Could not confirm the draft. Open Schedule proposals to check before trying again.");
        } finally {
            optimizationRequest.current = null;
            if (!controller.signal.aborted) setWorking(false);
        }
    }

    if (!connected) {
        return (
            <section className={styles.section} aria-label="Impact">
                <h3>Impact</h3>
                {path.edges.length ? (
                    <ul className={styles.path}>
                        {path.edges.map(({ from, to }) => (
                            <li key={JSON.stringify([from, to])}>
                                <span>{keyFor(byId.get(from))} →</span>
                                <button className={styles.button} type="button" onClick={() => onSelectTask(to)}>
                                    {keyFor(byId.get(to))} · {byId.get(to).title}
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>No downstream tasks.</p>
                )}
                <dl className={styles.facts}>
                    <dt>Slack</dt><dd>Insufficient data</dd>
                    <dt>Forecast finish</dt><dd>Insufficient data</dd>
                    <dt>Linked milestones</dt><dd>Insufficient data</dd>
                </dl>
                <Link className={styles.button} href={proposalHref}>
                    Review schedule proposal <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
            </section>
        );
    }

    return (
        <section className={styles.section} aria-label="Impact">
            <h3>Impact</h3>
            {path.edges.length ? (
                <ul className={styles.path}>
                    {path.edges.map(({ from, to }) => (
                        <li key={JSON.stringify([from, to])}>
                            <span>{keyFor(byId.get(from))} →</span>
                            <button className={styles.button} type="button" onClick={() => onSelectTask(to)}>
                                {keyFor(byId.get(to))} · {byId.get(to).title}
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className={styles.muted}>No downstream tasks.</p>
            )}
            {loading && <p className={styles.muted} role="status">Loading schedule analysis…</p>}
            {hasMetrics && (
                <dl className={styles.impactMetrics} aria-label="Schedule analysis">
                    <div>
                        <dt>Slack</dt>
                        <dd>{result.slack ? `${result.slack.days} ${result.slack.days === 1 ? "day" : "days"}` : "Unavailable"}</dd>
                    </div>
                    <div>
                        <dt>Forecast finish</dt>
                        <dd>{result.forecast?.finish ? `${formatDate(result.forecast.finish)}${result.forecast.partial ? " · Partial" : ""}` : "Unavailable"}</dd>
                    </div>
                    <div className={styles.impactMetricWide}>
                        <dt>Linked milestones</dt>
                        <dd>{result.milestones?.map(({ name }) => name).join(", ") || (result.milestones ? "None" : "Unavailable")}</dd>
                    </div>
                    {result.draftImpact && (
                        <div className={styles.impactMetricWide}>
                            <dt>Draft forecast</dt>
                            <dd>{formatDate(result.draftImpact.current.finish)} → {formatDate(result.draftImpact.proposed.finish)}</dd>
                        </div>
                    )}
                </dl>
            )}
            {Number.isSafeInteger(result?.analysisRevision) && (
                <p className={styles.impactVersion}>
                    {result.analysisVersion == null ? "No saved schedule version" : `Schedule v${result.analysisVersion}`}
                    {" · "}Revision {result.analysisRevision}
                </p>
            )}
            {!loading && (result?.error || !hasMetrics) && (
                <div className={styles.impactStatus}>
                    <div role="status">
                        <strong>{hasMetrics ? "Schedule analysis incomplete" : "Schedule analysis unavailable"}</strong>
                        <p>{result?.error || "Slack, forecast and milestone data are unavailable for this task."}</p>
                    </div>
                    {(result?.error || result?.unavailable) && (
                        <button
                            className={styles.button}
                            type="button"
                            onClick={() => {
                                setAnalysisState(null);
                                setAttempt((previous) => previous + 1);
                            }}
                        >
                            Retry analysis
                        </button>
                    )}
                </div>
            )}
            {(result?.exclusions?.length > 0 || result?.missingDates?.length > 0) && (
                <div className={styles.impactNotice}>
                    <strong>Partial analysis</strong>
                    {result.missingDates.length > 0 && <p>Missing planned dates · {result.missingDates.join(", ")}</p>}
                    {result.exclusions.length > 0 && (
                        <ul className={styles.impactExclusions}>
                            {result.exclusions.map(({ reason, keys }) => (
                                <li key={JSON.stringify([reason, keys])}>
                                    {impactExclusionLabels[reason] ?? "Excluded from analysis"} · {keys.join(", ")}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
            {optimizationError && <p role="alert">{optimizationError}</p>}
            <div className={styles.impactActions}>
                {row.active && connected && (
                    <button
                        type="button"
                        className={`${styles.button} ${styles.primaryAction}`}
                        disabled={!result?.snapshot || working}
                        onClick={optimize}
                    >
                        <WandSparkles size={14} aria-hidden="true" /> {working ? "Optimizing…" : "Optimize schedule"}
                    </button>
                )}
                <Link className={styles.impactProposalLink} href={proposalHref}>
                    Review schedule proposal <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
            </div>
        </section>
    );
}

function AlertEvents({ events }) {
    const { t, formatDateTime } = useLocale();
    return events.length ? (
        <ol className={styles.events}>
            {events.toReversed().map((event, index) => (
                <li key={`${event.status}-${event.at}-${index}`}>
                    <div className={styles.eventHeading}>
                        <strong>{t(event.status)} · {event.ownerName}</strong>
                        <time dateTime={event.at} title={formatDateTime(event.at)}>{formatDateTime(event.at)}</time>
                    </div>
                    <small>{event.actor} · {formatDateTime(event.at)}</small>
                    {event.note && <p>{event.note}</p>}
                </li>
            ))}
        </ol>
    ) : (
        <p className={styles.muted}>{t("No actions yet.")}</p>
    );
}

function AlertEvidence({ row }) {
    const { locale, t } = useLocale();
    const overdue = row.type === "overdue";
    return (
        <section className={styles.evidenceSection} aria-label={t("Evidence")}>
            <h3>{t("Evidence")}</h3>
            <div className={styles.evidence} data-overdue={overdue}>
                <dl>
                    <div>
                        <dt><Clock size={12} aria-hidden="true" />{t(overdue ? "Delay status" : "Block status")}</dt>
                        <dd data-overdue={overdue}>{overdue ? (row.evidence[0] ?? row.label) : row.label}</dd>
                    </div>
                    <div>
                        <dt><Calendar size={12} aria-hidden="true" />{t("Target deadline")}</dt>
                        <dd>{row.item.dueDate ? `${t("Due")} ${formatDate(row.item.dueDate, locale)}` : t("Not set")}</dd>
                    </div>
                </dl>
            </div>
            {!overdue && row.evidence.map((reason) => <p key={reason}>{reason}</p>)}
        </section>
    );
}

function AlertDetail({
    row,
    record,
    assignees,
    keyFor,
    path,
    byId,
    slug,
    connected,
    items,
    sprints,
    today,
    onImpact,
    onSelectTask,
    onTransition,
    loading,
    live = false,
    liveApi,
    planningHref,
    aiScope,
    canExplainAlerts = false,
    canManageAlerts = true,
}) {
    const { t, formatDateTime } = useLocale();
    const impactTarget = useRef(null);
    const noteLabel = useId();
    const [selectedOwner, setSelectedOwner] = useState(null);
    const [note, setNote] = useState("");
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    const [savedStatus, setSavedStatus] = useState("");
    const status = record?.status ?? "New";
    const alertVersion = row.revision ?? status;
    const owner = selectedOwner?.version === alertVersion ? selectedOwner.value : (record?.owner ?? "");
    const nextStatus = alertStatuses[alertStatuses.indexOf(status) + 1];
    const count = record?.events.length ?? 0;
    const displayTitle = live ? (row.alertTitle ?? row.item.title) : row.item.title;

    useEffect(() => {
        if (!savedStatus) return undefined;
        const timer = window.setTimeout(() => setSavedStatus(""), 1400);
        return () => window.clearTimeout(timer);
    }, [savedStatus]);

    useEffect(() => {
        if (path) impactTarget.current?.scrollIntoView({ block: "nearest" });
    }, [path]);

    async function advance(event) {
        event.preventDefault();
        setPending(true);
        const problem = await onTransition(row, status, owner, note);
        setPending(false);
        setError(problem || "");
        if (!problem) {
            setNote("");
            setSavedStatus(nextStatus);
        }
    }

    return (
        <>
            <div className={`${styles.body} ${styles.detailBody}`}>
                <div className={styles.summary}>
                    <p className={styles.rowMeta}>
                        <span>{keyFor(row.item)} · {row.label}</span>
                        <span>{t(row.severity)} {t("severity")}</span>
                    </p>
                    <div className={styles.summaryTitle}>
                        <h3>{displayTitle}</h3>
                        <span className={styles.summaryStatus} role="status" aria-label={t("Alert status")}>{t(status)}</span>
                    </div>
                    {!row.active && <small className={styles.muted}>{t("Condition cleared")}</small>}
                    {live && canExplainAlerts && aiScope && (
                        <div className={styles.liveCardActions}>
                            <ProjectAIAction scope={aiScope} type="ALERT_EXPLAIN" targetId={row.alertId} />
                        </div>
                    )}
                </div>
                <AlertEvidence row={row} />
                <section className={styles.section} aria-label={t("Alert workflow")}>
                    <div className={styles.sectionHeading}>
                        <h3>{t("Alert workflow")}</h3>
                        <p className={styles.muted}>{t(live || connected ? "Saved on the server" : "Saved in this browser")}</p>
                    </div>
                    {error && <p role="alert" className={styles.syncProblem}>{error}</p>}
                    {live && !canManageAlerts ? (
                        <p className={styles.muted}>{t("Project managers can update alert status.")}</p>
                    ) : nextStatus ? (
                        <form onSubmit={advance} className={styles.workflow}>
                            <div className={styles.ownerField}>
                                <span><UserRound size={13} aria-hidden="true" /> {t("Alert owner")}</span>
                                <div className={styles.ownerSelect}>
                                    <WorkDetailPicker
                                        label={t("Alert owner")}
                                        variant="assignee"
                                        searchLabel={t("Search people")}
                                        value={owner}
                                        emptyOption={{
                                            value: "",
                                            label: t("Current PM"),
                                            icon: <span className={styles.cardAvatar} aria-hidden="true"><UserRound size={11} /></span>,
                                        }}
                                        currentOption={owner ? { value: owner, label: t("Unavailable owner") } : undefined}
                                        options={assignees.choices.map((person) => ({
                                            value: person.id,
                                            label: person.displayName || person.email,
                                            email: person.email,
                                            showEmail: person.showEmail,
                                            icon: (
                                                <span className={styles.cardAvatar} style={avatarStyle(person)} aria-hidden="true">
                                                    {avatarInitials(person.displayName || person.email)}
                                                </span>
                                            ),
                                        }))}
                                        onChange={(value) => setSelectedOwner({ version: alertVersion, value })}
                                        disabled={pending}
                                    />
                                </div>
                            </div>
                            <label>
                                <span id={noteLabel}>{t("Note")}</span>
                                <textarea
                                    aria-labelledby={noteLabel}
                                    rows={3}
                                    maxLength={500}
                                    required={!live && nextStatus === "Resolved"}
                                    placeholder={t(nextStatus === "Resolved" ? "Describe how the alert was resolved" : "Add a note")}
                                    value={note}
                                    disabled={pending}
                                    onChange={(event) => setNote(event.target.value)}
                                />
                            </label>
                            <div className={styles.workflowActions}>
                                <button className={`${styles.button} ${styles.primaryAction}`} disabled={pending || loading} type="submit">
                                    {t(nextStatus === "Acknowledged" ? "Acknowledge" : nextStatus === "In progress" ? "Start work" : "Resolve alert")}
                                </button>
                                <span className={styles.savedFeedback} role="status">
                                    {savedStatus && <><Check size={14} aria-hidden="true" /> {t(savedStatus)}</>}
                                </span>
                            </div>
                        </form>
                    ) : (
                        <>
                            <p role="status" className={styles.resolved}><Check size={14} aria-hidden="true" /> {t("Resolved")}</p>
                            {note && (
                                <label className={styles.retainedNote}>
                                    <span id={noteLabel}>{t("Your unsaved note")}</span>
                                    <textarea aria-labelledby={noteLabel} rows={3} value={note} readOnly />
                                </label>
                            )}
                        </>
                    )}
                </section>
                <section className={styles.section} aria-label={t("Alert history")}>
                    <div className={styles.sectionHeading}>
                        <h3><History size={14} aria-hidden="true" /> {t("History")}</h3>
                        <small className={styles.muted}>{count} {t(count === 1 ? "action" : "actions")}</small>
                    </div>
                    <AlertEvents events={record?.events ?? []} />
                    {record?.previous?.length > 0 && (
                        <details>
                            <summary>{t("Previous alerts")}</summary>
                            {record.previous.toReversed().map((events, index) => (
                                <details key={`${events.at(-1).at}-${index}`}>
                                    <summary>{t("Resolved")} · {formatDateTime(events.at(-1).at)}</summary>
                                    <AlertEvents events={events} />
                                </details>
                            ))}
                        </details>
                    )}
                </section>
                {path && (
                    <div ref={impactTarget}>
                        {live ? (
                            <LiveAlertImpact
                                row={row}
                                path={path}
                                byId={byId}
                                keyFor={keyFor}
                                slug={slug}
                                planningHref={planningHref}
                                canManageAlerts={canManageAlerts}
                                liveApi={liveApi}
                                onSelectTask={onSelectTask}
                            />
                        ) : (
                            <AlertImpact
                                row={row}
                                path={path}
                                byId={byId}
                                keyFor={keyFor}
                                slug={slug}
                                connected={connected}
                                items={items}
                                sprints={sprints}
                                assignees={assignees}
                                today={today}
                                onSelectTask={onSelectTask}
                            />
                        )}
                    </div>
                )}
            </div>
            <footer className={styles.detailFooter}>
                <button type="button" className={styles.button} aria-expanded={Boolean(path)} onClick={onImpact}>
                    <ArrowDownRight size={14} aria-hidden="true" /> {t(path ? "Hide impact" : "View impact")}
                </button>
                <span>{keyFor(row.item)}{row.overdueDays ? ` · ${row.overdueDays}d late` : ` · ${row.label}`}</span>
            </footer>
        </>
    );
}

export default function ControlTowerAlerts({
    rows,
    row,
    log,
    onSelect,
    onBack,
    onClose,
    loading,
    hasSnapshot,
    sync,
    onRefresh,
    live = false,
    liveApi,
    planningHref,
    aiScope,
    canExplainAlerts = false,
    canManageAlerts = true,
    evaluating = false,
    onEvaluateAlerts,
    quickPendingId = null,
    onQuickStatus,
    graphSummary,
    ...props
}) {
    const { t, formatDateTime, formatNumber } = useLocale();
    const heading = useId();
    const panel = useRef(null);
    const [filters, setFilters] = useState(blankFilters);
    const [lastSelectedId, setLastSelectedId] = useState(null);

    useEffect(() => {
        if (!live || row?.id) {
            panel.current?.focus();
        }
    }, [live, row?.id]);

    return (
        <aside
            ref={panel}
            tabIndex={-1}
            className={styles.panel}
            aria-labelledby={heading}
            data-impact={Boolean(props.path)}
            data-detail={Boolean(row)}
            onKeyDown={(event) => {
                if (event.key === "Escape" && !event.currentTarget.querySelector(":popover-open")) onClose();
            }}
        >
            {row && (
                <span className={styles.detailCorners} aria-hidden="true">
                    <span>+</span><span>+</span><span>+</span><span>+</span>
                </span>
            )}
            <header>
                {row && (
                    <button type="button" className={styles.button} aria-label={t("Back to alerts")} onClick={onBack}>
                        <ArrowLeft size={15} aria-hidden="true" />
                    </button>
                )}
                <h2 id={heading}>{t(row ? "Alert details" : "Alerts")}</h2>
                <button type="button" className={styles.button} aria-label={t("Close alerts")} onClick={onClose}>
                    <X size={15} aria-hidden="true" />
                </button>
            </header>
            {row ? (
                <AlertDetail
                    key={row.id}
                    row={row}
                    record={log[row.id]}
                    loading={loading}
                    live={live}
                    liveApi={liveApi}
                    planningHref={planningHref}
                    aiScope={aiScope}
                    canExplainAlerts={canExplainAlerts}
                    canManageAlerts={canManageAlerts}
                    {...props}
                />
            ) : (
                <div className={styles.body}>
                    {live && (
                        <div className={styles.sync}>
                            <div className={styles.syncHeader}>
                                <div>
                                    <strong>{t("Project alerts")}</strong>
                                    {graphSummary && (
                                        <p className={styles.muted}>
                                            {formatNumber(graphSummary.criticalTasksCount ?? 0)} {t("critical")} · {formatNumber(graphSummary.projectMakespanMinutes ?? 0)} min
                                        </p>
                                    )}
                                </div>
                                {canExplainAlerts && onEvaluateAlerts && (
                                    <button
                                        type="button"
                                        className={styles.button}
                                        disabled={loading || evaluating}
                                        onClick={onEvaluateAlerts}
                                    >
                                        <RefreshCw size={12} aria-hidden="true" />
                                        {t(evaluating ? "Evaluating…" : "Evaluate alerts")}
                                    </button>
                                )}
                            </div>
                            {loading && !hasSnapshot && (
                                <p role="status" className={styles.muted}>{t("Loading alerts…")}</p>
                            )}
                            {!loading && sync?.problem && (
                                <div role="alert" className={styles.syncProblem}>
                                    <p>{sync.problem.message}</p>
                                </div>
                            )}
                        </div>
                    )}
                    {!live && props.connected && (
                        <div className={styles.sync}>
                            <div className={styles.syncHeader}>
                                <div>
                                    <strong>{t("Shared project alerts")}</strong>
                                    {hasSnapshot && sync?.lastSuccess && (
                                        <p className={styles.muted}>
                                            {t("Last synced")} <time dateTime={sync.lastSuccess.toISOString()}>{formatDateTime(sync.lastSuccess)}</time>
                                        </p>
                                    )}
                                </div>
                                <button type="button" className={styles.button} disabled={loading} onClick={onRefresh}>
                                    {t(loading && hasSnapshot ? "Refreshing…" : "Refresh alerts")}
                                </button>
                            </div>
                            {loading && (
                                <p role="status" className={styles.muted}>
                                    {t(hasSnapshot ? "Refreshing alerts…" : "Loading alerts…")}
                                </p>
                            )}
                            {!loading && sync?.problem && (
                                <div role="alert" className={styles.syncProblem}>
                                    <p>{sync.problem.message}</p>
                                    {hasSnapshot && <p>{t("Showing the last successful sync. Alerts may be out of date.")}</p>}
                                    {sync.problem.status === 401 && <Link href="/login">{t("Sign in again")}</Link>}
                                </div>
                            )}
                        </div>
                    )}
                    {((live && hasSnapshot) || (!live && (!props.connected || hasSnapshot))) && (
                        <AlertList
                            rows={rows}
                            log={log}
                            selectedId={lastSelectedId}
                            onSelect={(alert) => {
                                setLastSelectedId(alert.id);
                                onSelect(alert);
                            }}
                            filters={filters}
                            setFilters={setFilters}
                            live={live}
                            aiScope={aiScope}
                            canExplainAlerts={canExplainAlerts}
                            canManageAlerts={canManageAlerts}
                            quickPendingId={quickPendingId}
                            onQuickStatus={onQuickStatus}
                            {...props}
                        />
                    )}
                </div>
            )}
        </aside>
    );
}
