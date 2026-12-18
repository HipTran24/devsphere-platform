"use client";

import {
    ArrowLeft, Bell, BookOpen, Calendar, CheckCircle2, Circle, Clock, GitBranch, Layers, ListChecks,
    LoaderCircle, Lock, Maximize2, Minus, Plus, Search, TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import { useLocale } from "../../appearance/LocaleProvider";
import { isProjectManager, readProject, sampleProject, workspaceList } from "../../workspace-home/demo-workspaces";
import { backlogStorageKey, legacySprintStorageKey, readBacklogState, writeBacklogState } from "../backlog/sample-backlog";
import { usesTaskReview } from "../backlog/task-review";
import { workItemAssignees } from "../backlog/work-item-assignees";
import GanttFilters from "../gantt/GanttFilters";
import { usesGanttBackend } from "../gantt/gantt-backend";
import { ganttWorkItems, markGanttAlertInputChanges, refreshGanttWorkItems } from "../gantt/gantt-work-items";
import { alertLogKey, alertRows, alertSeverities, alertStatuses, downstreamPath, readAlertLog, reconcileAlertLog } from "./alert-lifecycle";
import ControlTowerAlerts from "./ControlTowerAlerts";
import { presentControlTowerAlerts, refreshControlTowerAlerts, transitionControlTowerAlert } from "./control-tower-alerts-backend";
import { connectedWorkItems, dependencyGraph, nodeHeight, nodeWidth } from "./dependency-graph";
import { graphFilterOptions, matchingGraphItems } from "./graph-filters";
import { editInspectorItem } from "./inspector-work-item";
import {
    createLiveControlTowerApi,
    normalizeLiveControlTowerProject,
    normalizeLiveMembers,
    resolveLiveCurrentUser,
    toBackendAlertStatus,
} from "./live-control-tower";
import TaskInspector from "./TaskInspector";
import { alertDay, workItemAlerts } from "./work-item-alerts";
import styles from "./ProjectControlTower.module.css";

const alertOptions = [{ value: "overdue", label: "Overdue" }, { value: "blocked", label: "Blocked" }];
const severityOptions = Object.values(alertSeverities).map((value) => ({ value, label: value }));
const initialAlertSync = { attempt: -1, lastSuccess: null, problem: null };
const EMPTY_LIVE_BACKLOG = { items: [], sprints: [], deletedItems: [] };

function alertProblem(status, error) {
    if (status === 401) return { status, message: "Your session expired. Sign in again to view or update alerts." };
    if (status === 403) return { status, message: "You do not have permission to view or update project alerts." };
    return { status, message: error };
}

function GraphTaskSearch({ items, keyFor, onSelect }) {
    const { t } = useLocale();
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const input = useRef(null);
    const search = query.trim().toLowerCase();
    const matches = search ? items.filter((item) => `${keyFor(item)} ${item.title}`.toLowerCase().includes(search)) : [];
    const exactKey = matches.findIndex((item) => keyFor(item).toLowerCase() === search);
    if (exactKey > 0) matches.unshift(...matches.splice(exactKey, 1));

    function choose(id) {
        setQuery("");
        setOpen(false);
        onSelect(id);
    }

    return (
        <form
            role="search"
            aria-label={t("Find a task on the graph")}
            className={styles.graphSearch}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
            }}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    setOpen(false);
                    input.current?.focus();
                }
            }}
            onSubmit={(event) => {
                event.preventDefault();
                if (open && matches.length) choose(matches[0].id);
            }}
        >
            <label>
                <Search size={14} aria-hidden="true" />
                <input
                    ref={input}
                    type="search"
                    aria-label={t("Find task by key or title")}
                    placeholder={t("Find task…")}
                    value={query}
                    onFocus={() => setOpen(true)}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setOpen(true);
                    }}
                />
            </label>
            {open && search && (
                <div className={styles.searchResults}>
                    <p role="status">
                        {matches.length
                            ? `${matches.length} ${t(matches.length === 1 ? "task found" : "tasks found")}`
                            : t("No tasks found.")}
                    </p>
                    {matches.length > 0 && (
                        <ul aria-label={t("Matching tasks")}>
                            {matches.slice(0, 8).map((item) => (
                                <li key={item.id}>
                                    <button type="button" onClick={() => choose(item.id)}>
                                        <span>{keyFor(item)}</span><strong>{item.title}</strong>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {matches.length > 8 && <p>{t("Refine the search to see more results.")}</p>}
                </div>
            )}
        </form>
    );
}

function GraphCanvas({ graph, alerts, selectedId, onSelect, keyFor, viewport, sprint, impact, navigation, alertsOpen }) {
    const { t } = useLocale();
    const [zoom, setZoom] = useState(null);
    const [narrowWidth, setNarrowWidth] = useState(null);
    const [hoveredId, setHoveredId] = useState(null);
    const graphId = useId();
    const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.item.id, node])), [graph.nodes]);
    const fittedZoom = narrowWidth === null ? 1 : Math.max(0.45, Math.min(1, narrowWidth / graph.width));
    const scale = zoom ?? fittedZoom;
    const minimumZoom = Math.min(0.65, fittedZoom);
    const maximumZoom = 1.35;
    const cardFocusId = selectedId ?? hoveredId;
    const focused = useMemo(() => impact?.ids ?? connectedWorkItems(graph.edges, cardFocusId), [graph.edges, cardFocusId, impact]);

    function changeZoom(step) {
        const next = Number((scale + step).toFixed(2));
        setZoom(Math.max(minimumZoom, Math.min(maximumZoom, next)));
    }

    useEffect(() => {
        const element = viewport.current;
        const mobile = window.matchMedia("(max-width: 760px)");
        const observer = new ResizeObserver(([{ contentRect }]) => {
            setNarrowWidth(mobile.matches ? contentRect.width : null);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [viewport]);

    useLayoutEffect(() => {
        if (!navigation) return;
        const element = viewport.current;
        if (!element) return;
        if (navigation.position) {
            element.scrollTo({ ...navigation.position, behavior: "instant" });
            return;
        }
        const node = byId.get(navigation.id);
        if (!node) return;
        const panel = alertsOpen && element.closest(`.${styles.frame}`)?.querySelector("aside");
        const availableWidth = panel && element.clientWidth > 760
            ? Math.max(220, panel.getBoundingClientRect().left - element.getBoundingClientRect().left)
            : element.clientWidth;
        element.scrollTo({
            left: (node.x + nodeWidth / 2) * scale - availableWidth / 2,
            top: (node.y + nodeHeight / 2) * scale - element.clientHeight / 2,
            behavior: "instant",
        });
    }, [navigation, byId, alertsOpen, scale, viewport]);

    return (
        <section className={styles.canvas} aria-label="Dependency Graph">
            <div className={styles.viewport} ref={viewport} tabIndex={0} aria-label="Scrollable dependency graph">
                {graph.nodes.length ? (
                    <div className={styles.stage} style={{ width: graph.width * scale, height: graph.height * scale }}>
                        <div className={styles.scene} style={{ width: graph.width, height: graph.height, transform: `scale(${scale})` }}>
                            <svg key={sprint} className={styles.edges} width={graph.width} height={graph.height} aria-hidden="true">
                                {graph.edges.map(({ from, to }, index) => {
                                    const source = byId.get(from);
                                    const target = byId.get(to);
                                    const x = source.x + nodeWidth;
                                    const y = source.y + nodeHeight / 2;
                                    const endX = target.x - 4;
                                    const endY = target.y + nodeHeight / 2;
                                    const bend = (endX - x) * 0.55;
                                    const routingY = endX > x ? 14 : target.y - 10;
                                    let segment = `H${x + 10} V${routingY} H${endX - 10} V${endY} H${endX}`;
                                    if (endX > x && endX - x < nodeWidth) {
                                        segment = y === endY ? `H${endX}`
                                            : `C${x + bend} ${y} ${endX - bend} ${endY} ${endX} ${endY}`;
                                    }
                                    const path = `M${x} ${y} ${segment}`;
                                    const arrow = `M${endX - 6} ${endY - 4} L${endX + 1} ${endY} L${endX - 6} ${endY + 4}`;
                                    const maskId = `${graphId}-edge-${index}`;
                                    const stagger = Math.min(index, 8);
                                    const active = impact ? impact.ids.has(from) : focused.has(from) && focused.has(to);
                                    return (
                                        <g
                                            key={JSON.stringify([from, to])}
                                            className={styles.edgeGroup}
                                            data-dimmed={Boolean(cardFocusId || impact) && !active}
                                            style={{
                                                "--draw-delay": `${100 + stagger * 60}ms`,
                                                "--photon-delay": `${stagger * 110}ms`,
                                                "--arrow-delay": `${350 + stagger * 50}ms`,
                                            }}
                                        >
                                            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={graph.width} height={graph.height}>
                                                <path className={styles.edgeReveal} d={path} pathLength="1" />
                                            </mask>
                                            <path
                                                className={styles.edge}
                                                data-highlight={from === selectedId || to === selectedId}
                                                data-active={active}
                                                data-hovered={from === hoveredId || to === hoveredId}
                                                d={path}
                                                mask={`url(#${maskId})`}
                                            />
                                            <path className={styles.photon} d={path} />
                                            <path className={styles.edgeArrow} d={arrow} />
                                        </g>
                                    );
                                })}
                            </svg>
                            {graph.nodes.map(({ item, outside, incoming, outgoing, x, y }) => {
                                const status = item.status || "To do";
                                const alert = alerts.get(item.id);
                                const inChain = focused.has(item.id);
                                return (
                                    <button
                                        type="button"
                                        key={JSON.stringify([item.id, sprint])}
                                        className={styles.node}
                                        data-work-item={item.id}
                                        data-outside={outside}
                                        data-related={inChain}
                                        data-blocked={Boolean(alert?.blocked)}
                                        data-overdue={Boolean(alert?.overdue)}
                                        data-dimmed={Boolean(cardFocusId || impact) && !inChain}
                                        aria-pressed={item.id === selectedId}
                                        onPointerEnter={() => setHoveredId(item.id)}
                                        onPointerLeave={() => setHoveredId(null)}
                                        style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }}
                                        onClick={() => onSelect(item.id)}
                                    >
                                        <span className={styles.nodeCorners} aria-hidden="true" />
                                        {incoming && <span className={styles.nodePort} data-side="in" aria-hidden="true" />}
                                        {outgoing && <span className={styles.nodePort} data-side="out" aria-hidden="true" />}
                                        <span className={styles.nodeBody}>
                                            <span className={styles.nodeMeta}>
                                                <span>{keyFor(item)}</span>
                                                {item.critical && <span className={styles.nodeCritical}>{t("Critical")}</span>}
                                                {alert?.overdue > 0 && (
                                                    <span className={styles.nodeOverdue} data-alert="overdue">
                                                        <Clock size={10} aria-hidden="true" /> Overdue {alert.overdue}d
                                                    </span>
                                                )}
                                            </span>
                                            <strong title={item.title}>{item.title}</strong>
                                        </span>
                                        <span className={styles.nodeFooter}>
                                            <span className={styles.nodeStatus}>
                                                {status === "In progress" && <LoaderCircle size={11} aria-hidden="true" />}
                                                {status === "To do" && <Circle size={10} aria-hidden="true" />}
                                                {status === "Done" && <CheckCircle2 size={11} aria-hidden="true" />}
                                                <span title={status}>{status}</span>
                                            </span>
                                            {outside && (
                                                <span className={styles.nodeContext} title={item.sprint || "Outside sprint"}>
                                                    {item.sprint || "Outside sprint"}
                                                </span>
                                            )}
                                            {alert?.blocked ? (
                                                <span className={styles.nodeBlocked} data-alert="blocked">
                                                    <Lock size={11} aria-hidden="true" /> Blocked
                                                </span>
                                            ) : !outside && status === "In progress" && (
                                                <span className={styles.nodeContext}>Active</span>
                                            )}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ) : (
                    <p className={styles.empty}>{t("No work items in this view.")}</p>
                )}
            </div>
            {graph.nodes.length > 0 && (
                <>
                    <div className={styles.controls} role="group" aria-label="Graph zoom">
                        <button
                            type="button"
                            className={styles.iconButton}
                            aria-label="Zoom out"
                            disabled={scale <= minimumZoom}
                            onClick={() => changeZoom(-0.12)}
                        >
                            <Minus size={14} />
                        </button>
                        <span className={styles.zoomLevel}>{Math.round(scale * 100)}%</span>
                        <button
                            type="button"
                            className={styles.iconButton}
                            aria-label="Zoom in"
                            disabled={scale >= maximumZoom}
                            onClick={() => changeZoom(0.12)}
                        >
                            <Plus size={14} />
                        </button>
                        <button
                            type="button"
                            className={styles.iconButton}
                            aria-label="Fit view"
                            onClick={() => {
                                setZoom(null);
                                viewport.current.scrollTo(0, 0);
                            }}
                        >
                            <Maximize2 size={13} />
                        </button>
                    </div>
                    <svg className={styles.minimap} aria-hidden="true" viewBox={`0 0 ${graph.width} ${graph.height}`}>
                        {graph.nodes.map(({ item, x, y, outside }) => (
                            <rect
                                key={item.id}
                                x={x}
                                y={y}
                                width={nodeWidth}
                                height={nodeHeight}
                                rx="12"
                                data-selected={item.id === selectedId}
                                data-outside={outside}
                            />
                        ))}
                    </svg>
                </>
            )}
        </section>
    );
}

export default function ProjectControlTower({
    workspaceId,
    projectId,
    userId,
    roles = [],
    planningHref,
    currentUser: propCurrentUser,
    project: propProject,
    members: propMembers,
    storageEmail,
    slug,
    shared,
    isSampleProject,
    localBackend,
}) {
    const { t } = useLocale();
    const live = Boolean(workspaceId && projectId);
    const isLivePm = live && roles.includes("PM");
    const isLiveDev = live && roles.includes("DEVELOPER");
    const canExplainAlerts = live && (isLivePm || isLiveDev);
    const canManageAlerts = live ? isLivePm : true;

    const project = useMemo(
        () => (live ? normalizeLiveControlTowerProject(propProject, projectId, slug) : propProject),
        [live, propProject, projectId, slug],
    );
    const members = useMemo(
        () => (live ? normalizeLiveMembers(propMembers) : propMembers),
        [live, propMembers],
    );
    const currentUser = useMemo(
        () => (live ? resolveLiveCurrentUser(propCurrentUser, userId, members) : propCurrentUser),
        [live, propCurrentUser, userId, members],
    );
    const liveApi = useMemo(
        () => (live ? createLiveControlTowerApi(workspaceId, projectId) : null),
        [live, workspaceId, projectId],
    );
    const loadLiveState = useCallback(
        (signal) => {
            if (!liveApi) return Promise.resolve(null);
            return liveApi.loadState({ members, projectKey: project.projectKey, signal });
        },
        [liveApi, members, project.projectKey],
    );
    const liveResource = useRefreshableResource(loadLiveState);

    const [demoBacklog, setBacklog] = useState(() => (live
        ? EMPTY_LIVE_BACKLOG
        : readBacklogState(storageEmail, slug, isSampleProject, shared)));
    const backlog = live ? (liveResource.data?.backlog ?? EMPTY_LIVE_BACKLOG) : demoBacklog;

    const [sprint, setSprint] = useState("");
    const [alertFilter, setAlertFilter] = useState("");
    const [workFilters, setWorkFilters] = useState({});
    const [selectedId, setSelectedId] = useState(null);
    const [now, setNow] = useState(() => new Date());
    const logKey = alertLogKey(slug, storageEmail);
    const [savedLog, setSavedLog] = useState(() => (live ? {} : readAlertLog(logKey)));
    const [alertsOpen, setAlertsOpen] = useState(live);
    const connected = !live && Boolean(localBackend || usesGanttBackend(slug));
    const [serverRecords, setServerRecords] = useState(null);
    const [alertSync, setAlertSync] = useState(initialAlertSync);
    const [alertRefresh, setAlertRefresh] = useState(0);
    const [evaluating, setEvaluating] = useState(false);
    const [quickPendingId, setQuickPendingId] = useState(null);
    const alertsLoading = live ? liveResource.loading : (connected && alertSync.attempt !== alertRefresh);
    const seededAlertInputs = useRef(false);
    const [alertId, setAlertId] = useState(null);
    const [showImpact, setShowImpact] = useState(false);
    const [navigation, setNavigation] = useState(null);
    const [previewTask, setPreviewTask] = useState(null);
    const savedViewport = useRef(null);
    const viewport = useRef(null);
    const alertsButton = useRef(null);
    const activeSprint = backlog.sprints.some(({ name }) => name === sprint) ? sprint : "";
    const today = alertDay(now, project.timezone);
    const prefix = isSampleProject ? "SCRUM" : project.projectKey;
    const keyFor = useCallback(({ sequence, serverKey, itemKey }) => serverKey ?? itemKey ?? `${prefix}-${sequence}`, [prefix]);

    const demoAlerts = useMemo(
        () => (live || connected ? new Map() : workItemAlerts(backlog, today, keyFor)),
        [live, connected, backlog, today, keyFor],
    );
    const activeRows = useMemo(() => alertRows(backlog.items, demoAlerts), [backlog.items, demoAlerts]);
    const activeIds = useMemo(() => new Set(activeRows.map(({ id }) => id)), [activeRows]);
    const demoLog = live || connected ? savedLog : reconcileAlertLog(savedLog, activeIds);
    const demoRows = activeRows.map((row) => ({ ...row, active: true }));
    const itemsById = new Map(backlog.items.map((item) => [item.id, item]));
    for (const [id, record] of Object.entries(live || connected ? {} : demoLog)) {
        if (activeIds.has(id)) continue;
        const item = itemsById.get(record.itemId);
        if (item) {
            demoRows.push({
                id,
                item,
                active: false,
                type: record.type,
                label: record.label,
                severity: record.severity,
                evidence: record.evidence,
                overdueDays: record.overdueDays,
            });
        }
    }
    const server = useMemo(
        () => presentControlTowerAlerts(serverRecords ?? [], backlog.items, members),
        [serverRecords, backlog.items, members],
    );
    const { rows, log, graphAlerts: alerts } = live
        ? {
            rows: liveResource.data?.rows ?? [],
            log: liveResource.data?.log ?? {},
            graphAlerts: liveResource.data?.graphAlerts ?? new Map(),
        }
        : (connected ? server : { rows: demoRows, log: demoLog, graphAlerts: demoAlerts });

    const currentAlert = rows.find(({ id }) => id === alertId);
    const impactItem = showImpact && currentAlert && !currentAlert.item._virtual ? currentAlert.item.id : null;
    const assignees = useMemo(() => workItemAssignees(project, members), [project, members]);
    const searchableTasks = useMemo(() => backlog.items.filter(usesTaskReview), [backlog.items]);
    const filterOptions = useMemo(() => graphFilterOptions(backlog.items, assignees, keyFor), [backlog.items, assignees, keyFor]);
    const filteredGraph = useMemo(() => {
        const matches = matchingGraphItems(backlog.items, alerts, alertFilter, workFilters, assignees);
        return dependencyGraph(backlog.items, activeSprint, matches);
    }, [backlog.items, activeSprint, alertFilter, alerts, workFilters, assignees]);
    const expanded = Boolean(impactItem || previewTask);
    const graph = useMemo(
        () => (expanded ? dependencyGraph(backlog.items, "", null) : filteredGraph),
        [expanded, backlog.items, filteredGraph],
    );
    const impact = useMemo(() => {
        if (!showImpact || !currentAlert) return null;
        if (currentAlert.item._virtual) return { ids: new Set(), edges: [] };
        return downstreamPath(graph.dependents, currentAlert.item.id);
    }, [showImpact, currentAlert, graph.dependents]);
    const selected = graph.byId.get(selectedId);

    useEffect(() => {
        const refresh = () => setNow(new Date());
        const interval = window.setInterval(refresh, 60_000);
        window.addEventListener("focus", refresh);
        return () => {
            window.clearInterval(interval);
            window.removeEventListener("focus", refresh);
        };
    }, []);

    useEffect(() => {
        if (live) return undefined;
        const keys = [backlogStorageKey(storageEmail, slug), legacySprintStorageKey(storageEmail, slug)];
        function refresh(event) {
            if (event.key === null || event.key === logKey) setSavedLog(readAlertLog(logKey));
            if (event.key === null || keys.includes(event.key)) {
                setBacklog(readBacklogState(storageEmail, slug, isSampleProject, shared));
            }
        }
        window.addEventListener("storage", refresh);
        return () => window.removeEventListener("storage", refresh);
    }, [live, storageEmail, slug, isSampleProject, shared, logKey]);

    useEffect(() => {
        if (live || connected || savedLog === demoLog) return;
        function persist() {
            const stored = readAlertLog(logKey);
            const next = reconcileAlertLog(stored, activeIds);
            if (next !== stored) {
                try {
                    localStorage.setItem(logKey, JSON.stringify(next));
                } catch {
                    return;
                }
            }
            setSavedLog(next);
        }
        if (navigator.locks) void navigator.locks.request(logKey, persist).catch(() => {});
        else queueMicrotask(persist);
    }, [live, activeIds, connected, logKey, savedLog, demoLog]);

    useEffect(() => {
        if (!connected) return undefined;
        const controller = new AbortController();
        async function load() {
            if (!seededAlertInputs.current) {
                const seeded = await refreshGanttWorkItems(
                    slug,
                    () => ganttWorkItems(readBacklogState(storageEmail, slug, isSampleProject, shared), project, members, isSampleProject),
                    controller.signal,
                    { seedAlertsOnly: true },
                );
                if (!seeded.error && !controller.signal.aborted) seededAlertInputs.current = true;
            }
            if (controller.signal.aborted) return;
            const result = await refreshControlTowerAlerts(slug, controller.signal);
            if (controller.signal.aborted) return;
            if (Array.isArray(result.alerts)) {
                setServerRecords((previous) => {
                    const current = new Map((previous ?? []).map((record) => [record.id, record]));
                    return result.alerts.map((incoming) => {
                        const record = current.get(incoming.id);
                        return record?.revision > incoming.revision ? record : incoming;
                    });
                });
                setAlertSync({ attempt: alertRefresh, lastSuccess: new Date(), problem: null });
                return;
            }
            if (result.status === 401 || result.status === 403) setServerRecords(null);
            setAlertSync((previous) => ({
                ...previous,
                attempt: alertRefresh,
                problem: alertProblem(result.status, result.error || "Alerts could not be loaded. Try again."),
            }));
        }
        void load().catch(() => {
            if (controller.signal.aborted) return;
            const message = navigator.onLine
                ? "Alerts could not be loaded. Check your connection and try again."
                : "You are offline. Reconnect to refresh alerts.";
            setAlertSync((previous) => ({ ...previous, attempt: alertRefresh, problem: alertProblem(0, message) }));
        });
        return () => controller.abort();
    }, [alertRefresh, connected, isSampleProject, members, project, shared, slug, storageEmail]);

    function reloadAlerts() {
        if (live) {
            liveResource.reload();
            return;
        }
        setAlertRefresh((previous) => previous + 1);
    }

    async function handleEvaluateAlerts() {
        if (!live || !liveApi || evaluating) return;
        setEvaluating(true);
        try {
            await liveApi.evaluateAlerts();
            liveResource.reload();
        } finally {
            setEvaluating(false);
        }
    }

    async function handleQuickLiveStatus(row, targetBackendStatus) {
        if (!live || !liveApi || !isLivePm) return;
        setQuickPendingId(row.id);
        try {
            await liveApi.updateAlertStatus(row, targetBackendStatus, {
                actorName: currentUser.displayName || currentUser.email,
            });
            liveResource.reload();
        } finally {
            setQuickPendingId(null);
        }
    }

    function restoreGraph() {
        const position = savedViewport.current;
        savedViewport.current = null;
        setPreviewTask(null);
        setShowImpact(false);
        setNavigation(position ? { position } : null);
    }

    function rememberGraph() {
        if (savedViewport.current || !viewport.current) return;
        const { scrollLeft: left, scrollTop: top } = viewport.current;
        savedViewport.current = { left, top };
    }

    function closeAlerts() {
        setAlertsOpen(false);
        setAlertId(null);
        setSelectedId(null);
        restoreGraph();
        alertsButton.current?.focus();
    }

    function openAlert(row) {
        setAlertId(row.id);
        setShowImpact(false);
        if (!row.item._virtual) {
            selectRelated(row.item.id);
        }
    }

    async function transitionAlert(row, expectedStatus, owner, note) {
        if (live) {
            if (!isLivePm || !liveApi) return "Only the project manager can update alerts.";
            const nextUiStatus = alertStatuses[alertStatuses.indexOf(expectedStatus) + 1];
            if (!nextUiStatus) return "This alert is already resolved.";
            const targetBackendStatus = toBackendAlertStatus(nextUiStatus);
            const ownerPerson = owner ? assignees.byId.get(owner) : null;
            try {
                await liveApi.updateAlertStatus(row, targetBackendStatus, {
                    assignedTo: owner || null,
                    note,
                    actorName: currentUser.displayName || currentUser.email,
                    ownerName: ownerPerson?.displayName || currentUser.displayName || currentUser.email,
                });
                liveResource.reload();
                return "";
            } catch (err) {
                liveResource.reload();
                return err?.message || "Alert changes could not be saved. Try again.";
            }
        }
        if (connected) {
            const subject = owner && assignees.byId.get(owner)?.email;
            if (owner && !subject) return "Choose an active assignee.";
            try {
                const result = await transitionControlTowerAlert(slug, row, expectedStatus, subject || null, note);
                const updated = result.alert ?? (result.id ? result : null);
                if (updated) {
                    setServerRecords((previous) => previous?.map((record) =>
                        record.id === row.id && record.revision <= updated.revision ? updated : record) ?? null);
                }
                if (!updated) reloadAlerts();
                if (result.status === 409) return "Another session updated this alert. Review the latest status before submitting again.";
                return result.error ? alertProblem(result.status, result.error).message : "";
            } catch {
                reloadAlerts();
                return "Alert changes could not be confirmed. Review its current status and try again.";
            }
        }
        function commit() {
            const workspace = workspaceList(currentUser.email).find((item) => item.slug === slug && item.status === "ACTIVE");
            const currentProject = workspace && (readProject(currentUser.email, slug) ?? sampleProject(slug));
            if (!isProjectManager(currentProject, workspace, currentUser)) return "Only the project manager can update alerts.";
            const latest = readBacklogState(storageEmail, slug, isSampleProject, shared);
            const currentAlerts = workItemAlerts(latest, alertDay(new Date(), currentProject.timezone), keyFor);
            const latestIds = new Set(alertRows(latest.items, currentAlerts).map(({ id }) => id));
            const previous = reconcileAlertLog(readAlertLog(logKey), latestIds);
            const record = previous[row.id];
            if ((record?.status ?? "New") !== expectedStatus || (!latestIds.has(row.id) && !record)) {
                setSavedLog(previous);
                setBacklog(latest);
                return "This alert changed. Review its current status and try again.";
            }
            const status = alertStatuses[alertStatuses.indexOf(expectedStatus) + 1];
            if (!status) return "This alert is already resolved.";
            if (status === "Resolved" && !note.trim()) return "Add a note explaining how the alert was resolved.";
            const newOwner = owner && workItemAssignees(currentProject, workspace.members ?? []).byId.get(owner);
            if (owner && !newOwner) return "Choose an active assignee.";
            const actor = currentUser.displayName || currentUser.email;
            const event = { status, actor, at: new Date().toISOString(), ownerName: newOwner?.displayName || actor, note: note.trim() };
            const next = {
                ...previous,
                [row.id]: {
                    ...record,
                    active: latestIds.has(row.id),
                    status,
                    owner,
                    itemId: row.item.id,
                    type: row.type,
                    label: row.label,
                    severity: row.severity,
                    evidence: row.evidence,
                    overdueDays: row.overdueDays,
                    events: [...(record?.events ?? []), event],
                },
            };
            localStorage.setItem(logKey, JSON.stringify(next));
            setSavedLog(next);
            return "";
        }
        try {
            return navigator.locks ? await navigator.locks.request(logKey, commit) : commit();
        } catch {
            return "Alert changes could not be saved. Try again.";
        }
    }

    function selectRelated(id) {
        if (!filteredGraph.nodes.some(({ item }) => item.id === id)) {
            rememberGraph();
            setPreviewTask(id);
        }
        setSelectedId(id);
        setNavigation({ id });
    }

    function resetViewportSelection() {
        restoreGraph();
        setNavigation(null);
        setSelectedId(null);
        viewport.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }

    function workFilter(key, label, icon) {
        return {
            label,
            icon,
            value: workFilters[key] ?? "",
            options: filterOptions[key],
            onChange(value) {
                setWorkFilters((previous) => ({ ...previous, [key]: value }));
                resetViewportSelection();
            },
        };
    }

    function closeDetails() {
        const node = [...(viewport.current?.querySelectorAll("[data-work-item]") ?? [])].find((element) => element.dataset.workItem === selectedId);
        if (previewTask) viewport.current?.focus({ preventScroll: true });
        else node?.focus({ preventScroll: true });
        setSelectedId(null);
        restoreGraph();
    }

    const range = {
        label: t("Due date range"),
        icon: Calendar,
        value: workFilters.dueFrom || workFilters.dueTo,
        onChange: () => {
            setWorkFilters((previous) => ({ ...previous, dueFrom: "", dueTo: "" }));
            resetViewportSelection();
        },
        control: (
            <div className={styles.dateRange}>
                <label>
                    {t("Due from")}
                    <input
                        type="date"
                        value={workFilters.dueFrom ?? ""}
                        max={workFilters.dueTo || undefined}
                        onChange={(event) => workFilter("dueFrom").onChange(event.target.value)}
                    />
                </label>
                <label>
                    {t("Due to")}
                    <input
                        type="date"
                        value={workFilters.dueTo ?? ""}
                        min={workFilters.dueFrom || undefined}
                        onChange={(event) => workFilter("dueTo").onChange(event.target.value)}
                    />
                </label>
                {workFilters.dueFrom && workFilters.dueTo && workFilters.dueFrom > workFilters.dueTo && (
                    <p role="status">{t("The end date must be on or after the start date.")}</p>
                )}
            </div>
        ),
    };

    async function saveDetails(id, original, changes) {
        if (live) {
            if (!liveApi || (!isLivePm && !isLiveDev)) {
                return { error: "Only project contributors can save changes." };
            }
            const targetItem = backlog.items.find((entry) => entry.id === id);
            if (!targetItem) return { error: "Work item is no longer available." };
            try {
                const res = await liveApi.saveInspectorChanges(targetItem, changes, backlog.sprints);
                liveResource.reload();
                if (changes.sprint !== undefined && changes.sprint !== activeSprint) setSprint("");
                return res;
            } catch (err) {
                return { error: err?.message || "Changes could not be saved. Try again." };
            }
        }
        const key = backlogStorageKey(storageEmail, slug);
        function commit() {
            const workspace = workspaceList(currentUser.email).find((entry) => entry.slug === slug && entry.status === "ACTIVE");
            const currentProject = workspace && (readProject(currentUser.email, slug) ?? sampleProject(slug));
            if (!isProjectManager(currentProject, workspace, currentUser)) return { error: "Only the project manager can save changes." };
            const currentMembers = workspace.members ?? [];
            const actor = currentMembers.find(({ email }) => email?.toLowerCase() === currentUser.email.toLowerCase());
            const latest = readBacklogState(storageEmail, slug, isSampleProject, shared);
            const result = editInspectorItem(latest, id, original, changes, currentProject, currentMembers, {
                actor: actor?.displayName || currentUser.displayName || currentUser.email,
                actorId: actor?.id ?? currentUser.email,
            });
            if (result.error) return result;
            const next = connected ? { ...result.state, items: markGanttAlertInputChanges(latest.items, result.state.items) } : result.state;
            if (!writeBacklogState(key, next, shared)) return { error: "Changes could not be saved. Try again." };
            setBacklog(next);
            if (changes.sprint !== undefined && changes.sprint !== activeSprint) setSprint("");
            return result;
        }

        try {
            const result = shared && navigator.locks ? await navigator.locks.request(key, commit) : commit();
            if (connected && !result.error) {
                void refreshGanttWorkItems(
                    slug,
                    () => ganttWorkItems(readBacklogState(storageEmail, slug, isSampleProject, shared), project, members, isSampleProject),
                ).then(reloadAlerts, reloadAlerts);
            }
            return result;
        } catch {
            return { error: "Changes could not be saved. Try again." };
        }
    }

    const liveAlertSync = live && liveResource.error
        ? { lastSuccess: null, problem: { status: liveResource.error.status ?? 0, message: liveResource.error.message } }
        : { lastSuccess: liveResource.data?.syncedAt ?? null, problem: null };

    return (
        <main className={styles.page} aria-labelledby="control-tower-title">
            <div className={styles.graphPanel}>
                <header className={styles.header}>
                    <div className={styles.heading}>
                        <GitBranch size={15} aria-hidden="true" />
                        <h1 id="control-tower-title">{t("Dependency Graph")}</h1>
                        <p className={styles.counts}>
                            {graph.nodes.length} {graph.nodes.length === 1 ? "item" : "items"}
                            {" · "}
                            {graph.edges.length} {graph.edges.length === 1 ? "link" : "links"}
                        </p>
                    </div>
                    <div className={styles.filters}>
                        <GraphTaskSearch
                            items={searchableTasks}
                            keyFor={keyFor}
                            onSelect={(id) => {
                                if (alertsOpen) {
                                    setAlertsOpen(false);
                                    setAlertId(null);
                                    setShowImpact(false);
                                }
                                selectRelated(id);
                            }}
                        />
                        <button
                            type="button"
                            ref={alertsButton}
                            className="devsphere-button"
                            aria-expanded={alertsOpen}
                            onClick={() => {
                                if (alertsOpen) closeAlerts();
                                else {
                                    setSelectedId(null);
                                    restoreGraph();
                                    setAlertsOpen(true);
                                    if ((live || connected) && !alertsLoading) reloadAlerts();
                                }
                            }}
                        >
                            <Bell size={14} aria-hidden="true" /> {t("Alerts")}
                            <span>
                                {connected && !serverRecords
                                    ? "–"
                                    : rows.filter(({ id, active }) => active && log[id]?.status !== "Resolved").length}
                            </span>
                        </button>
                        <GanttFilters
                            menuLabel="Dependency Graph filters"
                            sprint={{
                                label: "Sprint",
                                value: activeSprint,
                                options: backlog.sprints.map(({ name }) => ({ value: name, label: name })),
                                onChange: (value) => {
                                    setSprint(value);
                                    resetViewportSelection();
                                },
                            }}
                            alert={{
                                label: "Alert",
                                value: alertFilter,
                                options: alertOptions,
                                onChange: (value) => {
                                    setAlertFilter(value);
                                    resetViewportSelection();
                                },
                            }}
                            assignee={workFilter("assignee", "Assignee")}
                            extraFields={{
                                status: workFilter("status", "Status", ListChecks),
                                epic: workFilter("epic", "Epic", Layers),
                                story: workFilter("story", "Story", BookOpen),
                                due: workFilter("due", "Due date", Calendar),
                                range,
                                severity: {
                                    ...workFilter("severity", "Alert severity", TriangleAlert),
                                    options: live
                                        ? ["Low", "Medium", "High", "Critical"].map((val) => ({ value: val, label: val }))
                                        : severityOptions,
                                },
                            }}
                        />
                    </div>
                    {expanded && (
                        <div className={styles.graphContext}>
                            <span>{t(impact ? "Showing downstream impact" : "Showing a task outside the current filters")}</span>
                            <button
                                type="button"
                                className="devsphere-button"
                                onClick={() => {
                                    if (alertsOpen) alertsButton.current?.focus();
                                    else viewport.current?.focus({ preventScroll: true });
                                    setSelectedId(null);
                                    restoreGraph();
                                }}
                            >
                                <ArrowLeft size={13} aria-hidden="true" /> {t("Return to filtered graph")}
                            </button>
                        </div>
                    )}
                </header>
                <div className={styles.frame} data-alerts-open={alertsOpen}>
                    <GraphCanvas
                        graph={graph}
                        alerts={alerts}
                        selectedId={selected?.id}
                        onSelect={(id) => {
                            if (alertsOpen) {
                                setAlertsOpen(false);
                                setAlertId(null);
                                setShowImpact(false);
                                selectRelated(id);
                            } else if (id === selectedId) closeDetails();
                            else {
                                setSelectedId(id);
                                setNavigation(null);
                            }
                        }}
                        keyFor={keyFor}
                        viewport={viewport}
                        sprint={activeSprint}
                        impact={impact}
                        navigation={navigation}
                        alertsOpen={alertsOpen}
                    />
                    {alertsOpen && (
                        <ControlTowerAlerts
                            rows={rows}
                            row={currentAlert}
                            log={log}
                            keyFor={keyFor}
                            slug={slug}
                            connected={connected}
                            loading={alertsLoading}
                            hasSnapshot={live ? Boolean(liveResource.data) : serverRecords !== null}
                            sync={live ? liveAlertSync : alertSync}
                            onRefresh={reloadAlerts}
                            live={live}
                            liveApi={liveApi}
                            planningHref={planningHref}
                            aiScope={liveApi?.scope}
                            canExplainAlerts={canExplainAlerts}
                            canManageAlerts={canManageAlerts}
                            evaluating={evaluating}
                            onEvaluateAlerts={handleEvaluateAlerts}
                            quickPendingId={quickPendingId}
                            onQuickStatus={handleQuickLiveStatus}
                            graphSummary={liveResource.data?.controlTowerGraph}
                            byId={graph.byId}
                            path={impact}
                            items={backlog.items}
                            assignees={assignees}
                            sprints={backlog.sprints}
                            today={today}
                            onSelect={openAlert}
                            onClose={closeAlerts}
                            onBack={() => {
                                setAlertId(null);
                                setSelectedId(null);
                                restoreGraph();
                            }}
                            onImpact={() => {
                                if (showImpact && !previewTask) {
                                    restoreGraph();
                                } else {
                                    rememberGraph();
                                    setShowImpact(!showImpact);
                                    if (!currentAlert.item._virtual) {
                                        setSelectedId(currentAlert.item.id);
                                        setNavigation({ id: currentAlert.item.id });
                                    }
                                }
                            }}
                            onSelectTask={(id) => {
                                setSelectedId(id);
                                setNavigation({ id });
                            }}
                            onTransition={transitionAlert}
                        />
                    )}
                    {!alertsOpen && selected && (
                        <TaskInspector
                            item={selected}
                            graph={graph}
                            keyFor={keyFor}
                            slug={slug}
                            alerts={alerts.get(selected.id)}
                            sprints={backlog.sprints}
                            assignees={assignees}
                            members={members}
                            allowEdit={!live || isLivePm || isLiveDev}
                            live={live}
                            onSelect={selectRelated}
                            onSave={saveDetails}
                            onClose={closeDetails}
                        />
                    )}
                </div>
            </div>
        </main>
    );
}
