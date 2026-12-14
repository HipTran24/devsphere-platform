import { useEffect, useId, useRef, useState } from "react";
import { Ellipsis, Info, Plus, X } from "lucide-react";
import WorkDetailPicker from "../backlog/WorkDetailPicker";
import { requestScheduleProposal } from "./gantt-backend";
import { dateDay, dayLabel } from "./gantt-schedule";
import styles from "./GanttScheduleProposals.module.css";

const formatDay = (date) => date ? dayLabel(dateDay(date), true) : "—";
const rangeLabel = (start, end) => start && end ? `${formatDay(start)} – ${formatDay(end)}` : "Not scheduled";
const taskPlaceholder = { value: "", label: "Choose a task" };
const proposedDateFields = [
    { field: "plannedStart", label: "Proposed start" },
    { field: "plannedEnd", label: "Proposed finish" },
];

function ForecastDates({ current, proposed }) {
    return <dl className={styles.forecastDates}>
        {[["Current", current], ["Proposed", proposed]].map(([label, value]) => <div key={label}>
            <dt>{label}</dt>
            <dd>{value.finish ? formatDay(value.finish) : "Unavailable"}
                {current.partial !== proposed.partial && value.partial && <small>Partial</small>}
            </dd>
        </div>)}
    </dl>;
}

export default function GanttScheduleProposals({ slug, revision, tasks, itemIds, ready, allowApply, onSnapshot, onNotice }) {
    const heading = useId();
    const impactHeading = useId();
    const draftMenuId = useId();
    const discardHeading = useId();
    const applyHeading = useId();
    const draftMenuButton = useRef(null);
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

    useEffect(() => {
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
    }, [slug, loadAttempt]);

    const saved = state?.draft;
    const stale = saved && saved.baseRevision !== Math.max(revision, state.revision);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const editable = Boolean(state) && !stale && !pending && !conflict && !confirmDiscard && !confirmApply && ready;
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
        } catch {
            if (applying) setRetryApply(true);
            setError(applying ? "The confirmation response was interrupted. Retry apply to check the result."
                : "Could not update the draft. Try again.");
        } finally {
            setPending(false);
        }
    }

    return <section className={styles.proposals} aria-labelledby={heading}>
        <div className={styles.proposalHeader}>
            <h3 id={heading}>Schedule proposals</h3>
            {saved && <>
                <button ref={draftMenuButton} type="button" className={`devsphere-button ${styles.draftMenuTrigger}`}
                    aria-label="Draft options" popoverTarget={draftMenuId} disabled={pending || conflict || (confirmApply && (!stale || retryApply))}>
                    <Ellipsis size={16} aria-hidden="true" />
                </button>
                <div id={draftMenuId} popover="auto" className={styles.draftMenu} role="group" aria-label="Draft actions">
                    {allowApply && <button type="button" className="devsphere-button" disabled={!canApply}
                        title={rows !== saved.rows ? "Save your changes before applying." : undefined}
                        onClick={(event) => {
                            event.currentTarget.closest("[popover]").hidePopover();
                            setPreview(saved);
                            setError("");
                            setConfirmDiscard(false);
                            setRetryApply(false);
                            setConfirmApply(true);
                        }}>Apply draft</button>}
                    <button type="button" className="devsphere-button" onClick={(event) => {
                        event.currentTarget.closest("[popover]").hidePopover();
                        setConfirmApply(false);
                        setConfirmDiscard(true);
                    }}>Discard draft</button>
                </div>
            </>}
        </div>
        {!state && !error && <p role="status">Loading draft…</p>}
        {saved && <p>{`Draft based on ${saved.baseVersion ? `schedule v${saved.baseVersion}` : "the initial schedule"}.`}</p>}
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
                <button type="button" className={`devsphere-button ${styles.confirmButton}`} disabled={pending || conflict}
                    onClick={() => perform("discard-proposal")}>Discard draft</button>
            </div>
        </section>}
        {state && !stale && <div className={styles.picker}>
            <div className={styles.pickerControl}>
                <WorkDetailPicker label="Task" value={chosen} emptyOption={taskPlaceholder} options={options}
                    disabled={!editable} onChange={setChosen} variant="related-work" searchLabel="Search tasks" showEmptyOption={false} />
            </div>
            <button type="button" className={`devsphere-button ${styles.addTask}`}
                disabled={!editable || !choices.some(({ id }) => id === chosen)} onClick={addTask}>
                <Plus size={13} aria-hidden="true" /> Add task
            </button>
        </div>}
        {rows.length > 0 && <ul className={styles.taskList} aria-label="Schedule comparison">
            {rows.map((row) => {
                const lockedRow = byId.get(row.taskId)?.locked ?? true;
                return <li className={styles.taskCard} key={row.taskId}>
                    <div className={styles.taskHeader}>
                        <strong title={row.title}>{row.key}</strong>
                        {!stale && <button type="button" className={`devsphere-button ${styles.removeTask}`} disabled={!editable}
                            aria-label={`Remove ${row.key}`} onClick={() => changeRows(rows.filter(({ taskId }) => taskId !== row.taskId))}>
                            <X size={12} aria-hidden="true" />
                        </button>}
                    </div>
                    <p className={styles.taskCurrent}><span>Current</span>
                        <span>{rangeLabel(row.currentStart, row.currentEnd)}</span>
                    </p>
                    <div className={styles.taskDates}>
                        {proposedDateFields.map(({ field, label }) => stale
                            ? <p key={field}><span>{label}</span><strong>{formatDay(row[field])}</strong></p>
                            : <label key={field}>
                                <span>{label}</span>
                                <input type="date" aria-label={`${row.key} ${label.toLowerCase()}`}
                                    disabled={!editable || lockedRow} value={row[field] ?? ""} onChange={(event) =>
                                        changeRows(rows.map((entry) => entry.taskId === row.taskId
                                            ? { ...entry, [field]: event.target.value } : entry))} />
                            </label>)}
                    </div>
                </li>;
            })}
        </ul>}
        {impact && <section aria-live="polite" aria-labelledby={impactHeading} className={styles.impact}>
            <h4 id={impactHeading}>Expected finish</h4>
            <ForecastDates current={impact.current} proposed={impact.proposed} />
            {impact.milestones.length > 0 && <ul className={styles.impactMilestones} aria-label="Affected milestones">
                {impact.milestones.map(({ code, name, current, proposed }) => <li key={code}>
                    <h5>{code} · {name}{current.partial && proposed.partial && <small>Partial</small>}</h5>
                    <ForecastDates current={current} proposed={proposed} />
                </li>)}
            </ul>}
            {(impact.current.partial || impact.proposed.partial) && <p className={styles.partialNote}>
                <Info size={13} aria-hidden="true" />
                <span><strong>Partial analysis</strong> · Some work couldn’t be included.</span>
            </p>}
        </section>}
        {confirmApply && (!stale || retryApply) && <section aria-labelledby={applyHeading} className={styles.confirmation}>
            <h4 id={applyHeading}>Apply this draft?</h4>
            <p>Review the dates and impact above. Applying updates the official schedule for {saved.rows.length}{" "}
                {saved.rows.length === 1 ? "task" : "tasks"}.</p>
            <div className={styles.confirmationActions}>
                <button type="button" className="devsphere-button" autoFocus disabled={pending} onClick={() => {
                    setConfirmApply(false);
                    setRetryApply(false);
                    requestAnimationFrame(() => draftMenuButton.current?.focus());
                }}>Cancel</button>
                <button type="button" className={`devsphere-button ${styles.confirmButton}`} disabled={!canApply}
                    onClick={() => perform("apply-proposal")}>{retryApply ? "Retry apply" : "Apply schedule"}</button>
            </div>
        </section>}
        {state && !stale && !confirmApply && <div className={styles.actions}>
            <button type="button" className="devsphere-button" disabled={!valid}
                onClick={() => perform("preview-proposal")}>Preview changes</button>
            <button type="button" className={`devsphere-button ${styles.saveDraft}`} disabled={!valid}
                onClick={() => perform("save-proposal")}>Save draft</button>
        </div>}
    </section>;
}
