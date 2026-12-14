import { CalendarCheck2 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { canScheduleItem, scheduleDates, scheduleLabel, scheduleRange } from "./gantt-schedule";
import { reviewScheduleChange } from "./gantt-schedule-review";
import { useCriticalPathImpact } from "./use-critical-path-impact";
import GanttScheduleHeader from "./GanttScheduleHeader";
import GanttScheduleReview from "./GanttScheduleReview";
import styles from "./ProjectGantt.module.css";

export default function GanttMoveDialog({ move, item, backlog, keyFor, assignees, canEdit, impactConfig, onClose, onSave }) {
    const dialog = useRef(null);
    const titleId = useId();
    const [acknowledgedKey, setAcknowledgedKey] = useState(null);
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    const { original, range, offset } = move;
    const currentItem = item ?? original;
    const canMove = canEdit && Boolean(item) && canScheduleItem(currentItem, backlog.sprints);
    const stale = currentItem.plannedStart !== original.plannedStart || currentItem.plannedEnd !== original.plannedEnd;
    const review = reviewScheduleChange(currentItem, range, backlog, keyFor, assignees);
    const confirmed = acknowledgedKey === review.key;
    const dates = scheduleDates(range);
    const criticalImpact = useCriticalPathImpact(impactConfig, currentItem.id, canMove && !stale ? dates : null);
    const canConfirm = canMove && !stale && (!criticalImpact || criticalImpact.result)
        && (!review.requiresAcknowledgement || confirmed);
    const days = Math.abs(offset);
    const shift = `${offset > 0 ? "+" : "−"}${days} ${days === 1 ? "day" : "days"}`;

    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    async function submit(event) {
        event.preventDefault();
        if (!canConfirm || pending) return;
        setError("");
        setPending(true);
        try {
            const problem = await onSave(original, dates, { review, acknowledgedKey, impactRevision: criticalImpact?.result?.revision });
            if (!problem) {
                onClose();
                return;
            }
            setAcknowledgedKey(null);
            setError(problem);
        } catch {
            setError("The schedule could not be saved. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <dialog ref={dialog} className={styles.dialog} aria-label="Move schedule" aria-describedby={titleId}
            onCancel={(event) => { event.preventDefault(); if (!pending) onClose(); }}>
            <GanttScheduleHeader titleId={titleId} taskKey={keyFor(original)} title={currentItem.title} caption="Move schedule"
                closeLabel="Close move schedule" disabled={pending} onClose={onClose} />
            <form onSubmit={submit}>
                <dl className={styles.dueDate}>
                    <dt>Due date</dt><dd>{currentItem.dueDate || "No due date"}</dd>
                </dl>
                <dl className={`${styles.fields} ${styles.moveDates}`}>
                    <div>
                        <dt>Current schedule</dt>
                        <dd className={`${styles.dateField} ${styles.moveDateValue}`}>{scheduleLabel(scheduleRange(original), true)}</dd>
                    </div>
                    <div>
                        <dt><span>New schedule</span>{" "}<span className={styles.moveDelta}>{shift}</span></dt>
                        <dd className={`${styles.dateField} ${styles.moveDateValue}`}>{scheduleLabel(range, true)}</dd>
                    </div>
                </dl>
                <GanttScheduleReview review={review} criticalImpact={criticalImpact} confirmed={confirmed} disabled={pending || !canMove || stale}
                    onConfirm={(checked) => setAcknowledgedKey(checked ? review.key : null)} />
                {!canMove && <p className={styles.error} role="alert">
                    {item?.scheduleFrozen ? "This schedule is frozen." : "This task can no longer be scheduled."}
                </p>}
                {canMove && stale && <p className={styles.error} role="alert">The schedule changed. Cancel and move the task again.</p>}
                {error && canMove && !stale && <p className={styles.error} role="alert">{error}</p>}
                <div className={styles.scheduleActions}>
                    <button type="submit" className={`devsphere-button ${styles.scheduleSave}`} disabled={pending || !canConfirm}>
                        {pending && <span className={styles.saveSweep} aria-hidden="true" />}
                        <CalendarCheck2 size={15} strokeWidth={2.2} aria-hidden="true" />
                        <span aria-live="polite">{pending ? "Saving…" : "Confirm move"}</span>
                    </button>
                    <button type="button" className={`devsphere-button ${styles.resetSchedule}`} disabled={pending} onClick={onClose}>Cancel</button>
                </div>
            </form>
        </dialog>
    );
}
