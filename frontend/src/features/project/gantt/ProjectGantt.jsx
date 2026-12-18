"use client";

import Link from "next/link";
import { Calendar, CalendarCheck2, Check, ChevronDown, ChevronLeft, ChevronRight, GripVertical, History, Lock, Sparkles, TriangleAlert, UserRound } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { useLocale } from "../../appearance/LocaleProvider";
import { isProjectManager, readProject, sampleProject, workspaceList } from "../../workspace-home/demo-workspaces";
import ProjectToast from "../ProjectToast";
import { backlogStorageKey, legacySprintStorageKey, readBacklogState, writeBacklogState } from "../backlog/sample-backlog";
import { sprintStatus } from "../backlog/sprint-lifecycle";
import { usesTaskReview } from "../backlog/task-review";
import { workItemAssignees } from "../backlog/work-item-assignees";
import { dependencyWaitReason, readWorkItemDependencies } from "../backlog/work-item-dependencies";
import ProjectBacklog from "../backlog/ProjectBacklog";
import backlogStyles from "../backlog/ProjectBacklogTree.module.css";
import GanttFilters from "./GanttFilters";
import { animateGanttPress, animateGanttSchedule, GanttIssueIcon, GanttScheduleButton, GanttTaskMenu } from "./GanttTableActions";
import GanttTimeScale from "./GanttTimeScale";
import GanttCalendarControls from "./GanttCalendarControls";
import GanttMoveDialog from "./GanttMoveDialog";
import GanttScheduleHeader from "./GanttScheduleHeader";
import GanttScheduleReview from "./GanttScheduleReview";
import GanttHistoryPanel from "./GanttHistoryPanel";
import GanttScheduleProposals from "./GanttScheduleProposals";
import { GanttMilestoneDialog, GanttMilestoneHeading, GanttMilestoneTrack } from "./GanttMilestones";
import { appendScheduleVersion, initialScheduleHistory, scheduleEntries } from "./gantt-history";
import { applyGanttSchedule, requestGanttCriticalPath, requestGanttSchedule, usesGanttBackend } from "./gantt-backend";
import { milestoneTransfers, updateMilestone } from "./gantt-milestones";
import { actualLateDays, canScheduleItem, canToggleScheduleFreeze, dateDay, dayLabel, scheduleLabel, scheduleRange, startOfWeek, todayDay } from "./gantt-schedule";
import { projectPlannedFinish, reviewScheduleChange } from "./gantt-schedule-review";
import { useCriticalPathImpact } from "./use-critical-path-impact";
import { ganttDependencyIds, ganttWorkItems, refreshGanttWorkItems } from "./gantt-work-items";
import { createLiveGanttApi, normalizeLiveGanttProject, normalizeLiveMembers, resolveLiveCurrentUser } from "./live-gantt-adapter";
import styles from "./ProjectGantt.module.css";

const outsideSprint = Symbol("Outside sprint");
const EMPTY_LIVE_BACKLOG = { items: [], sprints: [], deletedItems: [], milestones: [], scheduleHistory: null };

function groupByMap(items, getKey) {
    const map = new Map();
    for (const entry of items) {
        const key = getKey(entry);
        const list = map.get(key);
        if (list) list.push(entry);
        else map.set(key, [entry]);
    }
    return map;
}

function getCriticalPathScope(items) {
    return items.filter(usesTaskReview).map((item) => ({
        id: item.id,
        dependencyIds: ganttDependencyIds(item),
    })).sort((first, second) => first.id.localeCompare(second.id));
}
const unscheduled = Symbol("Unscheduled");
const rowHeight = 62;
const groupHeight = 42;
const barHeight = 32;
const barInset = 5;
const dragThreshold = 6;
const dragEdge = 32;
const dragScrollInterval = 100;
const scales = {
    day: { days: 21, step: 1, width: 56 },
    week: { days: 28, step: 7, width: 22 },
};

function showAssigneeNote(avatar) {
    const note = avatar.querySelector("[popover]");
    if (note.matches(":popover-open")) return;
    note.showPopover();
    const anchor = avatar.getBoundingClientRect();
    const { width, height } = note.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchor.left, document.documentElement.clientWidth - width - 8));
    const below = anchor.bottom + 6;
    const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, anchor.top - height - 6);
    note.style.left = `${left}px`;
    note.style.top = `${top}px`;
}

function hideAssigneeNotes(container) {
    container.querySelectorAll(`.${styles.assigneeNote}:popover-open`).forEach((note) => note.hidePopover());
}

function GanttAssigneeAvatar({ name, person }) {
    const emailId = useId();

    return (
        <span className={styles.taskAssignee} data-assignee-avatar
            onPointerEnter={(event) => { if (event.pointerType !== "touch") showAssigneeNote(event.currentTarget); }}
            onPointerLeave={(event) => hideAssigneeNotes(event.currentTarget)}>
            <span className={styles.assigneeAvatar} style={person ? avatarStyle(person) : undefined} role="img"
                aria-label={person ? `Assignee: ${name}` : name} aria-describedby={person?.email ? emailId : undefined}>
                {person ? avatarInitials(name) : <UserRound size={12} aria-hidden="true" />}
            </span>
            <span popover="manual" className={styles.assigneeNote} aria-hidden="true">
                <span>{name}</span>
                {person?.email && <small id={emailId}>{person.email}</small>}
            </span>
        </span>
    );
}

function Timeline({ rows, start, scale, timelineWidth, today, todayJump, selectedId, hoveredId, move, comparison, criticalAnalysis,
    milestones, milestoneTasks, keyFor, onEditMilestone, onPublishMilestone, live = false, reviewSlug, onHover, onSelect, onMove, onShift }) {
    const arrow = useId();
    const [selectedColumn, setSelectedColumn] = useState(null);
    const [dragPreview, setDragPreview] = useState(null);
    const columnDot = useRef(null);
    const dotAnimation = useRef(null);
    const trackBody = useRef(null);
    const drag = useRef(null);
    const dragScrollTimer = useRef(null);
    const skipClick = useRef(null);
    const { days, step, width } = scales[scale];
    const columnCount = days / step;
    const columns = Array.from({ length: columnCount }, (_, index) => start + index * step);
    const trackPercent = (x) => `${x / timelineWidth * 100}%`;
    const last = start + days - 1;
    useEffect(() => () => window.clearInterval(dragScrollTimer.current), []);
    const todayColumn = today >= start && today <= last ? Math.floor((today - start) / step) : -1;
    const activeColumn = selectedColumn?.start === start && selectedColumn.scale === scale && selectedColumn.todayJump === todayJump
        ? selectedColumn.index : todayColumn;
    const hasActiveColumn = activeColumn >= 0;
    const markerPosition = hasActiveColumn ? trackPercent((activeColumn + .5) * step * width) : undefined;
    const preview = dragPreview ?? move;
    const comparisonEntries = new Map(comparison?.entries.map((entry) => [entry.id, entry]));
    const bars = [];
    let trackHeight = milestones ? groupHeight : 0;
    for (const row of rows) {
        const height = row.group ? groupHeight : row.collapsed ? 0 : rowHeight;
        const y = trackHeight + height / 2;
        trackHeight += height;
        if (row.collapsed || !row.range || row.range.start > last || row.range.end < start) {
            bars.push(null);
            continue;
        }
        bars.push({
            left: (Math.max(start, row.range.start) - start) * width,
            right: (Math.min(last, row.range.end) - start + 1) * width,
            y,
        });
    }
    const byId = new Map(rows.flatMap((row, index) => row.item ? [[row.item.id, bars[index]]] : []));
    const hoveredDependencies = rows.find(({ item }) => item?.id === hoveredId)?.item?.dependencyIds;
    const arrows = rows.flatMap((row, index) => {
        const target = bars[index];
        if (!target) return [];
        return (row.item.dependencyIds ?? []).flatMap((id) => {
            const predecessor = byId.get(id);
            if (!predecessor) return [];
            const direction = Math.sign(target.y - predecessor.y);
            const fromX = predecessor.right - barInset;
            const toX = target.left + Math.min(15, (target.right - target.left) / 2);
            const toY = target.y - direction * (barHeight / 2 + 3);
            const corner = 5;
            const middle = target.y - direction * (rowHeight / 2 - 4);
            const bendX = Math.max(toX, fromX + corner * 2);
            const startPath = `M${fromX} ${predecessor.y} H${bendX - corner} Q${bendX} ${predecessor.y} ${bendX} ${predecessor.y + direction * corner}`;
            const path = bendX === toX ? `${startPath} V${toY}` : `${startPath} V${middle} H${toX} V${toY}`;
            const critical = criticalAnalysis?.items[id]?.criticalSuccessors.includes(row.item.id);
            return [<g key={`${id}:${row.item.id}`} data-critical={Boolean(critical)} data-highlighted={hoveredId === id || hoveredId === row.item.id}>
                <path d={path} pathLength="100" markerEnd={`url(#${arrow})`} />
                <path d={path} pathLength="100" className={styles.dependencyPulse} />
            </g>];
        });
    });

    function selectColumn(index) {
        setSelectedColumn({ start, scale, index, todayJump });
        dotAnimation.current?.cancel();
        if (columnDot.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            dotAnimation.current = columnDot.current.animate([
                { scale: 1 },
                { scale: 1.45, offset: .45 },
                { scale: 1 },
            ], { duration: 260, easing: "ease-out" });
        }
    }

    function selectTrackColumn(event) {
        const { left, width } = event.currentTarget.getBoundingClientRect();
        selectColumn(Math.min(columnCount - 1, Math.max(0, Math.floor((event.clientX - left) / width * columnCount))));
    }

    function startBarDrag(event, row) {
        skipClick.current = null;
        if (!row.movable || event.button !== 0 || !event.isPrimary || event.pointerType === "touch") return;
        const bounds = trackBody.current.getBoundingClientRect();
        drag.current = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            origin: start + (event.clientX - bounds.left) / (bounds.width / days),
            windowStart: start,
            clientX: event.clientX,
            clientY: event.clientY,
            original: row.item,
            range: row.range,
            offset: null,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    }

    function getDragOffset(event, active) {
        const distance = Math.max(Math.abs(event.clientX - active.x), Math.abs(event.clientY - active.y));
        if (active.offset === null && distance < dragThreshold) return null;
        const bounds = trackBody.current.getBoundingClientRect();
        const pointer = Math.min(bounds.width, Math.max(0, event.clientX - bounds.left));
        return Math.round(active.windowStart + pointer / (bounds.width / days) - active.origin);
    }

    function previewMove(active, offset) {
        return {
            original: active.original,
            offset,
            range: { start: active.range.start + offset, end: active.range.end + offset },
        };
    }

    function updateDragPreview(active) {
        const offset = getDragOffset(active, active);
        if (offset === active.offset) return;
        active.offset = offset;
        setDragPreview(offset ? previewMove(active, offset) : null);
    }

    function timelineViewport() {
        const area = trackBody.current?.closest(`.${styles.scrollArea}`);
        const heading = area?.querySelector(`.${styles.taskHeading}`);
        if (!heading) return null;
        const bounds = area.getBoundingClientRect();
        return { area, left: heading.getBoundingClientRect().right, right: bounds.left + area.clientWidth,
            top: bounds.top, bottom: bounds.top + area.clientHeight };
    }

    function scrollWhileDragging() {
        const active = drag.current;
        const viewport = timelineViewport();
        if (!active || !viewport) return;
        const { area, left, right, top, bottom } = viewport;
        if (active.clientY < top || active.clientY > bottom || active.clientX < left - dragEdge || active.clientX > right + dragEdge) return;
        const edge = Math.min(dragEdge, (right - left) / 3);
        const direction = active.clientX < left + edge ? -1 : active.clientX > right - edge ? 1 : 0;
        if (!direction) return;
        const previous = area.scrollLeft;
        area.scrollLeft += direction * Math.max(12, width / 2);
        if (area.scrollLeft === previous) {
            active.windowStart += direction * step;
            onShift(active.windowStart);
        }
        updateDragPreview(active);
    }

    function updateBarDrag(event) {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        active.clientX = event.clientX;
        active.clientY = event.clientY;
        if (active.offset === null && getDragOffset(event, active) !== null) {
            trackBody.current.setPointerCapture(event.pointerId);
            dragScrollTimer.current = window.setInterval(scrollWhileDragging, dragScrollInterval);
        }
        updateDragPreview(active);
    }

    function clearDrag() {
        window.clearInterval(dragScrollTimer.current);
        dragScrollTimer.current = null;
        drag.current = null;
        setDragPreview(null);
    }

    function endBarDrag(event) {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        const offset = getDragOffset(event, active);
        clearDrag();
        if (offset !== null) skipClick.current = active.original.id;
        if (offset) onMove(previewMove(active, offset));
    }

    function cancelBarDrag(pointerId) {
        const active = drag.current;
        if (active?.pointerId !== pointerId) return;
        clearDrag();
        skipClick.current = active.original.id;
    }

    function revealSchedule(event, range, direction) {
        event.stopPropagation();
        const viewport = timelineViewport();
        if (!viewport) return;
        const nextStart = direction > 0 ? start + Math.ceil((range.end - last) / step) * step
            : start - Math.ceil((start - range.start) / step) * step;
        const { area, left, right } = viewport;
        const pixelsPerDay = trackBody.current.getBoundingClientRect().width / days;
        const first = (range.start - nextStart) * pixelsPerDay;
        const finish = (range.end - nextStart + 1) * pixelsPerDay;
        event.currentTarget.parentElement.querySelector(`.${styles.taskBar}`)?.focus({ preventScroll: true });
        onShift(nextStart);
        area.scrollLeft = Math.max(0, direction > 0 ? finish - (right - left) : first);
    }

    function barPosition(left, right, height = barHeight) {
        return {
            left: `calc(${trackPercent(left)} + ${barInset}px)`,
            width: `calc(${trackPercent(right - left)} - ${barInset * 2}px)`,
            height,
        };
    }

    const dueHoverFrame = useRef(null);

    useEffect(() => () => {
        if (dueHoverFrame.current !== null) window.cancelAnimationFrame(dueHoverFrame.current);
    }, []);

    function trackDueHover(event) {
        const row = event.currentTarget;
        const { clientX, clientY, pointerType, buttons } = event;
        if (dueHoverFrame.current !== null) window.cancelAnimationFrame(dueHoverFrame.current);
        dueHoverFrame.current = window.requestAnimationFrame(() => {
            dueHoverFrame.current = null;
            const bounds = row.querySelector(`.${styles.overdueCutoff}`)?.getBoundingClientRect();
            const nearMarker = Boolean(bounds) && pointerType !== "touch" && buttons === 0
                && Math.abs(clientX - (bounds.left + bounds.width / 2)) <= 5
                && clientY >= bounds.top && clientY <= bounds.bottom;
            if (nearMarker !== row.hasAttribute("data-due-hovered")) row.toggleAttribute("data-due-hovered", nearMarker);
        });
    }

    function fitTimelineTooltip(row) {
        const area = row.closest(`.${styles.scrollArea}`);
        const heading = area?.querySelector(`.${styles.taskHeading}`);
        if (!heading) return;
        const rowLeft = row.getBoundingClientRect().left;
        const visibleLeft = Math.max(rowLeft, heading.getBoundingClientRect().right) + 6;
        const visibleRight = area.getBoundingClientRect().left + area.clientWidth - 6;
        if (visibleRight <= visibleLeft) return;
        row.style.setProperty("--tooltip-visible-start", `${visibleLeft - rowLeft}px`);
        row.style.setProperty("--tooltip-visible-end", `${visibleRight - rowLeft}px`);
        row.style.setProperty("--tooltip-available", `${visibleRight - visibleLeft}px`);
    }

    return (
        <div className={styles.timeline} style={{ "--tick-count": columnCount,
            "--devsphere-gantt-column": markerPosition }}>
            <div className={styles.ticks} role="group" aria-label="Timeline dates">
                {columns.map((day, index) => {
                    const label = step === 1 ? dayLabel(day) : scheduleLabel({ start: day, end: day + step - 1 });
                    return (
                        <button key={day} type="button" aria-pressed={index === activeColumn}
                            aria-current={index === todayColumn ? "date" : undefined}
                            title={index === todayColumn ? `Today · ${dayLabel(today, true)}` : undefined}
                            onClick={() => selectColumn(index)}>
                            <span>{label}</span>
                        </button>
                    );
                })}
                {hasActiveColumn && <span className={styles.columnBeacon} aria-hidden="true">
                    <span className={styles.columnRadarRing} />
                    <span className={styles.columnDot} ref={columnDot} />
                </span>}
            </div>
            <div ref={trackBody} className={styles.trackBody} onPointerMove={updateBarDrag} onPointerUp={endBarDrag}
                onPointerCancel={(event) => cancelBarDrag(event.pointerId)}
                onLostPointerCapture={(event) => {
                    if (event.target === event.currentTarget || drag.current?.offset === null) cancelBarDrag(event.pointerId);
                }}>
                {hasActiveColumn && <>
                    <span className={styles.columnShade} aria-hidden="true" />
                    <span className={styles.columnMarker} aria-hidden="true" />
                </>}
                {milestones && <GanttMilestoneTrack milestones={milestones} items={milestoneTasks} keyFor={keyFor}
                    onTask={onSelect} onEdit={onEditMilestone} onPublish={onPublishMilestone} live={live}
                    reviewSlug={reviewSlug} start={start} days={days} step={step} />}
                {rows.map((row, index) => {
                    const { item, label, range, blocked, sprintRange } = row;
                    const bar = bars[index];
                    const earlier = comparisonEntries.get(item?.id);
                    const comparisonVisible = earlier && !row.collapsed && earlier.start <= last && earlier.end >= start
                        && (earlier.start !== range?.start || earlier.end !== range?.end);
                    const comparisonLeft = comparisonVisible ? (Math.max(start, earlier.start) - start) * width : 0;
                    const comparisonRight = comparisonVisible ? (Math.min(last, earlier.end) - start + 1) * width : 0;
                    const due = dateDay(item?.dueDate);
                    const cutoff = (due - start + 1) * width;
                    const hasDueCutoff = !row.collapsed && due >= start && due <= last;
                    const cutoffPosition = `min(${trackPercent(cutoff)}, calc(100% - 1px))`;
                    const plannedLate = range?.end > due ? range.end - due : 0;
                    const plannedLateLabel = plannedLate ? `Planned finish ${plannedLate} ${plannedLate === 1 ? "day" : "days"} after due date` : null;
                    const approvalLate = row.approvalLateDays;
                    const approvalDay = approvalLate ? due + approvalLate : NaN;
                    const approvalStart = Math.max(due + 1, range?.start ?? Infinity);
                    const approvalLeft = (Math.max(approvalStart, start) - start) * width;
                    const approvalRight = (Math.min(approvalDay, last) - start + 1) * width;
                    const approvalVisible = !row.collapsed && approvalLeft < approvalRight;
                    const approvalOnBar = approvalVisible && approvalStart <= range.end + 1;
                    const displayBar = approvalOnBar
                        ? { left: Math.min(bar?.left ?? Infinity, approvalLeft), right: Math.max(bar?.right ?? -Infinity, approvalRight) }
                        : bar;
                    const hasLateOverlap = Boolean(displayBar && displayBar.right > cutoff);
                    const entirelyLate = hasLateOverlap && displayBar.left >= cutoff;
                    const splitApproval = approvalOnBar && approvalLeft > displayBar.left;
                    const approvalLabel = approvalLate ? `Approved ${approvalLate} ${approvalLate === 1 ? "day" : "days"} after due date` : null;
                    const frozen = item?.scheduleFrozen;
                    const slack = criticalAnalysis?.items[item?.id];
                    const slackLabel = slack && `${slack.critical ? "Critical · " : ""}Slack ${slack.days}d`
                        + (!slack.critical && slack.days === 0 ? " · Fixed date constraint" : "")
                        + (criticalAnalysis.excluded.length ? " (partial)" : "");
                    const barDescription = [frozen && "Schedule frozen", plannedLateLabel, approvalLabel, slackLabel].filter(Boolean).join(". ");
                    const showBarGrip = !frozen && Boolean(row.movable || plannedLate || approvalLate);

                    function positionInBar(x) {
                        const fraction = (x - displayBar.left) / (displayBar.right - displayBar.left);
                        return `clamp(0px, calc(${fraction * 100}% + ${(2 * fraction - 1) * (barInset + 1)}px), 100%)`;
                    }
                    const highlighted = item?.id === hoveredId;
                    const candidate = preview && !item?.scheduleFrozen && item?.id === preview.original.id ? preview.range : null;
                    const showCandidate = candidate && !row.collapsed && candidate.start <= last && candidate.end >= start;
                    const clippedStart = Boolean(bar && !candidate && range.start < start);
                    const clippedEnd = Boolean(bar && !candidate && range.end > last);
                    const sprintVisible = sprintRange && sprintRange.start <= last && sprintRange.end >= start;
                    return <div key={item?.id ?? `group:${String(row.group)}`}
                        className={styles.trackRow} data-group={Boolean(row.group)} data-selected={item?.id === selectedId}
                        data-highlighted={highlighted} data-collapsed={Boolean(item && row.collapsed)} inert={Boolean(item && row.collapsed)}
                        onPointerEnter={item ? (event) => {
                            if (displayBar || hasDueCutoff || comparisonVisible) fitTimelineTooltip(event.currentTarget);
                            onHover(item.id);
                        } : undefined}
                        onFocus={displayBar || comparisonVisible ? (event) => fitTimelineTooltip(event.currentTarget) : undefined}
                        onPointerMove={hasDueCutoff ? trackDueHover : undefined}
                        onPointerDown={hasDueCutoff ? (event) => event.currentTarget.removeAttribute("data-due-hovered") : undefined}
                        onPointerLeave={item ? (event) => {
                            event.currentTarget.removeAttribute("data-due-hovered");
                            onHover(null);
                        } : undefined}
                        onClick={selectTrackColumn}>
                        {item && <span className={styles.gridCrosshairs} aria-hidden="true">
                            {columns.map((day, columnIndex) => (
                                <span key={day} data-active={columnIndex === activeColumn}>+</span>
                            ))}
                        </span>}
                        {hasActiveColumn && highlighted && !row.collapsed && <span className={styles.columnIntersection} aria-hidden="true" />}
                        {sprintVisible && <span className={styles.sprintBand}
                            role="img" aria-label={`${row.group}: ${scheduleLabel(sprintRange, true)}`}
                            title={scheduleLabel(sprintRange, true)}
                            style={{
                                left: trackPercent((Math.max(start, sprintRange.start) - start) * width),
                                width: trackPercent((Math.min(last, sprintRange.end) - Math.max(start, sprintRange.start) + 1) * width),
                            }} />}
                        {displayBar && <>
                            <button type="button" className={`${styles.bar} ${styles.taskBar}`} data-blocked={Boolean(blocked)}
                                data-critical={Boolean(slack?.critical)}
                                data-chain-highlighted={Boolean(hoveredDependencies?.includes(item.id) || item.dependencyIds?.includes(hoveredId))}
                                data-status={item.status} data-selected={item.id === selectedId}
                                data-movable={row.movable} data-move-original={Boolean(candidate)}
                                data-clipped-start={clippedStart} data-clipped-end={clippedEnd}
                                aria-label={`View schedule for ${label}, ${scheduleLabel(range, true)}`}
                                style={{ ...barPosition(displayBar.left, displayBar.right),
                                    ...(hasLateOverlap && { "--late-start": positionInBar(cutoff) }),
                                    ...(splitApproval && { "--approval-start": positionInBar(approvalLeft), "--approval-end": positionInBar(approvalRight) }),
                                }}
                                data-late-overlap={hasLateOverlap}
                                data-late-full={entirelyLate}
                                data-planned-late={Boolean(plannedLate)}
                                data-approved-late={Boolean(approvalLate)}
                                aria-describedby={barDescription ? `${arrow}-late-${index}` : undefined}
                                onPointerDown={(event) => startBarDrag(event, row)}
                                onKeyDown={(event) => {
                                    const active = drag.current;
                                    if (event.key !== "Escape" || active?.original.id !== item.id) return;
                                    event.preventDefault();
                                    cancelBarDrag(active.pointerId);
                                    if (event.currentTarget.hasPointerCapture(active.pointerId)) event.currentTarget.releasePointerCapture(active.pointerId);
                                    if (trackBody.current.hasPointerCapture(active.pointerId)) trackBody.current.releasePointerCapture(active.pointerId);
                                }}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    if (event.detail && skipClick.current === item.id) {
                                        skipClick.current = null;
                                        return;
                                    }
                                    onSelect(item.id);
                                }}>
                                {showBarGrip && <span className={styles.barHandles} aria-hidden="true" />}
                                <span className={styles.barContent}>
                                    {(blocked || entirelyLate) ? <TriangleAlert size={12} strokeWidth={2.3} className={styles.barIcon} aria-hidden="true" />
                                        : showBarGrip ? <GripVertical size={12} className={styles.barIcon} aria-hidden="true" /> : null}
                                    {frozen && <Lock size={12} className={styles.barLockIcon} aria-hidden="true" />}
                                    <span className={styles.barLabel}>{label}</span>
                                    {!blocked && <span className={styles.barDuration} aria-hidden="true">
                                        {approvalOnBar && !splitApproval ? `+${approvalLate}d late` : `${range.end - range.start + 1}d`}
                                    </span>}
                                </span>
                                {splitApproval && <span className={styles.approvalTailLabel} aria-hidden="true">
                                    <TriangleAlert size={11} /><span>+{approvalLate}d late</span>
                                </span>}
                            </button>
                            <span className={styles.barTooltip} data-planned-late={Boolean(barDescription)} aria-hidden="true"
                                style={{ "--bar-center": trackPercent((displayBar.left + displayBar.right) / 2) }}>
                                <strong>{label}</strong><span>·</span>
                                <span>{dayLabel(range.start)} → {dayLabel(range.end)}</span>
                                {(clippedStart || clippedEnd) && <span>· {range.end - range.start + 1}d</span>}
                                {frozen && <span>· Schedule frozen</span>}
                                {plannedLateLabel && <span className={styles.overdueTooltip}>· {plannedLateLabel}</span>}
                                {approvalLate > 0 && <span className={styles.overdueTooltip}>· {approvalLate} {approvalLate === 1 ? "day" : "days"} late</span>}
                                {slackLabel && <span>· {slackLabel}</span>}
                            </span>
                            {barDescription && <span id={`${arrow}-late-${index}`} className={styles.overdueDescription}>{barDescription}</span>}
                            {(clippedStart || clippedEnd) && <>
                                {clippedStart && <button type="button" className={styles.barContinuation} data-edge="start"
                                    aria-label={`Show earlier dates for ${label}`} title={`${label} · ${scheduleLabel(range, true)}`}
                                    onClick={(event) => revealSchedule(event, range, -1)}><ChevronLeft size={13} aria-hidden="true" /></button>}
                                {clippedEnd && <button type="button" className={styles.barContinuation} data-edge="end"
                                    aria-label={`Show later dates for ${label}`} title={`${label} · ${scheduleLabel(range, true)}`}
                                    onClick={(event) => revealSchedule(event, range, 1)}><ChevronRight size={13} aria-hidden="true" /></button>}
                            </>}
                        </>}
                        {comparisonVisible && <>
                            <span className={styles.comparisonLine} role="img" tabIndex={0}
                                aria-label={`${label}, v${comparison.number}, ${scheduleLabel(earlier, true)}`}
                                aria-describedby={`${arrow}-comparison-${index}`}
                                data-start-visible={earlier.start >= start} data-end-visible={earlier.end <= last}
                                style={barPosition(comparisonLeft, comparisonRight, 10)} />
                            <span id={`${arrow}-comparison-${index}`} className={`${styles.barTooltip} ${styles.comparisonTooltip}`} aria-hidden="true"
                                style={{ "--bar-center": trackPercent((comparisonLeft + comparisonRight) / 2) }}>
                                <strong>Saved · v{comparison.number}</strong><span>{scheduleLabel(earlier, true)}</span>
                                <strong>Current</strong><span>{scheduleLabel(range, true)}</span>
                            </span>
                        </>}
                        {approvalVisible && !approvalOnBar && <span className={`${styles.bar} ${styles.separateApprovalTail}`}
                            style={barPosition(approvalLeft, approvalRight)} title={approvalLabel}>+{approvalLate}d late</span>}
                        {hasDueCutoff && <>
                            <span className={styles.overdueCutoff} role="img" aria-label={`Due date for ${label}, ${dayLabel(due, true)}`}
                                style={{ left: cutoffPosition }} />
                            <span className={`${styles.barTooltip} ${styles.dueTooltip}`} aria-hidden="true"
                                style={{ "--bar-center": cutoffPosition }}>
                                <strong>Due date</strong><span>·</span><span>{dayLabel(due, true)}</span>
                            </span>
                        </>}
                        {showCandidate && <span className={`${styles.bar} ${styles.movePreview}`} aria-hidden="true"
                            style={barPosition((Math.max(start, candidate.start) - start) * width,
                                (Math.min(last, candidate.end) - start + 1) * width)}>
                            {scheduleLabel(candidate)}
                        </span>}
                    </div>;
                })}
                {arrows.length > 0 && <svg key={trackHeight} aria-hidden="true" className={styles.arrows} width="100%" height={trackHeight}
                    viewBox={`0 0 ${timelineWidth} ${trackHeight}`} preserveAspectRatio="none">
                    <defs><marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                        <path d="M1 1 7 4 1 7" className={styles.arrowHead} />
                    </marker></defs>
                    {arrows}
                </svg>}
            </div>
        </div>
    );
}

function ScheduleDialog({ item, keyFor, backlog, assignees, impactConfig, onClose, onSave }) {
    const dialog = useRef(null);
    const startInput = useRef(null);
    const titleId = useId();
    const [original, setOriginal] = useState(item);
    const [dates, setDates] = useState({ plannedStart: item.plannedStart ?? "", plannedEnd: item.plannedEnd ?? "" });
    const [acknowledgedKey, setAcknowledgedKey] = useState(null);
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    const [savedReview, setSavedReview] = useState(null);
    const [closing, setClosing] = useState(false);
    const saved = Boolean(savedReview);
    const controlsDisabled = pending || saved || closing || item.scheduleFrozen;
    const range = scheduleRange(dates);
    const review = savedReview ?? reviewScheduleChange(item, range, backlog, keyFor, assignees);
    const confirmed = acknowledgedKey === review.key;
    const stale = item.plannedStart !== original.plannedStart || item.plannedEnd !== original.plannedEnd;
    const changed = dates.plannedStart !== (item.plannedStart ?? "") || dates.plannedEnd !== (item.plannedEnd ?? "");
    const criticalImpact = useCriticalPathImpact(impactConfig, item.id,
        !saved && !stale && changed && range && !item.scheduleFrozen ? dates : null);
    const waitingForImpact = criticalImpact && !criticalImpact.result;
    const ordered = !dates.plannedStart || !dates.plannedEnd || dates.plannedEnd >= dates.plannedStart;
    const previewDates = [dates.plannedStart, dates.plannedEnd].map((value) => {
        if (!value) return "mm/dd/yyyy";
        const [year, month, day] = value.split("-");
        return `${month}/${day}/${year}`;
    });
    let rangeLabel = ordered ? "Select a date range" : "Invalid date range";
    if (range) {
        const days = range.end - range.start + 1;
        rangeLabel = `${days} ${days === 1 ? "day" : "days"}`;
    }

    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        startInput.current?.focus({ preventScroll: true });
        return () => element.close();
    }, []);

    useEffect(() => {
        if (!saved) return;
        const timeout = window.setTimeout(() => setClosing(true), 620);
        return () => window.clearTimeout(timeout);
    }, [saved]);

    useEffect(() => {
        if (!closing) return;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const timeout = window.setTimeout(onClose, reducedMotion ? 0 : 320);
        return () => window.clearTimeout(timeout);
    }, [closing, onClose]);

    async function submit(event) {
        event.preventDefault();
        if (controlsDisabled || !range || !changed || stale || waitingForImpact || (review.requiresAcknowledgement && !confirmed)) return;
        setError("");
        setPending(true);
        try {
            const problem = await onSave(original, dates, { review, acknowledgedKey, impactRevision: criticalImpact?.result?.revision });
            if (problem) {
                setAcknowledgedKey(null);
                setError(problem);
            } else {
                setSavedReview(review);
            }
        } catch {
            setError("The schedule could not be saved. Try again.");
        } finally {
            setPending(false);
        }
    }

    function resetDates() {
        setOriginal(item);
        setDates({ plannedStart: item.plannedStart ?? "", plannedEnd: item.plannedEnd ?? "" });
        setAcknowledgedKey(null);
        setError("");
    }

    return (
        <dialog ref={dialog} className={styles.dialog} data-closing={closing} aria-labelledby={titleId}
            onCancel={(event) => { event.preventDefault(); if (!pending) setClosing(true); }}
            onAnimationEnd={(event) => { if (closing && event.target === event.currentTarget) onClose(); }}>
            <GanttScheduleHeader titleId={titleId} taskKey={keyFor(item)} title={item.title} caption="Schedule Window"
                closeLabel="Close schedule" disabled={pending || closing} onClose={() => setClosing(true)} />
            <form onSubmit={submit}>
                <dl className={styles.dueDate}>
                    <dt>Due date</dt><dd>{item.dueDate || "No due date"}</dd>
                </dl>
                <fieldset disabled={controlsDisabled} className={styles.fields}>
                    {Object.entries({ plannedStart: "Planned start", plannedEnd: "Planned finish" }).map(([name, label]) => (
                        <label key={name}>
                            {label}
                            <span className={styles.dateField}>
                                <input ref={name === "plannedStart" ? startInput : undefined}
                                    type="date" required value={dates[name]} aria-invalid={name === "plannedEnd" && !ordered}
                                    onChange={(event) => {
                                        setDates({ ...dates, [name]: event.target.value });
                                        setAcknowledgedKey(null);
                                        setError("");
                                    }} />
                                <Calendar size={15} className={styles.dateIcon} aria-hidden="true" />
                            </span>
                        </label>
                    ))}
                </fieldset>
                {!ordered && <p className={styles.error} role="alert">Planned finish must be on or after the start date.</p>}
                <GanttScheduleReview review={review} criticalImpact={criticalImpact} showWarnings={!saved && changed} confirmed={confirmed}
                    disabled={controlsDisabled || stale} onConfirm={(checked) => setAcknowledgedKey(checked ? review.key : null)} />
                {item.scheduleFrozen && <p className={styles.error} role="alert">This schedule is frozen.</p>}
                {!item.scheduleFrozen && !saved && stale && <p className={styles.error} role="alert">The schedule changed while this form was open.</p>}
                {!item.scheduleFrozen && error && !stale && <p className={styles.error} role="alert">{error}</p>}
                <div className={styles.schedulePreview}>
                    <div className={styles.schedulePreviewLabels}>
                        <span>{previewDates[0]}</span>
                        <strong aria-live="polite">{rangeLabel}</strong>
                        <span>{previewDates[1]}</span>
                    </div>
                    <div className={styles.schedulePreviewTrack} data-has-range={Boolean(range)} aria-hidden="true">
                        <span />
                    </div>
                </div>
                <div className={styles.scheduleActions}>
                    <button type="submit" className={`devsphere-button ${styles.scheduleSave}`}
                        disabled={controlsDisabled || stale || !range || !changed || waitingForImpact || (review.requiresAcknowledgement && !confirmed)}>
                        {(pending || saved) && <span className={styles.saveSweep} aria-hidden="true" />}
                        {saved ? <Check size={15} strokeWidth={2.8} className={styles.savedCheck} aria-hidden="true" />
                            : <CalendarCheck2 size={15} strokeWidth={2.2} aria-hidden="true" />}
                        <span aria-live="polite">{saved ? "Schedule saved" : pending ? "Saving…" : "Save schedule"}</span>
                    </button>
                    <button type="button" className={`devsphere-button ${styles.resetSchedule}`}
                        disabled={controlsDisabled || (!changed && !stale)} onClick={resetDates}>
                        {!saved && stale ? "Load current dates" : "Reset dates"}
                    </button>
                </div>
            </form>
        </dialog>
    );
}

export default function ProjectGantt({
    workspaceId,
    projectId,
    userId,
    roles = [],
    planningHref,
    initialMilestonesOpen = false,
    currentUser: propCurrentUser,
    storageEmail,
    shared,
    slug,
    project: propProject,
    members: propMembers,
    developerId: propDeveloperId,
    canEdit: propCanEdit,
    isSampleProject,
    scheduleTaskId,
    localBackend,
    openScheduleProposals,
}) {
    const { t } = useLocale();
    const live = Boolean(workspaceId && projectId);
    const isLivePm = live && roles.includes("PM");
    const isLiveDev = live && roles.includes("DEVELOPER");
    const canEdit = live ? Boolean(propCanEdit ?? isLivePm) : propCanEdit;
    const developerId = live ? (propDeveloperId ?? (isLiveDev ? userId : null)) : propDeveloperId;
    const project = useMemo(
        () => (live ? normalizeLiveGanttProject(propProject, projectId, slug) : propProject),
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
        () => (live ? createLiveGanttApi(workspaceId, projectId) : null),
        [live, workspaceId, projectId],
    );
    const loadLiveGantt = useCallback(
        (signal) => {
            if (!liveApi) return Promise.resolve(null);
            return liveApi.loadState({ members, projectKey: project.projectKey, signal });
        },
        [liveApi, members, project.projectKey],
    );
    const liveResource = useRefreshableResource(loadLiveGantt);

    const storageKey = backlogStorageKey(storageEmail, slug);
    const [localBacklog, setBacklog] = useState(() => (live
        ? EMPTY_LIVE_BACKLOG
        : readBacklogState(storageEmail, slug, isSampleProject, shared)));
    const backend = !live && (localBackend || usesGanttBackend(slug));
    const readOnlyBackend = backend && !canEdit;
    const [remoteSchedule, setRemoteSchedule] = useState(null);
    const [remoteFailure, setRemoteFailure] = useState(null);
    const remoteError = live ? (liveResource.error?.message ?? "") : (remoteFailure?.message ?? "");
    const syncGantt = backend && canEdit && !openScheduleProposals;
    const ganttWorkItemSignature = useMemo(() => syncGantt
        ? JSON.stringify(ganttWorkItems(localBacklog, project, members, isSampleProject)) : null,
    [syncGantt, localBacklog, project, members, isSampleProject]);
    const backlog = live
        ? (liveResource.data?.backlog ?? EMPTY_LIVE_BACKLOG)
        : (backend ? applyGanttSchedule(localBacklog, remoteSchedule) : localBacklog);
    const remoteTasks = new Map(remoteSchedule?.tasks.map((task) => [task.id, task]));
    const today = todayDay();
    const [start, setStart] = useState(() => {
        const activeSprint = backlog.sprints.find((sprint) => sprintStatus(sprint) === "ACTIVE");
        const sprintStart = dateDay(activeSprint?.start?.slice(0, 10));
        return startOfWeek(Number.isFinite(sprintStart) ? sprintStart : today);
    });
    const centeredLiveOnce = useRef(false);
    useEffect(() => {
        if (!live || centeredLiveOnce.current || !liveResource.data?.backlog) return;
        centeredLiveOnce.current = true;
        const loaded = liveResource.data.backlog;
        const activeSprint = loaded.sprints.find((sprint) => sprintStatus(sprint) === "ACTIVE");
        const sprintStart = dateDay(activeSprint?.start?.slice(0, 10));
        if (Number.isFinite(sprintStart)) {
            setStart(startOfWeek(sprintStart));
            return;
        }
        const scheduledDays = loaded.items
            .map((item) => dateDay(item.plannedStart))
            .filter(Number.isFinite);
        if (scheduledDays.length > 0) {
            setStart(startOfWeek(Math.min(...scheduledDays)));
        }
    }, [live, liveResource.data]);

    const [scale, setScale] = useState("day");
    const [todayJump, setTodayJump] = useState(0);
    const [sprintFilter, setSprintFilter] = useState("");
    const [assigneeFilter, setAssigneeFilter] = useState("");
    const [selection, setSelection] = useState(() => {
        if (!scheduleTaskId || !canEdit) return null;
        const item = backlog.items.find(({ id }) => id === scheduleTaskId);
        return item ? { id: item.id, edit: canScheduleItem(item, backlog.sprints) } : null;
    });
    const selectedId = selection?.id;
    const [hoveredId, setHoveredId] = useState(null);
    const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());
    const [expandedTasks, setExpandedTasks] = useState(() => {
        const linkedItem = scheduleTaskId && canEdit && backlog.items.find(({ id }) => id === scheduleTaskId);
        return new Set(linkedItem?.type === "Subtask" ? [linkedItem.parentId] : []);
    });
    const [notice, setNotice] = useState(null);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [proposalDialogOpen, setProposalDialogOpen] = useState(null);
    const proposalsOpen = canEdit && (backend || live) && (proposalDialogOpen ?? Boolean(openScheduleProposals));
    const [historyPending, setHistoryPending] = useState(false);
    const [historyError, setHistoryError] = useState("");
    const [comparisonNumber, setComparisonNumber] = useState(null);
    const [showCriticalPath, setShowCriticalPath] = useState(false);
    const [criticalPathResponse, setCriticalPathResponse] = useState(null);
    const criticalPathScope = useMemo(() => getCriticalPathScope(backlog.items), [backlog.items]);
    const scopeKey = JSON.stringify(criticalPathScope);
    const hasCriticalPath = canEdit && (live ? Boolean(liveResource.data?.criticalPathResult) : Boolean(remoteSchedule?.dependencies));
    const criticalPathReady = live
        ? !liveResource.loading
        : (hasCriticalPath && criticalPathScope.every(({ id, dependencyIds }) =>
            remoteTasks.has(id) && JSON.stringify(remoteSchedule.dependencies[id] ?? []) === JSON.stringify(dependencyIds)));
    const criticalRevision = live ? (liveResource.data?.revision ?? 1) : remoteSchedule?.revision;
    const impactConfig = !live && canEdit && remoteSchedule?.criticalPathImpact ? {
        slug, scopeKey, revision: criticalRevision, ready: criticalPathReady, updateSnapshot: setRemoteSchedule, error: remoteError,
    } : null;
    const activeCriticalPath = live
        ? (showCriticalPath && liveResource.data?.criticalPathResult ? { result: liveResource.data.criticalPathResult } : null)
        : (showCriticalPath && criticalPathReady
            && criticalPathResponse?.revision === criticalRevision && criticalPathResponse.scopeKey === scopeKey
            ? criticalPathResponse : null);
    const [milestonesVisible, setMilestonesVisible] = useState(() => (initialMilestonesOpen ? true : null));
    const [milestoneEditor, setMilestoneEditor] = useState(null);
    const historyPopoverId = useId();
    const milestoneHeadingId = useId();
    const historyTrigger = useRef(null);
    const historyPopover = useRef(null);
    const taskButtons = useRef(new Map());
    const scrollArea = useRef(null);
    const scheduleFeedback = useRef(null);

    useEffect(() => {
        if (initialMilestonesOpen) setMilestonesVisible(true);
    }, [initialMilestonesOpen]);

    useEffect(() => {
        if (canEdit && openScheduleProposals && !backend && !live && !historyPopover.current?.matches(":popover-open")) {
            // Open through the trigger so the browser uses it as the popover anchor.
            historyTrigger.current?.click();
        }
    }, [backend, live, canEdit, openScheduleProposals]);

    useEffect(() => {
        if (live || !showCriticalPath || !criticalPathReady) return;
        const controller = new AbortController();
        const itemIds = JSON.parse(scopeKey).map(({ id }) => id);
        requestGanttCriticalPath(slug, criticalRevision, itemIds, controller.signal).then((response) => {
            if (controller.signal.aborted) return;
            if (response.snapshot) {
                setRemoteSchedule((previous) => !previous || response.snapshot.revision > previous.revision ? response.snapshot : previous);
            } else {
                setCriticalPathResponse({ ...response, revision: criticalRevision, scopeKey });
            }
        }).catch(() => {
            if (!controller.signal.aborted) setCriticalPathResponse({ error: "Critical path could not be analyzed. Try again.",
                revision: criticalRevision, scopeKey });
        });
        return () => controller.abort();
    }, [live, showCriticalPath, criticalPathReady, criticalRevision, scopeKey, slug]);

    useLayoutEffect(() => {
        const area = scrollArea.current;
        const currentDate = area?.querySelector('[aria-current="date"]');
        if (!todayJump || !currentDate) return;
        const { left, right } = currentDate.getBoundingClientRect();
        const visibleLeft = area.querySelector(`.${styles.taskHeading}`).getBoundingClientRect().right;
        const visibleRight = area.getBoundingClientRect().left + area.clientWidth;
        if (left < visibleLeft) area.scrollLeft += left - visibleLeft;
        else if (right > visibleRight) area.scrollLeft += right - visibleRight;
    }, [todayJump]);

    useEffect(() => {
        if (!backend) return;
        const controller = new AbortController();
        const read = () => ganttWorkItems(readBacklogState(storageEmail, slug, isSampleProject, shared),
            project, members, isSampleProject);
        let refreshCount = 0;
        function refresh() {
            const requestNumber = ++refreshCount;
            const request = ganttWorkItemSignature === null
                ? requestGanttSchedule(slug, { signal: controller.signal })
                : refreshGanttWorkItems(slug, read, controller.signal);
            request.then(({ snapshot, error, status, validationBlocked }) => {
                if (controller.signal.aborted || (readOnlyBackend && requestNumber !== refreshCount)) return;
                if (snapshot) setRemoteSchedule((previous) => !previous || snapshot.revision >= previous.revision ? snapshot : previous);
                if (readOnlyBackend && (status === 401 || status === 403 || status === 404)) setRemoteSchedule(null);
                setRemoteFailure(error ? { message: error, validationBlocked } : null);
                if (validationBlocked) setNotice({ title: "Work item sync blocked.", tone: "error", compact: true });
            }).catch(() => {
                if (!controller.signal.aborted && (!readOnlyBackend || requestNumber === refreshCount)) {
                    setRemoteFailure({ message: "The schedule server is unavailable. Try again." });
                }
            });
        }
        refresh();
        window.addEventListener("online", refresh);
        if (readOnlyBackend) window.addEventListener("focus", refresh);
        return () => {
            controller.abort();
            window.removeEventListener("online", refresh);
            if (readOnlyBackend) window.removeEventListener("focus", refresh);
        };
    }, [backend, readOnlyBackend, slug, ganttWorkItemSignature, storageEmail, isSampleProject, shared, project, members]);

    useEffect(() => {
        if (!notice || selectedId) return;
        const timeout = window.setTimeout(() => setNotice(null), 3000);
        return () => window.clearTimeout(timeout);
    }, [notice, selectedId]);

    useEffect(() => {
        if (live) return undefined;
        const sprintKey = legacySprintStorageKey(storageEmail, slug);
        function sync(event) {
            if (event.storageArea !== (shared ? window.localStorage : window.sessionStorage)
                || (event.key !== storageKey && event.key !== sprintKey && event.key !== null)) return;
            setBacklog(readBacklogState(storageEmail, slug, isSampleProject, shared));
        }
        window.addEventListener("storage", sync);
        return () => window.removeEventListener("storage", sync);
    }, [live, storageEmail, slug, isSampleProject, shared, storageKey]);

    const { items, sprints, deletedItems } = backlog;
    const milestones = useMemo(() => backlog.milestones ?? [], [backlog.milestones]);
    const backendMilestones = Array.isArray(remoteSchedule?.milestones);
    const milestonePickerItems = backendMilestones ? remoteSchedule.tasks.map((task) => ({ ...task, type: "Task" })) : items;
    const history = backlog.scheduleHistory;
    const comparison = canEdit ? history?.versions.find(({ number }) => number === comparisonNumber) : undefined;
    const tasks = items.filter(usesTaskReview);
    const assignees = workItemAssignees(project, members);
    const canEditSchedule = (item) => {
        if (live) {
            return (isLivePm || (isLiveDev && assignees.idFor(item) === userId)) && canScheduleItem(item, sprints);
        }
        return canEdit && canScheduleItem(item, sprints)
            && (!backend || (remoteTasks.has(item.id) && !remoteTasks.get(item.id).closed));
    };
    const keyFor = (item) => (live && (item?.itemKey || item?.key))
        ? (item.itemKey || item.key)
        : `${isSampleProject ? "SCRUM" : project.projectKey}-${item.sequence}`;
    const legacyAssignees = new Set(tasks.filter((item) => item.assignee && !assignees.idFor(item)).map(({ assignee }) => assignee));
    const assigneeKey = (item) => {
        const id = assignees.idFor(item);
        return id ? `member:${id}` : item.assignee ? `legacy:${item.assignee}` : "unassigned";
    };
    const showFullLiveTree = live;
    const primary = tasks.filter((item) => (live
        ? (!assigneeFilter || assigneeKey(item) === assigneeFilter)
        : (canEdit
            ? !assigneeFilter || assigneeKey(item) === assigneeFilter
            : readOnlyBackend ? remoteTasks.has(item.id) : developerId && assignees.idFor(item) === developerId))
        && (!sprintFilter || (sprintFilter === "outside" ? !item.sprint : `sprint:${item.sprint}` === sprintFilter)));
    const primaryIds = new Set(primary.map(({ id }) => id));
    const prerequisiteIds = new Set((canEdit || showFullLiveTree) ? [] : primary.flatMap(({ dependencyIds }) => dependencyIds ?? [])
        .filter((id) => !readOnlyBackend || remoteTasks.has(id)));
    const parentIds = new Set((canEdit || showFullLiveTree) ? primary.filter(({ type }) => type === "Subtask").map(({ parentId }) => parentId) : []);
    const visible = tasks.filter(({ id, type }) => primaryIds.has(id) || prerequisiteIds.has(id)
        || (type === "Task" && parentIds.has(id)));
    const summaries = visible.map((item) => {
        const dependencies = readWorkItemDependencies(item, items, deletedItems);
        const waiting = item.status !== "Done" && dependencyWaitReason(dependencies, keyFor);
        const assigneeId = assignees.idFor(item);
        const person = assignees.byId.get(assigneeId) ?? members.find(({ id }) => id === assigneeId);
        const assignee = person?.displayName || item.assignee;
        const range = scheduleRange(item);
        return {
            item,
            label: keyFor(item),
            approvalLateDays: item.status === "Done" ? actualLateDays(item, today) : 0,
            assignee: assignee || "Unassigned",
            assigneePerson: assignee ? { ...person, displayName: assignee } : null,
            prerequisite: prerequisiteIds.has(item.id) && !primaryIds.has(item.id),
            blocked: item.status !== "Done" && [waiting, item.blockedReason].filter(Boolean).join(" · "),
            range,
            movable: Boolean(range && canEditSchedule(item)),
        };
    });
    const subtasksByParent = groupByMap(summaries.filter(({ item }) => item.type === "Subtask"), ({ item }) => item.parentId);
    const rootRows = (canEdit || showFullLiveTree) ? summaries.filter(({ item }) => item.type !== "Subtask") : summaries;
    const groups = groupByMap(rootRows, ({ item, range }) => {
        if ((canEdit || showFullLiveTree) && !primaryIds.has(item.id) && sprintFilter) {
            return sprintFilter === "outside" ? outsideSprint : sprintFilter.slice("sprint:".length);
        }
        return item.sprint || (range ? outsideSprint : unscheduled);
    });
    const sprintsByName = new Map(sprints.map((sprint) => [sprint.name, sprint]));
    const labels = new Set([...sprints.map(({ name }) => name), ...groups.keys()]);
    labels.delete(outsideSprint);
    labels.delete(unscheduled);
    const rows = [...labels, outsideSprint, unscheduled].flatMap((group) => {
        const groupRows = groups.get(group);
        const collapsed = collapsedGroups.has(group);
        if (!groupRows) return [];
        const sprint = sprintsByName.get(group);
        const sprintRange = sprint && scheduleRange({ plannedStart: sprint.start?.slice(0, 10), plannedEnd: sprint.end?.slice(0, 10) });
        const taskRows = groupRows.flatMap((row) => {
            const children = (canEdit || showFullLiveTree) && row.item.type === "Task" ? subtasksByParent.get(row.item.id) ?? [] : [];
            const expanded = children.length > 0 && expandedTasks.has(row.item.id);
            return [
                { ...row, collapsed, hasSubtasks: children.length > 0, expanded },
                ...children.map((child) => ({ ...child, nested: true, collapsed: collapsed || !expanded })),
            ];
        });
        const count = taskRows.filter((row) => !row.nested || expandedTasks.has(row.item.parentId)).length;
        return [{ group, count, collapsed, sprintRange }, ...taskRows];
    });
    const selectedItem = tasks.find(({ id }) => id === selectedId && (!readOnlyBackend || remoteTasks.has(id)));
    const { days, width } = scales[scale];
    const timelineWidth = days * width;
    const range = { start, end: start + days - 1 };

    function navigate(day) {
        setStart(day);
        if (scrollArea.current) scrollArea.current.scrollLeft = 0;
    }

    function goToToday() {
        if (today < range.start || today > range.end) navigate(startOfWeek(today));
        setTodayJump((previous) => previous + 1);
    }

    function closeDetails() {
        setSelection(null);
        requestAnimationFrame(() => {
            const button = taskButtons.current.get(selectedId);
            if (button && !button.closest("[inert]")) button.focus();
            else taskButtons.current.get(selectedItem?.parentId)?.focus();
        });
    }

    function openDetails(id, edit = false) {
        cancelScheduleFeedback();
        setNotice(null);
        if (edit) {
            const item = tasks.find((task) => task.id === id);
            if (item?.type === "Subtask") setExpandedTasks((previous) => new Set([...previous, item.parentId]));
        }
        setSelection({ id, edit });
    }

    function openMoveConfirmation(move) {
        const item = tasks.find(({ id }) => id === move.original.id);
        if (!item || !canEditSchedule(item)) return;
        cancelScheduleFeedback();
        setNotice(null);
        setSelection({ id: item.id, move });
    }

    function toggleSubtasks(id) {
        setHoveredId(null);
        setExpandedTasks((previous) => {
            const next = new Set(previous);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }

    function toggleGroup(group) {
        setHoveredId(null);
        setCollapsedGroups((previous) => {
            const next = new Set(previous);
            if (next.has(group)) next.delete(group);
            else next.add(group);
            return next;
        });
    }

    function cancelScheduleFeedback() {
        const previous = scheduleFeedback.current;
        if (!previous) return;
        previous.animations.forEach((animation) => animation.cancel());
        delete previous.button.dataset.pressing;
        scheduleFeedback.current = null;
    }

    async function openSchedule(event, id) {
        const button = event.currentTarget;
        cancelScheduleFeedback();
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            button.dataset.pressing = "true";
            const animations = animateGanttSchedule(button);
            scheduleFeedback.current = { button, animations };
            try {
                await Promise.all(animations.map((animation) => animation.finished));
            } catch {
                return;
            }
            if (!button.isConnected || button.closest("[inert]")) {
                cancelScheduleFeedback();
                return;
            }
        }
        openDetails(id, true);
    }

    function canManageSchedule() {
        if (live) return isLivePm;
        const workspace = workspaceList(currentUser.email).find((entry) => entry.slug === slug && entry.status === "ACTIVE");
        const latestProject = workspace && (readProject(currentUser.email, slug) ?? sampleProject(slug));
        return Boolean(canEdit && workspace && isProjectManager(latestProject, workspace, currentUser));
    }

    function withScheduleLock(commit) {
        return shared && navigator.locks ? navigator.locks.request(storageKey, commit) : commit();
    }

    async function publishLiveMilestone(milestone) {
        if (!live || !liveApi || !isLivePm) return "Only the PM can publish milestones.";
        try {
            await liveApi.publishMilestone(milestone);
            liveResource.reload();
            setNotice({ title: `Milestone ${milestone.code} published to Client Portal.`, compact: true });
            return "";
        } catch (err) {
            return err?.message || "Could not publish the milestone.";
        }
    }

    async function saveMilestone(original, values) {
        try {
            if (live) {
                if (!isLivePm || !liveApi) return "Only the PM can manage milestones.";
                const result = await liveApi.saveMilestone(original, values, milestones);
                if (result.error) return result.error;
                liveResource.reload();
                setMilestonesVisible(true);
                const due = dateDay(values.dueDate);
                if (Number.isFinite(due) && (due < range.start || due > range.end)) navigate(startOfWeek(due));
                setNotice({
                    title: result.milestone?.code ? `Milestone ${result.milestone.code} saved.` : "Milestone saved.",
                    compact: true,
                });
                return "";
            }
            if (backendMilestones) {
                if (!canManageSchedule() || !remoteSchedule) return "The server schedule is not available for editing milestones.";
                const { name, description, dueDate, taskIds, acknowledgedTransfers } = values;
                const id = original.milestone?.id;
                const transfers = milestoneTransfers(milestonePickerItems, taskIds, id);
                const { snapshot, error } = await requestGanttSchedule(slug, {
                    change: { action: "milestone", expectedRevision: milestoneEditor.revision, milestoneId: id,
                        name, description, dueDate, taskIds, confirmTransfers: JSON.stringify(transfers) === acknowledgedTransfers },
                });
                if (snapshot) receiveRemoteSchedule(snapshot);
                if (error) return error;
                const saved = snapshot.milestones.find((milestone) => id ? milestone.id === id
                    : !milestones.some((previous) => previous.id === milestone.id));
                setMilestonesVisible(true);
                const due = dateDay(dueDate);
                if (due < range.start || due > range.end) navigate(startOfWeek(due));
                setNotice({ title: saved ? `Milestone ${saved.code} saved.` : "Milestone saved.", compact: true });
                return "";
            }
            return await withScheduleLock(() => {
                if (!canManageSchedule()) return "Only the PM can manage milestones.";
                const latest = readBacklogState(storageEmail, slug, isSampleProject, shared);
                const result = updateMilestone(latest, original, values);
                if (result.error) {
                    setBacklog(latest);
                    return result.error;
                }
                if (!writeBacklogState(storageKey, result.state, shared)) return "The milestone could not be saved. Try again.";
                setBacklog(result.state);
                setMilestonesVisible(true);
                const due = dateDay(result.milestone.dueDate);
                if (due < range.start || due > range.end) navigate(startOfWeek(due));
                setNotice({ title: `Milestone ${result.milestone.code} saved.`, compact: true });
                return "";
            });
        } catch {
            return "The milestone could not be saved. Try again.";
        }
    }

    async function toggleScheduleFreeze(id, frozen) {
        try {
            if (live) {
                const item = items.find((entry) => entry.id === id);
                if (!isLivePm || !liveApi || !item) return "Only the PM can freeze or unfreeze schedules.";
                liveApi.toggleFreeze(id, frozen);
                liveResource.reload();
                setNotice({ title: `Schedule ${frozen ? "frozen" : "unfrozen"} for ${keyFor(item)}.`, compact: true });
                return "";
            }
            if (backend) {
                const item = items.find((entry) => entry.id === id);
                if (!canManageSchedule() || !item || !remoteTasks.has(id)) return "This task’s schedule cannot be frozen or unfrozen.";
                const { snapshot, error } = await requestGanttSchedule(slug, {
                    change: { action: "freeze", taskId: id, expectedRevision: remoteSchedule.revision, frozen },
                });
                if (snapshot) receiveRemoteSchedule(snapshot);
                if (error) return error;
                setNotice({ title: `Schedule ${frozen ? "frozen" : "unfrozen"} for ${keyFor(item)}.`, compact: true });
                return "";
            }
            return await withScheduleLock(() => {
                if (!canManageSchedule()) return "Only the PM can freeze or unfreeze schedules.";
                const latest = readBacklogState(storageEmail, slug, isSampleProject, shared);
                const item = latest.items.find((entry) => entry.id === id && usesTaskReview(entry));
                setBacklog(latest);
                if (!item || !canToggleScheduleFreeze(item, latest.sprints)) return "This task’s schedule cannot be frozen or unfrozen.";
                if (Boolean(item.scheduleFrozen) === frozen) return "";
                const next = { ...latest, items: latest.items.map((entry) => entry === item ? { ...item, scheduleFrozen: frozen } : entry) };
                if (!writeBacklogState(storageKey, next, shared)) return "The schedule lock could not be saved. Try again.";
                setBacklog(next);
                setNotice({ title: `Schedule ${frozen ? "frozen" : "unfrozen"} for ${keyFor(item)}.`, compact: true });
                return "";
            });
        } catch {
            return "The schedule lock could not be saved. Try again.";
        }
    }

    async function updateHistory(baselineNumber) {
        setHistoryPending(true);
        setHistoryError("");
        try {
            if (live) {
                if (baselineNumber != null) {
                    if (!isLivePm || !liveApi) {
                        setHistoryError("Only the PM can manage schedule history.");
                        return false;
                    }
                    const problem = liveApi.setBaseline(baselineNumber);
                    if (problem) {
                        setHistoryError(problem);
                        return false;
                    }
                    liveResource.reload();
                }
                return true;
            }
            if (backend) {
                if (baselineNumber != null && (!remoteSchedule || !canManageSchedule())) {
                    setHistoryError("The server schedule is not available to set a baseline.");
                    return false;
                }
                const change = baselineNumber == null ? undefined
                    : { action: "baseline", expectedRevision: remoteSchedule.revision, version: baselineNumber };
                const { snapshot, error } = await requestGanttSchedule(slug, { change });
                if (snapshot) receiveRemoteSchedule(snapshot);
                setHistoryError(error ?? "");
                return Boolean(snapshot && !error);
            }
            const problem = await withScheduleLock(() => {
                if (!canManageSchedule()) return "Only the PM can manage schedule history.";
                const latest = readBacklogState(storageEmail, slug, isSampleProject, shared);
                const saved = latest.scheduleHistory;
                let nextHistory = saved ?? initialScheduleHistory(latest.items, keyFor, new Date().toISOString());
                if (baselineNumber != null) {
                    if (nextHistory.baselineVersion != null) {
                        setBacklog(latest);
                        return "A baseline has already been set.";
                    }
                    if (!nextHistory.versions.some(({ number, entries }) => number === baselineNumber && entries.length)) {
                        return "Choose a version with scheduled tasks.";
                    }
                    nextHistory = { ...nextHistory, baselineVersion: baselineNumber, baselineSetAt: new Date().toISOString(),
                        baselineSetBy: currentUser.displayName || currentUser.email };
                }
                const next = { ...latest, scheduleHistory: nextHistory };
                if (nextHistory !== saved && !writeBacklogState(storageKey, next, shared)) return "Schedule history could not be saved. Try again.";
                setBacklog(next);
                return "";
            });
            setHistoryError(problem);
            return !problem;
        } catch {
            setHistoryError("Schedule history could not be saved. Try again.");
            return false;
        } finally {
            setHistoryPending(false);
        }
    }

    function receiveRemoteSchedule(snapshot) {
        setRemoteSchedule((previous) => !previous || snapshot.revision >= previous.revision ? snapshot : previous);
        setRemoteFailure(null);
    }

    async function saveSchedule(original, dates, { review, acknowledgedKey, impactRevision }, { keepViewport = false, compactNotice = false } = {}) {
        if (live) {
            if (!liveApi || !canEditSchedule(original)) return "Only the PM or assigned developer can update task dates.";
            if (original.scheduleFrozen) return "This schedule is frozen.";
            const nextRange = scheduleRange(dates);
            if (!nextRange) return "Enter valid planned dates.";
            if (review?.requiresAcknowledgement && acknowledgedKey !== review.key) return "Confirm the warnings before saving.";
            if (original.plannedStart === dates.plannedStart && original.plannedEnd === dates.plannedEnd) return "";
            try {
                await liveApi.updateTaskDates(original, dates);
                liveResource.reload();
                if (!keepViewport) navigate(startOfWeek(nextRange.start));
                setNotice({ title: `Schedule saved for ${keyFor(original)}.`, compact: compactNotice });
                return "";
            } catch (err) {
                return err?.message || "The schedule could not be saved. Try again.";
            }
        }
        const commit = async () => {
            if (!canManageSchedule()) return "Only the PM can edit the schedule.";
            const latestLocal = readBacklogState(storageEmail, slug, isSampleProject, shared);
            const latest = backend ? applyGanttSchedule(latestLocal, remoteSchedule) : latestLocal;
            const item = latest.items.find(({ id }) => id === original.id);
            if (item?.scheduleFrozen) {
                setBacklog(latestLocal);
                return "This schedule is frozen.";
            }
            if (!item || !canScheduleItem(item, latest.sprints)) return "This task can no longer be scheduled.";
            if (item.plannedStart !== original.plannedStart || item.plannedEnd !== original.plannedEnd) {
                setBacklog(latestLocal);
                return "The schedule changed. Review the latest dates before saving.";
            }
            const nextRange = scheduleRange(dates);
            if (!nextRange) return "Enter valid planned dates.";
            const currentReview = reviewScheduleChange(item, nextRange, latest, keyFor, assignees);
            if (currentReview.key !== review.key) {
                setBacklog(latestLocal);
                if (JSON.stringify(currentReview.warnings) !== JSON.stringify(review.warnings)) {
                    return "Schedule warnings changed. Review them before saving.";
                }
                if (JSON.stringify(currentReview.dependency) !== JSON.stringify(review.dependency)) {
                    return "Dependency impact changed. Review it before saving.";
                }
                if (JSON.stringify(currentReview.impact) !== JSON.stringify(review.impact)) {
                    return "Milestone impact changed. Review it before saving.";
                }
                if (JSON.stringify(currentReview.capacity) !== JSON.stringify(review.capacity)) {
                    return "Capacity impact changed. Review it before saving.";
                }
                return "Project planned finish changed. Review it before saving.";
            }
            if (currentReview.requiresAcknowledgement && acknowledgedKey !== currentReview.key) return "Confirm the warnings before saving.";
            if (item.plannedStart === dates.plannedStart && item.plannedEnd === dates.plannedEnd) return "";
            if (backend) {
                if (!remoteSchedule || !canEditSchedule(item)) return "The server schedule is not available for this task.";
                if (impactConfig && (impactRevision !== remoteSchedule.revision
                    || scopeKey !== JSON.stringify(getCriticalPathScope(latestLocal.items)))) {
                    return "The schedule changed. Review the latest critical path impact before saving.";
                }
                const { snapshot, error } = await requestGanttSchedule(slug, {
                    change: { taskId: item.id, expectedRevision: remoteSchedule.revision, ...dates },
                });
                if (snapshot) receiveRemoteSchedule(snapshot);
                if (error) {
                    if (snapshot) {
                        const refreshed = applyGanttSchedule(latestLocal, snapshot);
                        const refreshedItem = refreshed.items.find((entry) => entry.id === item.id);
                        if (refreshedItem && !refreshedItem.scheduleFrozen) {
                            const nextReview = reviewScheduleChange(refreshedItem, nextRange, refreshed, keyFor, assignees);
                            if (JSON.stringify(nextReview.impact) !== JSON.stringify(currentReview.impact)) {
                                return "Milestone impact changed. Review it before saving.";
                            }
                            if (JSON.stringify(nextReview.project) !== JSON.stringify(currentReview.project)) {
                                return "Project planned finish changed. Review it before saving.";
                            }
                            if (JSON.stringify(nextReview.capacity) !== JSON.stringify(currentReview.capacity)) {
                                return "Capacity impact changed. Review it before saving.";
                            }
                        }
                    }
                    return error;
                }
            } else {
                const savedAt = new Date().toISOString();
                const nextItems = latest.items.map((entry) => entry === item ? { ...item, ...dates } : entry);
                const previous = latest.scheduleHistory ?? initialScheduleHistory(latest.items, keyFor, savedAt);
                const next = { ...latest, items: nextItems, scheduleHistory: appendScheduleVersion(previous, nextItems,
                    keyFor, savedAt, currentUser.displayName || currentUser.email) };
                if (!writeBacklogState(storageKey, next, shared)) return "The schedule could not be saved. Try again.";
                setBacklog(next);
            }
            if (!keepViewport) navigate(startOfWeek(nextRange.start));
            setNotice({ title: `Schedule saved for ${keyFor(item)}.`, compact: compactNotice });
            return "";
        };
        return withScheduleLock(commit);
    }

    const handleLiveProposalRequest = useCallback(
        (action, payload) => {
            if (!liveApi) return Promise.resolve({ error: "Live Gantt adapter unavailable." });
            return liveApi.handleProposalRequest(action, payload, {
                items,
                milestones,
                keyFor: (item) => (item?.itemKey || item?.key || `${project.projectKey}-${item?.sequence}`),
                versionNumber: liveResource.data?.scheduleVersionNumber ?? 1,
                onApplied: () => liveResource.reload(),
            });
        },
        [liveApi, items, milestones, project.projectKey, liveResource],
    );

    const canBrowseMilestones = canEdit || live || (backendMilestones && milestones.length > 0);
    const reviewSlug = !live && canEdit && remoteSchedule?.milestoneReviews ? slug : undefined;
    const showMilestones = canBrowseMilestones && (milestonesVisible ?? (Boolean(initialMilestonesOpen) || milestones.length > 0));
    const editMilestone = canEdit && (live || !backend || remoteSchedule)
        ? (milestone) => setMilestoneEditor({ milestone, revision: remoteSchedule?.revision }) : undefined;

    function toggleMilestones(event) {
        animateGanttPress(event.currentTarget);
        setMilestonesVisible(!showMilestones);
    }

    return (
        <main className={styles.page} aria-label="Gantt" onPointerDownCapture={(event) => {
            const control = event.target.closest("input, select, textarea")
                ?? event.target.closest("label")?.control;
            if (!control?.matches(":is(input:not([type=checkbox], [type=radio]), select, textarea):enabled")) return;
            control.setAttribute("data-pointer-focus", "");
            requestAnimationFrame(() => {
                if (!control.matches(":focus-within")) control.removeAttribute("data-pointer-focus");
            });
        }} onBlurCapture={(event) => event.target.removeAttribute("data-pointer-focus")}>
            <section className={styles.schedule} aria-label={canEdit || live ? "Project schedule" : "My Tasks"}>
                {remoteError && !remoteFailure?.validationBlocked && <p className={styles.error} role="alert">{remoteError}</p>}
                <div className={styles.toolbar}>
                    <div className={styles.toolbarLayout}>
                        <GanttCalendarControls range={range} today={today} todayStart={startOfWeek(today)} onNavigate={navigate} onToday={goToToday} />
                        <div className={styles.filters}>
                            {!canEdit && !live && <span className={styles.roleBadge}>My Tasks</span>}
                            {live && !canEdit && <span className={styles.roleBadge}>{t(isLiveDev ? "Developer schedule" : "Read-only schedule")}</span>}
                            {live && isLivePm && planningHref && (
                                <Link href={planningHref} className={`devsphere-button ${backlogStyles.filterTrigger} ${styles.planningLink}`}>
                                    <Sparkles size={15} aria-hidden="true" /> {t("AI Planning")}
                                </Link>
                            )}
                            {canEdit && <>
                                <button type="button" ref={historyTrigger} className={`devsphere-button ${backlogStyles.filterTrigger} ${styles.historyTrigger}`}
                                    popoverTarget={historyPopoverId} aria-haspopup="dialog" aria-expanded={historyOpen}>
                                    <History size={16} aria-hidden="true" /> Schedule history
                                </button>
                                {comparison && <div className={styles.comparisonLegend} role="group" aria-label="Schedule comparison legend">
                                    <span className={styles.currentLegend}>Current</span>
                                    <span className={styles.baselineLegend}>{comparison.number === history.baselineVersion ? "Baseline" : `v${comparison.number}`}</span>
                                </div>}
                                <div id={historyPopoverId} ref={historyPopover} popover="auto" role="dialog" aria-label="Schedule history"
                                    className={styles.historyPanel} onToggle={(event) => {
                                        const opened = event.currentTarget.matches(":popover-open");
                                        setHistoryOpen(opened);
                                        if (opened && (live || backend || !openScheduleProposals)) void updateHistory();
                                    }}>
                                    {historyOpen && <GanttHistoryPanel history={history} currentEntries={scheduleEntries(items, keyFor)}
                                        proposalsUnavailable={openScheduleProposals && !backend && !live}
                                        committedDeadline={project.committedDeadline}
                                        projectFinish={live || !backend || remoteSchedule ? projectPlannedFinish(items) : null}
                                        forecast={live ? liveResource.data?.forecast : remoteSchedule?.forecast}
                                        onOpenProposals={(live || remoteSchedule?.scheduleProposals) ? () => {
                                            historyPopover.current?.hidePopover();
                                            setProposalDialogOpen(true);
                                        } : null}
                                        criticalPath={{ shown: showCriticalPath, result: activeCriticalPath?.result,
                                            error: activeCriticalPath?.error ?? (!criticalPathReady ? remoteError : "") }}
                                        onToggleCriticalPath={hasCriticalPath ? () => {
                                            setCriticalPathResponse(null);
                                            setShowCriticalPath((shown) => !shown);
                                        } : null}
                                        comparison={comparisonNumber} pending={historyPending} error={historyError}
                                        onBaseline={updateHistory}
                                        onCompare={(number) => {
                                            setComparisonNumber(number);
                                            historyPopover.current?.hidePopover();
                                        }} />}
                                </div>
                            </>}
                            <GanttFilters
                                sprint={{ label: "Sprint", value: sprintFilter, onChange: setSprintFilter,
                                    options: [
                                        ...sprints.map(({ name }) => ({ value: `sprint:${name}`, label: name })),
                                        { value: "outside", label: "Outside sprint" },
                                    ] }}
                                assignee={(canEdit || live) ? { label: "Assignee", value: assigneeFilter, onChange: setAssigneeFilter,
                                    options: [
                                        ...assignees.choices.map((person) => ({
                                            value: `member:${person.id}`, label: person.displayName || person.email, person,
                                        })),
                                        ...[...legacyAssignees].map((name) => ({ value: `legacy:${name}`, label: name })),
                                        { value: "unassigned", label: "Unassigned" },
                                    ] } : null} />
                            <GanttTimeScale value={scale} onChange={(value) => { setScale(value); navigate(start); }} />
                        </div>
                    </div>
                </div>
                <div className={styles.chartFrame}>
                    {rows.length > 0 || showMilestones ? <div ref={scrollArea} className={styles.scrollArea} tabIndex={0} aria-label="Task schedule timeline"
                        onScroll={(event) => hideAssigneeNotes(event.currentTarget)}>
                        <div className={styles.grid} style={{ "--row-height": `${rowHeight}px`, "--group-height": `${groupHeight}px`,
                            "--timeline-width": `${timelineWidth}px` }}>
                            <div className={styles.tasks}>
                                <div className={styles.taskHeading}>Work item
                                    {canBrowseMilestones && <button type="button" className={`devsphere-button ${styles.milestoneButton} ${styles.milestoneToggle}`}
                                        aria-expanded={showMilestones} aria-controls={showMilestones ? milestoneHeadingId : undefined}
                                        onClick={toggleMilestones}>Milestones</button>}
                                </div>
                                {showMilestones && <GanttMilestoneHeading milestones={milestones} items={tasks} keyFor={keyFor}
                                    id={milestoneHeadingId} onTask={openDetails} onEdit={editMilestone}
                                    onPublish={live && isLivePm ? publishLiveMilestone : undefined}
                                    live={live} autoOpen={Boolean(initialMilestonesOpen)} reviewSlug={reviewSlug}
                                    onCreate={editMilestone && (() => editMilestone(null))} />}
                                {rows.map((row) => {
                                    if (row.group) return (
                                        <button type="button" key={`group:${String(row.group)}`} className={styles.group}
                                            aria-expanded={!row.collapsed} onClick={() => toggleGroup(row.group)}>
                                            <span>{row.group.description ?? row.group}</span>
                                            <span className={styles.groupCount}>{row.count}</span>
                                            <ChevronDown size={15} aria-hidden="true" />
                                        </button>
                                    );
                                    const remoteTask = remoteTasks.get(row.item.id);
                                    const canToggleFreeze = canEdit && canToggleScheduleFreeze(row.item, sprints)
                                        && (live || !backend || (remoteTask && !remoteTask.closed));
                                    return <div key={row.item.id} className={styles.taskRow} data-selected={row.item.id === selectedId}
                                        data-collapsed={row.collapsed} data-type={row.item.type} data-status={row.item.status} inert={row.collapsed}
                                        data-highlighted={row.item.id === hoveredId} data-nested={Boolean(row.nested)}
                                        onPointerEnter={() => setHoveredId(row.item.id)} onPointerLeave={() => setHoveredId(null)}>
                                        <GanttIssueIcon type={row.item.type} label={row.label} isRowHovered={row.item.id === hoveredId} />
                                        <button type="button" className={styles.taskButton}
                                            ref={(button) => { if (button) taskButtons.current.set(row.item.id, button); else taskButtons.current.delete(row.item.id); }}
                                            onFocus={(event) => {
                                                if (event.currentTarget.matches(":focus-visible")) showAssigneeNote(event.currentTarget.querySelector("[data-assignee-avatar]"));
                                            }}
                                            onBlur={(event) => hideAssigneeNotes(event.currentTarget)}
                                            onKeyDown={(event) => { if (event.key === "Escape") hideAssigneeNotes(event.currentTarget); }}
                                            onClick={(event) => {
                                                hideAssigneeNotes(event.currentTarget);
                                                openDetails(row.item.id);
                                            }}>
                                            <span className={styles.taskIdentity}><small>{row.label}</small>
                                                <strong title={row.item.title}>{row.item.title}</strong>
                                            </span>
                                            <span className={styles.taskMeta}>
                                                <GanttAssigneeAvatar name={row.assignee} person={row.assigneePerson} />
                                                <span className={styles.taskStatus}>{row.item.status || "To do"}</span>
                                                {row.blocked && <span className={styles.blockedBadge}>Blocked</span>}
                                                {row.prerequisite && " · Depends on"}
                                            </span>
                                            <span className={styles.mobileDates}>{scheduleLabel(row.range, true)}
                                                {row.item.scheduleFrozen && <span className={styles.mobileFrozen}> · Schedule frozen</span>}
                                            </span>
                                        </button>
                                        {row.hasSubtasks && <button type="button" className={styles.subtaskToggle}
                                            aria-label={`Subtasks of ${row.label}`} aria-expanded={row.expanded}
                                            onClick={() => toggleSubtasks(row.item.id)}>
                                            <ChevronDown size={14} aria-hidden="true" />
                                        </button>}
                                        {(canEditSchedule(row.item) || canToggleFreeze) && (
                                            <GanttScheduleButton label={row.label} scheduled={Boolean(row.range)}
                                                frozen={row.item.scheduleFrozen} onClick={(event) => openSchedule(event, row.item.id)} />
                                        )}
                                        {canToggleFreeze && <GanttTaskMenu label={row.label} frozen={row.item.scheduleFrozen}
                                            onToggleFreeze={(frozen) => toggleScheduleFreeze(row.item.id, frozen)} />}
                                    </div>;
                                })}
                            </div>
                            <Timeline rows={rows} start={start} scale={scale} timelineWidth={timelineWidth} today={today} todayJump={todayJump} selectedId={selectedId}
                                hoveredId={hoveredId} move={selection?.move} onHover={setHoveredId} onSelect={openDetails}
                                onMove={openMoveConfirmation} onShift={setStart} comparison={comparison} criticalAnalysis={activeCriticalPath?.result?.analysis}
                                milestones={showMilestones ? milestones : null}
                                milestoneTasks={tasks} keyFor={keyFor} onEditMilestone={editMilestone}
                                onPublishMilestone={live && isLivePm ? publishLiveMilestone : undefined} live={live} reviewSlug={reviewSlug} />
                        </div>
                    </div> : <div className={styles.empty}><div>
                        {(live && liveResource.loading) || (readOnlyBackend && !remoteSchedule)
                            ? !remoteError && <p role="status">Loading your schedule…</p>
                            : <p>{tasks.length && (canEdit || live || sprintFilter || assigneeFilter) ? "No tasks match these filters."
                                : (canEdit || live) ? "Add a task in Backlog to start scheduling." : "No tasks are assigned to you yet."}</p>}
                        {canBrowseMilestones && <button type="button" className={`devsphere-button ${styles.milestoneButton}`}
                            aria-expanded={false} onClick={toggleMilestones}>Milestones</button>}
                    </div></div>}
                </div>
            </section>
            {notice && !selectedId && <ProjectToast title={notice.title} compact={notice.compact}
                tone={notice.tone ?? "success"} onDismiss={() => setNotice(null)} />}
            {proposalsOpen && <GanttScheduleProposals slug={slug} revision={criticalRevision} ready={criticalPathReady}
                available={live ? Boolean(liveResource.data) : Boolean(remoteSchedule?.scheduleProposals)}
                loading={live ? liveResource.loading : (!remoteSchedule && !remoteError)}
                scheduleError={remoteError} allowApply={live ? isLivePm : remoteSchedule?.applyScheduleProposal}
                committedDeadline={project.committedDeadline}
                liveRequest={live ? handleLiveProposalRequest : undefined}
                itemIds={criticalPathScope.map(({ id }) => id)} onSnapshot={receiveRemoteSchedule}
                onNotice={(title) => setNotice({ title, compact: true })}
                tasks={items.filter(usesTaskReview).map((item) => ({
                    id: item.id, key: keyFor(item), title: item.title, start: item.plannedStart ?? null,
                    end: item.plannedEnd ?? null, locked: !canEditSchedule(item),
                }))}
                onClose={() => {
                    setProposalDialogOpen(false);
                    requestAnimationFrame(() => historyTrigger.current?.focus());
                }} />}
            {canEdit && milestoneEditor && <GanttMilestoneDialog milestone={milestoneEditor.milestone}
                milestones={milestones} items={milestonePickerItems} keyFor={(item) => item.key ?? keyFor(item)} onSave={saveMilestone}
                onClose={() => setMilestoneEditor(null)} />}
            {selectedItem && !selection.edit && !selection.move && <ProjectBacklog key={selectedItem.id}
                workspaceId={workspaceId} projectId={projectId} userId={userId} roles={roles}
                currentUser={currentUser} storageEmail={storageEmail} shared={shared} slug={slug} project={project}
                members={members} canEdit={canEdit} isSampleProject={isSampleProject} linkedTaskId={selectedItem.id}
                focusLinkedComments={false} onDrawerClose={closeDetails}
                onBacklogChange={live ? () => liveResource.reload() : setBacklog} localGantt={localBackend} />}
            {selectedItem && selection.edit && (canEdit || (live && canEditSchedule(selectedItem)))
                && (canEditSchedule(selectedItem) || selectedItem.scheduleFrozen) &&
                <ScheduleDialog key={selectedItem.id} item={selectedItem} keyFor={keyFor} backlog={backlog} assignees={assignees}
                    impactConfig={impactConfig} onClose={closeDetails} onSave={saveSchedule} />}
            {selection?.move && <GanttMoveDialog key={selection.id} move={selection.move} item={selectedItem}
                backlog={backlog} keyFor={keyFor} assignees={assignees}
                canEdit={canEdit || (live && Boolean(selectedItem && canEditSchedule(selectedItem)))}
                impactConfig={impactConfig} onClose={closeDetails}
                onSave={(original, dates, confirmation) => saveSchedule(original, dates, confirmation,
                    { keepViewport: true, compactNotice: true })} />}
        </main>
    );
}
