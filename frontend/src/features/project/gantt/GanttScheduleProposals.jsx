import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Ellipsis, Info, Plus, X } from "lucide-react";
import WorkDetailPicker from "../backlog/WorkDetailPicker";
import { requestScheduleProposal } from "./gantt-backend";
import { dateDay, dayLabel } from "./gantt-schedule";
import styles from "./GanttScheduleProposals.module.css";

const formatDay = (date) => date ? dayLabel(dateDay(date), true) : "—";
const dateRangeFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

function rangeLabel(start, end) {
    if (!Number.isFinite(dateDay(start)) || !Number.isFinite(dateDay(end)) || start > end) return "Not scheduled";
    return dateRangeFormat.formatRange(new Date(start), new Date(end));
}
const taskPlaceholder = { value: "", label: "Choose a task" };
const proposedDateFields = [
    { field: "plannedStart", label: "Proposed start" },
    { field: "plannedEnd", label: "Proposed finish" },
];

function ForecastDates({ current, proposed }) {
    return <dl className={styles.forecastDates}>
        {[["Before", current], ["After", proposed]].map(([label, value]) => <div key={label}>
            <dt>{label}</dt>
            <dd>{value.finish ? formatDay(value.finish) : "Unavailable"}
                {current.partial !== proposed.partial && value.partial && <small>Partial</small>}
            </dd>
        </div>)}
    </dl>;
}

export default function GanttScheduleProposals({ slug, revision, tasks, itemIds, ready, available, loading,
    scheduleError, allowApply, committedDeadline, onSnapshot, onNotice, onClose }) {
    const heading = useId();
    const impactHeading = useId();
    const draftMenuId = useId();
    const discardHeading = useId();
    const applyHeading = useId();
    const dialog = useRef(null);
    const draftMenuButton = useRef(null);
    const applyButton = useRef(null);
    const [state, setState] = useState(null);
    const [rows, setRows] = useState([]);
    const [preview, setPreview] = useState(null);
    const [chosen, setChosen] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [loadAttempt, setLoadAttempt] = useState(0);
    const [conflict, setConflict] = useState(false);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const [confirmApply, setConfirmApply] = useState(false);
    const [retryApply, setRetryApply] = useState(false);

    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    useEffect(() => {
        if (!available) return;
        const controller = new AbortController();
        requestScheduleProposal(slug, null, null, controller.signal).then((result) => {
            if (controller.signal.aborted) return;
            if (result.error) setError(result.error);
            else {
                setState(result);
                setRows(result.draft?.rows ?? []);
                setPreview(result.draft);
            }
        }).catch(() => {
            if (!controller.signal.aborted) setError("Could not load the draft. Try again.");
        });
        return () => controller.abort();
    }, [available, slug, loadAttempt]);

    const saved = state?.draft;
    const optimized = Boolean(saved?.sourceTaskKey);
    const stale = saved && saved.baseRevision !== Math.max(revision, state.revision);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const editable = Boolean(state) && !optimized && !stale && !pending && !conflict && !confirmDiscard && !confirmApply && ready;
    const canApply = allowApply && !pending && !conflict && saved && rows === saved.rows
        && ((ready && !stale) || (confirmApply && retryApply));
    const choices = tasks.filter((task) => !task.locked && !rows.some((row) => row.taskId === task.id));
    const options = [
        ...choices.map(({ id, key, title }) => ({ value: id, label: `${key} · ${title}` })),
        ...tasks.filter(({ locked }) => locked).map(({ id, key, title, start, end }) => ({
            value: id, label: `${key} · ${title}`, disabled: true,
            description: `View only · ${rangeLabel(start, end)}`,
        })),
    ];
    const valid = editable && rows.length > 0 && rows.every((row) =>
        row.plannedStart && row.plannedEnd && row.plannedStart <= row.plannedEnd) && rows.some((row) =>
        row.currentStart !== row.plannedStart || row.currentEnd !== row.plannedEnd);
    const displayed = stale ? saved : preview;
    const impact = displayed && (stale || displayed.baseRevision === revision) ? displayed.impact : null;

    function changeRows(next) {
        setRows(next);
        setPreview(null);
        setError("");
    }

    function addTask() {
        const task = choices.find(({ id }) => id === chosen);
        if (!task) return;
        changeRows([...rows, { taskId: task.id, key: task.key, title: task.title, currentStart: task.start,
            currentEnd: task.end, plannedStart: task.start ?? "", plannedEnd: task.end ?? "" }]);
        setChosen("");
    }

    function reviewApply() {
        setPreview(saved);
        setError("");
        setConfirmDiscard(false);
        setRetryApply(false);
        setConfirmApply(true);
    }

    async function perform(action) {
        const applying = action === "apply-proposal";
        if (applying && (!confirmApply || !canApply)) return;
        setPending(true);
        setError("");
        try {
            const result = await requestScheduleProposal(slug, action, {
                expectedRevision: applying ? saved.baseRevision : revision, draftToken: saved?.token ?? null, itemIds,
                ...(applying && { confirmed: confirmApply }),
                changes: rows.map(({ taskId, plannedStart, plannedEnd }) => ({ taskId, plannedStart, plannedEnd })),
            });
            if (result.error) {
                if (applying && result.retryable) {
                    setRetryApply(true);
                    setError("The confirmation response was interrupted. Retry apply to check the result.");
                    return;
                }
                if (applying) {
                    setConfirmApply(false);
                    setRetryApply(false);
                }
                if (result.snapshot) {
                    onSnapshot(result.snapshot);
                    setPreview(saved ?? null);
                    setError(result.error);
                    setConflict(!saved);
                } else {
                    setError(result.error);
                    if (result.conflict) setConflict(true);
                }
                return;
            }
            if (action !== "preview-proposal") {
                if (result.snapshot) onSnapshot(result.snapshot);
                setState(result);
                setRows(result.draft?.rows ?? []);
                onNotice(applying ? `Schedule v${result.version} applied.`
                    : result.draft ? "Draft saved." : "Draft discarded.");
                setConfirmDiscard(false);
                setConfirmApply(false);
                setRetryApply(false);
            }
            setPreview(result.draft);
            if (applying) onClose();
        } catch {
            if (applying) setRetryApply(true);
            setError(applying ? "The confirmation response was interrupted. Retry apply to check the result."
                : "Could not update the draft. Try again.");
        } finally {
            setPending(false);
        }
    }

    return <dialog ref={dialog} className={styles.proposals} aria-labelledby={heading}
        onCancel={(event) => { event.preventDefault(); if (!pending) onClose(); }}>
        <header className={styles.proposalHeader}>
            <div>
                <p className={styles.breadcrumb}>Gantt <span aria-hidden="true">/</span> Schedule proposals</p>
                <h2 id={heading}>Review schedule proposal</h2>
                {saved && <p className={styles.draftContext}>
                    {optimized && <>Alert <strong>{saved.sourceTaskKey}</strong> <span aria-hidden="true">·</span> </>}
                    Based on {saved.baseVersion ? `schedule v${saved.baseVersion}` : "the initial schedule"}
                </p>}
            </div>
            <div className={styles.headerActions}>
                {saved && <>
                    <button ref={draftMenuButton} type="button" className={`devsphere-button ${styles.draftMenuTrigger}`}
                        aria-label="Draft options" popoverTarget={draftMenuId} disabled={pending || conflict || (confirmApply && (!stale || retryApply))}>
                        <Ellipsis size={16} aria-hidden="true" />
                    </button>
                    <div id={draftMenuId} popover="auto" className={styles.draftMenu} role="group" aria-label="Draft actions">
                        <button type="button" className="devsphere-button" onClick={(event) => {
                            event.currentTarget.closest("[popover]").hidePopover();
                            setConfirmApply(false);
                            setConfirmDiscard(true);
                        }}>Discard draft</button>
                    </div>
                </>}
                <button type="button" className={`devsphere-button ${styles.draftMenuTrigger}`}
                    aria-label="Close review" disabled={pending} onClick={onClose}><X size={18} aria-hidden="true" /></button>
            </div>
        </header>
        <div className={styles.content}>
            <section className={styles.changes} aria-label="Task date changes">
                <div className={styles.sectionHeader}><h3>Task date changes</h3>
                    {rows.length > 0 && <span>{rows.length} {rows.length === 1 ? "task" : "tasks"}</span>}
                </div>
                {!available && (scheduleError ? <p role="alert">{scheduleError}</p>
                    : <p role="status">{loading ? "Loading schedule proposals…" : "Schedule proposals are unavailable for this project."}</p>)}
                {available && !state && !error && <p role="status">Loading draft…</p>}
                {stale && !retryApply && <p role="alert">Schedule changed. This draft shows the original comparison. Discard it to start from the latest schedule.</p>}
                {state && !ready && !stale && <p role="status">Syncing the current schedule…</p>}
                {error && <p role="alert">{error}</p>}
                {(!state && error || conflict) && <button type="button" className="devsphere-button" onClick={() => {
                    setError(""); setConflict(false); setConfirmDiscard(false); setConfirmApply(false);
                    setState(null); setLoadAttempt((attempt) => attempt + 1);
                }}>Reload draft</button>}
                {saved && confirmDiscard && <section aria-labelledby={discardHeading} className={styles.confirmation}>
                    <h4 id={discardHeading}>Discard this draft?</h4>
                    <p>This removes the saved proposal.</p>
                    <div className={styles.confirmationActions}>
                        <button type="button" className="devsphere-button" autoFocus disabled={pending} onClick={() => {
                            setConfirmDiscard(false);
                            draftMenuButton.current?.focus();
                        }}>Keep draft</button>
                        <button type="button" className={`devsphere-button ${styles.primary}`} disabled={pending || conflict}
                            onClick={() => perform("discard-proposal")}>Discard draft</button>
                    </div>
                </section>}
                {state && !optimized && !stale && <div className={styles.picker}>
                    <div className={styles.pickerControl}>
                        <WorkDetailPicker label="Task" value={chosen} emptyOption={taskPlaceholder} options={options}
                            disabled={!editable} onChange={setChosen} variant="related-work" searchLabel="Search tasks" showEmptyOption={false} />
                    </div>
                    <button type="button" className={`devsphere-button ${styles.addTask}`}
                        disabled={!editable || !choices.some(({ id }) => id === chosen)} onClick={addTask}>
                        <Plus size={13} aria-hidden="true" /> Add task
                    </button>
                </div>}
                {state && rows.length === 0 && <p>Add a task to compare its current dates with your proposed dates.</p>}
                {rows.length > 0 && <table className={styles.taskTable} aria-label="Schedule comparison">
                    <thead><tr><th scope="col">Task</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
                    <tbody>
                        {rows.map((row) => {
                            const lockedRow = byId.get(row.taskId)?.locked ?? true;
                            return <tr key={row.taskId}>
                                <th scope="row"><div className={styles.taskHeader}>
                                    <span><small>{row.key}</small><strong>{row.title}</strong></span>
                                    {!stale && !optimized && <button type="button" className={`devsphere-button ${styles.removeTask}`} disabled={!editable}
                                        aria-label={`Remove ${row.key}`} onClick={() => changeRows(rows.filter(({ taskId }) => taskId !== row.taskId))}>
                                        <X size={12} aria-hidden="true" />
                                    </button>}
                                </div></th>
                                <td><span className={styles.mobileLabel} aria-hidden="true">Before</span>
                                    {rangeLabel(row.currentStart, row.currentEnd)}</td>
                                <td><span className={styles.mobileLabel} aria-hidden="true">After</span>
                                    {stale || optimized ? <strong>{rangeLabel(row.plannedStart, row.plannedEnd)}</strong>
                                        : <div className={styles.taskDates}>{proposedDateFields.map(({ field, label }) =>
                                            <label key={field}>
                                                <span>{label}</span>
                                                <input type="date" aria-label={`${row.key} ${label.toLowerCase()}`}
                                                    disabled={!editable || lockedRow} value={row[field] ?? ""} onChange={(event) =>
                                                        changeRows(rows.map((entry) => entry.taskId === row.taskId
                                                            ? { ...entry, [field]: event.target.value } : entry))} />
                                            </label>)}</div>}
                                </td>
                            </tr>;
                        })}
                    </tbody>
                </table>}
            </section>
            <aside aria-live="polite" aria-labelledby={impactHeading} className={styles.impact}>
                <h3 id={impactHeading}>Forecast</h3>
                {impact ? <>
                    <h4>Project finish</h4>
                    <ForecastDates current={impact.current} proposed={impact.proposed} />
                    {Number.isFinite(dateDay(committedDeadline)) && <p>Committed deadline <strong>{formatDay(committedDeadline)}</strong></p>}
                    {impact.milestones.length > 0 && <ul className={styles.impactMilestones} aria-label="Affected milestones">
                        {impact.milestones.map(({ code, name, dueDate, current, proposed }) => <li key={code}>
                            <h5>{code} · {name}{current.partial && proposed.partial && <small>Partial</small>}</h5>
                            <ForecastDates current={current} proposed={proposed} />
                            {dueDate && <p>Milestone due <strong>{formatDay(dueDate)}</strong></p>}
                        </li>)}
                    </ul>}
                    {(impact.current.partial || impact.proposed.partial) && <p className={styles.partialNote}>
                        <Info size={13} aria-hidden="true" />
                        <span><strong>Partial analysis</strong> · Some work couldn’t be included.</span>
                    </p>}
                </> : <p>Forecast will appear when a comparison is available.</p>}
            </aside>
        </div>
        <footer className={styles.footer}>
            {confirmApply && (!stale || retryApply) ? <>
                <section aria-labelledby={applyHeading} className={styles.applyConfirmation}>
                    <h4 id={applyHeading}>Apply this draft?</h4>
                    <p>Updates the official schedule for {saved.rows.length} {saved.rows.length === 1 ? "task" : "tasks"}.</p>
                </section>
                <div className={styles.actions}>
                    <button type="button" className="devsphere-button" autoFocus disabled={pending} onClick={() => {
                        setConfirmApply(false);
                        setRetryApply(false);
                        requestAnimationFrame(() => applyButton.current?.focus());
                    }}>Cancel</button>
                    <button type="button" className={`devsphere-button ${styles.primary}`} disabled={!canApply}
                        onClick={() => perform("apply-proposal")}>{retryApply ? "Retry apply" : "Apply schedule"}</button>
                </div>
            </> : <>
                <button type="button" className="devsphere-button" disabled={pending} onClick={onClose}>Back to Gantt</button>
                <div className={styles.actions}>
                    {state && !optimized && !stale && <>
                        <button type="button" className="devsphere-button" disabled={!valid}
                            onClick={() => perform("preview-proposal")}>Preview changes</button>
                        <button type="button" className={`devsphere-button ${saved && allowApply ? "" : styles.primary}`} disabled={!valid}
                            onClick={() => perform("save-proposal")}>Save draft</button>
                    </>}
                    {saved && allowApply && <button ref={applyButton} type="button" className={`devsphere-button ${styles.primary}`}
                        title={rows !== saved.rows ? "Save your changes before applying." : undefined}
                        disabled={!canApply || Boolean(confirmDiscard)} onClick={reviewApply}>Apply draft</button>}
                </div>
            </>}
        </footer>
    </dialog>;
}
