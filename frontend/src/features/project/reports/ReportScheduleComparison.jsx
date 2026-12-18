"use client";

import { ArrowRight, GitCompareArrows } from "lucide-react";
import { useId, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import {
    alertDay,
    compactScheduleLabel,
    compareScheduleVersions,
    dateDay,
    dayLabel,
    forecastShiftLabel,
    scheduleLabel,
} from "./report-data.js";
import styles from "./ProjectReports.module.css";

function initialsFor(name) {
    if (!name) return "?";
    return name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() || "")
        .join("");
}

function Assignee({ name }) {
    const { t } = useLocale();
    if (!name) return <span className={styles.muted}>{t("Unassigned")}</span>;
    return (
        <span className={styles.compareAssignee}>
            <span className={styles.compareAvatar} aria-hidden="true">
                {initialsFor(name)}
            </span>
            <span>{name}</span>
        </span>
    );
}

function AssignmentChange({ assignment, completeAudit }) {
    const { t } = useLocale();
    if (!assignment) return t(completeAudit ? "No recorded change" : "Unavailable");
    const { oldAssignee, newAssignee, count } = assignment;

    return (
        <>
            <div className={styles.compareAssignment}>
                {oldAssignee === newAssignee ? (
                    newAssignee ? (
                        <>{t("Returned to")} <Assignee name={newAssignee} /></>
                    ) : (
                        t("Unassigned again")
                    )
                ) : (
                    <>
                        <Assignee name={oldAssignee} />
                        <span className={styles.muted}>→</span>
                        <Assignee name={newAssignee} />
                    </>
                )}
            </div>
            {count > 1 && <small>{t("{count} changes", { count })}</small>}
        </>
    );
}

export default function ReportScheduleComparison({ history, loading, timezone }) {
    const { locale, t } = useLocale();
    const [selection, setSelection] = useState({ before: null, after: null });
    const [showAll, setShowAll] = useState(false);
    const id = useId();

    const versions = [...(history?.versions ?? [])].sort((first, second) => first.number - second.number);
    const after = versions.find(({ number }) => number === selection.after) ?? versions[versions.length - 1];
    const older = versions.filter(({ number }) => number < (after?.number ?? -1));
    const before = older.find(({ number }) => number === selection.before)
        ?? older.find(({ number }) => number === history?.baselineVersion)
        ?? older[older.length - 1];

    const comparison = before && after ? compareScheduleVersions(versions, before, after) : null;
    const rows = comparison?.rows.filter((row) => showAll || row.datesChanged || row.assignment) ?? [];

    function forecastLabel(forecast) {
        const day = dateDay(forecast?.forecastFinish);
        return Number.isFinite(day) ? dayLabel(day, true, locale) : t("Unavailable");
    }

    function optionLabel(version) {
        const time = Date.parse(version.savedAt);
        const date = Number.isFinite(time) ? dayLabel(alertDay(new Date(time), timezone), true, locale) : "";
        return `v${version.number}${version.number === history?.baselineVersion ? ` · ${t("Baseline")}` : ""}${date ? ` · ${date}` : ""}`;
    }

    return (
        <section className={`${styles.panel} ${styles.comparison}`} id="schedule-comparison" aria-labelledby={`${id}-title`}>
            <div className={`${styles.sectionHeading} ${styles.compareHeading}`}>
                <div>
                    <h2 id={`${id}-title`}>
                        <GitCompareArrows size={16} aria-hidden="true" /> {t("Compare schedule versions")}
                    </h2>
                    <p className={styles.muted}>{t("Inspect date shifts, assignee changes, and Forecast differences.")}</p>
                </div>
                {comparison && !loading && (
                    <div className={styles.compareFilters}>
                        <div>
                            <label htmlFor={`${id}-before`}>{t("Before version")}</label>
                            <select
                                id={`${id}-before`}
                                value={before.number}
                                onChange={(event) => setSelection({ before: Number(event.target.value), after: after.number })}
                            >
                                {older.map((version) => (
                                    <option key={version.number} value={version.number}>{optionLabel(version)}</option>
                                ))}
                            </select>
                        </div>
                        <ArrowRight size={15} aria-hidden="true" />
                        <div>
                            <label htmlFor={`${id}-after`}>{t("After version")}</label>
                            <select
                                id={`${id}-after`}
                                value={after.number}
                                onChange={(event) => setSelection({ before: before.number, after: Number(event.target.value) })}
                            >
                                {versions
                                    .filter(({ number }) => number > before.number)
                                    .map((version) => (
                                        <option key={version.number} value={version.number}>{optionLabel(version)}</option>
                                    ))}
                            </select>
                        </div>
                    </div>
                )}
            </div>

            {loading ? (
                <p role="status" className={styles.muted}>{t("Loading schedule versions…")}</p>
            ) : !comparison ? (
                <p role="status" className={styles.emptyState}>{t("Save at least two schedule versions to compare them.")}</p>
            ) : (
                <>
                    <dl className={styles.compareStats} aria-label={t("Comparison summary")}>
                        <div>
                            <dt>{t("Forecast finish")}</dt>
                            <dd className={styles.forecastPair}>
                                <span>
                                    <small>v{before.number}</small>
                                    {forecastLabel(before.forecast)}
                                    {before.forecast?.partial && <small>{t("Partial")}</small>}
                                </span>
                                <ArrowRight size={14} aria-hidden="true" />
                                <span>
                                    <small>v{after.number}</small>
                                    {forecastLabel(after.forecast)}
                                    {after.forecast?.partial && <small>{t("Partial")}</small>}
                                </span>
                            </dd>
                        </div>
                        <div>
                            <dt>{t("Forecast difference")}</dt>
                            <dd className={styles.amber}>{t(forecastShiftLabel(comparison.forecastShift))}</dd>
                        </div>
                        <div>
                            <dt>{t("Tasks with date changes")}</dt>
                            <dd>{comparison.dateChanges}</dd>
                        </div>
                        <div>
                            <dt>{t("Tasks reassigned")}</dt>
                            <dd>
                                {comparison.completeAudit
                                    ? comparison.reassigned
                                    : comparison.reassigned
                                        ? `${t("At least")} ${comparison.reassigned}`
                                        : t("Unavailable")}
                            </dd>
                        </div>
                    </dl>

                    <div className={styles.sectionHeading}>
                        <h3>{t("Task changes")}</h3>
                        <label className={styles.compareToggle}>
                            <input
                                type="checkbox"
                                checked={showAll}
                                onChange={(event) => setShowAll(event.target.checked)}
                            />
                            {t("Show unchanged tasks")}
                        </label>
                    </div>

                    {rows.length > 0 ? (
                        <table className={styles.compareTable} aria-label={t("Task dates by schedule version")}>
                            <thead>
                                <tr>
                                    <th scope="col">{t("Task")}</th>
                                    <th scope="col">{t("Before")} · v{before.number}</th>
                                    <th scope="col">{t("After")} · v{after.number}</th>
                                    <th scope="col">{t("Assignment")}</th>
                                    <th scope="col">{t("Finish delta")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map(({ item, before: oldDates, after: newDates, assignment }) => {
                                    const delta = (newDates?.end ?? NaN) - (oldDates?.end ?? NaN);
                                    return (
                                        <tr key={item.id}>
                                            <th scope="row">
                                                <small>{item.key ?? item.id}</small>
                                                {item.title && <strong>{item.title}</strong>}
                                            </th>
                                            <td>
                                                <span className={styles.compareCellLabel} aria-hidden="true">
                                                    {t("Before")} · v{before.number}
                                                </span>
                                                <span className={styles.compareDates} title={scheduleLabel(oldDates, true, locale)}>
                                                    {compactScheduleLabel(oldDates, locale)}
                                                </span>
                                            </td>
                                            <td>
                                                <span className={styles.compareCellLabel} aria-hidden="true">
                                                    {t("After")} · v{after.number}
                                                </span>
                                                <span className={styles.compareDates} title={scheduleLabel(newDates, true, locale)}>
                                                    {compactScheduleLabel(newDates, locale)}
                                                </span>
                                            </td>
                                            <td>
                                                <span className={styles.compareCellLabel} aria-hidden="true">{t("Assignment")}</span>
                                                <AssignmentChange assignment={assignment} completeAudit={comparison.completeAudit} />
                                            </td>
                                            <td>
                                                <span className={styles.compareCellLabel} aria-hidden="true">{t("Finish delta")}</span>
                                                <strong className={styles.amber}>
                                                    {Number.isFinite(delta) ? `${delta > 0 ? "+" : ""}${delta}d` : "—"}
                                                </strong>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    ) : (
                        <p role="status" className={styles.emptyState}>
                            {t(showAll
                                ? "No tasks have saved dates or assignment changes."
                                : "No recorded date or assignment changes between these versions.")}
                        </p>
                    )}
                </>
            )}
        </section>
    );
}
