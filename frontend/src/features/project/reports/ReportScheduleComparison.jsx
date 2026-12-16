import { useLocale } from "../../appearance/LocaleProvider";
import { ArrowRight, GitCompareArrows } from "lucide-react";
import { useId, useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { alertDay } from "../control-tower/work-item-alerts";
import { compactScheduleLabel, dateDay, dayLabel, scheduleLabel } from "../gantt/gantt-schedule";
import { compareScheduleVersions, forecastShiftLabel } from "./schedule-comparison";
import styles from "./ProjectReports.module.css";

function forecastLabel(forecast) {
    const day = dateDay(forecast?.forecastFinish);
    return Number.isFinite(day) ? dayLabel(day, true) : "Unavailable";
}

function Assignee({ name }) {
    if (!name) return <span className={styles.muted}>Unassigned</span>;
    return <span className={styles.compareAssignee}>
        <span className={styles.compareAvatar} style={avatarStyle({ displayName: name })} aria-hidden="true">
            {avatarInitials(name)}
        </span>
        <span>{name}</span>
    </span>;
}

function AssignmentChange({ assignment, completeAudit }) {
    if (!assignment) return completeAudit ? "No recorded change" : "Unavailable";
    const { oldAssignee, newAssignee, count } = assignment;

    return <>
        <div className={styles.compareAssignment}>
            {oldAssignee === newAssignee
                ? newAssignee ? <>Returned to <Assignee name={newAssignee} /></> : "Unassigned again"
                : <><Assignee name={oldAssignee} /> <span className={styles.muted}>→</span> <Assignee name={newAssignee} /></>}
        </div>
        {count > 1 && <small>{count} changes</small>}
    </>;
}

export default function ReportScheduleComparison({ history, loading, scheduleFailed, timezone }) {
    const { t } = useLocale();
    const [selection, setSelection] = useState({ before: null, after: null });
    const [showAll, setShowAll] = useState(false);
    const id = useId();
    const versions = (history?.versions ?? []).toSorted((first, second) => first.number - second.number);
    const after = versions.find(({ number }) => number === selection.after) ?? versions.at(-1);
    const older = versions.filter(({ number }) => number < after?.number);
    const before = older.find(({ number }) => number === selection.before)
        ?? older.find(({ number }) => number === history?.baselineVersion) ?? older.at(-1);
    const comparison = before && after ? compareScheduleVersions(versions, before, after) : null;
    const rows = comparison?.rows.filter((row) => showAll || row.datesChanged || row.assignment) ?? [];

    function optionLabel(version) {
        const time = Date.parse(version.savedAt);
        const date = Number.isFinite(time) ? dayLabel(alertDay(new Date(time), timezone), true) : "";
        return `v${version.number}${version.number === history?.baselineVersion ? " · Baseline" : ""}${date ? ` · ${date}` : ""}`;
    }

    return <section className={`${styles.panel} ${styles.comparison}`} id="schedule-comparison" aria-labelledby={`${id}-title`}>
        <div className={`${styles.sectionHeading} ${styles.compareHeading}`}>
            <div><h2 id={`${id}-title`}><GitCompareArrows size={16} aria-hidden="true" /> {t("Compare schedule versions")}</h2>
                <p className={styles.muted}>Inspect date shifts, assignee changes, and Forecast differences.</p></div>
                        {comparison && !loading && !scheduleFailed && <div className={styles.compareFilters}>
                            <div><label htmlFor={`${id}-before`}>{t("Before version")}</label>
                                <select id={`${id}-before`} value={before.number}
                                    onChange={(event) => setSelection({ before: Number(event.target.value), after: after.number })}>
                                    {older.map((version) => <option key={version.number} value={version.number}>{optionLabel(version)}</option>)}
                                </select>
                            </div>
                            <ArrowRight size={15} aria-hidden="true" />
                            <div><label htmlFor={`${id}-after`}>{t("After version")}</label>
                                <select id={`${id}-after`} value={after.number}
                                    onChange={(event) => setSelection({ before: before.number, after: Number(event.target.value) })}>
                                    {versions.filter(({ number }) => number > before.number)
                                        .map((version) => <option key={version.number} value={version.number}>{optionLabel(version)}</option>)}
                                </select>
                            </div>
                        </div>}
        </div>
        {loading ? <p role="status" className={styles.muted}>Loading schedule versions…</p>
            : scheduleFailed ? <p role="status" className={styles.muted}>Schedule versions are unavailable. Refresh the project status to retry.</p>
                : !comparison ? <p role="status" className={styles.emptyState}>Save at least two schedule versions to compare them.</p>
                    : <>
                        <dl className={styles.compareStats} aria-label={t("Comparison summary")}>
                            <div><dt>Forecast finish</dt><dd className={styles.forecastPair}>
                                <span><small>v{before.number}</small>{forecastLabel(before.forecast)}{before.forecast?.partial && <small>Partial</small>}</span>
                                <ArrowRight size={14} aria-hidden="true" />
                                <span><small>v{after.number}</small>{forecastLabel(after.forecast)}{after.forecast?.partial && <small>Partial</small>}</span>
                            </dd></div>
                            <div><dt>{t("Forecast difference")}</dt><dd className={styles.amber}>{forecastShiftLabel(comparison.forecastShift)}</dd></div>
                            <div><dt>Tasks with date changes</dt><dd>{comparison.dateChanges}</dd></div>
                            <div><dt>Tasks reassigned</dt><dd>{comparison.completeAudit ? comparison.reassigned
                                : comparison.reassigned ? `At least ${comparison.reassigned}` : "Unavailable"}</dd></div>
                        </dl>
                        <p className={styles.muted}>{comparison.completeAudit
                            ? "Tasks reassigned counts each task once, even if its assignee changed more than once."
                            : "Some versions have no assignment audit. The reassignment total may be incomplete."}</p>
                        <div className={styles.sectionHeading}>
                            <h3>{t("Task changes")}</h3>
                            <label className={styles.compareToggle}><input type="checkbox" checked={showAll}
                                onChange={(event) => setShowAll(event.target.checked)} /> Show unchanged tasks</label>
                        </div>
                        {rows.length ? <table className={styles.compareTable} aria-label={t("Task dates by schedule version")}>
                            <thead><tr><th scope="col">Task</th><th scope="col">Before · v{before.number}</th>
                                <th scope="col">After · v{after.number}</th><th scope="col">Assignment</th><th scope="col">Finish delta</th></tr></thead>
                            <tbody>{rows.map(({ item, before: oldDates, after: newDates, assignment }) => {
                                const delta = newDates?.end - oldDates?.end;
                                return <tr key={item.id}>
                                <th scope="row"><small>{item.key ?? item.id}</small>{item.title && <strong>{item.title}</strong>}</th>
                                <td><span className={styles.compareCellLabel} aria-hidden="true">Before · v{before.number}</span>
                                    <span className={styles.compareDates} title={scheduleLabel(oldDates, true)}>{compactScheduleLabel(oldDates)}</span></td>
                                <td><span className={styles.compareCellLabel} aria-hidden="true">After · v{after.number}</span>
                                    <span className={styles.compareDates} title={scheduleLabel(newDates, true)}>{compactScheduleLabel(newDates)}</span></td>
                                <td><span className={styles.compareCellLabel} aria-hidden="true">Assignment</span>
                                    <AssignmentChange assignment={assignment} completeAudit={comparison.completeAudit} /></td>
                                <td><span className={styles.compareCellLabel} aria-hidden="true">Finish delta</span><strong className={styles.amber}>
                                    {Number.isFinite(delta) ? `${delta > 0 ? "+" : ""}${delta}d` : "—"}
                                </strong></td>
                            </tr>; })}</tbody>
                        </table> : <p role="status" className={styles.emptyState}>{showAll ? "No tasks have saved dates or assignment changes."
                            : "No recorded date or assignment changes between these versions."}</p>}
                    </>}
    </section>;
}
