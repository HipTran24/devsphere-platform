"use client";

import { Activity, Cpu, RefreshCw, Sparkles } from "lucide-react";
import { useLocale } from "../appearance/LocaleProvider";
import ProviderLogo from "./ProviderLogo";
import { displayStatus } from "../governance/WorkflowState";
import useResource from "../governance/useResource";
import styles from "./UserAiUsagePanel.module.css";

const USAGE_PATH = "/api/v1/users/me/ai/usage?limit=30";

const sourceLabels = {
    SYSTEM: "System AI",
    PERSONAL: "Personal AI",
    WORKSPACE: "Workspace AI",
};

export default function UserAiUsagePanel({ refreshKey = 0 }) {
    const { t, formatNumber, formatDateTime } = useLocale();
    const resource = useResource(`${USAGE_PATH}&_=${refreshKey}`, { interval: 0 });
    const data = resource.data;

    if (!data) {
        return null;
    }

    const total = data.total || {};
    const quota = data.quota;
    const byConnection = data.byConnection || [];
    const recentLogs = data.recentLogs || [];

    return (
        <section className={styles.panel} aria-labelledby="personal-ai-usage-heading">
            <div className={styles.header}>
                <div>
                    <h2 id="personal-ai-usage-heading">{t("Your AI usage details")}</h2>
                    <p>{t("Track token usage for each connected AI and your total consumption across projects.")}</p>
                </div>
                <button type="button" className={styles.refreshBtn} onClick={resource.reload}>
                    <RefreshCw size={14} aria-hidden="true" />
                    {t("Refresh")}
                </button>
            </div>

            <div className={styles.kpis}>
                <div className={styles.kpi}>
                    <span><Cpu size={14} aria-hidden="true" /> {t("Total tokens")}</span>
                    <strong>{formatNumber(total.totalTokens || 0)}</strong>
                    <small>{formatNumber(total.tokensIn || 0)} in · {formatNumber(total.tokensOut || 0)} out</small>
                </div>
                <div className={styles.kpi}>
                    <span><Activity size={14} aria-hidden="true" /> {t("Total requests")}</span>
                    <strong>{formatNumber(total.totalJobs || 0)}</strong>
                    <small>{formatNumber(total.successfulJobs || 0)} {t("Success").toLowerCase()} · {formatNumber(total.failedJobs || 0)} {t("Failed").toLowerCase()}</small>
                </div>
                {quota && (
                    <>
                        <div className={styles.kpi}>
                            <span><Sparkles size={14} aria-hidden="true" /> {t("System AI remaining today")}</span>
                            <strong>{formatNumber(quota.dailyRemaining)}</strong>
                            <small>{formatNumber(quota.dailyUsed)} / {formatNumber(quota.dailyLimit)}</small>
                        </div>
                        <div className={styles.kpi}>
                            <span><Sparkles size={14} aria-hidden="true" /> {t("System AI 30-day remaining")}</span>
                            <strong>{formatNumber(quota.totalRemaining)}</strong>
                            <small>{formatNumber(quota.totalUsed)} / {formatNumber(quota.totalLimit)}</small>
                        </div>
                    </>
                )}
            </div>

            <div className={styles.section}>
                <h3>{t("Usage by AI connection")}</h3>
                {byConnection.length > 0 ? (
                    <div className={styles.tableFrame}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("AI source")}</th>
                                    <th>{t("Provider & model")}</th>
                                    <th>{t("Requests")}</th>
                                    <th>{t("Input tokens")}</th>
                                    <th>{t("Output tokens")}</th>
                                    <th>{t("Total tokens")}</th>
                                    <th>{t("Last used")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {byConnection.map((row, index) => (
                                    <tr key={`${row.sourceType}:${row.connectionId ?? index}:${row.model}`}>
                                        <td>
                                            <span className={styles.sourcePill} data-source={row.sourceType}>
                                                {t(sourceLabels[row.sourceType] || row.sourceType)}
                                            </span>
                                            <br />
                                            {row.sourceType === "PERSONAL" && <strong>{row.connectionName}</strong>}
                                        </td>
                                        <td>
                                            {row.sourceType === "PERSONAL" ? <span className={styles.providerCell}>
                                                <ProviderLogo provider={row.provider} size={16} />
                                                {row.model}
                                            </span> : "—"}
                                        </td>
                                        <td>{formatNumber(row.totalJobs)}</td>
                                        <td>{formatNumber(row.tokensIn)}</td>
                                        <td>{formatNumber(row.tokensOut)}</td>
                                        <td><strong>{formatNumber(row.totalTokens)}</strong></td>
                                        <td>{row.lastUsedAt ? formatDateTime(row.lastUsedAt) : "—"}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <p className={styles.empty}>{t("No AI usage recorded yet.")}</p>
                )}
            </div>

            <div className={styles.section}>
                <h3>{t("Recent usage log")}</h3>
                {recentLogs.length > 0 ? (
                    <div className={styles.tableFrame}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("Time")}</th>
                                    <th>{t("Workspace")}</th>
                                    <th>{t("AI source")}</th>
                                    <th>{t("Task")}</th>
                                    <th>{t("Tokens")}</th>
                                    <th>{t("Status")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {recentLogs.map((log) => (
                                    <tr key={log.id}>
                                        <td><time dateTime={log.createdAt}>{formatDateTime(log.createdAt)}</time></td>
                                        <td>
                                            <strong>{log.workspaceName || "—"}</strong>
                                            {log.projectName && <><br /><small>{log.projectName}</small></>}
                                        </td>
                                        <td>
                                            <span className={styles.sourcePill} data-source={log.sourceType}>
                                                {t(sourceLabels[log.sourceType] || log.sourceType)}
                                            </span>
                                            <br />
                                            {log.sourceType === "PERSONAL" && <small>{log.connectionName} · {log.model}</small>}
                                        </td>
                                        <td>{t(displayStatus(log.jobType))}</td>
                                        <td>
                                            <strong>{formatNumber(log.totalTokens)}</strong>
                                            <br />
                                            <small>{formatNumber(log.tokensIn)} in · {formatNumber(log.tokensOut)} out</small>
                                        </td>
                                        <td>
                                            <span className={styles.statusPill} data-status={log.status}>
                                                {t(displayStatus(log.status))}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <p className={styles.empty}>{t("No recent AI requests yet.")}</p>
                )}
            </div>
        </section>
    );
}
