import { useMemo } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import { formatLocaleDate, formatLocaleNumber } from "../appearance/locale";
import styles from "./Administration.module.css";

export default function DailyAuditChart({ days }) {
    const { t, locale } = useLocale();
    const axisNumber = useMemo(
        () => new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-US", { notation: "compact", maximumFractionDigits: 1 }),
        [locale],
    );
    const shortDate = useMemo(
        () => new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", { month: "numeric", day: "numeric", timeZone: "UTC" }),
        [locale],
    );
    const peak = Math.max(0, ...days.map(({ count }) => count));
    const step = Math.max(1, Math.ceil(peak / 4));
    const scale = [0, step, step * 2, step * 3, step * 4];
    const top = scale.at(-1);
    const columns = days.map(({ date, count }) => ({ date, count, day: new Date(date) }));
    const tickPositions = days.length > 7
        ? [0, Math.round((days.length - 1) / 3), Math.round((days.length - 1) * 2 / 3), days.length - 1]
        : columns.map((_, index) => index);

    return <>
        <div className={styles.trendCanvas} aria-hidden="true">
            <div className={styles.trendPlot}>
                {scale.map((value) => <div key={value} className={styles.trendGridline}
                    style={{ bottom: (value / top * 100) + "%" }}><span>{axisNumber.format(value)}</span></div>)}
                <div className={styles.trendBars} data-dense={days.length > 7}>
                    {columns.map(({ date, count, day }) => <div key={date} className={styles.trendColumn}
                        title={t("{count} audit events on {date}", {
                            count: formatLocaleNumber(locale, count),
                            date: formatLocaleDate(locale, day, undefined, date),
                        })}>
                        <div className={styles.trendBar} style={{ "--bar-height": (count / top * 100) + "%" }}>
                            {days.length <= 7 && <span>{formatLocaleNumber(locale, count)}</span>}
                        </div>
                    </div>)}
                </div>
            </div>
            <div className={styles.trendDates} style={{ "--days": days.length }}>
                {tickPositions.map((index) => <time key={columns[index].date} dateTime={columns[index].date}
                    style={{ "--day-index": index }}>{shortDate.format(columns[index].day)}</time>)}
            </div>
        </div>
        <details className={styles.trendDetails}>
            <summary>{t("View daily counts")}</summary>
            <table className={styles.trendTable} aria-label={t("Daily audit counts")}>
                <thead><tr><th scope="col">{t("Date (UTC)")}</th><th scope="col">{t("Audit events")}</th></tr></thead>
                <tbody>{columns.map(({ date, count, day }) => <tr key={date}>
                    <th scope="row"><time dateTime={date}>{formatLocaleDate(locale, day, undefined, date)}</time></th><td>{formatLocaleNumber(locale, count)}</td>
                </tr>)}</tbody>
            </table>
        </details>
    </>;
}
