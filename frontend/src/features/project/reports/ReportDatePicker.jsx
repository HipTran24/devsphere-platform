import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { dateDay, dayLabel, scheduleDates, scheduleLabel, startOfWeek } from "../gantt/gantt-schedule";
import styles from "./ProjectReports.module.css";

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const vietnameseMonth = new Intl.DateTimeFormat("vi-VN", { month: "long", year: "numeric", timeZone: "UTC" });
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function isoDay(day) {
    return scheduleDates({ start: day, end: day }).plannedStart;
}

export default function ReportDatePicker({ date, period, today, weekly, disabled, onChange }) {
    const { t, locale } = useLocale();
    const id = useId();
    const panel = useRef(null);
    const trigger = useRef(null);
    const selected = dateDay(date);
    const [visibleMonth, setVisibleMonth] = useState(() => (date || isoDay(today)).slice(0, 7));
    const [enteredDate, setEnteredDate] = useState(date);
    const monthStart = dateDay(`${visibleMonth}-01`);
    const monthDate = new Date(`${visibleMonth}-01T00:00:00Z`);
    const monthHeading = (locale === "vi" ? vietnameseMonth : monthFormat).format(monthDate);
    monthDate.setUTCMonth(monthDate.getUTCMonth() + 1);
    const nextMonth = monthDate.toISOString().slice(0, 7);
    const monthEnd = visibleMonth === "9999-12" ? dateDay("9999-12-31") : dateDay(`${nextMonth}-01`) - 1;
    monthDate.setUTCMonth(monthDate.getUTCMonth() - 2);
    const previousMonth = monthDate.toISOString().slice(0, 7);
    const label = t(weekly ? "Date in week" : "Report date");
    const periodLabel = period ? scheduleLabel(period, true, locale) : null;

    function pick(value) {
        panel.current.hidePopover();
        trigger.current.focus();
        if (value !== date) onChange(value);
    }

    return <>
        <button ref={trigger} type="button" popoverTarget={id} className={`${styles.periodPicker} ${styles.datePicker}`}
            aria-label={`${label}: ${periodLabel ?? t("Select a date")}`} disabled={disabled} onClick={() => {
                if (!panel.current.matches(":popover-open")) {
                    setVisibleMonth((date || isoDay(today)).slice(0, 7));
                    setEnteredDate(date);
                }
            }}>
            <CalendarDays size={15} aria-hidden="true" />
            <span>{periodLabel ?? t(weekly ? "Select a week" : "Select a date")}</span>
            <ChevronDown size={14} aria-hidden="true" />
        </button>
        <div ref={panel} id={id} popover="auto" role="dialog" aria-label={t(weekly ? "Choose a reporting week" : "Choose a report date")}
            className={styles.datePopover}>
            <div className={styles.calendarHeading}>
                <button type="button" aria-label={t("Previous month")} disabled={visibleMonth === "0001-01"}
                    onClick={() => setVisibleMonth(previousMonth)}><ChevronLeft size={16} /></button>
                <strong aria-live="polite">{monthHeading}</strong>
                <button type="button" aria-label={t("Next month")} disabled={visibleMonth === "9999-12"}
                    onClick={() => setVisibleMonth(nextMonth)}><ChevronRight size={16} /></button>
            </div>
            <div className={styles.calendarDays} role="group" aria-label={monthHeading}>
                {(locale === "vi" ? ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] : weekdays)
                    .map((weekday) => <span key={weekday} aria-hidden="true">{weekday}</span>)}
                {Array.from({ length: monthStart - startOfWeek(monthStart) }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
                {Array.from({ length: monthEnd - monthStart + 1 }, (_, index) => {
                    const day = monthStart + index;
                    return <button key={day} type="button" aria-label={dayLabel(day, true, locale)} aria-pressed={day === selected}
                        aria-current={day === today ? "date" : undefined}
                        data-in-week={weekly && day >= period?.start && day <= period?.end ? "true" : undefined}
                        onClick={() => pick(isoDay(day))}>{index + 1}</button>;
                })}
            </div>
            <form className={styles.calendarEntry} onSubmit={(event) => {
                event.preventDefault();
                pick(enteredDate);
            }}>
                <input type="date" aria-label={t("Enter date")} min="0001-01-01" max="9999-12-31" required value={enteredDate}
                    onChange={(event) => setEnteredDate(event.target.value)} />
                <button type="submit">{t("Go")}</button>
            </form>
        </div>
    </>;
}
