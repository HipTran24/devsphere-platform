import Link from "next/link";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, Calendar, Check, Clock, History, UserRound, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import WorkDetailPicker from "../backlog/WorkDetailPicker";
import { requestGanttCriticalPath, requestGanttSchedule, requestScheduleProposal } from "../gantt/gantt-backend";
import { dateDay, dayLabel } from "../gantt/gantt-schedule";
import { alertStatuses, alertTypes } from "./alert-lifecycle";
import { workItemAncestors } from "./graph-filters";
import styles from "./ControlTowerAlerts.module.css";

const blankFilters = {
    type: "", severity: "", sprint: "", epic: "", story: "", assignee: "",
    taskStatus: "", alertStatus: "", task: "", dueFrom: "", dueTo: "",
};
const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const option = (value) => ({ value, label: value });
const impactExclusionLabels = {
    cycle: "Circular dependency",
    unavailable: "Missing task or predecessor",
    unscheduled: "Incomplete dates in dependency chain",
    "fixed-conflict": "Conflicting frozen dates",
};

function formatDate(date) {
    const day = dateDay(date);
    return Number.isFinite(day) ? dayLabel(day, true) : "Unavailable";
}

function SelectFilter({ label, value, options, onChange }) {
    return <label>{label}
        <select value={value} onChange={(event) => onChange(event.target.value)}>
            <option value="">All</option>
            {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
    </label>;
}

function AlertCard({ itemKey, title, label, severity, assignee, avatar, status, selected, onClick }) {
    const bars = { Low: 1, Medium: 2, High: 3 }[severity] ?? 0;
    return <button type="button" className={styles.alertCard} aria-current={selected ? "true" : undefined} onClick={onClick}>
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
    </button>;
}

function AlertList({ rows, log, items, assignees, sprints, keyFor, onSelect, selectedId, filters, setFilters }) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const change = (field) => (value) => setFilters((previous) => ({ ...previous, [field]: value }));
    const workItemOptions = (type) => items.filter((item) => item.type === type)
        .map((item) => ({ value: item.id, label: `${keyFor(item)} · ${item.title}` }));
    const controls = [
        ["type", "Alert type", Object.entries(alertTypes).map(([value, label]) => ({ value, label }))],
        ["severity", "Severity", ["Medium", "High"].map(option)],
        ["sprint", "Sprint", sprints.map(({ name }) => option(name))],
        ["epic", "Epic", workItemOptions("Epic")],
        ["story", "Story", workItemOptions("Story")],
        ["assignee", "Assignee", [{ value: "unassigned", label: "Unassigned" },
            ...assignees.choices.map((person) => ({ value: person.id, label: person.displayName }))]],
        ["taskStatus", "Task status", [...new Set(rows.map(({ item }) => item.status || "To do"))].map(option)],
        ["alertStatus", "Alert status", alertStatuses.map(option)],
    ];
    const query = filters.task.trim().toLowerCase();
    const filtered = rows.filter(({ id, item, type, severity }) => {
        const parents = workItemAncestors(item, byId);
        return (!query || `${keyFor(item)} ${item.title}`.toLowerCase().includes(query))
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

    return <>
        <label className={styles.field}>Task
            <input type="search" placeholder="Search by name or ID" value={filters.task}
                onChange={(event) => change("task")(event.target.value)} />
        </label>
        <details className={styles.filterBox}>
            <summary>Filters</summary>
            <div className={styles.fields}>
                {controls.map(([field, label, options]) => <SelectFilter key={field} label={label}
                    value={filters[field]} options={options} onChange={change(field)} />)}
                <label>Due from<input type="date" value={filters.dueFrom} onChange={(event) => change("dueFrom")(event.target.value)} /></label>
                <label>Due to<input type="date" value={filters.dueTo} onChange={(event) => change("dueTo")(event.target.value)} /></label>
            </div>
            <button type="button" className={styles.button} onClick={() => setFilters(blankFilters)}>Clear filters</button>
        </details>
        {filtered.length ? <ul className={styles.list}>
            {filtered.map((row) => {
                const { item, id, label, severity, active } = row;
                const person = assignees.byId.get(assignees.idFor(item));
                const assigneeName = person?.displayName || item.assignee;
                const avatar = <span className={styles.cardAvatar} aria-hidden="true"
                    style={assigneeName ? avatarStyle(person ?? { displayName: assigneeName }) : undefined}>
                    {assigneeName ? avatarInitials(assigneeName) : <UserRound size={11} />}
                </span>;
                return <li key={id}>
                    <AlertCard itemKey={keyFor(item)} title={item.title} label={label} severity={severity}
                        assignee={assigneeName || "Unassigned"} avatar={avatar} selected={id === selectedId}
                        status={`${log[id]?.status ?? "New"}${active ? "" : " · Cleared"}`} onClick={() => onSelect(row)} />
                </li>;
            })}
        </ul> : <p className={styles.muted}>{rows.length ? "No alerts match these filters." : "No alerts in this project."}</p>}
    </>;
}

function AlertImpact({ row, path, byId, keyFor, slug, connected, onSelectTask }) {
    const [analysisState, setAnalysisState] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const result = connected && analysisState?.path === path ? analysisState.result : null;
    const { id } = row.item;

    useEffect(() => {
        if (!connected) return;
        const controller = new AbortController();
        const signal = controller.signal;
        const receive = (result) => { if (!signal.aborted) setAnalysisState({ path, result }); };
        async function load() {
            try {
                const { snapshot } = await requestGanttSchedule(slug, { signal });
                if (!snapshot?.criticalPathImpact || !snapshot.tasks.some((task) => task.id === id)) {
                    receive({ error: "Schedule analysis is unavailable for this task." });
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

    return <section className={styles.section} aria-label="Impact">
        <h3>Impact</h3>
        {path.edges.length ? <ul className={styles.path}>{path.edges.map(({ from, to }) => <li key={JSON.stringify([from, to])}>
            <span>{keyFor(byId.get(from))} →</span>
            <button className={styles.button} type="button" onClick={() => onSelectTask(to)}>{keyFor(byId.get(to))} · {byId.get(to).title}</button>
        </li>)}</ul> : <p>No downstream tasks.</p>}
        {connected && !result ? <p role="status">Loading schedule analysis…</p> : <dl className={styles.facts}>
            {Number.isSafeInteger(result?.analysisRevision) && <>
                <dt>Schedule version</dt><dd>{result.analysisVersion == null ? "No saved version" : `v${result.analysisVersion}`}</dd>
                <dt>Schedule revision</dt><dd>{result.analysisRevision}</dd>
            </>}
            <dt>Slack</dt><dd>{result?.slack ? `${result.slack.days}d` : "Insufficient data"}</dd>
            <dt>Forecast finish</dt><dd>{result?.forecast?.finish ? `${formatDate(result.forecast.finish)}${result.forecast.partial ? " · Partial" : ""}` : "Insufficient data"}</dd>
            <dt>Linked milestones</dt><dd>{result?.milestones?.map(({ name }) => name).join(", ") || (result?.milestones ? "None" : "Insufficient data")}</dd>
            {result?.draftImpact && <><dt>Draft forecast</dt><dd>{formatDate(result.draftImpact.current.finish)} → {formatDate(result.draftImpact.proposed.finish)}</dd></>}
        </dl>}
        {result?.error && <div className={styles.impactNotice}>
            <p role="status">{result.error}</p>
            <button className={styles.button} type="button" onClick={() => {
                setAnalysisState(null);
                setAttempt((previous) => previous + 1);
            }}>Retry analysis</button>
        </div>}
        {(result?.exclusions?.length > 0 || result?.missingDates?.length > 0) && <div className={styles.impactNotice}>
            <strong>Partial analysis</strong>
            {result.missingDates.length > 0 && <p>Missing planned dates · {result.missingDates.join(", ")}</p>}
            {result.exclusions.length > 0 && <ul className={styles.impactExclusions}>
                {result.exclusions.map(({ reason, keys }) => <li key={JSON.stringify([reason, keys])}>
                    {impactExclusionLabels[reason] ?? "Excluded from analysis"} · {keys.join(", ")}
                </li>)}
            </ul>}
        </div>}
        <Link className={styles.button} href={`/w/${encodeURIComponent(slug)}/projects?section=gantt&focus=proposals`}>
            Review schedule proposal <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
    </section>;
}

function AlertEvents({ events }) {
    return events.length ? <ol className={styles.events}>{events.toReversed().map((event) => <li key={event.status}>
        <div className={styles.eventHeading}>
            <strong>{event.status} · {event.ownerName}</strong>
            <time dateTime={event.at} title={dateTime.format(new Date(event.at))}>{time.format(new Date(event.at))}</time>
        </div>
        <small>{event.actor} · {dateTime.format(new Date(event.at))}</small>
        {event.note && <p>{event.note}</p>}
    </li>)}</ol> : <p className={styles.muted}>No actions yet.</p>;
}

function AlertEvidence({ row }) {
    const overdue = row.type === "overdue";
    return <section className={styles.evidenceSection} aria-label="Evidence">
        <h3>Evidence</h3>
        <div className={styles.evidence} data-overdue={overdue}>
            <dl>
                <div>
                    <dt><Clock size={12} aria-hidden="true" />{overdue ? "Delay status" : "Block status"}</dt>
                    <dd data-overdue={overdue}>{overdue ? row.evidence[0] ?? row.label : row.label}</dd>
                </div>
                <div>
                    <dt><Calendar size={12} aria-hidden="true" />Target deadline</dt>
                    <dd>{row.item.dueDate ? `Due ${formatDate(row.item.dueDate)}` : "Not set"}</dd>
                </div>
            </dl>
        </div>
        {!overdue && row.evidence.map((reason) => <p key={reason}>{reason}</p>)}
    </section>;
}

function AlertDetail({ row, record, assignees, keyFor, path, byId, slug, connected, onImpact, onSelectTask, onTransition }) {
    const impactTarget = useRef(null);
    const [owner, setOwner] = useState(record?.owner ?? "");
    const [note, setNote] = useState("");
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    const [savedStatus, setSavedStatus] = useState("");
    const status = record?.status ?? "New";
    const nextStatus = alertStatuses[alertStatuses.indexOf(status) + 1];
    const count = record?.events.length ?? 0;

    useEffect(() => {
        if (!savedStatus) return;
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

    return <>
        <div className={`${styles.body} ${styles.detailBody}`}>
            <div className={styles.summary}>
                <p className={styles.rowMeta}><span>{keyFor(row.item)} · {row.label}</span><span>{row.severity} severity</span></p>
                <div className={styles.summaryTitle}>
                    <h3>{row.item.title}</h3>
                    <span className={styles.summaryStatus} role="status" aria-label="Alert status">{status}</span>
                </div>
                {!row.active && <small className={styles.muted}>Condition cleared</small>}
            </div>
            <AlertEvidence row={row} />
            <section className={styles.section} aria-label="Alert workflow">
                <div className={styles.sectionHeading}>
                    <h3>Alert workflow</h3>
                    <p className={styles.muted}>Saved in this browser</p>
                </div>
                {nextStatus ? <form onSubmit={advance} className={styles.workflow}>
                    <div className={styles.ownerField}>
                        <span><UserRound size={13} aria-hidden="true" /> Alert owner</span>
                        <div className={styles.ownerSelect}>
                            <WorkDetailPicker label="Alert owner" variant="assignee" searchLabel="Search people" value={owner}
                                emptyOption={{ value: "", label: "Current PM",
                                    icon: <span className={styles.cardAvatar} aria-hidden="true"><UserRound size={11} /></span> }}
                                currentOption={owner ? { value: owner, label: "Unavailable owner" } : undefined}
                                options={assignees.choices.map((person) => ({
                                    value: person.id, label: person.displayName || person.email, email: person.email,
                                    showEmail: person.showEmail,
                                    icon: <span className={styles.cardAvatar} style={avatarStyle(person)} aria-hidden="true">
                                        {avatarInitials(person.displayName || person.email)}
                                    </span>,
                                }))} onChange={setOwner} disabled={pending} />
                        </div>
                    </div>
                    <label>Note<textarea rows={3} maxLength={500} required={nextStatus === "Resolved"} disabled={pending}
                        placeholder={nextStatus === "Resolved" ? "Describe how the alert was resolved" : "Add a note"} value={note}
                        onChange={(event) => setNote(event.target.value)} /></label>
                    {error && <p role="alert">{error}</p>}
                    <div className={styles.workflowActions}>
                        <button className={`${styles.button} ${styles.primaryAction}`} disabled={pending} type="submit">
                            {nextStatus === "Acknowledged" ? "Acknowledge" : nextStatus === "In progress" ? "Start work" : "Resolve alert"}
                        </button>
                        <span className={styles.savedFeedback} role="status">
                            {savedStatus && <><Check size={14} aria-hidden="true" /> {savedStatus}</>}
                        </span>
                    </div>
                </form> : <p role="status" className={styles.resolved}><Check size={14} aria-hidden="true" /> Resolved</p>}
            </section>
            <section className={styles.section} aria-label="Alert history">
                <div className={styles.sectionHeading}>
                    <h3><History size={14} aria-hidden="true" /> History</h3>
                    <small className={styles.muted}>{count} {count === 1 ? "action" : "actions"}</small>
                </div>
                <AlertEvents events={record?.events ?? []} />
                {record?.previous?.length > 0 && <details><summary>Previous alerts</summary>
                    {record.previous.toReversed().map((events, index) => <details key={`${events.at(-1).at}-${index}`}>
                        <summary>Resolved · {dateTime.format(new Date(events.at(-1).at))}</summary>
                        <AlertEvents events={events} />
                    </details>)}
                </details>}
            </section>
            {path && <div ref={impactTarget}>
                <AlertImpact row={row} path={path} byId={byId} keyFor={keyFor} slug={slug}
                    connected={connected} onSelectTask={onSelectTask} />
            </div>}
        </div>
        <footer className={styles.detailFooter}>
            <button type="button" className={styles.button} aria-expanded={Boolean(path)} onClick={onImpact}>
                <ArrowDownRight size={14} aria-hidden="true" /> {path ? "Hide impact" : "View impact"}
            </button>
            <span>{keyFor(row.item)}{row.overdueDays ? ` · ${row.overdueDays}d late` : ` · ${row.label}`}</span>
        </footer>
    </>;
}

export default function ControlTowerAlerts({ rows, row, log, onSelect, onBack, onClose, ...props }) {
    const heading = useId();
    const panel = useRef(null);
    const [filters, setFilters] = useState(blankFilters);
    const [lastSelectedId, setLastSelectedId] = useState(null);
    useEffect(() => {
        panel.current?.focus();
    }, [row?.id]);
    return <aside ref={panel} tabIndex={-1} className={styles.panel} aria-labelledby={heading} data-impact={Boolean(props.path)}
        data-detail={Boolean(row)}
        onKeyDown={(event) => {
            if (event.key === "Escape" && !event.currentTarget.querySelector(":popover-open")) onClose();
        }}>
        {row && <span className={styles.detailCorners} aria-hidden="true"><span>+</span><span>+</span><span>+</span><span>+</span></span>}
        <header>
            {row && <button type="button" className={styles.button} aria-label="Back to alerts" onClick={onBack}>
                <ArrowLeft size={15} aria-hidden="true" />
            </button>}
            <h2 id={heading}>{row ? "Alert details" : "Alerts"}</h2>
            <button type="button" className={styles.button} aria-label="Close alerts" onClick={onClose}>
                <X size={15} aria-hidden="true" />
            </button>
        </header>
        {row ? <AlertDetail key={row.id} row={row} record={log[row.id]} {...props} />
            : <div className={styles.body}>
                <AlertList rows={rows} log={log} selectedId={lastSelectedId} onSelect={(alert) => {
                    setLastSelectedId(alert.id);
                    onSelect(alert);
                }} filters={filters} setFilters={setFilters} {...props} />
            </div>}
    </aside>;
}
