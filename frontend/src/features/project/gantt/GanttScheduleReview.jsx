import { TriangleAlert } from "lucide-react";
import { useId } from "react";
import { dateDay, dayLabel, scheduleLabel } from "./gantt-schedule";
import styles from "./ProjectGantt.module.css";

function finishLabel(finish, incomplete) {
    if (finish === null) return "Not scheduled";
    return incomplete ? `${dayLabel(finish, true)} (partial)` : dayLabel(finish, true);
}

function forecastLabel(forecast) {
    return forecast.finish ? finishLabel(dateDay(forecast.finish), forecast.partial) : "Unavailable";
}

function CriticalPathImpact({ preview }) {
    const id = useId();
    const impact = preview.result?.impact;
    const slack = (days) => days == null ? "Unavailable" : `${days}d`;
    const delta = impact?.current.finish && impact.proposed.finish
        ? dateDay(impact.proposed.finish) - dateDay(impact.current.finish) : 0;
    return <section className={styles.milestoneImpact} aria-labelledby={id}>
        <strong id={id}>Critical path impact</strong>
        {preview.error ? <p role="alert">
            {preview.error} {preview.retry && <button type="button" className="devsphere-button" onClick={preview.retry}>Retry</button>}
        </p> : !impact ? <p role="status">Checking schedule impact…</p> : <>
            <dl>
                <div><dt>Expected finish</dt><dd>
                    {forecastLabel(impact.current)} → {forecastLabel(impact.proposed)}
                    {delta !== 0 && !impact.current.partial && !impact.proposed.partial
                        ? ` (${delta > 0 ? "+" : "−"}${Math.abs(delta)}d)` : ""}
                </dd></div>
                <div><dt>Task slack</dt><dd>{slack(impact.currentSlack)} → {slack(impact.proposedSlack)}</dd></div>
            </dl>
            {impact.milestones.length > 0 && <ul>
                {impact.milestones.map(({ code, name, dueDate, current, proposed }) => <li key={code}>
                    <span><b>{code} · {name}</b><br />{forecastLabel(current)} → {forecastLabel(proposed)}
                        {dueDate && proposed.finish > dueDate && ` · Past due ${dayLabel(dateDay(dueDate), true)}`}
                    </span>
                </li>)}
            </ul>}
            {(impact.current.partial || impact.proposed.partial) &&
                <p>Partial analysis. Some tasks have missing dates or unresolved dependencies.</p>}
        </>}
    </section>;
}

export default function GanttScheduleReview({ review, criticalImpact, showWarnings = true, confirmed, disabled, onConfirm }) {
    const headingId = useId();
    const dependencyHeadingId = useId();
    const projectHeadingId = useId();
    const capacityHeadingId = useId();
    const { warnings, impact, dependency, project, capacity, requiresAcknowledgement } = review;
    const capacityConfirmation = capacity?.requiresAcknowledgement;
    const acknowledgement = showWarnings && requiresAcknowledgement && (
        <label>
            <input type="checkbox" checked={confirmed} disabled={disabled}
                onChange={(event) => onConfirm(event.target.checked)} />
            Save these dates anyway
        </label>
    );

    return <>
        {project && <section className={`${styles.milestoneImpact} ${styles.projectFinishImpact}`} aria-labelledby={projectHeadingId}>
            <strong id={projectHeadingId}>Project planned finish</strong>
            <dl>
                <div><dt>Current</dt><dd>{finishLabel(project.current.finish, project.current.unscheduled > 0)}</dd></div>
                <div><dt>After this change</dt><dd>{finishLabel(project.next.finish, project.next.unscheduled > 0)}</dd></div>
            </dl>
        </section>}
        {impact && <section className={styles.milestoneImpact} aria-labelledby={headingId}>
            <strong id={headingId}>Milestone impact</strong>
            <p>{impact.code} · {impact.name}</p>
            <dl>
                <div><dt>Due date</dt><dd>{Number.isFinite(impact.due) ? dayLabel(impact.due, true) : "No due date"}</dd></div>
                <div><dt>Current planned finish</dt><dd>{finishLabel(impact.previousFinish, impact.previousIncomplete)}</dd></div>
                <div><dt>New planned finish</dt><dd>{finishLabel(impact.nextFinish, impact.unscheduled.length > 0)}</dd></div>
            </dl>
            {(impact.daysLate > 0 || impact.unscheduled.length > 0) && <ul aria-live="polite">
                {impact.daysLate > 0 && <li>
                    <TriangleAlert size={13} aria-hidden="true" />
                    <span>{impact.unscheduled.length > 0 ? "At least " : ""}{impact.daysLate} {impact.daysLate === 1 ? "day" : "days"} past the milestone due date · {impact.late.join(", ")}.</span>
                </li>}
                {impact.unscheduled.length > 0 && <li>
                    <TriangleAlert size={13} aria-hidden="true" />
                    <span>Incomplete schedule. No planned dates for {impact.unscheduled.join(", ")}.</span>
                </li>}
            </ul>}
            {!capacityConfirmation && !dependency && warnings.length === 0 && acknowledgement}
        </section>}
        {showWarnings && warnings.length > 0 && <div className={styles.warningBox}>
            <strong>Schedule warnings</strong>
            <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
            {!capacityConfirmation && !dependency && acknowledgement}
        </div>}
        {showWarnings && dependency && <section className={`${styles.warningBox} ${styles.dependencyImpact}`}
            aria-labelledby={dependencyHeadingId}>
            <strong id={dependencyHeadingId}>Dependency impact</strong>
            <p>Planned finish · {finishLabel(dependency.previousFinish, false)} → {dayLabel(dependency.nextFinish, true)}</p>
            <ul>
                {dependency.affected.map((task) => (
                    <li key={task.id}>
                        <span><b>{task.key}</b> · {task.name}</span>
                        <small>
                            {task.plannedStart === null ? "Not scheduled. " : task.earliestStart !== null
                                ? `Starts ${dayLabel(task.plannedStart, true)}. ` : ""}
                            {task.earliestStart !== null ? `Start on or after ${dayLabel(task.earliestStart, true)}.`
                                : `Review schedule · depends on ${task.via}.`}
                            {task.frozen && " Schedule frozen."}
                        </small>
                        {task.milestone && <small>{task.milestone.code} · {task.milestone.name}</small>}
                    </li>
                ))}
            </ul>
            <p>Only this task’s schedule will be saved.</p>
            {!capacityConfirmation && acknowledgement}
        </section>}
        {showWarnings && criticalImpact && <CriticalPathImpact preview={criticalImpact} />}
        {showWarnings && capacity && <section className={styles.milestoneImpact} aria-labelledby={capacityHeadingId}>
            <strong id={capacityHeadingId}>Capacity impact</strong>
            {(capacity.assignee || capacity.sprint) && <p>{[capacity.assignee, capacity.sprint].filter(Boolean).join(" · ")}</p>}
            {capacity.load && <dl>
                <div><dt>Sprint workload</dt><dd>{capacity.load.assigned} h
                    {capacity.load.available !== null && ` / ${capacity.load.available} h`}</dd></div>
            </dl>}
            {(capacity.load?.balance < 0 || capacity.overlaps.length > 0 || capacity.missing.length > 0) && <ul aria-live="polite">
                {capacity.load?.balance < 0 && <li>
                    <TriangleAlert size={13} aria-hidden="true" />
                    <span>{capacity.load.incomplete ? "Sprint over by at least" : "Sprint over by"} {-capacity.load.balance} h.</span>
                </li>}
                {capacity.overlaps.map(({ id, key, before, after }) => <li key={id}>
                    {!before && <TriangleAlert size={13} aria-hidden="true" />}
                    <span>{after
                        ? `${before ? "Still overlaps" : "New overlap with"} ${key}: ${scheduleLabel(after, true)}.`
                        : `No longer overlaps ${key}: ${scheduleLabel(before, true)} previously.`}</span>
                </li>)}
                {capacity.missing.map((message) => <li key={message}>{message}</li>)}
            </ul>}
            {capacityConfirmation && acknowledgement}
        </section>}
    </>;
}
