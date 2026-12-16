import { useLocale } from "../../appearance/LocaleProvider";
import { useId, useState } from "react";
import { CircleCheck, Info, TrendingUp } from "lucide-react";
import { alertDay } from "../control-tower/work-item-alerts";
import { dateDay, dayLabel } from "../gantt/gantt-schedule";
import { approvalBreakdown } from "./report-data";
import { forecastShiftLabel } from "./schedule-comparison";
import styles from "./ProjectReports.module.css";

const xPosition = (index, count) => (index + 0.5) / count * 100;
const yPosition = (value, min, max) => (max - value) / (max - min) * 100;

function ChartPlot({ labels, ticks, children }) {
    return <div className={styles.chartScroll}>
        <div className={styles.chartFrame} style={{ "--chart-columns": labels.length }}>
            <div className={styles.chartAxis} aria-hidden="true">
                {ticks.map((label, index) => <span key={label}
                    style={{ top: `${index / (ticks.length - 1) * 100}%` }}>{label}</span>)}
            </div>
            <div className={styles.chartPlot}>
                <div className={styles.chartRules} aria-hidden="true">
                    {ticks.map((label) => <span key={label} />)}
                </div>
                {children}
            </div>
            <div className={styles.chartLabels} aria-hidden="true">
                {labels.map((label, index) => <span key={index}>{label}</span>)}
            </div>
        </div>
    </div>;
}

function DailyApprovals({ approved, timezone }) {
    let formatter;
    try {
        formatter = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: timezone });
    } catch {
        formatter = new Intl.DateTimeFormat("en-GB", { timeStyle: "short" });
    }

    return <ul className={`${styles.dailyApprovals} ${styles.scrollableList}`} aria-label="Approved work by item" tabIndex={0}>
        {approved.map(({ id, key, title, type, at }) => <li key={id}>
            <div><strong>{title}</strong><small>{key}{type && ` · ${type}`}</small></div>
            <time dateTime={at}>{formatter.format(new Date(at))}</time>
        </li>)}
    </ul>;
}

function ApprovedWorkChart({ period, approved, timezone }) {
    const { t } = useLocale();
    const title = useId();
    const [selectedDay, setSelectedDay] = useState(null);
    const entriesByDay = new Map();
    const totals = approvalBreakdown(approved);
    for (const entry of approved) {
        const day = alertDay(new Date(entry.at), timezone);
        const entries = entriesByDay.get(day) ?? [];
        entries.push(entry);
        entriesByDay.set(day, entries);
    }
    const days = period && period.start !== period.end
        ? Array.from({ length: period.end - period.start + 1 }, (_, index) => period.start + index) : [];
    const step = Math.max(1, Math.ceil(Math.max(0, ...Array.from(entriesByDay.values(), (entries) => entries.length)) / 4));
    const max = step * 4;
    const selected = days.includes(selectedDay);
    const selectedEntries = selected ? entriesByDay.get(selectedDay) ?? [] : [];
    const selectedBreakdown = approvalBreakdown(selectedEntries);

    return <section className={`${styles.panel} ${styles.chartCard} ${styles.approvalChart}`} aria-labelledby={title}>
        <header className={styles.chartHeading}>
            <div><h2 id={title}><CircleCheck size={16} aria-hidden="true" /> {t("Approved tasks")}</h2>
                <p className={styles.muted}>PM-approved tasks and bugs{period && ` · ${period.label}`}</p></div>
            {period && <p className={styles.chartMetric}><strong>{approved.length}</strong>
                <span className={styles.visuallyHidden}>{approved.length === 1 ? " task or bug approved" : " tasks and bugs approved"}</span>
                <span aria-hidden="true">{totals.unclassified ? "Approved items" : `Tasks ${totals.tasks} · Bugs ${totals.bugs}`}</span>
            </p>}
        </header>
        {!period || !approved.length ? <p className={`${styles.emptyState} ${styles.emptyStateFill}`} role="status">
            {period ? "No approvals recorded in this period." : "Select a reporting period to see approvals."}
        </p> : <>
            {days.length > 0 ? <><div className={styles.chartLegend}><span>Tasks</span><span>Bugs</span></div>
            <ChartPlot labels={days.map((day) => dayLabel(day))}
                ticks={[max, step * 3, step * 2, step, 0]}>
                <div className={styles.chartBars}>
                    {days.map((day) => {
                        const entries = entriesByDay.get(day) ?? [];
                        const count = entries.length;
                        const { tasks, bugs, unclassified } = approvalBreakdown(entries);
                        const label = `${dayLabel(day, true)}: ${count} approved`;
                        return <button key={day} type="button" aria-pressed={selectedDay === day} aria-label={label}
                            title={`${label} · ${tasks} tasks · ${bugs} bugs`}
                            style={{ "--bar-height": `${count / max * 100}%` }} onClick={() => setSelectedDay(day)}>
                            {count > 0 && <span className={styles.barTotal} aria-hidden="true">{count}</span>}
                            <span className={styles.barStack} aria-hidden="true">
                                <i style={{ flexGrow: tasks + unclassified }} /><i style={{ flexGrow: bugs }} />
                            </span>
                        </button>;
                    })}
                </div>
            </ChartPlot>
            <p className={styles.chartNote} aria-live="polite">{selected
                ? <><span>{dayLabel(selectedDay, true)} · {selectedEntries.length} approved</span>
                    {!selectedBreakdown.unclassified && <span> · Tasks {selectedBreakdown.tasks} · Bugs {selectedBreakdown.bugs}</span>}</>
                : "Counted once per task or bug in this period."}</p>
            </> : <DailyApprovals approved={approved} timezone={timezone} />}
        </>}
    </section>;
}

function ForecastTrendChart({ history, baselineVersion, loading, failed, timezone }) {
    const { t } = useLocale();
    const title = useId();
    const [selectedVersion, setSelectedVersion] = useState(null);
    const versions = history.toSorted((first, second) => first.number - second.number)
        .map((version) => ({ ...version, day: dateDay(version.date) }));
    const dates = versions.filter(({ day }) => Number.isFinite(day));
    const selected = dates.find(({ number }) => number === selectedVersion) ?? dates.at(-1);
    const latest = dates.at(-1);
    const baseline = dates.find(({ number }) => number === baselineVersion);
    const savedDay = selected && Number.isFinite(Date.parse(selected.savedAt))
        ? dayLabel(alertDay(new Date(selected.savedAt), timezone), true) : null;
    const missing = versions.length - dates.length;
    const message = loading ? "Loading saved Forecast dates…" : failed ? "Forecast history is unavailable. Refresh project status to retry."
        : !versions.length ? "No schedule versions saved yet." : "No saved Forecast dates in these versions.";

    return <section className={`${styles.panel} ${styles.chartCard} ${styles.forecastChart}`} aria-labelledby={title}>
        <header className={styles.chartHeading}>
            <div><h2 id={title}><TrendingUp size={17} aria-hidden="true" /> {t("Forecast trend")}</h2>
                <p className={styles.muted}>Forecast finish across saved schedule versions</p></div>
            {latest && !loading && !failed && <p className={styles.chartMetric}><strong>{dayLabel(latest.day, true)}</strong>
                <span>{baseline ? `${forecastShiftLabel(latest.day - baseline.day)} vs v${baseline.number} baseline` : `v${latest.number}`}</span>
            </p>}
        </header>
        {loading || failed || !dates.length ? <p className={`${styles.emptyState} ${styles.emptyStateFill}`} role="status">{message}</p> : <>
            <div className={`${styles.chartLegend} ${styles.forecastLegend}`}><span>Forecast finish</span><span>Partial</span><span>Missing data</span></div>
            <ForecastPlot versions={versions} dates={dates} selected={selected.number} onSelect={setSelectedVersion} />
            <div className={styles.forecastDetail} aria-live="polite"><Info size={15} aria-hidden="true" />
                <div><strong>{dayLabel(selected.day, true)}</strong>
                    <span>{`v${selected.number}${selected.partial ? " · Partial Forecast" : ""}`}</span>
                    {missing > 0 && <p>{missing} {missing === 1 ? "version has" : "versions have"} no saved Forecast date.</p>}
                </div>{savedDay && <time dateTime={selected.savedAt}>{savedDay}</time>}
            </div>
        </>}
    </section>;
}

function ForecastPlot({ versions, dates, selected, onSelect }) {
    const firstDay = Math.min(...dates.map(({ day }) => day));
    const lastDay = Math.max(...dates.map(({ day }) => day));
    const min = firstDay - 1;
    const step = Math.max(1, Math.ceil((lastDay - min + 1) / 4));
    const max = min + step * 4;
    const points = versions.map((version, index) => ({ ...version, x: xPosition(index, versions.length),
        y: Number.isFinite(version.day) ? yPosition(version.day, min, max) : null }));
    const path = points.map((point, index) => {
        if (point.y === null) return "";
        return `${index && points[index - 1].y !== null ? "L" : "M"} ${point.x} ${point.y}`;
    }).join(" ");
    const gaps = [];
    let lastKnown = null;
    points.forEach((point, index) => {
        if (point.y === null) return;
        if (lastKnown && points[index - 1].y === null) gaps.push(`${lastKnown.x},${lastKnown.y} ${point.x},${point.y}`);
        lastKnown = point;
    });

    return <ChartPlot labels={versions.map(({ number }) => `v${number}`)}
        ticks={[max, min + step * 3, min + step * 2, min + step, min].map((day) => dayLabel(day))}>
        <svg className={styles.chartLine} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={path} vectorEffect="non-scaling-stroke" />
            {gaps.map((gap) => <polyline key={gap} points={gap} vectorEffect="non-scaling-stroke" />)}
        </svg>
        {points.map((point) => {
            if (point.y === null) return null;
            const label = `v${point.number}: ${dayLabel(point.day, true)}${point.partial ? ", partial Forecast" : ""}`;
            return <button type="button" key={point.number} className={styles.chartPoint} aria-label={label} title={label}
                aria-pressed={selected === point.number} data-partial={point.partial ? "" : undefined}
                style={{ left: `${point.x}%`, top: `${point.y}%` }} onClick={() => onSelect(point.number)}><span /></button>;
        })}
    </ChartPlot>;
}

export default function ReportCharts({ facts, timezone, loading, scheduleFailed }) {
    return <div className={styles.chartGrid}>
        <ApprovedWorkChart key={facts.period?.label} period={facts.period} approved={facts.approved} timezone={timezone} />
        <ForecastTrendChart history={facts.schedule.history} baselineVersion={facts.schedule.baselineVersion}
            loading={loading} failed={scheduleFailed} timezone={timezone} />
    </div>;
}
