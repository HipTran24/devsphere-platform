"use client";

import { CheckCircle2, ChevronLeft, ChevronRight, File, History, ListChecks, Pencil, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { readDemoValue, writeDemoValue } from "../../auth/demo-store";
import workspaceStyles from "../../workspace-home/styles/WorkspaceHomeContent.module.css";
import { sampleRequirements } from "./sample-requirements";
import styles from "./ProjectRequirements.module.css";

const requirementsPerPage = 6;

const fields = [
    ["title", "Title", "e.g. Workspace invitations"],
    ["description", "Description", "Describe what the feature should do."],
    ["acceptanceSummary", "Acceptance summary", "What must be true for this to pass?"],
];

function RequirementDetails({ version }) {
    return (
        <dl className={styles.details}>
            {fields.slice(1).map(([name, label]) => (
                <div key={name} className={name === "acceptanceSummary" ? styles.acceptance : undefined}>
                    <dt>
                        {name === "acceptanceSummary" && <CheckCircle2 size={16} aria-hidden="true" />}
                        {label}
                    </dt>
                    <dd>{version[name]}</dd>
                </div>
            ))}
        </dl>
    );
}

function VersionHistory({ versions }) {
    const [expandedIndex, setExpandedIndex] = useState(versions.length - 1);
    const currentTitle = versions.at(-1).title;

    return (
        <ul className={styles.historyList} aria-label="Requirement versions">
            {versions.map((version, index) => {
                const current = index === versions.length - 1;
                const expanded = index === expandedIndex;
                return (
                    <li key={index} className={styles.historyItem}>
                        <span className={styles.historyMarker} aria-hidden="true">
                            {current ? <History size={16} /> : <span />}
                        </span>
                        <button
                            className={styles.historyToggle}
                            type="button"
                            aria-expanded={expanded}
                            aria-label={current ? 'Version ' + (index + 1) + ', current' : 'Version ' + (index + 1)}
                            onClick={() => setExpandedIndex(expanded ? null : index)}
                        >
                            <strong>v{index + 1}</strong>
                            <ChevronRight size={16} aria-hidden="true" />
                        </button>
                        <p className={styles.historyReason}>{version.changeReason || "Initial version."}</p>
                        {expanded && (
                            <div className={styles.historyDetails}>
                                {version.title !== currentTitle && <p><strong>Title</strong><br />{version.title}</p>}
                                <RequirementDetails version={version} />
                            </div>
                        )}
                    </li>
                );
            }).reverse()}
        </ul>
    );
}

export default function ProjectRequirements({ userEmail, slug, canEdit, isSampleProject, shared }) {
    const storageKey = `devsphere.demo.requirements:${userEmail}:${slug}`;
    const [requirements, setRequirements] = useState(() =>
        (shared ? readDemoValue(storageKey, true) : null) ?? readDemoValue(storageKey) ?? (isSampleProject ? sampleRequirements : []),
    );
    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [selectedId, setSelectedId] = useState(null);
    const [mode, setMode] = useState("details");
    const [message, setMessage] = useState("");
    const dialogRef = useRef(null);
    const triggerRef = useRef(null);
    const selected = requirements.find(({ id }) => id === selectedId);
    const latest = selected?.versions.at(-1);
    const visible = requirements.filter(({ versions }) =>
        versions.at(-1).title.toLowerCase().includes(query.trim().toLowerCase()),
    );
    const pageCount = Math.max(1, Math.ceil(visible.length / requirementsPerPage));
    const currentPage = Math.min(page, pageCount);
    const firstIndex = (currentPage - 1) * requirementsPerPage;
    const pageItems = visible.slice(firstIndex, firstIndex + requirementsPerPage);
    const totalCount = requirements.length;
    const countLabel = totalCount === 1 ? "requirement total" : "requirements total";
    const editing = mode === "add" || mode === "edit";
    const panelTitle = mode === "add" ? "Add requirement" : mode === "edit" ? "Edit requirement" : latest?.title;

    useEffect(() => {
        if (editing && dialogRef.current.open) {
            dialogRef.current.querySelector('input[name="title"]').focus();
        }
    }, [editing]);

    function openPanel(event, id = null) {
        triggerRef.current = event.currentTarget;
        setSelectedId(id);
        setMode(id ? "details" : "add");
        dialogRef.current.showModal();
    }

    function resetPanel() {
        setMode("details");
        triggerRef.current?.focus();
    }

    function saveRequirement(event) {
        event.preventDefault();
        if (!canEdit) return;
        const form = event.currentTarget;
        const version = {};
        for (const input of form.querySelectorAll("[required]")) {
            const value = input.value.trim();
            input.setCustomValidity(value ? "" : "Enter a value.");
            if (!input.reportValidity()) return;
            version[input.name] = value;
        }
        const id = selectedId ?? crypto.randomUUID();
        const next = selected
            ? requirements.map((item) => item.id === id ? { ...item, versions: [...item.versions, version] } : item)
            : [...requirements, { id, versions: [version] }];
        writeDemoValue(storageKey, next, shared);
        setRequirements(next);
        setSelectedId(id);
        setMode("details");
        setQuery("");
        setPage(Math.floor(next.findIndex((item) => item.id === id) / requirementsPerPage) + 1);
        setMessage(selected ? "Requirement updated." : "Requirement added.");
        dialogRef.current.querySelector("[data-close]").focus();
    }

    return (
        <main className={styles.page} aria-label="Requirements">
            <div className={styles.toolbar}>
                <label className={styles.search}>
                    <Search size={16} aria-hidden="true" />
                    <input aria-label="Search requirements" placeholder="Search requirements…" type="search" value={query} onChange={(event) => {
                        setQuery(event.target.value);
                        setPage(1);
                    }} />
                </label>
                <div className={styles.summary}>
                    <span role="status">{message}</span>
                    <span className={styles.count} aria-live="polite" title={`${totalCount} ${countLabel}`}>
                        <svg className={styles.countRing} viewBox="0 0 28 28" aria-hidden="true">
                            {Array.from({ length: requirementsPerPage }, (_, index) => (
                                <circle
                                    key={index}
                                    cx="14"
                                    cy="14"
                                    r="12"
                                    pathLength={requirementsPerPage}
                                    strokeDashoffset={-index}
                                />
                            ))}
                        </svg>
                        {totalCount}<span className={styles.countLabel}> {countLabel}</span>
                    </span>
                    {canEdit && (
                        <button className="devsphere-button devsphere-button-primary" type="button" aria-haspopup="dialog" onClick={openPanel}>
                            <Plus size={16} aria-hidden="true" /> Add requirement
                        </button>
                    )}
                </div>
            </div>
            <div className={styles.panel} style={{ "--requirements-per-page": requirementsPerPage }}>
                <table className={styles.table}>
                    <thead><tr><th scope="col">Requirement</th><th scope="col">Version</th></tr></thead>
                    <tbody>
                        {pageItems.map((item) => {
                            const version = item.versions.at(-1);
                            return (
                                <tr key={item.id} className={styles.requirementRow}>
                                    <td>
                                        <button className={styles.rowButton} type="button" aria-label={version.title} aria-haspopup="dialog" onClick={(event) => openPanel(event, item.id)}>
                                            <File className={styles.rowIcon} size={20} strokeWidth={1.75} aria-hidden="true" />
                                            <span className={styles.rowCopy}>
                                                <strong>{version.title}</strong>
                                                <span className={styles.rowDescription}>{version.description}</span>
                                            </span>
                                            <ChevronRight size={16} aria-hidden="true" />
                                        </button>
                                    </td>
                                    <td>v{item.versions.length}</td>
                                </tr>
                            );
                        })}
                        {!visible.length && (
                            <tr><td colSpan={2} className={styles.empty}>{requirements.length ? "No matching requirements." : "No requirements yet."}</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
            <nav className={`${workspaceStyles.workspacePagination} ${styles.pagination}`} aria-label="Requirement pagination">
                <button type="button" className={workspaceStyles.workspacePageButton} aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>
                    <ChevronLeft size={17} aria-hidden="true" />
                </button>
                <span className={workspaceStyles.workspaceCurrentPage} aria-current="page" aria-live="polite">{currentPage}</span>
                <button type="button" className={workspaceStyles.workspacePageButton} aria-label="Next page" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>
                    <ChevronRight size={17} aria-hidden="true" />
                </button>
            </nav>

            <dialog ref={dialogRef} className={styles.drawer} aria-labelledby="requirement-drawer-title" onClose={resetPanel}>
                <header className={styles.header}>
                    <div className={styles.drawerHeading}>
                        <h2 id="requirement-drawer-title">
                            <ListChecks className={styles.editorIcon} size={18} aria-hidden="true" />
                            {panelTitle}
                        </h2>
                        {selected && !editing && <span className={styles.version}>v{selected.versions.length}</span>}
                    </div>
                    <button type="button" data-close className="devsphere-button" aria-label="Close requirement panel" onClick={() => dialogRef.current.close()}>
                        <X size={18} aria-hidden="true" />
                    </button>
                </header>
                {editing ? (
                    <form key={mode} className={styles.form} onSubmit={saveRequirement} onInput={(event) => event.target.setCustomValidity("")}>
                        <div className={mode === "add" ? `${styles.formFields} ${styles.editorFields}` : styles.formFields}>
                            {fields.map(([name, label, placeholder]) => (
                                <label key={name}>
                                    {label}
                                    {name === "title"
                                        ? <input name={name} defaultValue={latest?.[name]} placeholder={placeholder} required />
                                        : <textarea name={name} defaultValue={latest?.[name]} placeholder={placeholder} rows={3} required />}
                                </label>
                            ))}
                            {mode === "edit" && <label>Change reason<textarea name="changeReason" rows={3} required /></label>}
                        </div>
                        <div className={mode === "add" ? `${styles.actions} ${styles.editorActions}` : styles.actions}>
                            <button type="button" className="devsphere-button" onClick={() => {
                                if (mode === "add") {
                                    dialogRef.current.close();
                                } else {
                                    setMode("details");
                                    dialogRef.current.querySelector("[data-close]").focus();
                                }
                            }}>Cancel</button>
                            <button type="submit" className="devsphere-button devsphere-button-primary">Save requirement</button>
                        </div>
                    </form>
                ) : selected && (
                    <div className={styles.readView}>
                        <div className={styles.tabs}>
                            <button type="button" className="devsphere-button" aria-pressed={mode === "details"} onClick={() => setMode("details")}>Details</button>
                            <button type="button" className="devsphere-button" aria-pressed={mode === "history"} onClick={() => setMode("history")}>Version history</button>
                        </div>
                        <div className={styles.body}>
                            {mode === "history" ? (
                                <VersionHistory versions={selected.versions} />
                            ) : (
                                <RequirementDetails version={latest} />
                            )}
                        </div>
                        {mode === "details" && canEdit && (
                            <div className={styles.actions}>
                                <button type="button" className="devsphere-button" onClick={() => setMode("edit")}>
                                    <Pencil size={15} aria-hidden="true" /> Edit
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </dialog>
        </main>
    );
}
