import { Download } from "lucide-react";
import { useState } from "react";
import { dateDay, dayLabel } from "../gantt/gantt-schedule";
import { downloadReport } from "./reports-api";
import { forecastShiftLabel } from "./schedule-comparison";
import styles from "./ProjectReports.module.css";

const formats = [["pdf", "PDF"], ["xlsx", "Excel"]];

export function ReportDownloads({ slug, id, authorization, onFeedback }) {
    const [download, setDownload] = useState(null);

    async function start(format, label) {
        setDownload({ pending: true, text: `Preparing ${label}…` });
        onFeedback?.(null);
        let feedback;
        try {
            await downloadReport(slug, id, format, authorization);
            feedback = { text: `${label} download started.` };
        } catch (error) {
            feedback = { error: true, text: error instanceof TypeError ? "Could not download the file. Try again." : error.message };
        }
        if (onFeedback) {
            setDownload(null);
            onFeedback(feedback);
        } else {
            setDownload(feedback);
        }
    }

    return <div className={styles.downloadGroup}>
        <div className={styles.downloadActions} aria-label="Download report" role="group">
            {formats.map(([format, label]) => <button key={format} className={`devsphere-button ${styles.button}`}
                disabled={download?.pending} onClick={() => start(format, label)} type="button">
                <Download size={14} aria-hidden="true" /> Download {label}
            </button>)}
        </div>
        {download && <p className={download.error ? styles.downloadError : styles.downloadStatus}
            role={download.error ? "alert" : "status"}>{download.text}</p>}
    </div>;
}

export function PublishedForecast({ forecast, title = "Shared Forecast" }) {
    return <section className={styles.publishedForecast} aria-label={title}>
        <h3>{title}</h3>
        <dl>
            {[[ "Before", forecast.before ], [ "After", forecast.after ]].map(([label, point]) => (
                <div key={label}>
                    <dt>{label} · v{point.version}</dt>
                    <dd>{dayLabel(dateDay(point.date), true)}{point.partial && <small>Partial Forecast</small>}</dd>
                </div>
            ))}
            <div><dt>Forecast difference</dt><dd>{forecastShiftLabel(forecast.differenceDays)}</dd></div>
        </dl>
    </section>;
}
