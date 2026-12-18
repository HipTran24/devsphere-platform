"use client";

import { Check, CheckCircle2, ChevronLeft, ChevronRight, File, History, ListChecks, Pencil, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import { apiFetch } from "../../../lib/api-client";
import { formatLocaleDate } from "../../appearance/locale";
import { useLocale } from "../../appearance/LocaleProvider";
import { readDemoValue, writeDemoValue } from "../../auth/demo-store";
import workspaceStyles from "../../workspace-home/styles/WorkspaceHomeContent.module.css";
import ProjectAIAction from "../ai/ProjectAIAction";
import RequirementPlanReview from "../ai/RequirementPlanReview";
import { sampleRequirements } from "./sample-requirements";
import styles from "./ProjectRequirements.module.css";

const requirementsPerPage = 6;

const fields = [
    ["title", "Title", "e.g. Workspace invitations"],
    ["description", "Description", "Describe what the feature should do."],
    ["acceptanceSummary", "Acceptance summary", "What must be true for this to pass?"],
];

const statusLabels = {
    DRAFT: "Draft",
    APPROVED: "Approved",
    ARCHIVED: "Archived",
    PENDING: "Pending",
    REJECTED: "Rejected",
    DEFERRED: "Deferred",
};

function statusLabel(status) {
    if (!status) return "";
    return statusLabels[status] ?? status;
}

function normalizeLiveVersions(item) {
    if (Array.isArray(item?.versions) && item.versions.length > 0) {
        return [...item.versions]
            .sort((first, second) => (first.versionNo ?? 0) - (second.versionNo ?? 0))
            .map((entry, index) => ({
                id: entry.id ?? `v-${index + 1}`,
                versionNo: entry.versionNo ?? index + 1,
                title: entry.title ?? item.title ?? "",
                description: entry.description ?? "",
                acceptanceSummary: entry.acceptanceSummary ?? "",
                changeReason: entry.changeReason ?? "",
                approvedAt: entry.approvedAt ?? null,
                createdAt: entry.createdAt ?? null,
            }));
    }
    if (!item) return [];
    const versionNo = item.currentVersion ?? 1;
    return [{
        id: `${item.id}-v${versionNo}`,
        versionNo,
        title: item.title ?? "",
        description: item.description ?? "",
        acceptanceSummary: item.acceptanceSummary ?? "",
        changeReason: "",
        approvedAt: item.approvedAt ?? null,
        createdAt: item.createdAt ?? null,
    }];
}

function RequirementDetails({ version, parentLabel }) {
    const { t } = useLocale();
    return (
        <dl className={styles.details}>
            {parentLabel && (
                <div>
                    <dt>{t("Parent requirement")}</dt>
                    <dd>{parentLabel}</dd>
                </div>
            )}
            {fields.slice(1).map(([name, label]) => (
                <div key={name} className={name === "acceptanceSummary" ? styles.acceptance : undefined}>
                    <dt>
                        {name === "acceptanceSummary" && <CheckCircle2 size={16} aria-hidden="true" />}
                        {t(label)}
                    </dt>
                    <dd>{version?.[name] || "—"}</dd>
                </div>
            ))}
        </dl>
    );
}

function VersionHistory({ versions, live = false }) {
    const { locale, t } = useLocale();
    const [expandedIndex, setExpandedIndex] = useState(versions.length - 1);
    const currentTitle = versions.at(-1)?.title;

    return (
        <ul className={styles.historyList} aria-label={t("Requirement versions")}>
            {versions.map((version, index) => {
                const current = index === versions.length - 1;
                const expanded = index === expandedIndex;
                const number = version.versionNo ?? index + 1;
                const dateStamp = live && version.createdAt
                    ? formatLocaleDate(locale, version.createdAt, { dateStyle: "medium", timeZone: "UTC" }, "")
                    : "";
                return (
                    <li key={version.id ?? index} className={styles.historyItem}>
                        <span className={styles.historyMarker} aria-hidden="true">
                            {current ? <History size={16} /> : <span />}
                        </span>
                        <button
                            className={styles.historyToggle}
                            type="button"
                            aria-expanded={expanded}
                            aria-label={current ? t("Version {version}, current", { version: number }) : t("Version {version}", { version: number })}
                            onClick={() => setExpandedIndex(expanded ? null : index)}
                        >
                            <strong>
                                v{number}
                                {live && ` · ${t(version.approvedAt ? "Approved" : "Draft")}`}
                                {dateStamp && ` · ${dateStamp}`}
                            </strong>
                            <ChevronRight size={16} aria-hidden="true" />
                        </button>
                        <p className={styles.historyReason}>{version.changeReason || t("Initial version.")}</p>
                        {expanded && (
                            <div className={styles.historyDetails}>
                                {version.title && version.title !== currentTitle && <p><strong>{t("Title")}</strong><br />{version.title}</p>}
                                <RequirementDetails version={version} />
                            </div>
                        )}
                    </li>
                );
            }).reverse()}
        </ul>
    );
}

function CountRing({ totalCount, countLabel, formatNumber }) {
    return (
        <span className={styles.count} aria-live="polite" title={`${formatNumber(totalCount)} ${countLabel}`}>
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
            {formatNumber(totalCount)}<span className={styles.countLabel}> {countLabel}</span>
        </span>
    );
}

function RequirementPagination({ currentPage, pageCount, setPage, label }) {
    const { t } = useLocale();
    return (
        <nav className={`${workspaceStyles.workspacePagination} ${styles.pagination}`} aria-label={label}>
            <button type="button" className={workspaceStyles.workspacePageButton} aria-label={t("Previous page")} disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>
                <ChevronLeft size={17} aria-hidden="true" />
            </button>
            <span className={workspaceStyles.workspaceCurrentPage} aria-current="page" aria-live="polite">{currentPage}</span>
            <button type="button" className={workspaceStyles.workspacePageButton} aria-label={t("Next page")} disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>
                <ChevronRight size={17} aria-hidden="true" />
            </button>
        </nav>
    );
}

function LiveProjectRequirements({ workspaceId, projectId, roles = [], initialTab }) {
    const { t, formatNumber } = useLocale();
    const scope = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
    const isPm = roles.includes("PM");
    const canManage = roles.some((role) => ["PM", "PO", "BA"].includes(role));
    const canApprove = roles.some((role) => ["PM", "PO"].includes(role));
    const canCreateChange = roles.some((role) => ["PM", "PO", "DEVELOPER", "BA"].includes(role));
    const canDecideChange = roles.some((role) => ["PM", "PO"].includes(role));

    const [activeView, setActiveView] = useState(initialTab === "Change Requests" ? "changes" : "requirements");
    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [selectedId, setSelectedId] = useState(null);
    const [detailRecord, setDetailRecord] = useState(null);
    const [mode, setMode] = useState("details");
    const [message, setMessage] = useState("");
    const [actionError, setActionError] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [decisionReason, setDecisionReason] = useState("");
    const [revision, setRevision] = useState(0);

    const dialogRef = useRef(null);
    const triggerRef = useRef(null);
    const editing = mode === "add" || mode === "edit";

    const loadRequirements = useCallback(
        (signal) => apiFetch(`${scope}/requirements`, { signal, cache: "no-store" }),
        [scope],
    );
    const loadChangeRequests = useCallback(
        async (signal) => {
            try {
                return await apiFetch(`${scope}/change-requests`, { signal, cache: "no-store" });
            } catch (error) {
                if (error?.status === 404) return [];
                throw error;
            }
        },
        [scope],
    );

    const requirementsResource = useRefreshableResource(loadRequirements, { revision, paused: editing });
    const changesResource = useRefreshableResource(activeView === "changes" ? loadChangeRequests : null, { revision, paused: editing });

    const requirements = Array.isArray(requirementsResource.data) ? requirementsResource.data : [];
    const changeRequests = Array.isArray(changesResource.data) ? changesResource.data : [];

    useEffect(() => {
        if (activeView !== "requirements" || !selectedId || mode === "add") return;
        const controller = new AbortController();
        apiFetch(`${scope}/requirements/${encodeURIComponent(selectedId)}`, {
            signal: controller.signal,
            cache: "no-store",
        }).then((data) => {
            if (!controller.signal.aborted && data) setDetailRecord(data);
        }).catch(() => {});
        return () => controller.abort();
    }, [activeView, selectedId, mode, scope, revision]);

    useEffect(() => {
        if (editing && dialogRef.current?.open) {
            dialogRef.current.querySelector('input[name="title"]')?.focus();
        }
    }, [editing]);

    const items = activeView === "changes" ? changeRequests : requirements;
    const searchText = query.trim().toLowerCase();
    const visible = items.filter((entry) =>
        `${entry.code ?? ""} ${entry.title ?? ""}`.toLowerCase().includes(searchText),
    );
    const pageCount = Math.max(1, Math.ceil(visible.length / requirementsPerPage));
    const currentPage = Math.min(page, pageCount);
    const firstIndex = (currentPage - 1) * requirementsPerPage;
    const pageItems = visible.slice(firstIndex, firstIndex + requirementsPerPage);
    const totalCount = items.length;
    const countLabel = activeView === "changes"
        ? t(totalCount === 1 ? "change request total" : "change requests total")
        : t(totalCount === 1 ? "requirement total" : "requirements total");

    const selectedSummary = items.find(({ id }) => id === selectedId) ?? null;
    const activeRequirement = activeView === "requirements"
        ? (detailRecord?.id === selectedId ? { ...selectedSummary, ...detailRecord } : selectedSummary)
        : null;
    const activeChange = activeView === "changes" ? selectedSummary : null;
    const activeRecord = activeView === "changes" ? activeChange : activeRequirement;
    const activeVersions = normalizeLiveVersions(activeRequirement);
    const latestVersion = activeVersions.at(-1);

    const parentRequirement = activeRequirement?.parentRequirementId
        ? requirements.find(({ id }) => id === activeRequirement.parentRequirementId)
        : null;
    const targetRequirement = activeChange?.targetRequirementId
        ? requirements.find(({ id }) => id === activeChange.targetRequirementId)
        : null;

    const panelTitle = mode === "add"
        ? t(activeView === "changes" ? "New change request" : "Add requirement")
        : mode === "edit"
            ? t("Edit requirement")
            : activeRecord?.title ?? "";

    function openPanel(event, id = null) {
        triggerRef.current = event.currentTarget;
        setActionError("");
        setDecisionReason("");
        setSelectedId(id);
        if (!id) setDetailRecord(null);
        setMode(id ? "details" : "add");
        if (!dialogRef.current?.open) dialogRef.current?.showModal();
    }

    function resetPanel() {
        setMode("details");
        setActionError("");
        setDecisionReason("");
        triggerRef.current?.focus();
    }

    function switchView(nextView) {
        if (nextView === activeView) return;
        if (dialogRef.current?.open) dialogRef.current.close();
        setActiveView(nextView);
        setSelectedId(null);
        setDetailRecord(null);
        setMode("details");
        setQuery("");
        setPage(1);
        setMessage("");
        setActionError("");
    }

    async function submitRequirementForm(event) {
        event.preventDefault();
        if (!canManage || submitting) return;
        const form = event.currentTarget;
        const titleInput = form.elements.namedItem("title");
        const title = String(titleInput?.value ?? "").trim();
        if (!title) {
            titleInput?.setCustomValidity("Enter a value.");
            titleInput?.reportValidity();
            return;
        }
        const description = String(form.elements.namedItem("description")?.value ?? "").trim();
        const acceptanceSummary = String(form.elements.namedItem("acceptanceSummary")?.value ?? "").trim();
        const changeReason = String(form.elements.namedItem("changeReason")?.value ?? "").trim();
        const parentRequirementId = String(form.elements.namedItem("parentRequirementId")?.value ?? "").trim();

        setSubmitting(true);
        setActionError("");
        try {
            if (mode === "edit" && activeRequirement) {
                const updated = await apiFetch(`${scope}/requirements/${encodeURIComponent(activeRequirement.id)}`, {
                    method: "PATCH",
                    body: {
                        title,
                        description,
                        acceptanceSummary,
                        ...(changeReason ? { changeReason } : {}),
                        expectedVersion: activeRequirement.version ?? 0,
                    },
                });
                if (updated) setDetailRecord(updated);
                setRevision((value) => value + 1);
                setMode("details");
                setMessage("Requirement updated.");
            } else {
                const created = await apiFetch(`${scope}/requirements`, {
                    method: "POST",
                    body: {
                        title,
                        description,
                        acceptanceSummary,
                        ...(parentRequirementId ? { parentRequirementId } : {}),
                    },
                });
                setRevision((value) => value + 1);
                if (created?.id) {
                    setSelectedId(created.id);
                    setDetailRecord(created);
                }
                setMode("details");
                setQuery("");
                setMessage("Requirement added.");
            }
            dialogRef.current?.querySelector("[data-close]")?.focus();
        } catch (error) {
            setActionError(error?.message || t("Could not save requirement. Try again."));
        } finally {
            setSubmitting(false);
        }
    }

    async function approveSelectedRequirement() {
        if (!canApprove || !activeRequirement || submitting) return;
        setSubmitting(true);
        setActionError("");
        try {
            const approved = await apiFetch(`${scope}/requirements/${encodeURIComponent(activeRequirement.id)}/approve`, {
                method: "POST",
            });
            if (approved) setDetailRecord(approved);
            setRevision((value) => value + 1);
            setMessage("Requirement approved.");
        } catch (error) {
            setActionError(error?.message || t("Could not approve requirement. Try again."));
        } finally {
            setSubmitting(false);
        }
    }

    async function submitChangeRequestForm(event) {
        event.preventDefault();
        if (!canCreateChange || submitting) return;
        const form = event.currentTarget;
        const titleInput = form.elements.namedItem("title");
        const title = String(titleInput?.value ?? "").trim();
        if (!title) {
            titleInput?.setCustomValidity("Enter a value.");
            titleInput?.reportValidity();
            return;
        }
        const description = String(form.elements.namedItem("description")?.value ?? "").trim();
        const targetRequirementId = String(form.elements.namedItem("targetRequirementId")?.value ?? "").trim();

        setSubmitting(true);
        setActionError("");
        try {
            const created = await apiFetch(`${scope}/change-requests`, {
                method: "POST",
                body: {
                    title,
                    description,
                    ...(targetRequirementId ? { targetRequirementId } : {}),
                },
            });
            setRevision((value) => value + 1);
            if (created?.id) setSelectedId(created.id);
            setMode("details");
            setQuery("");
            setMessage("Change request created.");
            dialogRef.current?.querySelector("[data-close]")?.focus();
        } catch (error) {
            setActionError(error?.message || t("Could not create change request. Try again."));
        } finally {
            setSubmitting(false);
        }
    }

    async function decideChange(decision) {
        if (!canDecideChange || !activeChange || submitting) return;
        setSubmitting(true);
        setActionError("");
        try {
            await apiFetch(`${scope}/change-requests/${encodeURIComponent(activeChange.id)}/decision`, {
                method: "POST",
                body: {
                    decision,
                    ...(decisionReason.trim() ? { decisionReason: decisionReason.trim() } : {}),
                    expectedVersion: activeChange.version ?? 0,
                },
            });
            setRevision((value) => value + 1);
            setDecisionReason("");
            setMessage("Decision saved.");
        } catch (error) {
            setActionError(error?.message || t("Could not save decision. Try again."));
        } finally {
            setSubmitting(false);
        }
    }

    const activeLoading = activeView === "changes" ? changesResource.loading : requirementsResource.loading;
    const activeLoadError = activeView === "changes" ? changesResource.error : requirementsResource.error;

    return (
        <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Requirements")}>
            <div className={styles.toolbar}>
                <div className={styles.toolbarStart}>
                    <label className={styles.search}>
                        <Search size={16} aria-hidden="true" />
                        <input
                            aria-label={t(activeView === "changes" ? "Search change requests" : "Search requirements")}
                            placeholder={t(activeView === "changes" ? "Search change requests…" : "Search requirements…")}
                            type="search"
                            value={query}
                            onChange={(event) => {
                                setQuery(event.target.value);
                                setPage(1);
                            }}
                        />
                    </label>
                    <div className={styles.viewSwitch} role="group" aria-label={t("Requirements views")}>
                        <button type="button" aria-pressed={activeView === "requirements"} onClick={() => switchView("requirements")}>
                            {t("Requirements")}
                        </button>
                        <button type="button" aria-pressed={activeView === "changes"} onClick={() => switchView("changes")}>
                            {t("Change requests")}
                        </button>
                    </div>
                </div>
                <div className={styles.summary}>
                    <span role="status">{message ? t(message) : ""}</span>
                    <CountRing totalCount={totalCount} countLabel={countLabel} formatNumber={formatNumber} />
                    {activeView === "requirements" && canManage && (
                        <button className="devsphere-button devsphere-button-primary" type="button" aria-haspopup="dialog" onClick={(event) => openPanel(event, null)}>
                            <Plus size={16} aria-hidden="true" /> {t("Add requirement")}
                        </button>
                    )}
                    {activeView === "changes" && canCreateChange && (
                        <button className="devsphere-button devsphere-button-primary" type="button" aria-haspopup="dialog" onClick={(event) => openPanel(event, null)}>
                            <Plus size={16} aria-hidden="true" /> {t("New change request")}
                        </button>
                    )}
                </div>
            </div>

            <div className={styles.panel} style={{ "--requirements-per-page": requirementsPerPage }}>
                <table className={styles.table}>
                    <thead>
                        <tr>
                            <th scope="col">{t(activeView === "changes" ? "Change request" : "Requirement")}</th>
                            <th scope="col">{t(activeView === "changes" ? "Status" : "Version")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {pageItems.map((item) => {
                            const badgeStatus = activeView === "changes" ? item.changeRequestStatus : item.status;
                            const versionNo = item.currentVersion ?? item.versions?.length ?? 1;
                            return (
                                <tr key={item.id} className={styles.requirementRow}>
                                    <td>
                                        <button
                                            className={styles.rowButton}
                                            type="button"
                                            aria-haspopup="dialog"
                                            onClick={(event) => openPanel(event, item.id)}
                                        >
                                            <File className={styles.rowIcon} size={20} strokeWidth={1.75} aria-hidden="true" />
                                            <span className={styles.rowCopy}>
                                                <span className={styles.rowTitleLine}>
                                                    <strong>{item.title}</strong>
                                                    {item.code && <span className={styles.codeBadge}>{item.code}</span>}
                                                    {activeView === "requirements" && badgeStatus && (
                                                        <span className={styles.statusBadge} data-status={badgeStatus}>
                                                            {t(statusLabel(badgeStatus))}
                                                        </span>
                                                    )}
                                                </span>
                                                <span className={styles.rowDescription}>{item.description || "—"}</span>
                                            </span>
                                            <ChevronRight size={16} aria-hidden="true" />
                                        </button>
                                    </td>
                                    <td>
                                        {activeView === "changes" ? (
                                            <span className={styles.statusBadge} data-status={badgeStatus}>
                                                {t(statusLabel(badgeStatus))}
                                            </span>
                                        ) : `v${versionNo}`}
                                    </td>
                                </tr>
                            );
                        })}
                        {!visible.length && (
                            <tr>
                                <td colSpan={2} className={styles.empty}>
                                    {activeLoading
                                        ? t("Loading requirements…")
                                        : activeLoadError
                                            ? (activeLoadError.message || t("Unable to load requirements."))
                                            : t(items.length
                                                ? (activeView === "changes" ? "No matching change requests." : "No matching requirements.")
                                                : (activeView === "changes" ? "No change requests yet." : "No requirements yet."))}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <RequirementPagination
                currentPage={currentPage}
                pageCount={pageCount}
                setPage={setPage}
                label={t("Requirement pagination")}
            />

            <dialog ref={dialogRef} className={styles.drawer} aria-labelledby="requirement-drawer-title" onClose={resetPanel}>
                <header className={styles.header}>
                    <div className={styles.drawerHeading}>
                        <h2 id="requirement-drawer-title">
                            <ListChecks className={styles.editorIcon} size={18} aria-hidden="true" />
                            {panelTitle}
                        </h2>
                        {activeRecord && !editing && (
                            <>
                                {activeRecord.code && <span className={styles.codeBadge}>{activeRecord.code}</span>}
                                {activeView === "requirements" && (
                                    <span className={styles.version}>v{activeRecord.currentVersion ?? activeVersions.length}</span>
                                )}
                                {(activeRecord.changeRequestStatus || activeRecord.status) && (
                                    <span
                                        className={styles.statusBadge}
                                        data-status={activeRecord.changeRequestStatus || activeRecord.status}
                                    >
                                        {t(statusLabel(activeRecord.changeRequestStatus || activeRecord.status))}
                                    </span>
                                )}
                            </>
                        )}
                    </div>
                    <button
                        type="button"
                        data-close
                        className="devsphere-button"
                        aria-label={t("Close requirement panel")}
                        disabled={submitting}
                        onClick={() => dialogRef.current?.close()}
                    >
                        <X size={18} aria-hidden="true" />
                    </button>
                </header>

                {activeView === "changes" ? (
                    mode === "add" ? (
                        <form
                            key="add-change"
                            className={styles.form}
                            aria-busy={submitting}
                            onSubmit={submitChangeRequestForm}
                            onInput={(event) => event.target.setCustomValidity?.("")}
                        >
                            <div className={`${styles.formFields} ${styles.editorFields}`}>
                                {actionError && <p role="alert" className={styles.errorAlert}>{actionError}</p>}
                                <label>
                                    {t("Title")}
                                    <input name="title" maxLength={220} placeholder={t("e.g. Adjust release checklist")} required />
                                </label>
                                <label>
                                    {t("Description")}
                                    <textarea name="description" rows={4} placeholder={t("Describe the requested scope change.")} />
                                </label>
                                <label>
                                    {t("Target requirement")}
                                    <select name="targetRequirementId" defaultValue="">
                                        <option value="">{t("None")}</option>
                                        {requirements.map((target) => (
                                            <option key={target.id} value={target.id}>
                                                {target.code ? `${target.code} · ` : ""}{target.title}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            </div>
                            <div className={`${styles.actions} ${styles.editorActions}`}>
                                <button type="button" className="devsphere-button" disabled={submitting} onClick={() => dialogRef.current?.close()}>
                                    {t("Cancel")}
                                </button>
                                <button type="submit" className="devsphere-button devsphere-button-primary" disabled={submitting}>
                                    {t("Create change request")}
                                </button>
                            </div>
                        </form>
                    ) : activeChange && (
                        <div className={styles.readView}>
                            <div className={styles.tabs}>
                                <button type="button" className="devsphere-button" aria-pressed="true">
                                    {t("Details")}
                                </button>
                            </div>
                            <div className={styles.body}>
                                {actionError && <p role="alert" className={styles.errorAlert}>{actionError}</p>}
                                <dl className={styles.details}>
                                    <div>
                                        <dt>{t("Description")}</dt>
                                        <dd>{activeChange.description || "—"}</dd>
                                    </div>
                                    {activeChange.targetRequirementId && (
                                        <div>
                                            <dt>{t("Target requirement")}</dt>
                                            <dd>
                                                {targetRequirement
                                                    ? `${targetRequirement.code ? `${targetRequirement.code} · ` : ""}${targetRequirement.title}`
                                                    : t("unavailable")}
                                            </dd>
                                        </div>
                                    )}
                                    {activeChange.decisionReason && (
                                        <div className={styles.acceptance}>
                                            <dt><CheckCircle2 size={16} aria-hidden="true" />{t("Decision reason")}</dt>
                                            <dd>{activeChange.decisionReason}</dd>
                                        </div>
                                    )}
                                    {activeChange.proposalId && (
                                        <div>
                                            <dt>{t("Planning impact")}</dt>
                                            <dd>{t("A draft planning proposal was created.")}</dd>
                                        </div>
                                    )}
                                </dl>
                                {canDecideChange && activeChange.changeRequestStatus === "PENDING" && (
                                    <section className={styles.decisionSection} aria-label={t("Decision")}>
                                        <label>
                                            {t("Decision reason")}
                                            <textarea
                                                value={decisionReason}
                                                onChange={(event) => setDecisionReason(event.target.value)}
                                                placeholder={t("Add optional rationale for your decision…")}
                                                disabled={submitting}
                                            />
                                        </label>
                                        <div className={styles.decisionActions}>
                                            <button
                                                type="button"
                                                className="devsphere-button"
                                                disabled={submitting}
                                                onClick={() => decideChange("DEFERRED")}
                                            >
                                                {t("Defer")}
                                            </button>
                                            <button
                                                type="button"
                                                className="devsphere-button"
                                                disabled={submitting}
                                                onClick={() => decideChange("REJECTED")}
                                            >
                                                {t("Reject")}
                                            </button>
                                            <button
                                                type="button"
                                                className="devsphere-button devsphere-button-primary"
                                                disabled={submitting}
                                                onClick={() => decideChange("APPROVED")}
                                            >
                                                {t("Approve")}
                                            </button>
                                        </div>
                                    </section>
                                )}
                            </div>
                        </div>
                    )
                ) : editing ? (
                    <form
                        key={`${mode}-${activeRequirement?.id ?? "new"}-${activeRequirement?.version ?? 0}`}
                        className={styles.form}
                        aria-busy={submitting}
                        onSubmit={submitRequirementForm}
                        onInput={(event) => event.target.setCustomValidity?.("")}
                    >
                        <div className={mode === "add" ? `${styles.formFields} ${styles.editorFields}` : styles.formFields}>
                            {actionError && <p role="alert" className={styles.errorAlert}>{actionError}</p>}
                            {fields.map(([name, label, placeholder]) => (
                                <label key={name}>
                                    {t(label)}
                                    {name === "title" ? (
                                        <input
                                            name={name}
                                            maxLength={220}
                                            defaultValue={mode === "edit" ? activeRequirement?.title ?? latestVersion?.title : ""}
                                            placeholder={t(placeholder)}
                                            required
                                        />
                                    ) : (
                                        <textarea
                                            name={name}
                                            defaultValue={mode === "edit" ? (latestVersion?.[name] ?? activeRequirement?.[name] ?? "") : ""}
                                            placeholder={t(placeholder)}
                                            rows={3}
                                        />
                                    )}
                                </label>
                            ))}
                            {mode === "edit" ? (
                                <label>
                                    {t("Change reason")}
                                    <textarea name="changeReason" rows={2} placeholder={t("Why is this requirement changing?")} />
                                </label>
                            ) : requirements.length > 0 && (
                                <label>
                                    {t("Parent requirement")}
                                    <select name="parentRequirementId" defaultValue="">
                                        <option value="">{t("None")}</option>
                                        {requirements.map((parent) => (
                                            <option key={parent.id} value={parent.id}>
                                                {parent.code ? `${parent.code} · ` : ""}{parent.title}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            )}
                        </div>
                        <div className={mode === "add" ? `${styles.actions} ${styles.editorActions}` : styles.actions}>
                            <button
                                type="button"
                                className="devsphere-button"
                                disabled={submitting}
                                onClick={() => {
                                    if (mode === "add") {
                                        dialogRef.current?.close();
                                    } else {
                                        setActionError("");
                                        setMode("details");
                                        dialogRef.current?.querySelector("[data-close]")?.focus();
                                    }
                                }}
                            >
                                {t("Cancel")}
                            </button>
                            <button type="submit" className="devsphere-button devsphere-button-primary" disabled={submitting}>
                                {t("Save requirement")}
                            </button>
                        </div>
                    </form>
                ) : activeRequirement && (
                    <div className={styles.readView}>
                        <div className={styles.tabs}>
                            <button type="button" className="devsphere-button" aria-pressed={mode === "details"} onClick={() => setMode("details")}>
                                {t("Details")}
                            </button>
                            <button type="button" className="devsphere-button" aria-pressed={mode === "history"} onClick={() => setMode("history")}>
                                {t("Version history")}
                            </button>
                        </div>
                        <div className={styles.body}>
                            {actionError && <p role="alert" className={styles.errorAlert}>{actionError}</p>}
                            {mode === "history" ? (
                                <VersionHistory versions={activeVersions} live />
                            ) : (
                                <>
                                    <RequirementDetails
                                        version={{
                                            description: activeRequirement.description ?? latestVersion?.description,
                                            acceptanceSummary: activeRequirement.acceptanceSummary ?? latestVersion?.acceptanceSummary,
                                        }}
                                        parentLabel={parentRequirement ? `${parentRequirement.code ? `${parentRequirement.code} · ` : ""}${parentRequirement.title}` : null}
                                    />
                                    {isPm && activeRequirement.kind !== "CHANGE_REQUEST" && !["ARCHIVED", "REJECTED"].includes(activeRequirement.status) && (
                                        <div className={styles.aiPlanningBox}>
                                            <div className={styles.aiPlanningCopy}>
                                                <strong>{t("AI task breakdown")}</strong>
                                                <span>{t("Generate estimated backlog tasks from this requirement.")}</span>
                                            </div>
                                            <ProjectAIAction
                                                key={`${activeRequirement.id}-${activeRequirement.version ?? 0}`}
                                                scope={scope}
                                                type="REQUIREMENT_PLAN"
                                                targetId={activeRequirement.id}
                                                renderActions={(job, close) => (
                                                    <RequirementPlanReview key={job.id} scope={scope} job={job} close={close} />
                                                )}
                                            />
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                        {mode === "details" && (canManage || (canApprove && activeRequirement.status !== "APPROVED")) && (
                            <div className={styles.actions}>
                                {canManage && (
                                    <button type="button" className="devsphere-button" disabled={submitting} onClick={() => setMode("edit")}>
                                        <Pencil size={15} aria-hidden="true" /> {t("Edit")}
                                    </button>
                                )}
                                {canApprove && activeRequirement.status !== "APPROVED" && (
                                    <button
                                        type="button"
                                        className="devsphere-button devsphere-button-primary"
                                        disabled={submitting}
                                        onClick={approveSelectedRequirement}
                                    >
                                        <Check size={15} aria-hidden="true" /> {t("Approve requirement")}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </dialog>
        </main>
    );
}

function DemoProjectRequirements({ userEmail, slug, canEdit, isSampleProject, shared }) {
    const { t, formatNumber } = useLocale();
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
    const countLabel = t(totalCount === 1 ? "requirement total" : "requirements total");
    const editing = mode === "add" || mode === "edit";
    const panelTitle = mode === "add" ? t("Add requirement") : mode === "edit" ? t("Edit requirement") : latest?.title;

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
        <main className={styles.page} aria-label={t("Requirements")}>
            <div className={styles.toolbar}>
                <label className={styles.search}>
                    <Search size={16} aria-hidden="true" />
                    <input aria-label={t("Search requirements")} placeholder={t("Search requirements…")} type="search" value={query} onChange={(event) => {
                        setQuery(event.target.value);
                        setPage(1);
                    }} />
                </label>
                <div className={styles.summary}>
                    <span role="status">{t(message)}</span>
                    <CountRing totalCount={totalCount} countLabel={countLabel} formatNumber={formatNumber} />
                    {canEdit && (
                        <button className="devsphere-button devsphere-button-primary" type="button" aria-haspopup="dialog" onClick={openPanel}>
                            <Plus size={16} aria-hidden="true" /> {t("Add requirement")}
                        </button>
                    )}
                </div>
            </div>
            <div className={styles.panel} style={{ "--requirements-per-page": requirementsPerPage }}>
                <table className={styles.table}>
                    <thead><tr><th scope="col">{t("Requirement")}</th><th scope="col">{t("Version")}</th></tr></thead>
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
                            <tr><td colSpan={2} className={styles.empty}>{t(requirements.length ? "No matching requirements." : "No requirements yet.")}</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
            <RequirementPagination
                currentPage={currentPage}
                pageCount={pageCount}
                setPage={setPage}
                label={t("Requirement pagination")}
            />

            <dialog ref={dialogRef} className={styles.drawer} aria-labelledby="requirement-drawer-title" onClose={resetPanel}>
                <header className={styles.header}>
                    <div className={styles.drawerHeading}>
                        <h2 id="requirement-drawer-title">
                            <ListChecks className={styles.editorIcon} size={18} aria-hidden="true" />
                            {panelTitle}
                        </h2>
                        {selected && !editing && <span className={styles.version}>v{selected.versions.length}</span>}
                    </div>
                    <button type="button" data-close className="devsphere-button" aria-label={t("Close requirement panel")} onClick={() => dialogRef.current.close()}>
                        <X size={18} aria-hidden="true" />
                    </button>
                </header>
                {editing ? (
                    <form key={mode} className={styles.form} onSubmit={saveRequirement} onInput={(event) => event.target.setCustomValidity("")}>
                        <div className={mode === "add" ? `${styles.formFields} ${styles.editorFields}` : styles.formFields}>
                            {fields.map(([name, label, placeholder]) => (
                                <label key={name}>
                                    {t(label)}
                                    {name === "title"
                                        ? <input name={name} defaultValue={latest?.[name]} placeholder={t(placeholder)} required />
                                        : <textarea name={name} defaultValue={latest?.[name]} placeholder={t(placeholder)} rows={3} required />}
                                </label>
                            ))}
                            {mode === "edit" && <label>{t("Change reason")}<textarea name="changeReason" rows={3} required /></label>}
                        </div>
                        <div className={mode === "add" ? `${styles.actions} ${styles.editorActions}` : styles.actions}>
                            <button type="button" className="devsphere-button" onClick={() => {
                                if (mode === "add") {
                                    dialogRef.current.close();
                                } else {
                                    setMode("details");
                                    dialogRef.current.querySelector("[data-close]").focus();
                                }
                            }}>{t("Cancel")}</button>
                            <button type="submit" className="devsphere-button devsphere-button-primary">{t("Save requirement")}</button>
                        </div>
                    </form>
                ) : selected && (
                    <div className={styles.readView}>
                        <div className={styles.tabs}>
                            <button type="button" className="devsphere-button" aria-pressed={mode === "details"} onClick={() => setMode("details")}>{t("Details")}</button>
                            <button type="button" className="devsphere-button" aria-pressed={mode === "history"} onClick={() => setMode("history")}>{t("Version history")}</button>
                        </div>
                        <div className={styles.body}>
                            {mode === "history" ? (
                                <VersionHistory versions={selected.versions} />
                            ) : (
                                <dl className={styles.details}>
                                    {fields.slice(1).map(([name, label]) => (
                                        <div key={name} className={name === "acceptanceSummary" ? styles.acceptance : undefined}>
                                            <dt>
                                                {name === "acceptanceSummary" && <CheckCircle2 size={16} aria-hidden="true" />}
                                                {t(label)}
                                            </dt>
                                            <dd>{latest[name]}</dd>
                                        </div>
                                    ))}
                                </dl>
                            )}
                        </div>
                        {mode === "details" && canEdit && (
                            <div className={styles.actions}>
                                <button type="button" className="devsphere-button" onClick={() => setMode("edit")}>
                                    <Pencil size={15} aria-hidden="true" /> {t("Edit")}
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </dialog>
        </main>
    );
}

export default function ProjectRequirements(props) {
    if (props.workspaceId && props.projectId) {
        return <LiveProjectRequirements {...props} />;
    }
    return <DemoProjectRequirements {...props} />;
}
