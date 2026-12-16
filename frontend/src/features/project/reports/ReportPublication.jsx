import { useLocale } from "../../appearance/LocaleProvider";
import { Download } from "lucide-react";
import { useState } from "react";
import { dateDay, dayLabel } from "../gantt/gantt-schedule";
import { downloadReport } from "./reports-api";
import { downloadReport as downloadLive } from "../tools/tools-api";
import { forecastShiftLabel } from "./schedule-comparison";
import styles from "./ProjectReports.module.css";

const formats = [["pdf", "PDF"], ["xlsx", "Excel"]];

async function saveLiveReport(scope, id, format, clientView) {
    // Main returns an authenticated attachment marked no-store.
    const { blob, filename } = await downloadLive(scope, id, format.toUpperCase(), undefined, { clientView });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    try { link.click(); }
    finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

export function ReportDownloads({ slug, scope, id, authorization, clientView = false, onFeedback }) {
    const { t } = useLocale();
    const [download, setDownload] = useState(null);

    async function start(format, label) {
        setDownload({ pending: true, text: `Preparing ${label}…` });
        onFeedback?.(null);
        let feedback;
        try {
            if (scope) await saveLiveReport(scope, id, format, clientView);
            else await downloadReport(slug, id, format, authorization);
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
        <div className={styles.downloadActions} aria-label={t("Download report")} role="group">
            {formats.map(([format, label]) => <button key={format} className={`devsphere-button ${styles.button}`}
                disabled={download?.pending} onClick={() => start(format, label)} type="button">
                <Download size={14} aria-hidden="true" /> {t("Download {format}", { format: label })}
            </button>)}
        </div>
        {download && <p className={download.error ? styles.downloadError : styles.downloadStatus}
            role={download.error ? "alert" : "status"}>{download.text}</p>}
    </div>;
}

export function PublishedForecast({ forecast, title = "Shared Forecast" }) {
    const { t, locale } = useLocale();
    return <section className={styles.publishedForecast} aria-label={t(title)}>
        <h3>{t(title)}</h3>
        <dl>
            {[[ "Before", forecast.before ], [ "After", forecast.after ]].map(([label, point]) => (
                <div key={label}>
                    <dt>{t(label)} · v{point.version}</dt>
                    <dd>{dayLabel(dateDay(point.date), true, locale)}{point.partial && <small>Partial Forecast</small>}</dd>
                </div>
            ))}
            <div><dt>{t("Forecast difference")}</dt><dd>{forecastShiftLabel(forecast.differenceDays)}</dd></div>
        </dl>
    </section>;
}
