"use client";

import { CalendarDays, CheckCircle2, ChevronRight, CircleCheck, Pencil, Play, Plus, Search, Timer, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatLocaleDate } from "../../appearance/locale";
import { useLocale } from "../../appearance/LocaleProvider";
import ProjectAIAction from "../ai/ProjectAIAction";
import { projectHref } from "../project-routes";
import shared from "../requirements/ProjectRequirements.module.css";
import styles from "./ProjectBacklogTree.module.css";
import { sprintPoints } from "./sprint-lifecycle";

const statusLabels = {
    PLANNED: "Planned",
    ACTIVE: "Active",
    COMPLETED: "Completed",
};

function formatSprintRange(sprint, locale = "en") {
    const startIso = (sprint.startDate || sprint.start || "").slice(0, 10);
    const endIso = (sprint.endDate || sprint.end || "").slice(0, 10);
    if (!startIso && !endIso) return "—";
    return [startIso, endIso]
        .map((iso) => (iso ? formatLocaleDate(locale, `${iso}T00:00:00Z`, { day: "numeric", month: "short", timeZone: "UTC" }, "—") : "—"))
        .join(" – ");
}

function isoTodayPlus(offsetDays = 0) {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + offsetDays);
    return date.toISOString().slice(0, 10);
}

function LiveSprintEditor({ sprint, sprints, pending, error, onSave, onCancel }) {
    const { t } = useLocale();
    const nextNumber = sprints.reduce((max, entry) => {
        const match = /^Sprint\s+(\d+)$/i.exec(entry.name?.trim() ?? "");
        return match ? Math.max(max, Number(match[1])) : max;
    }, 0) + 1;

    const [name, setName] = useState(sprint?.name ?? `Sprint ${nextNumber}`);
    const [startDate, setStartDate] = useState((sprint?.startDate || sprint?.start || "").slice(0, 10) || isoTodayPlus(0));
    const [endDate, setEndDate] = useState((sprint?.endDate || sprint?.end || "").slice(0, 10) || isoTodayPlus(14));
    const [goal, setGoal] = useState(sprint?.goal ?? "");
    const [localError, setLocalError] = useState("");

    return (
        <form
            className={styles.liveSprintDrawerBody}
            aria-busy={pending}
            onSubmit={(event) => {
                event.preventDefault();
                if (!name.trim()) {
                    setLocalError(t("Enter a sprint name."));
                    return;
                }
                if (startDate && endDate && endDate < startDate) {
                    setLocalError(t("End date must be on or after the start date."));
                    return;
                }
                setLocalError("");
                onSave({
                    name: name.trim(),
                    start: startDate,
                    end: endDate,
                    goal: goal.trim(),
                });
            }}
        >
            {(localError || error) && (
                <p role="alert" className={styles.sprintLifecycleError}>{localError || error}</p>
            )}
            <label className={styles.liveSprintFormField}>
                {t("Sprint name")}
                <input
                    value={name}
                    maxLength={120}
                    required
                    disabled={pending}
                    onChange={(event) => setName(event.target.value)}
                />
            </label>
            <label className={styles.liveSprintFormField}>
                {t("Start date")}
                <input
                    type="date"
                    value={startDate}
                    required
                    disabled={pending}
                    onChange={(event) => setStartDate(event.target.value)}
                />
            </label>
            <label className={styles.liveSprintFormField}>
                {t("End date")}
                <input
                    type="date"
                    value={endDate}
                    required
                    disabled={pending}
                    onChange={(event) => setEndDate(event.target.value)}
                />
            </label>
            <label className={styles.liveSprintFormField}>
                {t("Goal")}
                <textarea
                    rows={3}
                    value={goal}
                    disabled={pending}
                    onChange={(event) => setGoal(event.target.value)}
                />
            </label>
            <div className={styles.liveSprintToolbar}>
                <button type="button" className="devsphere-button" disabled={pending} onClick={onCancel}>
                    {t("Cancel")}
                </button>
                <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending}>
                    {t(sprint ? "Save changes" : "Create sprint")}
                </button>
            </div>
        </form>
    );
}

export default function LiveSprintsView({
    sprints = [],
    items = [],
    keyFor,
    slug,
    roles = [],
    liveApi,
    onMutated,
}) {
    const { locale, t, formatNumber } = useLocale();
    const canManage = roles.some((role) => ["PM", "SCRUM_MASTER"].includes(role));
    const canPlanItems = roles.some((role) => ["PM", "SCRUM_MASTER", "DEVELOPER"].includes(role));
    const canExplainProgress = roles.some((role) => ["PM", "DEVELOPER"].includes(role));

    const [query, setQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState("");
    const [selectedId, setSelectedId] = useState(null);
    const [drawerMode, setDrawerMode] = useState(null); // "detail" | "create" | "edit"
    const [closingSprint, setClosingSprint] = useState(false);
    const [reviewNotes, setReviewNotes] = useState("");
    const [retrospectiveNotes, setRetrospectiveNotes] = useState("");
    const [addItemId, setAddItemId] = useState("");
    const [progressData, setProgressData] = useState(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    const selectedSprint = sprints.find((entry) => entry.id === selectedId) ?? null;
    const activeSprint = sprints.find((entry) => entry.status === "ACTIVE") ?? null;

    useEffect(() => {
        if (!selectedSprint?.id || drawerMode !== "detail") return;
        const controller = new AbortController();
        liveApi.loadSprintProgress(selectedSprint.id, controller.signal).then((result) => {
            if (!controller.signal.aborted) setProgressData(result);
        });
        return () => controller.abort();
    }, [selectedSprint?.id, selectedSprint?.version, drawerMode, liveApi]);

    useEffect(() => {
        if (!drawerMode) return;
        function handleEscape(event) {
            if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
                closeDrawer();
            }
        }
        window.addEventListener("keydown", handleEscape);
        return () => window.removeEventListener("keydown", handleEscape);
    }, [drawerMode]);

    function closeDrawer() {
        setDrawerMode(null);
        setSelectedId(null);
        setClosingSprint(false);
        setError("");
    }

    function openSprintDetail(sprintId) {
        if (selectedId === sprintId && drawerMode === "detail") {
            closeDrawer();
            return;
        }
        setError("");
        setClosingSprint(false);
        setProgressData(null);
        setSelectedId(sprintId);
        setDrawerMode("detail");
    }

    async function runMutation(operation) {
        if (pending) return false;
        setPending(true);
        setError("");
        try {
            await operation();
            onMutated?.();
            return true;
        } catch (err) {
            setError(err?.message || t("Could not update sprint. Try again."));
            return false;
        } finally {
            setPending(false);
        }
    }

    const search = query.trim().toLowerCase();
    const filteredSprints = sprints.filter((sprint) =>
        (!statusFilter || sprint.status === statusFilter)
        && (!search || `${sprint.name} ${sprint.goal ?? ""}`.toLowerCase().includes(search)),
    );

    const sprintItems = selectedSprint
        ? items.filter((item) => item._sprintId === selectedSprint.id)
        : [];
    const availableBacklogItems = items.filter((item) => !item._sprintId && item.status !== "Done" && item.type !== "Subtask");

    const doneCount = progressData?.doneItems ?? sprintItems.filter((item) => item.status === "Done").length;
    const totalCount = progressData?.totalItems ?? sprintItems.length;
    const committedPts = progressData?.committedPoints != null
        ? Number(progressData.committedPoints)
        : (selectedSprint?.committedPoints ?? sprintPoints(sprintItems));
    const completedPts = progressData?.completedPoints != null
        ? Number(progressData.completedPoints)
        : sprintPoints(sprintItems.filter((item) => item.status === "Done"));
    const blockedCount = progressData?.blockedCount ?? sprintItems.filter((item) => Boolean(item.blockedReason)).length;

    return (
        <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Sprints")}>
            <div className={styles.liveSprintsHeadingRow}>
                <h1>{t("Sprints")}</h1>
                {canManage && (
                    <button
                        type="button"
                        className="devsphere-button devsphere-button-primary"
                        onClick={() => {
                            setSelectedId(null);
                            setError("");
                            setDrawerMode("create");
                        }}
                    >
                        <Plus size={16} aria-hidden="true" /> {t("Create sprint")}
                    </button>
                )}
            </div>

            <div className={`${shared.toolbar} ${styles.backlogToolbar}`}>
                <label className={shared.search}>
                    <Search size={16} aria-hidden="true" />
                    <input
                        type="search"
                        aria-label={t("Search sprints")}
                        placeholder={t("Search sprints…")}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                    />
                </label>
                <div className={styles.liveSprintsFilterPills} role="group" aria-label={t("Sprint status filter")}>
                    {[
                        ["", "All"],
                        ["ACTIVE", "Active"],
                        ["PLANNED", "Planned"],
                        ["COMPLETED", "Completed"],
                    ].map(([value, label]) => (
                        <button
                            key={value || "all"}
                            type="button"
                            aria-pressed={statusFilter === value}
                            onClick={() => setStatusFilter(value)}
                        >
                            {t(label)}
                        </button>
                    ))}
                </div>
            </div>

            <div className={styles.planningGroups}>
                {filteredSprints.length > 0 ? filteredSprints.map((sprint) => {
                    const Icon = sprint.status === "ACTIVE"
                        ? Timer
                        : sprint.status === "COMPLETED"
                            ? CircleCheck
                            : CalendarDays;
                    const cardItems = items.filter((item) => item._sprintId === sprint.id);
                    const cardDone = cardItems.filter((item) => item.status === "Done").length;
                    const cardPoints = sprint.committedPoints ?? sprintPoints(cardItems);

                    return (
                        <section key={sprint.id} className={styles.planningGroup}>
                            <button
                                type="button"
                                className={styles.liveSprintCardButton}
                                aria-pressed={selectedId === sprint.id && drawerMode === "detail"}
                                onClick={() => openSprintDetail(sprint.id)}
                            >
                                <span className={styles.liveSprintIcon} data-sprint-status={sprint.status} aria-hidden="true">
                                    <Icon size={18} />
                                </span>
                                <span className={styles.liveSprintCardInfo}>
                                    <span className={styles.liveSprintCardTitle}>
                                        <strong>{sprint.name}</strong>
                                        <span className={styles.status} data-sprint-status={sprint.status}>
                                            {t(statusLabels[sprint.status] ?? sprint.status)}
                                        </span>
                                        <span className={styles.sprintMeta}>{formatSprintRange(sprint, locale)}</span>
                                    </span>
                                    {sprint.goal && <span className={styles.liveSprintGoalLine}>{sprint.goal}</span>}
                                </span>
                                <span className={styles.liveSprintCardMeta}>
                                    <span>
                                        {formatNumber(cardDone)} / {formatNumber(cardItems.length)} {t("items")}
                                        {cardPoints > 0 ? ` · ${formatNumber(cardPoints)} ${t("pts")}` : ""}
                                    </span>
                                    <ChevronRight size={16} aria-hidden="true" />
                                </span>
                            </button>
                        </section>
                    );
                }) : (
                    <section className={styles.planningGroup}>
                        <p className={styles.workItemsEmpty} role="status">
                            {t(sprints.length ? "No matching sprints." : "No sprints yet.")}
                        </p>
                    </section>
                )}
            </div>

            {drawerMode && (
                <>
                    <div className={styles.liveSprintBackdrop} aria-hidden="true" onClick={closeDrawer} />
                    <aside
                        className={styles.liveSprintDrawer}
                        aria-label={t(drawerMode === "create" ? "Create sprint" : drawerMode === "edit" ? "Edit sprint" : "Sprint details")}
                    >
                        <header className={shared.header}>
                            <div className={shared.drawerHeading}>
                                <h2>
                                    <CalendarDays className={shared.editorIcon} size={18} aria-hidden="true" />
                                    {drawerMode === "create"
                                        ? t("Create sprint")
                                        : drawerMode === "edit"
                                            ? t("Edit sprint")
                                            : selectedSprint?.name}
                                </h2>
                                {drawerMode === "detail" && selectedSprint && (
                                    <span className={styles.status} data-sprint-status={selectedSprint.status}>
                                        {t(statusLabels[selectedSprint.status] ?? selectedSprint.status)}
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                className="devsphere-button"
                                aria-label={t("Close sprint details")}
                                disabled={pending}
                                onClick={closeDrawer}
                            >
                                <X size={18} aria-hidden="true" />
                            </button>
                        </header>

                        {drawerMode === "create" ? (
                            <LiveSprintEditor
                                sprints={sprints}
                                pending={pending}
                                error={error}
                                onCancel={closeDrawer}
                                onSave={async (values) => {
                                    let created;
                                    const ok = await runMutation(async () => {
                                        created = await liveApi.createSprint(values);
                                    });
                                    if (ok) {
                                        if (created?.id) {
                                            setSelectedId(created.id);
                                            setDrawerMode("detail");
                                        } else {
                                            closeDrawer();
                                        }
                                    }
                                }}
                            />
                        ) : drawerMode === "edit" && selectedSprint ? (
                            <LiveSprintEditor
                                sprint={selectedSprint}
                                sprints={sprints}
                                pending={pending}
                                error={error}
                                onCancel={() => {
                                    setError("");
                                    setDrawerMode("detail");
                                }}
                                onSave={async (values) => {
                                    const ok = await runMutation(() => liveApi.updateSprint(selectedSprint, values));
                                    if (ok) setDrawerMode("detail");
                                }}
                            />
                        ) : selectedSprint && (
                            <div className={styles.liveSprintDrawerBody}>
                                {error && <p role="alert" className={styles.sprintLifecycleError}>{error}</p>}
                                <div className={styles.liveSprintToolbar}>
                                    <span className={styles.sprintMeta}>{formatSprintRange(selectedSprint, locale)}</span>
                                    {canExplainProgress && (
                                        <ProjectAIAction
                                            scope={liveApi.scope}
                                            type="PROGRESS_EXPLAIN"
                                            targetId={selectedSprint.id}
                                        />
                                    )}
                                    {selectedSprint.status === "ACTIVE" && slug && (
                                        <Link className="devsphere-button" href={projectHref(slug, "board")}>
                                            {t("Open sprint board")}
                                        </Link>
                                    )}
                                </div>

                                {selectedSprint.goal && (
                                    <section className={styles.liveSprintCardSection}>
                                        <h3>{t("Goal")}</h3>
                                        <p>{selectedSprint.goal}</p>
                                    </section>
                                )}

                                <dl className={styles.liveSprintMetrics}>
                                    <div>
                                        <dt>{t("Completed work")}</dt>
                                        <dd>{formatNumber(doneCount)} / {formatNumber(totalCount)}</dd>
                                    </div>
                                    <div>
                                        <dt>{t("Committed points")}</dt>
                                        <dd>{formatNumber(committedPts ?? 0)}</dd>
                                    </div>
                                    <div>
                                        <dt>{t("Completed points")}</dt>
                                        <dd>{formatNumber(completedPts ?? 0)}</dd>
                                    </div>
                                    <div>
                                        <dt>{t("Blocked items")}</dt>
                                        <dd>{formatNumber(blockedCount)}</dd>
                                    </div>
                                </dl>

                                {canManage && selectedSprint.status !== "COMPLETED" && (
                                    <div className={styles.liveSprintToolbar}>
                                        {selectedSprint.status === "PLANNED" && (
                                            activeSprint ? (
                                                <span className={styles.sprintMeta}>
                                                    {t("Close {name} before starting this sprint.", { name: activeSprint.name })}
                                                </span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    className="devsphere-button devsphere-button-primary"
                                                    disabled={pending}
                                                    onClick={() => runMutation(() => liveApi.startSprint(selectedSprint))}
                                                >
                                                    <Play size={14} aria-hidden="true" /> {t("Start Sprint")}
                                                </button>
                                            )
                                        )}
                                        {selectedSprint.status === "ACTIVE" && !closingSprint && (
                                            <button
                                                type="button"
                                                className="devsphere-button devsphere-button-primary"
                                                disabled={pending}
                                                onClick={() => {
                                                    setReviewNotes("");
                                                    setRetrospectiveNotes("");
                                                    setClosingSprint(true);
                                                }}
                                            >
                                                <CheckCircle2 size={14} aria-hidden="true" /> {t("Close Sprint")}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className="devsphere-button"
                                            disabled={pending}
                                            onClick={() => {
                                                setError("");
                                                setDrawerMode("edit");
                                            }}
                                        >
                                            <Pencil size={14} aria-hidden="true" /> {t("Edit sprint")}
                                        </button>
                                    </div>
                                )}

                                {canManage && selectedSprint.status === "ACTIVE" && closingSprint && (
                                    <form
                                        className={styles.liveSprintCardSection}
                                        onSubmit={async (event) => {
                                            event.preventDefault();
                                            const ok = await runMutation(() =>
                                                liveApi.closeSprint(selectedSprint, {
                                                    note: reviewNotes,
                                                    retrospective: retrospectiveNotes,
                                                }),
                                            );
                                            if (ok) setClosingSprint(false);
                                        }}
                                    >
                                        <p>{t("Unfinished items return to the backlog when the sprint closes.")}</p>
                                        <label className={styles.liveSprintFormField}>
                                            {t("Review notes")}
                                            <textarea
                                                rows={2}
                                                value={reviewNotes}
                                                disabled={pending}
                                                onChange={(event) => setReviewNotes(event.target.value)}
                                            />
                                        </label>
                                        <label className={styles.liveSprintFormField}>
                                            {t("Retrospective notes")}
                                            <textarea
                                                rows={2}
                                                value={retrospectiveNotes}
                                                disabled={pending}
                                                onChange={(event) => setRetrospectiveNotes(event.target.value)}
                                            />
                                        </label>
                                        <div className={styles.liveSprintToolbar}>
                                            <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending}>
                                                {t("Confirm sprint close")}
                                            </button>
                                            <button type="button" className="devsphere-button" disabled={pending} onClick={() => setClosingSprint(false)}>
                                                {t("Cancel")}
                                            </button>
                                        </div>
                                    </form>
                                )}

                                {selectedSprint.status === "COMPLETED" && (selectedSprint.reviewNotes || selectedSprint.retrospectiveNotes) && (
                                    <section className={styles.liveSprintCardSection}>
                                        {selectedSprint.reviewNotes && (
                                            <div>
                                                <h3>{t("Review notes")}</h3>
                                                <p>{selectedSprint.reviewNotes}</p>
                                            </div>
                                        )}
                                        {selectedSprint.retrospectiveNotes && (
                                            <div>
                                                <h3>{t("Retrospective notes")}</h3>
                                                <p>{selectedSprint.retrospectiveNotes}</p>
                                            </div>
                                        )}
                                    </section>
                                )}

                                <section className={styles.liveSprintCardSection}>
                                    <h3>{t("Sprint work items")} ({formatNumber(sprintItems.length)})</h3>
                                    {sprintItems.length === 0 ? (
                                        <p>{t("No work items in this sprint.")}</p>
                                    ) : (
                                        <ul className={styles.liveSprintItemsList}>
                                            {sprintItems.map((item) => (
                                                <li key={item.id} className={styles.liveSprintItemRow}>
                                                    <Link
                                                        className={styles.liveSprintItemLink}
                                                        href={slug ? projectHref(slug, "backlog", { task: item.id }) : "#"}
                                                    >
                                                        <span className={styles.itemKey}>{keyFor(item)}</span>
                                                        <span>{item.title}</span>
                                                    </Link>
                                                    <span className={styles.liveSprintItemActions}>
                                                        <span className={styles.status} data-status={item.status}>{item.status}</span>
                                                        {canPlanItems && selectedSprint.status !== "COMPLETED" && item.status !== "Done" && (
                                                            <button
                                                                type="button"
                                                                className="devsphere-button"
                                                                disabled={pending}
                                                                aria-label={t("Remove {key} from sprint", { key: keyFor(item) })}
                                                                onClick={() => runMutation(() => liveApi.moveItemToSprint(item, null))}
                                                            >
                                                                {t("Remove")}
                                                            </button>
                                                        )}
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                    )}

                                    {canPlanItems && selectedSprint.status !== "COMPLETED" && availableBacklogItems.length > 0 && (
                                        <form
                                            className={styles.liveSprintAddForm}
                                            onSubmit={async (event) => {
                                                event.preventDefault();
                                                const candidate = availableBacklogItems.find((entry) => entry.id === addItemId);
                                                if (!candidate) return;
                                                const ok = await runMutation(() => liveApi.moveItemToSprint(candidate, selectedSprint.id));
                                                if (ok) setAddItemId("");
                                            }}
                                        >
                                            <select
                                                aria-label={t("Add from backlog")}
                                                value={addItemId}
                                                disabled={pending}
                                                onChange={(event) => setAddItemId(event.target.value)}
                                            >
                                                <option value="">{t("Add work item from backlog…")}</option>
                                                {availableBacklogItems.map((item) => (
                                                    <option key={item.id} value={item.id}>
                                                        {keyFor(item)} · {item.title}
                                                    </option>
                                                ))}
                                            </select>
                                            <button
                                                type="submit"
                                                className="devsphere-button"
                                                disabled={pending || !addItemId}
                                            >
                                                {t("Add to sprint")}
                                            </button>
                                        </form>
                                    )}
                                </section>
                            </div>
                        )}
                    </aside>
                </>
            )}
        </main>
    );
}
