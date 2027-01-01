"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
    BriefcaseBusiness,
    Check,
    CheckSquare,
    CornerDownLeft,
    LoaderCircle,
    Search,
    X,
} from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import styles from "./NavbarSearch.module.css";

const WORK_ITEM_CACHE_TTL_MS = 30_000;
const MAX_TASK_RESULTS = 6;
const MAX_SECTION_RESULTS = 8;
const MAX_WORKSPACE_RESULTS = 4;

const taskCache = new Map();

const STATUS_LABELS = {
    TODO: "To do",
    IN_PROGRESS: "In progress",
    IN_REVIEW: "In review",
    DONE: "Done",
    BACKLOG: "Backlog",
    CANCELLED: "Cancelled",
};

function isEditableTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export default function NavbarSearch({
    workspace,
    project,
    workspaces = [],
    section,
    sectionLinks = {},
    sectionMeta = [],
    releasedLinks = false,
}) {
    const { t } = useLocale();
    const router = useRouter();
    const listId = useId();
    const rootRef = useRef(null);
    const inputRef = useRef(null);

    const [open, setOpen] = useState(false);
    const [mobileExpanded, setMobileExpanded] = useState(false);
    const [query, setQuery] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);
    const [tasks, setTasks] = useState([]);
    const [tasksLoading, setTasksLoading] = useState(false);

    const workspaceId = workspace?.id ?? "";
    const projectId = project?.id ?? "";
    const hasLiveTasks = Boolean(releasedLinks && workspaceId && projectId);
    const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || "");

    const loadTasks = useCallback(async () => {
        if (!hasLiveTasks) return;
        const key = `${workspaceId}:${projectId}`;
        const cached = taskCache.get(key);
        if (cached && Date.now() - cached.at < WORK_ITEM_CACHE_TTL_MS) {
            setTasks(cached.items);
            return;
        }
        setTasksLoading(true);
        try {
            const rows = await apiFetch(
                `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/work-items`,
                { cache: "no-store" },
            );
            const list = Array.isArray(rows) ? rows : [];
            taskCache.set(key, { at: Date.now(), items: list });
            setTasks(list);
        } catch {
            // Silently degrade to section + workspace search if tasks endpoint fails
        } finally {
            setTasksLoading(false);
        }
    }, [hasLiveTasks, workspaceId, projectId]);

    const openSearch = useCallback(() => {
        setOpen(true);
        setMobileExpanded(true);
        void loadTasks();
    }, [loadTasks]);

    const closeSearch = useCallback((blurInput = false) => {
        setOpen(false);
        setMobileExpanded(false);
        if (blurInput) {
            inputRef.current?.blur();
        }
    }, []);

    useEffect(() => {
        function handlePointerDown(event) {
            if (rootRef.current && !rootRef.current.contains(event.target)) {
                setOpen(false);
                setMobileExpanded(false);
            }
        }
        document.addEventListener("pointerdown", handlePointerDown);
        return () => document.removeEventListener("pointerdown", handlePointerDown);
    }, []);

    useEffect(() => {
        if (!releasedLinks) return undefined;
        function handleGlobalShortcut(event) {
            const key = event.key?.toLowerCase();
            if ((event.metaKey || event.ctrlKey) && key === "k") {
                event.preventDefault();
                openSearch();
                window.requestAnimationFrame(() => inputRef.current?.focus());
                return;
            }
            if (key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !isEditableTarget(event.target)) {
                event.preventDefault();
                openSearch();
                window.requestAnimationFrame(() => inputRef.current?.focus());
            }
        }
        document.addEventListener("keydown", handleGlobalShortcut);
        return () => document.removeEventListener("keydown", handleGlobalShortcut);
    }, [releasedLinks, openSearch]);

    const normalized = query.trim().toLocaleLowerCase();

    const matchedSections = useMemo(() => {
        const metaMap = new Map(sectionMeta.map((item) => [item.name, item]));
        const items = Object.entries(sectionLinks)
            .filter(([name]) => {
                if (!normalized) return true;
                const meta = metaMap.get(name);
                const groupLabel = meta?.group ? t(meta.group) : "";
                return [name, t(name), meta?.group ?? "", groupLabel]
                    .some((label) => label.toLocaleLowerCase().includes(normalized));
            })
            .slice(0, normalized ? MAX_SECTION_RESULTS : 6)
            .map(([name, href]) => {
                const meta = metaMap.get(name);
                return {
                    id: `section:${name}`,
                    kind: "section",
                    name,
                    label: t(name),
                    group: meta?.group ? t(meta.group) : "",
                    Icon: meta?.Icon ?? Search,
                    current: name === section,
                    href,
                };
            });
        return items;
    }, [sectionLinks, sectionMeta, normalized, section, t]);

    const matchedTasks = useMemo(() => {
        if (!normalized || !tasks.length) return [];
        const backlogBase = sectionLinks.Backlog
            || `/w/${encodeURIComponent(workspace?.slug ?? "")}/projects?section=backlog`;
        const sep = backlogBase.includes("?") ? "&" : "?";
        return tasks
            .filter((item) => {
                const keyText = (item.itemKey || "").toLocaleLowerCase();
                const titleText = (item.title || "").toLocaleLowerCase();
                const typeText = (item.type || "").toLocaleLowerCase();
                return keyText.includes(normalized) || titleText.includes(normalized) || typeText.includes(normalized);
            })
            .slice(0, MAX_TASK_RESULTS)
            .map((item) => ({
                id: `task:${item.id}`,
                kind: "task",
                itemKey: item.itemKey || "",
                label: item.title || item.itemKey || "",
                status: item.isBlocked ? t("Blocked") : t(STATUS_LABELS[item.status] ?? item.status ?? ""),
                statusKey: item.isBlocked ? "BLOCKED" : (item.status || ""),
                href: `${backlogBase}${sep}task=${encodeURIComponent(item.id)}`,
            }));
    }, [normalized, tasks, sectionLinks.Backlog, workspace?.slug, t]);

    const matchedWorkspaces = useMemo(() => {
        if (!normalized) return [];
        return workspaces
            .filter((item) => item?.slug && item.slug !== workspace?.slug
                && item.name?.toLocaleLowerCase().includes(normalized))
            .slice(0, MAX_WORKSPACE_RESULTS)
            .map((item) => ({
                id: `workspace:${item.slug}`,
                kind: "workspace",
                label: item.name,
                href: `/w/${encodeURIComponent(item.slug)}/projects`,
            }));
    }, [normalized, workspaces, workspace?.slug]);

    const flatResults = useMemo(
        () => [...matchedTasks, ...matchedSections, ...matchedWorkspaces],
        [matchedTasks, matchedSections, matchedWorkspaces],
    );

    const safeActiveIndex = flatResults.length > 0 ? Math.min(activeIndex, flatResults.length - 1) : -1;

    function navigateTo(item) {
        if (!item?.href) return;
        setQuery("");
        closeSearch(true);
        router.push(item.href);
    }

    function handleKeyDown(event) {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            if (!open) openSearch();
            if (flatResults.length > 0) {
                setActiveIndex((prev) => (prev + 1) % flatResults.length);
            }
            return;
        }
        if (event.key === "ArrowUp") {
            event.preventDefault();
            if (flatResults.length > 0) {
                setActiveIndex((prev) => (prev - 1 + flatResults.length) % flatResults.length);
            }
            return;
        }
        if (event.key === "Enter") {
            if (open && safeActiveIndex >= 0 && flatResults[safeActiveIndex]) {
                event.preventDefault();
                navigateTo(flatResults[safeActiveIndex]);
            }
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            if (query) {
                setQuery("");
                setActiveIndex(0);
            } else {
                closeSearch(true);
            }
        }
    }

    if (!releasedLinks) {
        return (
            <div className={styles.wrap} data-disabled="true">
                <div className={styles.field}>
                    <Search size={15} className={styles.leadingIcon} aria-hidden="true" />
                    <input
                        type="search"
                        disabled
                        placeholder={t("Search (not available yet)")}
                        aria-label={t("Search (not available yet)")}
                    />
                </div>
            </div>
        );
    }

    let optionOffset = 0;

    return (
        <div
            ref={rootRef}
            className={styles.wrap}
            data-open={open}
            data-mobile-expanded={mobileExpanded}
        >
            <button
                type="button"
                className={styles.mobileTrigger}
                aria-label={t("Search project")}
                aria-expanded={mobileExpanded}
                onClick={() => {
                    openSearch();
                    window.requestAnimationFrame(() => inputRef.current?.focus());
                }}
            >
                <Search size={18} aria-hidden="true" />
            </button>

            <div className={styles.field}>
                <Search size={15} className={styles.leadingIcon} aria-hidden="true" />
                <input
                    ref={inputRef}
                    type="search"
                    role="combobox"
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={open && safeActiveIndex >= 0 ? `${listId}-${safeActiveIndex}` : undefined}
                    aria-label={t("Search tasks, sections, or workspaces")}
                    placeholder={t("Search tasks, pages…")}
                    value={query}
                    autoComplete="off"
                    spellCheck={false}
                    onFocus={openSearch}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setActiveIndex(0);
                        if (!open) openSearch();
                    }}
                    onKeyDown={handleKeyDown}
                />
                {tasksLoading && (
                    <LoaderCircle size={14} className={styles.spinner} aria-hidden="true" />
                )}
                {query ? (
                    <button
                        type="button"
                        className={styles.clearBtn}
                        aria-label={t("Clear search")}
                        onClick={() => {
                            setQuery("");
                            setActiveIndex(0);
                            inputRef.current?.focus();
                        }}
                    >
                        <X size={13} aria-hidden="true" />
                    </button>
                ) : (
                    !open && (
                        <kbd className={styles.shortcut} aria-hidden="true">
                            {isMac ? "⌘K" : "Ctrl K"}
                        </kbd>
                    )
                )}
                <button
                    type="button"
                    className={styles.mobileClose}
                    aria-label={t("Close search")}
                    onClick={() => closeSearch(true)}
                >
                    <X size={16} aria-hidden="true" />
                </button>
            </div>

            {open && (
                <div className={styles.dropdown} id={listId} role="listbox" aria-label={t("Search results")}>
                    {matchedTasks.length > 0 && (
                        <div className={styles.group}>
                            <p className={styles.groupTitle}>{t("Work items")}</p>
                            {matchedTasks.map((item) => {
                                const idx = optionOffset++;
                                const active = idx === safeActiveIndex;
                                return (
                                    <button
                                        key={item.id}
                                        id={`${listId}-${idx}`}
                                        type="button"
                                        role="option"
                                        aria-selected={active}
                                        className={styles.option}
                                        data-active={active}
                                        onMouseEnter={() => setActiveIndex(idx)}
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => navigateTo(item)}
                                    >
                                        <span className={styles.optionIcon} data-kind="task" aria-hidden="true">
                                            <CheckSquare size={14} />
                                        </span>
                                        <span className={styles.optionBody}>
                                            <span className={styles.optionMain}>
                                                {item.itemKey && <code className={styles.taskKey}>{item.itemKey}</code>}
                                                <span className={styles.optionLabel}>{item.label}</span>
                                            </span>
                                        </span>
                                        {item.status && (
                                            <span className={styles.statusChip} data-status={item.statusKey}>
                                                {item.status}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {matchedSections.length > 0 && (
                        <div className={styles.group}>
                            <p className={styles.groupTitle}>{t("Project sections")}</p>
                            {matchedSections.map((item) => {
                                const idx = optionOffset++;
                                const active = idx === safeActiveIndex;
                                const Icon = item.Icon;
                                return (
                                    <button
                                        key={item.id}
                                        id={`${listId}-${idx}`}
                                        type="button"
                                        role="option"
                                        aria-selected={active}
                                        className={styles.option}
                                        data-active={active}
                                        onMouseEnter={() => setActiveIndex(idx)}
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => navigateTo(item)}
                                    >
                                        <span className={styles.optionIcon} aria-hidden="true">
                                            <Icon size={14} />
                                        </span>
                                        <span className={styles.optionBody}>
                                            <span className={styles.optionLabel}>{item.label}</span>
                                            {item.group && <span className={styles.optionMeta}>{item.group}</span>}
                                        </span>
                                        {item.current ? (
                                            <span className={styles.currentChip}>
                                                <Check size={12} aria-hidden="true" />
                                                {t("Current")}
                                            </span>
                                        ) : (
                                            active && <CornerDownLeft size={13} className={styles.enterHint} aria-hidden="true" />
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {matchedWorkspaces.length > 0 && (
                        <div className={styles.group}>
                            <p className={styles.groupTitle}>{t("Workspaces")}</p>
                            {matchedWorkspaces.map((item) => {
                                const idx = optionOffset++;
                                const active = idx === safeActiveIndex;
                                return (
                                    <button
                                        key={item.id}
                                        id={`${listId}-${idx}`}
                                        type="button"
                                        role="option"
                                        aria-selected={active}
                                        className={styles.option}
                                        data-active={active}
                                        onMouseEnter={() => setActiveIndex(idx)}
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => navigateTo(item)}
                                    >
                                        <span className={styles.optionIcon} aria-hidden="true">
                                            <BriefcaseBusiness size={14} />
                                        </span>
                                        <span className={styles.optionBody}>
                                            <span className={styles.optionLabel}>{item.label}</span>
                                        </span>
                                        {active && <CornerDownLeft size={13} className={styles.enterHint} aria-hidden="true" />}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {flatResults.length === 0 && (
                        <p className={styles.empty}>
                            {t("No matches found for \"{query}\".", { query: query.trim() })}
                        </p>
                    )}

                    <div className={styles.footer} aria-hidden="true">
                        <span><kbd>↑↓</kbd> {t("Navigate")}</span>
                        <span><kbd>↵</kbd> {t("Open")}</span>
                        <span><kbd>Esc</kbd> {t("Close")}</span>
                    </div>
                </div>
            )}
        </div>
    );
}
