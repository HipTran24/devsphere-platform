"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { downloadReport, saveReportDownload } from "../tools/tools-api.js";
import { useToolsAction } from "../tools/tools-ui";
import { dateDay, dayLabel, forecastShiftLabel } from "./report-data.js";
import styles from "./ProjectReports.module.css";

const FORMATS = [
    ["PDF", "PDF", "Download PDF"],
    ["XLSX", "Excel", "Download Excel"],
];

export function ReportDownloads({ scope, id, clientView = false, reportData = null, onFeedback }) {
    const { t, translateError } = useLocale();
    const action = useToolsAction();
    const [statusMessage, setStatusMessage] = useState(null);

    function startDownload(format, label) {
        setStatusMessage({ pending: true, text: t("Preparing {format}…", { format: t(label) }) });
        onFeedback?.(null);

        if (!scope) {
            const payload = JSON.stringify({
                id,
                format,
                exportedAt: new Date().toISOString(),
                summary: reportData?.text?.summary ?? "",
            }, null, 2);
            const blob = new Blob([payload], { type: "application/octet-stream" });
            saveReportDownload({ blob, filename: `report-${id}.${format.toLowerCase()}` });
            const next = { text: t("{format} download started.", { format: t(label) }) };
            if (onFeedback) {
                setStatusMessage(null);
                onFeedback(next);
            } else {
                setStatusMessage(next);
            }
            return;
        }

        action.run(
            (signal) => downloadReport(scope, id, format, signal, { clientView }),
            (file) => {
                saveReportDownload(file);
                const next = { text: t("{format} download started.", { format: t(label) }) };
                if (onFeedback) {
                    setStatusMessage(null);
                    onFeedback(next);
                } else {
                    setStatusMessage(next);
                }
            },
            (error) => {
                const next = {
                    error: true,
                    text: translateError(error, t("Could not download the file. Try again.")),
                };
                if (onFeedback) {
                    setStatusMessage(null);
                    onFeedback(next);
                } else {
                    setStatusMessage(next);
                }
            },
        );
    }

    return (
        <div className={styles.downloadGroup}>
            <div className={styles.downloadActions} aria-label={t("Download report")} role="group">
                {FORMATS.map(([format, label, buttonLabel]) => (
                    <button
                        key={format}
                        className={`devsphere-button ${styles.button}`}
                        disabled={Boolean(action.pending || statusMessage?.pending)}
                        onClick={() => startDownload(format, label)}
                        type="button"
                    >
                        <Download size={14} aria-hidden="true" /> {t(buttonLabel)}
                    </button>
                ))}
            </div>
            {statusMessage && (
                <p
                    className={statusMessage.error ? styles.downloadError : styles.downloadStatus}
                    role={statusMessage.error ? "alert" : "status"}
                >
                    {statusMessage.text}
                </p>
            )}
        </div>
    );
}

export function PublishedForecast({ forecast, title = "Shared Forecast" }) {
    const { locale, t } = useLocale();
    if (!forecast?.before || !forecast?.after) return null;
    return (
        <section className={styles.publishedForecast} aria-label={t(title)}>
            <h3>{t(title)}</h3>
            <dl>
                {[
                    ["Before", forecast.before],
                    ["After", forecast.after],
                ].map(([label, point]) => (
                    <div key={label}>
                        <dt>{t(label)} · v{point.version}</dt>
                        <dd>
                            {dayLabel(dateDay(point.date), true, locale)}
                            {point.partial && <small>{t("Partial forecast")}</small>}
                        </dd>
                    </div>
                ))}
                <div>
                    <dt>{t("Forecast difference")}</dt>
                    <dd>{t(forecastShiftLabel(forecast.differenceDays))}</dd>
                </div>
            </dl>
        </section>
    );
}
