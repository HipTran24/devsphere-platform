"use client";

import { Eye, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import useResource from "./useResource";
import { displayStatus } from "./WorkflowState";
import styles from "./Administration.module.css";

const WORKSPACE_USAGE_PATH = "/api/v1/admin/ai/usage/workspaces";
const USAGE_LOGS_PATH = "/api/v1/admin/ai/usage/logs";

const sourceTone = {
    SYSTEM: "violet",
    PERSONAL: "blue",
    WORKSPACE: "amber",
};

const sourceLabel = {
    SYSTEM: "System AI",
    PERSONAL: "Personal AI",
    WORKSPACE: "Workspace AI",
};

export default function AdministrationAiUsageLogs() {
    const { t, formatNumber, formatDateTime } = useLocale();
    const [workspaceId, setWorkspaceId] = useState("");
    const [sourceType, setSourceType] = useState("");
    const [page, setPage] = useState(0);

    const workspacesRes = useResource(WORKSPACE_USAGE_PATH, { interval: 0 });
    const query = new URLSearchParams({ page: String(page), size: "20" });
    if (workspaceId) query.set("workspaceId", workspaceId);
    if (sourceType) query.set("sourceType", sourceType);
    const logsRes = useResource(`${USAGE_LOGS_PATH}?${query}`, { interval: 0 });

    if (!workspacesRes.data && !logsRes.data) {
        return null;
    }

    const workspaces = Array.isArray(workspacesRes.data) ? workspacesRes.data : [];
    const logs = logsRes.data?.items || [];

    return (
        <>
            {workspaces.length > 0 && (
                <section className={styles.panel} aria-labelledby="admin-ai-workspace-usage">
                    <div className={styles.panelHeader}>
                        <div>
                            <h2 id="admin-ai-workspace-usage">{t("AI usage by workspace")}</h2>
                            <p>{t("Token consumption and request distribution across workspaces.")}</p>
                        </div>
                        <button type="button" className={styles.button} onClick={() => { workspacesRes.reload(); logsRes.reload(); }}>
                            <RefreshCw size={14} aria-hidden="true" />
                            {t("Refresh")}
                        </button>
                    </div>
                    <div className={styles.tableFrame}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("Workspace")}</th>
                                    <th>{t("Jobs")}</th>
                                    <th>{t("Breakdown")}</th>
                                    <th>{t("Input / Output tokens")}</th>
                                    <th>{t("Total tokens")}</th>
                                    <th>{t("Last activity")}</th>
                                    <th>{t("Logs")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {workspaces.map((ws) => (
                                    <tr key={ws.workspaceId}>
                                        <td><strong>{ws.workspaceName}</strong></td>
                                        <td>{formatNumber(ws.totalJobs)}</td>
                                        <td>
                                            <div className={styles.resourcePills}>
                                                <span className={styles.resourcePill}>
                                                    {t("System AI")}: <strong>{formatNumber(ws.systemJobs)}</strong>
                                                </span>
                                                <span className={styles.resourcePill}>
                                                    {t("Personal AI")}: <strong>{formatNumber(ws.personalJobs)}</strong>
                                                </span>
                                                <span className={styles.resourcePill}>
                                                    {t("Workspace AI")}: <strong>{formatNumber(ws.workspaceJobs)}</strong>
                                                </span>
                                            </div>
                                        </td>
                                        <td>
                                            {formatNumber(ws.tokensIn)} / {formatNumber(ws.tokensOut)}
                                        </td>
                                        <td><strong>{formatNumber(ws.totalTokens)}</strong></td>
                                        <td>{ws.lastUsedAt ? formatDateTime(ws.lastUsedAt) : "—"}</td>
                                        <td>
                                            <button
                                                type="button"
                                                className={styles.button}
                                                onClick={() => {
                                                    setWorkspaceId(ws.workspaceId);
                                                    setPage(0);
                                                    document.getElementById("admin-ai-usage-logs")?.scrollIntoView({ behavior: "smooth" });
                                                }}
                                            >
                                                <Eye size={13} aria-hidden="true" />
                                                {t("View logs")}
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}

            <section className={styles.panel} aria-labelledby="admin-ai-usage-logs">
                <div className={styles.panelHeader}>
                    <div>
                        <h2 id="admin-ai-usage-logs" tabIndex={-1}>{t("Workspace AI usage logs")}</h2>
                        <p>{t("Detailed execution logs per workspace showing user, AI source, model, and token counts.")}</p>
                    </div>
                    <button type="button" className={styles.button} onClick={logsRes.reload}>
                        <RefreshCw size={14} aria-hidden="true" />
                        {t("Refresh")}
                    </button>
                </div>

                <div className={styles.filters}>
                    <label>
                        <span>{t("Workspace")}</span>
                        <select
                            className={styles.select}
                            value={workspaceId}
                            onChange={(e) => { setWorkspaceId(e.target.value); setPage(0); }}
                        >
                            <option value="">{t("All workspaces")}</option>
                            {workspaces.map((ws) => (
                                <option key={ws.workspaceId} value={ws.workspaceId}>
                                    {ws.workspaceName}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label>
                        <span>{t("AI source")}</span>
                        <select
                            className={styles.select}
                            value={sourceType}
                            onChange={(e) => { setSourceType(e.target.value); setPage(0); }}
                        >
                            <option value="">{t("All sources")}</option>
                            <option value="SYSTEM">{t("System AI")}</option>
                            <option value="PERSONAL">{t("Personal AI")}</option>
                            <option value="WORKSPACE">{t("Workspace AI")}</option>
                        </select>
                    </label>
                </div>

                {logs.length > 0 ? (
                    <div className={styles.tableFrame}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("Time")}</th>
                                    <th>{t("Workspace")}</th>
                                    <th>{t("User")}</th>
                                    <th>{t("AI source")}</th>
                                    <th>{t("Task")}</th>
                                    <th>{t("Tokens")}</th>
                                    <th>{t("Status")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {logs.map((entry) => (
                                    <tr key={entry.id}>
                                        <td><time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time></td>
                                        <td>
                                            <strong>{entry.workspaceName || "—"}</strong>
                                            {entry.projectName && <><br /><small>{entry.projectName}</small></>}
                                        </td>
                                        <td>
                                            <span>{entry.userDisplayName || entry.userEmail || "—"}</span>
                                            {entry.userEmail && entry.userDisplayName && <><br /><small>{entry.userEmail}</small></>}
                                        </td>
                                        <td>
                                            <span className={styles.badge} data-tone={sourceTone[entry.sourceType] || "blue"}>
                                                {t(sourceLabel[entry.sourceType] || entry.sourceType)}
                                            </span>
                                            <br />
                                            <small>{entry.sourceName} · {entry.model}</small>
                                        </td>
                                        <td>{t(displayStatus(entry.jobType))}</td>
                                        <td>
                                            <strong>{formatNumber(entry.totalTokens)}</strong>
                                            <br />
                                            <small>{formatNumber(entry.tokensIn)} in · {formatNumber(entry.tokensOut)} out</small>
                                        </td>
                                        <td>
                                            <span className={styles.badge} data-tone={entry.status === "SUCCESS" ? "teal" : "danger"}>
                                                <i aria-hidden="true" />
                                                {t(displayStatus(entry.status))}
                                            </span>
                                            {entry.errorCode && <><br /><small>{entry.errorCode}</small></>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <p className={styles.modelEmptyNote}>{t("No AI usage logs recorded for this filter.")}</p>
                )}

                {logsRes.data && logsRes.data.totalPages > 1 && (
                    <div className={`${styles.row} ${styles.pagination}`}>
                        <span>
                            {t("Page {page} of {total}", { page: page + 1, total: logsRes.data.totalPages })}
                            {" · "}
                            {formatNumber(logsRes.data.totalElements)} {t("entries")}
                        </span>
                        <div className={styles.row}>
                            <button type="button" className={styles.button} disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                                {t("Previous")}
                            </button>
                            <button type="button" className={styles.button} disabled={page + 1 >= logsRes.data.totalPages} onClick={() => setPage((p) => p + 1)}>
                                {t("Next")}
                            </button>
                        </div>
                    </div>
                )}
            </section>
        </>
    );
}
