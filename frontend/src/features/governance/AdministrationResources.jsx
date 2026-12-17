"use client";

import { useEffect, useRef, useState } from "react";
import { Database, Eye, FolderKanban, HardDrive, MessageSquare, RefreshCw, Search, ShieldAlert, Workflow } from "lucide-react";
import { useLocale } from "../appearance/LocaleProvider";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import {
    DonutBreakdownChart,
    formatStorageBytes,
    HorizontalBarBreakdown,
    MetricScorecardStrip,
    SegmentedComparisonCard,
} from "./AdministrationCharts";
import styles from "./Administration.module.css";

const labels = {
    workspaces: "Workspaces",
    projects: "Projects",
    requirements: "Requirements",
    workItems: "Work items",
    sprints: "Sprints",
    milestones: "Milestones",
    reports: "Reports",
    files: "Files",
    repositories: "GitHub repositories",
    channels: "Chat channels",
    aiJobs: "AI jobs",
    backgroundJobs: "Background jobs",
};

const groups = [
    { title: "Delivery", icon: FolderKanban, keys: ["workspaces", "projects", "requirements", "workItems", "sprints", "milestones"] },
    { title: "Services and storage", icon: Workflow, keys: ["reports", "files", "repositories", "channels", "aiJobs", "backgroundJobs"] },
];

const stateTones = {
    ACTIVE: "teal",
    PLANNING: "blue",
    SETUP_INCOMPLETE: "amber",
    ON_HOLD: "amber",
    COMPLETED: "teal",
    ARCHIVED: "blue",
    LOCKED: "danger",
};

function StateBadge({ value }) {
    const { t } = useLocale();
    if (!value) return "—";
    return (
        <span className={styles.badge} data-tone={stateTones[value] || "blue"}>
            <i aria-hidden="true" />
            {t(displayStatus(value))}
        </span>
    );
}

function WorkspaceInspectionDialog({ workspaceId, onClose }) {
    const { t, formatNumber, formatDate, formatDateTime } = useLocale();
    const detail = useResource(
        workspaceId ? `/api/v1/admin/resources/workspaces/${encodeURIComponent(workspaceId)}` : null,
        { interval: 0 },
    );
    const dialogRef = useRef(null);

    useEffect(() => {
        if (workspaceId) dialogRef.current?.showModal();
        else if (dialogRef.current?.open) dialogRef.current.close();
    }, [workspaceId]);

    const ws = detail.data;

    return (
        <dialog ref={dialogRef} className={styles.dialogWide} aria-labelledby="inspect-workspace-title" onClose={onClose}>
            <div className={styles.stack}>
                <div className={styles.panelHeader}>
                    <div>
                        <h2 id="inspect-workspace-title">{ws ? `${ws.name} (${ws.slug})` : t("Workspace data inspection")}</h2>
                        {ws?.ownerEmail && (
                            <p>{t("Owner")}: <strong>{ws.ownerDisplayName || ws.ownerEmail}</strong> ({ws.ownerEmail})</p>
                        )}
                    </div>
                    <button type="button" className={styles.button} onClick={onClose}>{t("Close")}</button>
                </div>
                <ResourceState resource={detail}>
                    {ws && <>
                        <div className={styles.inspectorGrid}>
                            <div className={styles.inspectorStat}>
                                <span>{t("Workspace state")}</span>
                                <strong>{t(displayStatus(ws.status))}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Project")}</span>
                                <strong>{ws.projectKey ? `${ws.projectKey} · ${ws.projectName || ""}` : t("Not set")}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Committed deadline")}</span>
                                <strong>{ws.committedDeadline ? formatDate(ws.committedDeadline) : t("Not set")}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Active members")}</span>
                                <strong>{formatNumber(ws.activeMembers)}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Requirements")}</span>
                                <strong>{formatNumber(ws.requirementCount)}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Work items")}</span>
                                <strong>{formatNumber(ws.workItemCount)}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Sprints")}</span>
                                <strong>{formatNumber(ws.sprintCount)}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Milestones")}</span>
                                <strong>{formatNumber(ws.milestoneCount)}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Chat messages")}</span>
                                <strong>{formatNumber(ws.messageCount)} ({formatNumber(ws.channelCount)} {t("Chat channels").toLowerCase()})</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("Reports")}</span>
                                <strong>{formatNumber(ws.reportCount)}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("AI jobs")}</span>
                                <strong>{formatNumber(ws.aiJobCount)}</strong>
                            </div>
                            <div className={styles.inspectorStat}>
                                <span>{t("File storage")}</span>
                                <strong>{formatStorageBytes(ws.storageBytes, formatNumber)}</strong>
                            </div>
                        </div>

                        {(Object.keys(ws.workItemsByStatus || {}).length > 0 || Object.keys(ws.workItemsByType || {}).length > 0) && (
                            <div className={styles.chartsEqual}>
                                <DonutBreakdownChart
                                    title="Work items by status"
                                    counts={ws.workItemsByStatus}
                                    centerLabel="Work items"
                                />
                                <HorizontalBarBreakdown
                                    title="Work items by type"
                                    counts={ws.workItemsByType}
                                />
                            </div>
                        )}

                        {ws.members?.length > 0 && (
                            <div className={styles.tableFrame} tabIndex={0} role="region" aria-label={t("Workspace members")}>
                                <table className={styles.table}>
                                    <thead>
                                        <tr>
                                            <th scope="col">{t("Account")}</th>
                                            <th scope="col">{t("Workspace role")}</th>
                                            <th scope="col">{t("Project roles")}</th>
                                            <th scope="col">{t("State")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {ws.members.map((member) => (
                                            <tr key={member.userId}>
                                                <td>
                                                    <strong>{member.displayName || member.email}</strong>
                                                    <br />
                                                    <small>{member.email}</small>
                                                </td>
                                                <td>{t(displayStatus(member.workspaceRole))}</td>
                                                <td>
                                                    {member.projectRoles?.length
                                                        ? member.projectRoles.map((role) => t(displayStatus(role))).join(", ")
                                                        : "—"}
                                                </td>
                                                <td><StateBadge value={member.status} /></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        <small style={{ color: "var(--text-muted)" }}>
                            {t("Updated {date}", { date: formatDateTime(ws.updatedAt) })}
                        </small>
                    </>}
                </ResourceState>
            </div>
        </dialog>
    );
}

export default function AdministrationResources() {
    const { t, formatNumber, formatDateTime } = useLocale();
    const [page, setPage] = useState(0);
    const [search, setSearch] = useState("");
    const [inspectWorkspaceId, setInspectWorkspaceId] = useState(null);

    const query = new URLSearchParams({ page: String(page) });
    if (search) query.set("search", search);
    const resource = useResource("/api/v1/admin/resources?" + query, { interval: 0 });
    const inventory = resource.data;
    const counts = new Map(inventory?.counts?.map(({ key, count }) => [key, count]) || []);
    const last = Math.ceil((inventory?.totalWorkspaces || 0) / 20);

    const hasExtendedTelemetry = Boolean(
        inventory?.workItemsByStatus
        || inventory?.sprintsByStatus
        || inventory?.totalStorageBytes != null
        || inventory?.totalMessages != null,
    );

    const totalEntities = Array.from(counts.values()).reduce((sum, n) => sum + n, 0);
    const workspaceActivityCounts = {};
    if (hasExtendedTelemetry && Array.isArray(inventory?.workspaces)) {
        for (const ws of inventory.workspaces) {
            if (ws.workItemCount != null) {
                const label = ws.projectKey ? `${ws.name} (${ws.projectKey})` : ws.name;
                workspaceActivityCounts[label] = (Number(ws.workItemCount) || 0) + (Number(ws.messageCount) || 0) + (Number(ws.reportCount) || 0);
            }
        }
    }

    return (
        <ResourceState resource={resource}>
            {inventory && (
                <div className={styles.stack}>
                    {hasExtendedTelemetry && (
                        <MetricScorecardStrip
                            ariaLabel="Resource summary metrics"
                            cards={[
                                {
                                    key: "entities",
                                    label: "Managed entities",
                                    value: totalEntities,
                                    Icon: Database,
                                    tone: "blue",
                                    ratio: 1,
                                    meta: `${formatNumber(counts.get("workspaces") || 0)} ${t("Workspaces").toLowerCase()} · ${formatNumber(counts.get("projects") || 0)} ${t("Projects").toLowerCase()}`,
                                },
                                {
                                    key: "storage",
                                    label: "Total attachment storage",
                                    formatted: formatStorageBytes(inventory.totalStorageBytes || 0, formatNumber),
                                    Icon: HardDrive,
                                    tone: "violet",
                                    ratio: Math.min(1, (counts.get("files") || 0) / 10 || 0.25),
                                    meta: `${formatNumber(counts.get("files") || 0)} ${t("Files").toLowerCase()}`,
                                },
                                {
                                    key: "messages",
                                    label: "Chat messages",
                                    value: inventory.totalMessages || 0,
                                    Icon: MessageSquare,
                                    tone: "teal",
                                    ratio: Math.min(1, (inventory.totalMessages || 0) / 40 || 0.25),
                                    meta: `${formatNumber(counts.get("channels") || 0)} ${t("Chat channels").toLowerCase()}`,
                                },
                                {
                                    key: "alerts",
                                    label: "Recorded alerts",
                                    value: inventory.totalAlerts || 0,
                                    Icon: ShieldAlert,
                                    tone: "amber",
                                    ratio: Math.min(1, (inventory.totalAlerts || 0) / 12 || 0.2),
                                    meta: `${formatNumber(counts.get("reports") || 0)} ${t("Reports").toLowerCase()}`,
                                },
                            ]}
                        />
                    )}

                    <div className={styles.inventoryCharts}>
                        {groups.map(({ title, keys, icon: Icon }) => {
                            const max = Math.max(1, ...keys.map((key) => counts.get(key) || 0));
                            return (
                                <figure key={title} className={styles.inventoryChart}>
                                    <figcaption><Icon size={18} aria-hidden="true" />{t(title)}</figcaption>
                                    <ul role="list">
                                        {keys.map((key) => {
                                            const count = counts.get(key) || 0;
                                            return (
                                                <li key={key}>
                                                    <span>{t(labels[key])}</span>
                                                    <strong>{formatNumber(count)}</strong>
                                                    <span className={styles.inventoryTrack} aria-hidden="true">
                                                        <i style={{ width: `${(count / max) * 100}%` }} />
                                                    </span>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </figure>
                            );
                        })}
                    </div>

                    {hasExtendedTelemetry && (
                        <div className={styles.chartsEqual}>
                            {inventory.workItemsByStatus && (
                                <DonutBreakdownChart
                                    title="All work items by status"
                                    subtitle="Cross-tenant task lifecycle distribution"
                                    counts={inventory.workItemsByStatus}
                                    centerLabel="Work items"
                                />
                            )}
                            {inventory.workItemsByType && Object.keys(inventory.workItemsByType).length > 0 ? (
                                <HorizontalBarBreakdown
                                    title="All work items by type"
                                    subtitle="Hierarchy breakdown across every project"
                                    counts={inventory.workItemsByType}
                                />
                            ) : inventory.sprintsByStatus ? (
                                <HorizontalBarBreakdown
                                    title="Sprints by status"
                                    subtitle="Sprint cadence across all projects"
                                    counts={inventory.sprintsByStatus}
                                />
                            ) : null}
                        </div>
                    )}

                    {hasExtendedTelemetry && (Object.keys(inventory.sprintsByStatus || {}).length > 0 || Object.keys(inventory.filesByKind || {}).length > 0 || Object.keys(workspaceActivityCounts).length > 0) && (
                        <div className={styles.chartsEqual}>
                            {Object.keys(inventory.sprintsByStatus || {}).length > 0 && (
                                <SegmentedComparisonCard
                                    title="Sprint lifecycle breakdown"
                                    subtitle="Active, planned, and closed sprints platform-wide"
                                    items={Object.entries(inventory.sprintsByStatus).map(([status, count]) => ({
                                        label: displayStatus(status),
                                        value: count,
                                    }))}
                                />
                            )}
                            {Object.keys(inventory.filesByKind || {}).length > 0 ? (
                                <DonutBreakdownChart
                                    title="Stored attachments by category"
                                    subtitle="Active non-deleted object storage objects"
                                    counts={inventory.filesByKind}
                                    centerLabel="Files"
                                />
                            ) : Object.keys(workspaceActivityCounts).length > 0 ? (
                                <HorizontalBarBreakdown
                                    title="Activity records by workspace"
                                    subtitle="Combined work items, chat messages, and reports per tenant"
                                    counts={workspaceActivityCounts}
                                    labelFormatter={(key) => key}
                                />
                            ) : null}
                        </div>
                    )}

                    {Object.keys(inventory?.filesByKind || {}).length > 0 && Object.keys(workspaceActivityCounts).length > 0 && (
                        <HorizontalBarBreakdown
                            title="Activity records by workspace"
                            subtitle="Combined work items, chat messages, and reports per tenant"
                            counts={workspaceActivityCounts}
                            labelFormatter={(key) => key}
                        />
                    )}

                    <section className={styles.panel}>
                        <div className={styles.panelHeader}>
                            <div>
                                <h2 className={styles.row}><Database size={18} aria-hidden="true" />{t("Workspace inventory")}</h2>
                                <p>{t("Inspect all tenant workspaces, projects, members, and stored data volumes")}</p>
                            </div>
                            <div className={styles.row}>
                                <span className={styles.unitChip}>{formatNumber(inventory.totalWorkspaces)}</span>
                                <button
                                    type="button"
                                    className={styles.iconButton}
                                    onClick={resource.reload}
                                    title={t("Refresh")}
                                    aria-label={t("Refresh")}
                                >
                                    <RefreshCw size={15} aria-hidden="true" />
                                </button>
                            </div>
                        </div>

                        <form
                            className={styles.filters}
                            onSubmit={(event) => {
                                event.preventDefault();
                                const term = new FormData(event.currentTarget).get("search").trim();
                                setSearch(term);
                                setPage(0);
                            }}
                        >
                            <label>
                                {t("Search workspace")}
                                <span className={styles.search}>
                                    <Search size={16} aria-hidden="true" />
                                    <input name="search" maxLength={120} type="search" defaultValue={search} />
                                </span>
                            </label>
                            <button type="submit" className={styles.primaryButton}>{t("Filter")}</button>
                        </form>

                        {inventory.workspaces.length ? (
                            <div className={styles.tableFrame} tabIndex={0} role="region" aria-label={t("Workspace inventory")}>
                                <table className={styles.table}>
                                    <thead>
                                        <tr>
                                            {["Workspace", "State", "Project", "Project state", "Active members", "Data volume", "Updated", "Actions"].map((label) => (
                                                <th key={label} scope="col">{t(label)}</th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {inventory.workspaces.map((row) => {
                                            const canInspect = typeof row.id === "string" && /^[a-f0-9-]{36}$/i.test(row.id);
                                            return (
                                                <tr key={row.id}>
                                                    <th scope="row">
                                                        <strong>{row.name}</strong>
                                                        {row.slug && <><br /><small>{row.slug}{row.ownerEmail ? ` · ${row.ownerEmail}` : ""}</small></>}
                                                    </th>
                                                    <td><StateBadge value={row.status} /></td>
                                                    <td>
                                                        {row.projectKey ? (
                                                            <>
                                                                <strong>{row.projectKey}</strong>
                                                                {row.projectName && <><br /><small>{row.projectName}</small></>}
                                                            </>
                                                        ) : "—"}
                                                    </td>
                                                    <td>{row.projectStatus ? <StateBadge value={row.projectStatus} /> : "—"}</td>
                                                    <td>{formatNumber(row.activeMembers)}</td>
                                                    <td>
                                                        {row.workItemCount != null ? (
                                                            <div className={styles.resourcePills}>
                                                                <span className={styles.resourcePill}>
                                                                    <strong>{formatNumber(row.workItemCount)}</strong> {t("Work items").toLowerCase()}
                                                                </span>
                                                                <span className={styles.resourcePill}>
                                                                    <strong>{formatNumber(row.messageCount || 0)}</strong> {t("Messages").toLowerCase()}
                                                                </span>
                                                                {row.storageBytes > 0 && (
                                                                    <span className={styles.resourcePill}>
                                                                        <strong>{formatStorageBytes(row.storageBytes, formatNumber)}</strong>
                                                                    </span>
                                                                )}
                                                            </div>
                                                        ) : "—"}
                                                    </td>
                                                    <td><time dateTime={row.updatedAt}>{formatDateTime(row.updatedAt)}</time></td>
                                                    <td>
                                                        {canInspect ? (
                                                            <button
                                                                type="button"
                                                                className={styles.button}
                                                                onClick={() => setInspectWorkspaceId(row.id)}
                                                            >
                                                                <Eye size={14} aria-hidden="true" />
                                                                {t("Inspect")}
                                                            </button>
                                                        ) : "—"}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : <p>{t("No workspaces found.")}</p>}

                        {last > 1 && (
                            <nav className={styles.pagination} aria-label={t("Result pages")}>
                                <button type="button" className={styles.button} disabled={page === 0} onClick={() => setPage(page - 1)}>
                                    {t("Previous")}
                                </button>
                                <span>{t("Page {page} of {total}", { page: formatNumber(page + 1), total: formatNumber(last) })}</span>
                                <button type="button" className={styles.button} disabled={page + 1 >= last} onClick={() => setPage(page + 1)}>
                                    {t("Next")}
                                </button>
                            </nav>
                        )}
                    </section>

                    <WorkspaceInspectionDialog
                        workspaceId={inspectWorkspaceId}
                        onClose={() => setInspectWorkspaceId(null)}
                    />
                </div>
            )}
        </ResourceState>
    );
}
