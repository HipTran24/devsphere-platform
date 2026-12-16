import { useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { scheduleChanges } from "./gantt-history";
import { dateDay, dayLabel, scheduleLabel } from "./gantt-schedule";
import styles from "./ProjectGantt.module.css";
import GanttScheduleProposals from "./GanttScheduleProposals";

const exclusionLabels = {
    cycle: "circular dependency",
    unavailable: "missing task or predecessor",
    unscheduled: "missing planned dates",
    "fixed-conflict": "conflicting frozen dates",
};

function savedFinish(value, emptyText, locale = "en") {
    const day = dateDay(value);
    return Number.isFinite(day) ? dayLabel(day, true, locale) : emptyText;
}

export default function GanttHistoryPanel({ history, currentEntries, committedDeadline, projectFinish, forecast,
    comparison, pending, error, onBaseline, onCompare, criticalPath, onToggleCriticalPath, proposal, openProposals, proposalLoading }) {
    const { locale, t, formatDateTime } = useLocale();
    const [selectedNumber, setSelectedNumber] = useState(comparison);
    const [confirmBaseline, setConfirmBaseline] = useState(false);
    const [showProposals, setShowProposals] = useState(Boolean(openProposals));
    const versions = history?.versions ?? [];
    const currentVersion = versions.at(-1);
    const selected = versions.find(({ number }) => number === selectedNumber) ?? currentVersion;
    const changes = selected ? scheduleChanges(selected.entries, currentEntries) : [];
    const baselineVersion = history?.baselineVersion;
    const confirmingBaseline = onBaseline && !baselineVersion && confirmBaseline;
    const latestIsCurrent = currentVersion && !scheduleChanges(currentVersion.entries, currentEntries).length;
    const comparingSelected = comparison === selected?.number;
    const deadline = dateDay(committedDeadline);
    const savedForecast = selected?.forecast;
    const forecastShift = dateDay(forecast?.finish) - dateDay(savedForecast?.forecastFinish);

    async function saveBaseline() {
        if (await onBaseline(selected.number)) setConfirmBaseline(false);
    }

    return (
        <>
            <header className={styles.historyHeader}>
                <h2>{t("Schedule history")}</h2>
            </header>
            <div className={styles.historyBody}>
                {error && <p className={styles.historyError} role="alert">{error}</p>}
                {projectFinish && <div className={styles.historyProjectDates}>
                    <dl>
                        <dt>{t("Project deadline")}</dt>
                        <dd>{Number.isFinite(deadline) ? dayLabel(deadline, true, locale) : t("Not set")}</dd>
                        <dt>{t("Planned finish")}</dt>
                        <dd>{projectFinish.finish === null ? t("Not scheduled") : dayLabel(projectFinish.finish, true, locale)}</dd>
                        {forecast && <>
                            <dt>{t("Forecast finish")}</dt>
                            <dd>{forecast.finish ? dayLabel(dateDay(forecast.finish), true, locale) : t("Unavailable")}
                                {forecast.partial && <small className={styles.historyForecastNote}> · {t("Partial")}</small>}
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
                {openProposals && !proposal && <p role="status">
                    {proposalLoading ? "Loading schedule proposals…" : "Schedule proposals are unavailable for this project."}
                </p>}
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
                                    <small>{version.actor || t("Initial schedule")} · {formatDateTime(version.savedAt)}</small>
                                    {changed.length > 0 && <small>{changed.slice(0, 3).map(({ item }) => item.key).join(", ")}
                                        {changed.length > 3 ? ` +${changed.length - 3}` : ""}</small>}
                                </button>
                            </li>;
                        })}
                    </ol>
                    {forecast && !confirmingBaseline && <section className={styles.historyProjectDates} aria-label={t("Version forecast")}>
                        <table className={styles.historyForecastComparison} aria-label={t("Finish dates by version")}>
                            <thead>
                                <tr>
                                    <td />
                                    <th scope="col">v{selected.number}</th>
                                    <th scope="col">{t("Current")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <th scope="row">{t("Planned finish")}</th>
                                    <td>{savedFinish(savedForecast?.plannedFinish, t(savedForecast ? "Not scheduled" : "Unavailable"), locale)}</td>
                                    <td>{projectFinish?.finish == null ? t("Not scheduled") : dayLabel(projectFinish.finish, true, locale)}</td>
                                </tr>
                                <tr>
                                    <th scope="row">{t("Forecast finish")}</th>
                                    <td>{savedFinish(savedForecast?.forecastFinish, t("Unavailable"), locale)}
                                        {savedForecast?.partial && <small>{t("Partial")}</small>}</td>
                                    <td>{savedFinish(forecast.finish, t("Unavailable"), locale)}
                                        {forecast.partial && <small>{t("Partial")}</small>}</td>
                                </tr>
                            </tbody>
                        </table>
                        {Number.isFinite(forecastShift) && <p>{forecastShift === 0 ? "Same forecast finish"
                            : `${Math.abs(forecastShift)}d ${forecastShift > 0 ? "later" : "earlier"}`}</p>}
                    </section>}
                    {!confirmingBaseline && selected.workItemChanges?.length > 0 &&
                        <section className={styles.historyChanges} aria-label="Work item changes">
                            <ul>{selected.workItemChanges.map((change) => (
                                <li key={`${change.id}-${change.action}`} className={styles.historyWorkItemChange}>
                                    <strong>{change.taskKey}</strong>
                                    <small>{change.action === "ASSIGNMENT"
                                        ? `Assignee: ${change.oldAssignee ?? "Unassigned"} → ${change.newAssignee ?? "Unassigned"}`
                                        : change.action === "ARCHIVE" ? "Deleted from Backlog" : "Restored to Backlog"}</small>
                                </li>
                            ))}</ul>
                        </section>}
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
