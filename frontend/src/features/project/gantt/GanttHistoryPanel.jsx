import { useState } from "react";
import { scheduleChanges } from "./gantt-history";
import { dateDay, dayLabel, scheduleLabel } from "./gantt-schedule";
import styles from "./ProjectGantt.module.css";
import GanttScheduleProposals from "./GanttScheduleProposals";

const savedDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const exclusionLabels = {
    cycle: "circular dependency",
    unavailable: "missing task or predecessor",
    unscheduled: "missing planned dates",
    "fixed-conflict": "conflicting frozen dates",
};

export default function GanttHistoryPanel({ history, currentEntries, committedDeadline, projectFinish, forecast,
    comparison, pending, error, onBaseline, onCompare, criticalPath, onToggleCriticalPath, proposal }) {
    const [selectedNumber, setSelectedNumber] = useState(comparison);
    const [confirmBaseline, setConfirmBaseline] = useState(false);
    const [showProposals, setShowProposals] = useState(false);
    const versions = history?.versions ?? [];
    const currentVersion = versions.at(-1);
    const selected = versions.find(({ number }) => number === selectedNumber) ?? currentVersion;
    const changes = selected ? scheduleChanges(selected.entries, currentEntries) : [];
    const baselineVersion = history?.baselineVersion;
    const confirmingBaseline = onBaseline && !baselineVersion && confirmBaseline;
    const latestIsCurrent = currentVersion && !scheduleChanges(currentVersion.entries, currentEntries).length;
    const comparingSelected = comparison === selected?.number;
    const deadline = dateDay(committedDeadline);

    async function saveBaseline() {
        if (await onBaseline(selected.number)) setConfirmBaseline(false);
    }

    return (
        <>
            <header className={styles.historyHeader}>
                <h2>Schedule history</h2>
            </header>
            <div className={styles.historyBody}>
                {error && <p className={styles.historyError} role="alert">{error}</p>}
                {projectFinish && <div className={styles.historyProjectDates}>
                    <dl>
                        <dt>Project deadline</dt>
                        <dd>{Number.isFinite(deadline) ? dayLabel(deadline, true) : "Not set"}</dd>
                        <dt>Planned finish</dt>
                        <dd>{projectFinish.finish === null ? "Not scheduled" : dayLabel(projectFinish.finish, true)}</dd>
                        {forecast && <>
                            <dt>Forecast finish</dt>
                            <dd>{forecast.finish ? dayLabel(dateDay(forecast.finish), true) : "Unavailable"}
                                {forecast.partial && <small className={styles.historyForecastNote}> · Partial</small>}
                            </dd>
                        </>}
                    </dl>
                    {projectFinish.unscheduled > 0 && <p>
                        {projectFinish.unscheduled} open {projectFinish.unscheduled === 1 ? "item needs" : "items need"} dates
                    </p>}
                </div>}
                {(proposal || onToggleCriticalPath) && <div className={styles.historyViewActions}>
                    {proposal && <button type="button" className="devsphere-button" aria-expanded={showProposals}
                        aria-label="Schedule proposals" onClick={() => setShowProposals((shown) => !shown)}>Proposals</button>}
                    {onToggleCriticalPath &&
                        <button type="button" className="devsphere-button" aria-pressed={criticalPath.shown}
                            onClick={onToggleCriticalPath}>Critical path</button>}
                </div>}
                {proposal && showProposals && <GanttScheduleProposals {...proposal} />}
                {onToggleCriticalPath && criticalPath.shown && <section className={styles.historyCriticalPath} aria-label="Critical path analysis">
                    {criticalPath.error && <p role="alert">{criticalPath.error}</p>}
                    {!criticalPath.result && !criticalPath.error && <p role="status">Analyzing current schedule…</p>}
                    {criticalPath.result && <CriticalPathSummary result={criticalPath.result} />}
                </section>}
                {!selected && pending && <p role="status">Loading schedule history…</p>}
                {selected && <>
                    <ol aria-label="Schedule versions" className={styles.historyVersions}>
                        {versions.toReversed().map((version, index) => {
                            const previous = versions.at(-index - 2);
                            const changed = previous ? scheduleChanges(previous.entries, version.entries) : [];
                            return <li key={version.number}>
                                <button type="button" className="devsphere-button" aria-pressed={selected.number === version.number}
                                    disabled={pending} onClick={() => { setSelectedNumber(version.number); setConfirmBaseline(false); }}>
                                    <span className={styles.historyVersionTitle}>
                                        <strong>v{version.number}</strong>
                                        {version.number === baselineVersion && <span>Baseline</span>}
                                        {version.number === currentVersion.number && <span>{latestIsCurrent ? "Current" : "Latest saved"}</span>}
                                    </span>
                                    <small>{version.actor || "Initial schedule"} · {savedDate.format(new Date(version.savedAt))}</small>
                                    {changed.length > 0 && <small>{changed.slice(0, 3).map(({ item }) => item.key).join(", ")}
                                        {changed.length > 3 ? ` +${changed.length - 3}` : ""}</small>}
                                </button>
                            </li>;
                        })}
                    </ol>
                    {confirmingBaseline && <div className={styles.historyConfirmation}>
                        <p>Use v{selected.number} as the baseline for the whole project?</p>
                        <div className={styles.historyActions}>
                            <button type="button" className={`devsphere-button ${styles.historyPrimary}`} disabled={pending} onClick={saveBaseline}>Confirm baseline</button>
                            <button type="button" className="devsphere-button" disabled={pending} onClick={() => setConfirmBaseline(false)}>Cancel</button>
                        </div>
                    </div>}
                    {!confirmingBaseline && changes.length > 0 && <section className={styles.historyChanges} aria-label="Schedule changes">
                        <ul>{changes.map(({ item, before, after }) => {
                            const shift = before && after && after.end - before.end;
                            return <li key={item.id}>
                                <strong>{item.key} · {item.title}</strong>
                                <dl>
                                    <div><dt>v{selected.number}</dt><dd>{scheduleLabel(before, true)}</dd></div>
                                    <div><dt>Current</dt><dd>{scheduleLabel(after, true)}</dd></div>
                                </dl>
                                {Boolean(shift) && <small>Finish {shift > 0 ? "+" : ""}{shift}d</small>}
                            </li>;
                        })}</ul>
                    </section>}
                    {!confirmingBaseline && (changes.length > 0 || comparison != null || (onBaseline && !baselineVersion && selected.entries.length > 0)) &&
                        <div className={styles.historyActions}>
                            {changes.length > 0 && !comparingSelected && <button type="button" className={`devsphere-button ${styles.historyPrimary}`}
                                aria-label="Compare with current" disabled={pending} onClick={() => onCompare(selected.number)}>Compare</button>}
                            {comparison != null && <button type="button" className="devsphere-button" disabled={pending}
                                aria-label="Stop comparing" onClick={() => onCompare(null)}>Stop</button>}
                            {onBaseline && !baselineVersion && selected.entries.length > 0 && <button type="button"
                                className={`devsphere-button ${changes.length ? "" : styles.historyPrimary}`}
                                disabled={pending} onClick={() => setConfirmBaseline(true)}>Set baseline</button>}
                        </div>}
                    {!selected.entries.length && !changes.length && <p>No scheduled tasks in this version.</p>}
                </>}
            </div>
        </>
    );
}

function CriticalPathSummary({ result }) {
    const { analysis, version } = result;
    const finish = dateDay(analysis.finish);
    const exclusions = new Map();
    for (const { reason, itemIds } of analysis.excluded) {
        exclusions.set(reason, (exclusions.get(reason) ?? 0) + itemIds.length);
    }
    return <>
        <p>{Number.isFinite(finish) ? `${analysis.excluded.length ? "Partial CPM finish" : "CPM finish"}: ${dayLabel(finish, true)}`
            : "No complete chains to analyze."}{version && ` · v${version}`}</p>
        {exclusions.size > 0 && <ul className={styles.criticalExclusions}>
            {[...exclusions].map(([reason, count]) => <li key={reason}>{count} excluded · {exclusionLabels[reason]}</li>)}
        </ul>}
    </>;
}
