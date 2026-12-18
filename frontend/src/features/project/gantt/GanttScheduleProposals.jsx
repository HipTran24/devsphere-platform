import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Ellipsis, Info, Plus, X } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import WorkDetailPicker from "../backlog/WorkDetailPicker";
import { requestScheduleProposal } from "./gantt-backend";
import { dateDay, dayLabel } from "./gantt-schedule";
import styles from "./GanttScheduleProposals.module.css";

const formatDay = (date, locale = "en") => (date ? dayLabel(dateDay(date), true, locale) : "—");

function rangeLabel(start, end, locale = "en", unscheduledText = "Not scheduled") {
    if (!Number.isFinite(dateDay(start)) || !Number.isFinite(dateDay(end)) || start > end) return unscheduledText;
    const formatter = new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", {
        day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    });
    return formatter.formatRange(new Date(start), new Date(end));
}

const proposedDateFields = [
    { field: "plannedStart", label: "Proposed start" },
    { field: "plannedEnd", label: "Proposed finish" },
];

function ForecastDates({ current, proposed, locale, t }) {
    return (
        <dl className={styles.forecastDates}>
            {[["Before", current], ["After", proposed]].map(([label, value]) => (
                <div key={label}>
                    <dt>{t(label)}</dt>
                    <dd>
                        {value.finish ? formatDay(value.finish, locale) : t("Unavailable")}
                        {current.partial !== proposed.partial && value.partial && <small>{t("Partial")}</small>}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

export default function GanttScheduleProposals({
    slug,
    revision,
    tasks,
    itemIds,
    ready,
    available,
    loading,
    scheduleError,
    allowApply,
    committedDeadline,
    liveRequest,
    onSnapshot,
    onNotice,
    onClose,
}) {
    const { locale, t } = useLocale();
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
        if (!available) return undefined;
        const controller = new AbortController();
        const request = liveRequest
            ? liveRequest(null, null, controller.signal)
            : requestScheduleProposal(slug, null, null, controller.signal);
        request.then((result) => {
            if (controller.signal.aborted) return;
            if (result.error) setError(result.error);
            else {
                setState(result);
                setRows(result.draft?.rows ?? []);
                setPreview(result.draft);
            }
        }).catch(() => {
            if (!controller.signal.aborted) setError(t("Could not load the draft. Try again."));
        });
        return () => controller.abort();
    }, [available, slug, loadAttempt, liveRequest, t]);

    const saved = state?.draft;
    const optimized = Boolean(saved?.sourceTaskKey);
    const stale = saved && saved.baseRevision !== Math.max(revision, state.revision);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const editable = Boolean(state) && !optimized && !stale && !pending && !conflict && !confirmDiscard && !confirmApply && ready;
    const canApply = allowApply && !pending && !conflict && saved && rows === saved.rows
        && ((ready && !stale) || (confirmApply && retryApply));
    const choices = tasks.filter((task) => !task.locked && !rows.some((row) => row.taskId === task.id));
    const taskPlaceholder = { value: "", label: t("Choose a task") };
    const options = [
        ...choices.map(({ id, key, title }) => ({ value: id, label: `${key} · ${title}` })),
        ...tasks.filter(({ locked }) => locked).map(({ id, key, title, start, end }) => ({
            value: id,
            label: `${key} · ${title}`,
            disabled: true,
            description: `${t("View only")} · ${rangeLabel(start, end, locale, t("Not scheduled"))}`,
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
        changeRows([
            ...rows,
            {
                taskId: task.id,
                key: task.key,
                title: task.title,
                currentStart: task.start,
                currentEnd: task.end,
                plannedStart: task.start ?? "",
                plannedEnd: task.end ?? "",
            },
        ]);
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
            const payload = {
                expectedRevision: applying ? saved.baseRevision : revision,
                draftToken: saved?.token ?? null,
                itemIds,
                ...(applying && { confirmed: confirmApply }),
                changes: rows.map(({ taskId, plannedStart, plannedEnd }) => ({ taskId, plannedStart, plannedEnd })),
            };
            const result = liveRequest
                ? await liveRequest(action, payload)
                : await requestScheduleProposal(slug, action, payload);
            if (result.error) {
                if (applying && result.retryable) {
                    setRetryApply(true);
                    setError(t("The confirmation response was interrupted. Retry apply to check the result."));
                    return;
                }
                if (applying) {
                    setConfirmApply(false);
                    setRetryApply(false);
                }
                if (result.snapshot) {
                    onSnapshot?.(result.snapshot);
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
                if (result.snapshot) onSnapshot?.(result.snapshot);
                setState(result);
                setRows(result.draft?.rows ?? []);
                onNotice(applying ? `Schedule v${result.version} applied.`
                    : result.draft ? t("Draft saved.") : t("Draft discarded."));
                setConfirmDiscard(false);
                setConfirmApply(false);
                setRetryApply(false);
            }
            setPreview(result.draft);
            if (applying) onClose();
        } catch {
            if (applying) setRetryApply(true);
            setError(applying ? t("The confirmation response was interrupted. Retry apply to check the result.")
                : t("Could not update the draft. Try again."));
        } finally {
            setPending(false);
        }
    }

    return (
        <dialog
            ref={dialog}
            className={styles.proposals}
            aria-labelledby={heading}
            onCancel={(event) => {
                event.preventDefault();
                if (!pending) onClose();
            }}
        >
            <header className={styles.proposalHeader}>
                <div>
                    <p className={styles.breadcrumb}>{t("Gantt")} <span aria-hidden="true">/</span> {t("Schedule proposals")}</p>
                    <h2 id={heading}>{t("Review schedule proposal")}</h2>
                    {saved && (
                        <p className={styles.draftContext}>
                            {optimized && <>{t("Alert")} <strong>{saved.sourceTaskKey}</strong> <span aria-hidden="true">·</span> </>}
                            {saved.baseVersion ? `${t("Based on")} schedule v${saved.baseVersion}` : t("Based on the initial schedule")}
                        </p>
                    )}
                </div>
                <div className={styles.headerActions}>
                    {saved && (
                        <>
                            <button
                                ref={draftMenuButton}
                                type="button"
                                className={`devsphere-button ${styles.draftMenuTrigger}`}
                                aria-label={t("Draft options")}
                                popoverTarget={draftMenuId}
                                disabled={pending || conflict || (confirmApply && (!stale || retryApply))}
                            >
                                <Ellipsis size={16} aria-hidden="true" />
                            </button>
                            <div id={draftMenuId} popover="auto" className={styles.draftMenu} role="group" aria-label={t("Draft actions")}>
                                <button
                                    type="button"
                                    className="devsphere-button"
                                    onClick={(event) => {
                                        event.currentTarget.closest("[popover]").hidePopover();
                                        setConfirmApply(false);
                                        setConfirmDiscard(true);
                                    }}
                                >
                                    {t("Discard draft")}
                                </button>
                            </div>
                        </>
                    )}
                    <button
                        type="button"
                        className={`devsphere-button ${styles.draftMenuTrigger}`}
                        aria-label={t("Close review")}
                        disabled={pending}
                        onClick={onClose}
                    >
                        <X size={18} aria-hidden="true" />
                    </button>
                </div>
            </header>
            <div className={styles.content}>
                <section className={styles.changes} aria-label={t("Task date changes")}>
                    <div className={styles.sectionHeader}>
                        <h3>{t("Task date changes")}</h3>
                        {rows.length > 0 && <span>{rows.length} {t(rows.length === 1 ? "task" : "tasks")}</span>}
                    </div>
                    {!available && (scheduleError ? <p role="alert">{scheduleError}</p>
                        : <p role="status">{t(loading ? "Loading schedule proposals…" : "Schedule proposals are unavailable for this project.")}</p>)}
                    {available && !state && !error && <p role="status">{t("Loading draft…")}</p>}
                    {stale && !retryApply && <p role="alert">{t("Schedule changed. This draft shows the original comparison. Discard it to start from the latest schedule.")}</p>}
                    {state && !ready && !stale && <p role="status">{t("Syncing the current schedule…")}</p>}
                    {error && <p role="alert">{error}</p>}
                    {((!state && error) || conflict) && (
                        <button
                            type="button"
                            className="devsphere-button"
                            onClick={() => {
                                setError("");
                                setConflict(false);
                                setConfirmDiscard(false);
                                setConfirmApply(false);
                                setState(null);
                                setLoadAttempt((attempt) => attempt + 1);
                            }}
                        >
                            {t("Reload draft")}
                        </button>
                    )}
                    {saved && confirmDiscard && (
                        <section aria-labelledby={discardHeading} className={styles.confirmation}>
                            <h4 id={discardHeading}>{t("Discard this draft?")}</h4>
                            <p>{t("This removes the saved proposal.")}</p>
                            <div className={styles.confirmationActions}>
                                <button
                                    type="button"
                                    className="devsphere-button"
                                    autoFocus
                                    disabled={pending}
                                    onClick={() => {
                                        setConfirmDiscard(false);
                                        draftMenuButton.current?.focus();
                                    }}
                                >
                                    {t("Keep draft")}
                                </button>
                                <button
                                    type="button"
                                    className={`devsphere-button ${styles.primary}`}
                                    disabled={pending || conflict}
                                    onClick={() => perform("discard-proposal")}
                                >
                                    {t("Discard draft")}
                                </button>
                            </div>
                        </section>
                    )}
                    {state && !optimized && !stale && (
                        <div className={styles.picker}>
                            <div className={styles.pickerControl}>
                                <WorkDetailPicker
                                    label={t("Task")}
                                    value={chosen}
                                    emptyOption={taskPlaceholder}
                                    options={options}
                                    disabled={!editable}
                                    onChange={setChosen}
                                    variant="related-work"
                                    searchLabel={t("Search tasks")}
                                    showEmptyOption={false}
                                />
                            </div>
                            <button
                                type="button"
                                className={`devsphere-button ${styles.addTask}`}
                                disabled={!editable || !choices.some(({ id }) => id === chosen)}
                                onClick={addTask}
                            >
                                <Plus size={13} aria-hidden="true" /> {t("Add task")}
                            </button>
                        </div>
                    )}
                    {state && rows.length === 0 && <p>{t("Add a task to compare its current dates with your proposed dates.")}</p>}
                    {rows.length > 0 && (
                        <table className={styles.taskTable} aria-label={t("Schedule comparison")}>
                            <thead>
                                <tr>
                                    <th scope="col">{t("Task")}</th>
                                    <th scope="col">{t("Before")}</th>
                                    <th scope="col">{t("After")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row) => {
                                    const lockedRow = byId.get(row.taskId)?.locked ?? true;
                                    return (
                                        <tr key={row.taskId}>
                                            <th scope="row">
                                                <div className={styles.taskHeader}>
                                                    <span><small>{row.key}</small><strong>{row.title}</strong></span>
                                                    {!stale && !optimized && (
                                                        <button
                                                            type="button"
                                                            className={`devsphere-button ${styles.removeTask}`}
                                                            disabled={!editable}
                                                            aria-label={`Remove ${row.key}`}
                                                            onClick={() => changeRows(rows.filter(({ taskId }) => taskId !== row.taskId))}
                                                        >
                                                            <X size={12} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                </div>
                                            </th>
                                            <td>
                                                <span className={styles.mobileLabel} aria-hidden="true">{t("Before")}</span>
                                                {rangeLabel(row.currentStart, row.currentEnd, locale, t("Not scheduled"))}
                                            </td>
                                            <td>
                                                <span className={styles.mobileLabel} aria-hidden="true">{t("After")}</span>
                                                {stale || optimized ? (
                                                    <strong>{rangeLabel(row.plannedStart, row.plannedEnd, locale, t("Not scheduled"))}</strong>
                                                ) : (
                                                    <div className={styles.taskDates}>
                                                        {proposedDateFields.map(({ field, label }) => (
                                                            <label key={field}>
                                                                <span>{t(label)}</span>
                                                                <input
                                                                    type="date"
                                                                    aria-label={`${row.key} ${label.toLowerCase()}`}
                                                                    disabled={!editable || lockedRow}
                                                                    value={row[field] ?? ""}
                                                                    onChange={(event) =>
                                                                        changeRows(rows.map((entry) =>
                                                                            entry.taskId === row.taskId
                                                                                ? { ...entry, [field]: event.target.value }
                                                                                : entry))
                                                                    }
                                                                />
                                                            </label>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </section>
                <aside aria-live="polite" aria-labelledby={impactHeading} className={styles.impact}>
                    <h3 id={impactHeading}>{t("Forecast")}</h3>
                    {impact ? (
                        <>
                            <h4>{t("Project finish")}</h4>
                            <ForecastDates current={impact.current} proposed={impact.proposed} locale={locale} t={t} />
                            {Number.isFinite(dateDay(committedDeadline)) && (
                                <p>{t("Committed deadline")} <strong>{formatDay(committedDeadline, locale)}</strong></p>
                            )}
                            {impact.milestones.length > 0 && (
                                <ul className={styles.impactMilestones} aria-label={t("Affected milestones")}>
                                    {impact.milestones.map(({ code, name, dueDate, current, proposed }) => (
                                        <li key={code}>
                                            <h5>
                                                {code} · {name}
                                                {current.partial && proposed.partial && <small>{t("Partial")}</small>}
                                            </h5>
                                            <ForecastDates current={current} proposed={proposed} locale={locale} t={t} />
                                            {dueDate && <p>{t("Milestone due")} <strong>{formatDay(dueDate, locale)}</strong></p>}
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {(impact.current.partial || impact.proposed.partial) && (
                                <p className={styles.partialNote}>
                                    <Info size={13} aria-hidden="true" />
                                    <span><strong>{t("Partial analysis")}</strong> · {t("Some work couldn’t be included.")}</span>
                                </p>
                            )}
                        </>
                    ) : (
                        <p>{t("Forecast will appear when a comparison is available.")}</p>
                    )}
                </aside>
            </div>
            <footer className={styles.footer}>
                {confirmApply && (!stale || retryApply) ? (
                    <>
                        <section aria-labelledby={applyHeading} className={styles.applyConfirmation}>
                            <h4 id={applyHeading}>{t("Apply this draft?")}</h4>
                            <p>{t("Updates the official schedule for")} {saved.rows.length} {t(saved.rows.length === 1 ? "task" : "tasks")}.</p>
                        </section>
                        <div className={styles.actions}>
                            <button
                                type="button"
                                className="devsphere-button"
                                autoFocus
                                disabled={pending}
                                onClick={() => {
                                    setConfirmApply(false);
                                    setRetryApply(false);
                                    requestAnimationFrame(() => applyButton.current?.focus());
                                }}
                            >
                                {t("Cancel")}
                            </button>
                            <button
                                type="button"
                                className={`devsphere-button ${styles.primary}`}
                                disabled={!canApply}
                                onClick={() => perform("apply-proposal")}
                            >
                                {t(retryApply ? "Retry apply" : "Apply schedule")}
                            </button>
                        </div>
                    </>
                ) : (
                    <>
                        <button type="button" className="devsphere-button" disabled={pending} onClick={onClose}>
                            {t("Back to Gantt")}
                        </button>
                        <div className={styles.actions}>
                            {state && !optimized && !stale && (
                                <>
                                    <button type="button" className="devsphere-button" disabled={!valid}
                                        onClick={() => perform("preview-proposal")}>
                                        {t("Preview changes")}
                                    </button>
                                    <button type="button" className={`devsphere-button ${saved && allowApply ? "" : styles.primary}`}
                                        disabled={!valid} onClick={() => perform("save-proposal")}>
                                        {t("Save draft")}
                                    </button>
                                </>
                            )}
                            {saved && allowApply && (
                                <button
                                    ref={applyButton}
                                    type="button"
                                    className={`devsphere-button ${styles.primary}`}
                                    title={rows !== saved.rows ? t("Save your changes before applying.") : undefined}
                                    disabled={!canApply || Boolean(confirmDiscard)}
                                    onClick={reviewApply}
                                >
                                    {t("Apply draft")}
                                </button>
                            )}
                        </div>
                    </>
                )}
            </footer>
        </dialog>
    );
}
