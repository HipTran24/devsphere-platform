"use client";

import {
    Bell, BookOpen, Calendar, CheckCircle2, Circle, Clock, GitBranch, Layers, ListChecks, LoaderCircle, Lock, Maximize2, Minus, Plus,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { isProjectManager, readProject, sampleProject, workspaceList } from "../../workspace-home/demo-workspaces";
import { backlogStorageKey, legacySprintStorageKey, readBacklogState, writeBacklogState } from "../backlog/sample-backlog";
import { workItemAssignees } from "../backlog/work-item-assignees";
import GanttFilters from "../gantt/GanttFilters";
import { usesGanttBackend } from "../gantt/gantt-backend";
import { alertLogKey, alertRows, alertStatuses, downstreamPath, readAlertLog, reconcileAlertLog } from "./alert-lifecycle";
import ControlTowerAlerts from "./ControlTowerAlerts";
import { connectedWorkItems, dependencyGraph, nodeHeight, nodeWidth } from "./dependency-graph";
import { graphFilterOptions, matchingGraphItems } from "./graph-filters";
import { editInspectorItem } from "./inspector-work-item";
import TaskInspector from "./TaskInspector";
import { alertDay, workItemAlerts } from "./work-item-alerts";
import styles from "./ProjectControlTower.module.css";

const alertOptions = [{ value: "overdue", label: "Overdue" }, { value: "blocked", label: "Blocked" }];

function GraphCanvas({ graph, alerts, selectedId, onSelect, keyFor, viewport, sprint, impact }) {
    const [zoom, setZoom] = useState(null);
    const [fittedZoom, setFittedZoom] = useState(1);
    const [hoveredId, setHoveredId] = useState(null);
    const graphId = useId();
    const byId = new Map(graph.nodes.map((node) => [node.item.id, node]));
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
        const observer = new ResizeObserver(([{ contentRect }]) => {
            const narrowView = window.matchMedia("(max-width: 760px)").matches;
            const fit = Math.min(1, contentRect.width / graph.width);
            setFittedZoom(narrowView ? Math.max(0.45, fit) : 1);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [graph.width, viewport]);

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
                                        <g key={JSON.stringify([from, to])} className={styles.edgeGroup}
                                            data-dimmed={Boolean(cardFocusId || impact) && !active}
                                            style={{
                                                "--draw-delay": `${100 + stagger * 60}ms`,
                                                "--photon-delay": `${stagger * 110}ms`,
                                                "--arrow-delay": `${350 + stagger * 50}ms`,
                                            }}>
                                            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={graph.width} height={graph.height}>
                                                <path className={styles.edgeReveal} d={path} pathLength="1" />
                                            </mask>
                                            <path className={styles.edge} data-highlight={from === selectedId || to === selectedId}
                                                data-active={active}
                                                data-hovered={from === hoveredId || to === hoveredId} d={path}
                                                mask={`url(#${maskId})`} />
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
                                return <button type="button" key={JSON.stringify([item.id, sprint])} className={styles.node} data-work-item={item.id}
                                    data-outside={outside} data-related={inChain} data-blocked={Boolean(alert?.blocked)}
                                    data-overdue={Boolean(alert?.overdue)}
                                    data-dimmed={Boolean(cardFocusId || impact) && !inChain}
                                    aria-pressed={item.id === selectedId}
                                    onPointerEnter={() => setHoveredId(item.id)} onPointerLeave={() => setHoveredId(null)}
                                    style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }} onClick={() => onSelect(item.id)}>
                                    <span className={styles.nodeCorners} aria-hidden="true" />
                                    {incoming && <span className={styles.nodePort} data-side="in" aria-hidden="true" />}
                                    {outgoing && <span className={styles.nodePort} data-side="out" aria-hidden="true" />}
                                    <span className={styles.nodeBody}>
                                        <span className={styles.nodeMeta}>
                                            <span>{keyFor(item)}</span>
                                            {alert?.overdue > 0 && <span className={styles.nodeOverdue} data-alert="overdue">
                                                <Clock size={10} aria-hidden="true" /> Overdue {alert.overdue}d
                                            </span>}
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
                                        {outside && <span className={styles.nodeContext} title={item.sprint || "Outside sprint"}>
                                            {item.sprint || "Outside sprint"}
                                        </span>}
                                        {alert?.blocked ? <span className={styles.nodeBlocked} data-alert="blocked">
                                            <Lock size={11} aria-hidden="true" /> Blocked
                                        </span> : !outside && status === "In progress" && <span className={styles.nodeContext}>Active</span>}
                                    </span>
                                </button>;
                            })}
                        </div>
                    </div>
                ) : <p className={styles.empty}>No work items in this view.</p>}
            </div>
            {graph.nodes.length > 0 && <>
                <div className={styles.controls} role="group" aria-label="Graph zoom">
                    <button type="button" className={styles.iconButton} aria-label="Zoom out" disabled={scale <= minimumZoom}
                        onClick={() => changeZoom(-0.12)}><Minus size={14} /></button>
                    <span className={styles.zoomLevel}>{Math.round(scale * 100)}%</span>
                    <button type="button" className={styles.iconButton} aria-label="Zoom in" disabled={scale >= maximumZoom}
                        onClick={() => changeZoom(0.12)}><Plus size={14} /></button>
                    <button type="button" className={styles.iconButton} aria-label="Fit view" onClick={() => {
                        setZoom(null);
                        viewport.current.scrollTo(0, 0);
                    }}><Maximize2 size={13} /></button>
                </div>
                <svg className={styles.minimap} aria-hidden="true" viewBox={`0 0 ${graph.width} ${graph.height}`}>
                    {graph.nodes.map(({ item, x, y, outside }) => <rect key={item.id} x={x} y={y} width={nodeWidth} height={nodeHeight}
                        rx="12" data-selected={item.id === selectedId} data-outside={outside} />)}
                </svg>
            </>}
        </section>
    );
}

export default function ProjectControlTower({ currentUser, project, members, storageEmail, slug, shared, isSampleProject, localBackend }) {
    const [backlog, setBacklog] = useState(() => readBacklogState(storageEmail, slug, isSampleProject, shared));
    const [sprint, setSprint] = useState("");
    const [alertFilter, setAlertFilter] = useState("");
    const [workFilters, setWorkFilters] = useState({});
    const [selectedId, setSelectedId] = useState(null);
    const logKey = alertLogKey(slug, storageEmail);
    const [savedLog, setSavedLog] = useState(() => readAlertLog(logKey));
    const [alertsOpen, setAlertsOpen] = useState(false);
    const [alertId, setAlertId] = useState(null);
    const [showImpact, setShowImpact] = useState(false);
    const [focusedTask, setFocusedTask] = useState(null);
    const [today, setToday] = useState(() => alertDay(new Date(), project.timezone));
    const viewport = useRef(null);
    const alertsButton = useRef(null);
    const activeSprint = backlog.sprints.some(({ name }) => name === sprint) ? sprint : "";
    const prefix = isSampleProject ? "SCRUM" : project.projectKey;
    const keyFor = useCallback(({ sequence }) => `${prefix}-${sequence}`, [prefix]);
    const alerts = useMemo(() => workItemAlerts(backlog, today, keyFor), [backlog, today, keyFor]);
    const activeRows = useMemo(() => alertRows(backlog.items, alerts), [backlog.items, alerts]);
    const activeIds = useMemo(() => new Set(activeRows.map(({ id }) => id)), [activeRows]);
    const log = useMemo(() => reconcileAlertLog(savedLog, activeIds), [savedLog, activeIds]);
    const rows = useMemo(() => {
        const result = activeRows.map((row) => ({ ...row, active: true }));
        const itemsById = new Map(backlog.items.map((item) => [item.id, item]));
        for (const [id, record] of Object.entries(log)) {
            if (activeIds.has(id)) continue;
            const item = itemsById.get(record.itemId);
            if (item) result.push({ id, item, active: false, type: record.type, label: record.label,
                severity: record.severity, evidence: record.evidence, overdueDays: record.overdueDays });
        }
        return result;
    }, [activeRows, backlog.items, log, activeIds]);
    const currentAlert = rows.find(({ id }) => id === alertId);
    const impactItem = showImpact ? currentAlert?.item.id : null;
    const assignees = useMemo(() => workItemAssignees(project, members), [project, members]);
    const filterOptions = useMemo(() => graphFilterOptions(backlog.items, assignees, keyFor), [backlog.items, assignees, keyFor]);
    const graph = useMemo(() => {
        if (impactItem) return dependencyGraph(backlog.items, "", null);
        const matches = matchingGraphItems(backlog.items, alerts, alertFilter, workFilters, assignees);
        return dependencyGraph(backlog.items, activeSprint, matches);
    }, [backlog.items, activeSprint, alertFilter, alerts, impactItem, workFilters, assignees]);
    const impact = useMemo(() => impactItem ? downstreamPath(graph.dependents, impactItem) : null, [graph.dependents, impactItem]);
    const selected = graph.byId.get(selectedId);

    useEffect(() => {
        const refresh = () => setToday((current) => {
            const next = alertDay(new Date(), project.timezone);
            return current === next ? current : next;
        });
        const interval = window.setInterval(refresh, 60_000);
        window.addEventListener("focus", refresh);
        return () => {
            window.clearInterval(interval);
            window.removeEventListener("focus", refresh);
        };
    }, [project.timezone]);

    useEffect(() => {
        const keys = [backlogStorageKey(storageEmail, slug), legacySprintStorageKey(storageEmail, slug)];
        function refresh(event) {
            if (event.key === null || event.key === logKey) setSavedLog(readAlertLog(logKey));
            if (event.key === null || keys.includes(event.key)) {
                setBacklog(readBacklogState(storageEmail, slug, isSampleProject, shared));
            }
        }
        window.addEventListener("storage", refresh);
        return () => window.removeEventListener("storage", refresh);
    }, [storageEmail, slug, isSampleProject, shared, logKey]);

    useEffect(() => {
        if (savedLog === log) return;
        function persist() {
            const stored = readAlertLog(logKey);
            const next = reconcileAlertLog(stored, activeIds);
            if (next !== stored) {
                try { localStorage.setItem(logKey, JSON.stringify(next)); } catch { return; }
            }
            setSavedLog(next);
        }
        if (navigator.locks) void navigator.locks.request(logKey, persist).catch(() => {});
        else queueMicrotask(persist);
    }, [activeIds, logKey, savedLog, log]);

    useEffect(() => {
        if (!focusedTask) return;
        const node = [...viewport.current.querySelectorAll("[data-work-item]")].find((element) => element.dataset.workItem === focusedTask.id);
        node?.scrollIntoView({ block: "nearest", inline: "center" });
    }, [focusedTask, graph]);

    function closeAlerts() {
        setAlertsOpen(false);
        setAlertId(null);
        setShowImpact(false);
        setSelectedId(null);
        setFocusedTask(null);
        alertsButton.current?.focus();
    }

    function openAlert(row) {
        setAlertId(row.id);
        setShowImpact(false);
        selectRelated(row.item.id);
        setFocusedTask({ id: row.item.id });
    }

    async function transitionAlert(row, expectedStatus, owner, note) {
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
            const next = { ...previous, [row.id]: { ...record, active: latestIds.has(row.id), status, owner,
                itemId: row.item.id, type: row.type, label: row.label, severity: row.severity, evidence: row.evidence,
                overdueDays: row.overdueDays,
                events: [...(record?.events ?? []), event] } };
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
        if (!graph.nodes.some(({ item }) => item.id === id)) {
            setSprint("");
            setAlertFilter("");
            setWorkFilters({});
        }
        setSelectedId(id);
    }

    function resetViewportSelection() {
        setSelectedId(null);
        viewport.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }

    function workFilter(key, label, icon) {
        return {
            label, icon, value: workFilters[key] ?? "", options: filterOptions[key],
            onChange(value) {
                setWorkFilters((previous) => ({ ...previous, [key]: value }));
                resetViewportSelection();
            },
        };
    }

    function closeDetails() {
        const node = [...viewport.current.querySelectorAll("[data-work-item]")].find((element) => element.dataset.workItem === selectedId);
        node?.focus({ preventScroll: true });
        setSelectedId(null);
    }

    async function saveDetails(id, original, changes) {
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
            if (!writeBacklogState(key, result.state, shared)) return { error: "Changes could not be saved. Try again." };
            setBacklog(result.state);
            if (changes.sprint !== undefined && changes.sprint !== activeSprint) setSprint("");
            return result;
        }

        try {
            return shared && navigator.locks ? await navigator.locks.request(key, commit) : commit();
        } catch {
            return { error: "Changes could not be saved. Try again." };
        }
    }

    return (
        <main className={styles.page} aria-labelledby="control-tower-title">
            <div className={styles.graphPanel}>
                <header className={styles.header}>
                    <div className={styles.heading}>
                        <GitBranch size={15} aria-hidden="true" /><h1 id="control-tower-title">Dependency Graph</h1>
                        <p className={styles.counts}>{graph.nodes.length} {graph.nodes.length === 1 ? "item" : "items"}
                            {" · "}{graph.edges.length} {graph.edges.length === 1 ? "link" : "links"}</p>
                    </div>
                    <div className={styles.filters}>
                        <button type="button" ref={alertsButton} className="devsphere-button" aria-expanded={alertsOpen}
                            onClick={() => {
                                if (alertsOpen) closeAlerts();
                                else { setSelectedId(null); setAlertsOpen(true); }
                            }}>
                            <Bell size={14} aria-hidden="true" /> Alerts
                            <span>{activeRows.filter(({ id }) => log[id]?.status !== "Resolved").length}</span>
                        </button>
                        <GanttFilters menuLabel="Dependency Graph filters" sprint={{
                            label: "Sprint",
                            value: activeSprint,
                            options: backlog.sprints.map(({ name }) => ({ value: name, label: name })),
                            onChange: (value) => {
                                setSprint(value);
                                resetViewportSelection();
                            },
                        }} alert={{
                            label: "Alert",
                            value: alertFilter,
                            options: alertOptions,
                            onChange: (value) => {
                                setAlertFilter(value);
                                resetViewportSelection();
                            },
                        }} assignee={workFilter("assignee", "Assignee")} extraFields={{
                            status: workFilter("status", "Status", ListChecks),
                            epic: workFilter("epic", "Epic", Layers),
                            story: workFilter("story", "Story", BookOpen),
                            due: workFilter("due", "Due date", Calendar),
                        }} />
                    </div>
                </header>
                <div className={styles.frame}>
                    <GraphCanvas graph={graph} alerts={alerts} selectedId={selected?.id} onSelect={(id) => {
                        if (alertsOpen) closeAlerts();
                        if (id === selectedId) closeDetails();
                        else setSelectedId(id);
                    }}
                        keyFor={keyFor} viewport={viewport} sprint={activeSprint} impact={impact} />
                    {alertsOpen && <ControlTowerAlerts rows={rows} row={currentAlert} log={log}
                        keyFor={keyFor} slug={slug} connected={localBackend || usesGanttBackend(slug)}
                        byId={graph.byId} path={impact} items={backlog.items} assignees={assignees} sprints={backlog.sprints}
                        onSelect={openAlert} onClose={closeAlerts} onBack={() => {
                            setAlertId(null); setShowImpact(false); setSelectedId(null); setFocusedTask(null);
                        }}
                        onImpact={() => setShowImpact((shown) => !shown)} onSelectTask={(id) => setFocusedTask({ id })}
                        onTransition={transitionAlert} />}
                    {!alertsOpen && selected && <TaskInspector item={selected} graph={graph} keyFor={keyFor} slug={slug}
                        alerts={alerts.get(selected.id)}
                        sprints={backlog.sprints} assignees={assignees} members={members}
                        onSelect={selectRelated} onSave={saveDetails} onClose={closeDetails} />}
                </div>
            </div>
        </main>
    );
}
