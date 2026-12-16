"use client";

import { useState } from "react";
import { Database, FolderKanban, RefreshCw, Search, Workflow } from "lucide-react";
import { useLocale } from "../appearance/LocaleProvider";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Administration.module.css";

const labels = {
    workspaces: "Workspaces", projects: "Projects", requirements: "Requirements", workItems: "Work items",
    sprints: "Sprints", milestones: "Milestones", reports: "Reports", files: "Files",
    repositories: "GitHub repositories", channels: "Chat channels", aiJobs: "AI jobs", backgroundJobs: "Background jobs",
};

const groups = [
    { title: "Delivery", icon: FolderKanban, keys: ["workspaces", "projects", "requirements", "workItems", "sprints", "milestones"] },
    { title: "Services and storage", icon: Workflow, keys: ["reports", "files", "repositories", "channels", "aiJobs", "backgroundJobs"] },
];

export default function AdministrationResources() {
    const { t, formatNumber, formatDateTime } = useLocale();
    const [page, setPage] = useState(0);
    const [search, setSearch] = useState("");
    const query = new URLSearchParams({ page: String(page) });
    if (search) query.set("search", search);
    const resource = useResource("/api/v1/admin/resources?" + query, { interval: 0 });
    const inventory = resource.data;
    const counts = new Map(inventory?.counts.map(({ key, count }) => [key, count]));
    const last = Math.ceil((inventory?.totalWorkspaces || 0) / 20);
    return <ResourceState resource={resource}>{inventory && <div className={styles.stack}>
        <div className={styles.inventoryCharts}>
            {groups.map(({ title, keys, icon: Icon }) => {
                const max = Math.max(1, ...keys.map((key) => counts.get(key) || 0));
                return <figure key={title} className={styles.inventoryChart}>
                    <figcaption><Icon size={18} aria-hidden="true"/>{t(title)}</figcaption>
                    <ul role="list">
                        {keys.map((key) => {
                            const count = counts.get(key) || 0;
                            return <li key={key}>
                                <span>{t(labels[key])}</span><strong>{formatNumber(count)}</strong>
                                <span className={styles.inventoryTrack} aria-hidden="true">
                                    <i style={{ width: `${count / max * 100}%` }}/>
                                </span>
                            </li>;
                        })}
                    </ul>
                </figure>;
            })}
        </div>
        <section className={styles.panel}>
            <div className={styles.panelHeader}>
                <h2 className={styles.row}><Database size={18} aria-hidden="true"/>{t("Workspace inventory")}</h2>
                <div className={styles.row}>
                    <span>{formatNumber(inventory.totalWorkspaces)}</span>
                    <button type="button" className={styles.iconButton} onClick={resource.reload}
                        title={t("Refresh")} aria-label={t("Refresh")}>
                        <RefreshCw size={15} aria-hidden="true"/>
                    </button>
                </div>
            </div>
            <form className={styles.filters} onSubmit={(event) => {
                event.preventDefault();
                const term = new FormData(event.currentTarget).get("search").trim();
                setSearch(term);
                setPage(0);
            }}>
                <label>{t("Search workspace")}
                    <span className={styles.search}><Search size={16} aria-hidden="true"/><input name="search" maxLength={120} type="search" defaultValue={search} /></span>
                </label>
                <button type="submit" className={styles.primaryButton}>{t("Filter")}</button>
            </form>
            {inventory.workspaces.length ? <div className={styles.tableFrame} tabIndex={0} role="region" aria-label={t("Workspace inventory")}>
                <table className={styles.table}>
                    <thead><tr>{["Workspace", "State", "Project", "Project state", "Active members", "Updated"].map((label) =>
                        <th key={label} scope="col">{t(label)}</th>)}</tr></thead>
                    <tbody>{inventory.workspaces.map((row) => <tr key={row.id}>
                        <th scope="row">{row.name}</th><td>{t(displayStatus(row.status))}</td>
                        <td>{row.projectKey || "—"}</td><td>{row.projectStatus ? t(displayStatus(row.projectStatus)) : "—"}</td>
                        <td>{formatNumber(row.activeMembers)}</td>
                        <td><time dateTime={row.updatedAt}>{formatDateTime(row.updatedAt)}</time></td>
                    </tr>)}</tbody>
                </table>
            </div> : <p>{t("No workspaces found.")}</p>}
            {last > 1 && <nav className={styles.pagination} aria-label={t("Result pages")}>
                <button type="button" className={styles.button} disabled={page === 0} onClick={() => setPage(page - 1)}>{t("Previous")}</button>
                <span>{t("Page {page} of {total}", { page: formatNumber(page + 1), total: formatNumber(last) })}</span>
                <button type="button" className={styles.button} disabled={page + 1 >= last} onClick={() => setPage(page + 1)}>{t("Next")}</button>
            </nav>}
        </section>
    </div>}</ResourceState>;
}
