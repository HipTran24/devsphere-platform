"use client";

import { Activity, AlignLeft, ArrowLeft, ArrowUpRight, CalendarDays, CalendarRange, Check, CheckCircle2, ChevronDown, ChevronRight,
    Clock3, Ellipsis, Flag, GitPullRequest, IterationCw, Link2, ListChecks, ListFilter, ListTree, MessageSquare, Minus, Play, Plus, Search,
    TriangleAlert, User, UserRound, X } from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { formatLocaleDate, formatLocaleDateTime, formatLocaleNumber } from "../../appearance/locale";
import { isAuthMock } from "../../auth/api";
import { readDemoValue, writeDemoValue } from "../../auth/demo-store";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import {
    demoPeopleByName, dependencyDemoDeveloperEmail, isProjectManager, projectMemberRole, readProject, shareDevSphereDependencyDemo, workspaceList,
} from "../../workspace-home/demo-workspaces";
import { backlogStorageKey, legacySprintStorageKey, readBacklogState, writeBacklogState } from "./sample-backlog";
import {
    addDevSphereBoardSamples, addDevSphereDependencySample, addDevSphereInvitationCriterionSample, addDevSphereReviewCriterionSample, addDevSphereSubtaskCriterionSamples,
    addDevSphereSubtaskSamples, addDevSphereReviewedCriterionSamples, needsDevSphereInvitationCriterionSample, needsDevSphereReviewedCriterionSamples,
    needsDevSphereSubtaskCriterionMigration,
    needsDevSphereDependencySample,
} from "./devsphere-board-samples";
import { completionPreview, sprintPoints, sprintStatus, sprintWork, startSprintError } from "./sprint-lifecycle";
import { assigneeCapacityForecast, capacityEstimateModes, capacityHours, currentAssigneeCapacity, sprintCapacity, sprintCapacityWarnings, sprintCarryoverIds } from "./sprint-capacity";
import { AvailableHoursForm, CapacityEstimateChoices } from "./SprintCapacityControls";
import { applyCriterionAction, applyDefinitionOfDone, applyTaskReviewAction, boardDropAction, boardDropError,
    criterionStatus, requiredSubmissionKind, taskStatuses, usesTaskReview } from "./task-review";
import { applyTaskGitHubChange, canEditTaskGitHub, usesGitHubDemo } from "./task-github";
import TaskGitHubPanel from "./TaskGitHubPanel";
import ProjectBoard from "./ProjectBoard";
import BoardRules from "./BoardRules";
import useResource from "../../governance/useResource";
import QuickCreate from "./QuickCreate";
import { migrateWorkItemAssignees, workItemAssignees, workItemAssignmentEntry } from "./work-item-assignees";
import { workItemIcons as icons, workItemTypes as types } from "./work-item-types";
import { priorityIcons } from "./work-item-priority";
import { isWorkItemOverdue } from "./work-item-dates";
import { restoreWorkItem, softDeleteWorkItem } from "./work-item-deletion";
import { applyWorkItemParent, childWorkSections, parentWorkTypes } from "./work-item-hierarchy";
import TaskAcceptanceCriteria, { SubtaskCriterionSummary } from "./TaskAcceptanceCriteria";
import TaskProgress, { TaskProgressHistory } from "./TaskProgress";
import { applyTaskProgress, canUpdateTaskProgress } from "./task-progress";
import TaskComments from "./TaskComments";
import { applyTaskComment, taskMentionMembers } from "./task-comments";
import WorkDetailPicker from "./WorkDetailPicker";
import WorkItemDependencies from "./WorkItemDependencies";
import { applyWorkItemDependency, canManageDependencies, dependencyWaitReason, hasUnfinishedDependencies,
    readWorkItemDependencies, removeWorkItemDependencies } from "./work-item-dependencies";
import StoryPointsInput from "./StoryPointsInput";
import { WorkItemActionMenu, WorkItemAssigneeOptions, WorkItemPriorityOptions } from "./WorkItemCardMenus";
import { TaskDefinitionOfDone, TaskReviewControls, TaskReviewEvidence, TaskReviewHistory } from "./TaskReviewControls";
import { actualLateDays } from "../gantt/gantt-schedule";
import { usesGanttBackend } from "../gantt/gantt-backend";
import { ganttWorkItems, refreshGanttWorkItems } from "../gantt/gantt-work-items";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import ProjectAIAction from "../ai/ProjectAIAction";
import { projectHref } from "../project-routes";
import LiveSprintsView from "./LiveSprintsView";
import {
    createLiveBacklogApi,
    mapLiveBacklogState,
    normalizeLiveMembers,
    resolveLiveCurrentUser,
    toBackendWorkStatus,
} from "./live-backlog-adapter";
import shared from "../requirements/ProjectRequirements.module.css";
import styles from "./ProjectBacklogTree.module.css";
import boardStyles from "./ProjectBoard.module.css";

function groupByKey(list, getKey) {
    const map = new Map();
    for (const entry of list) {
        const key = getKey(entry);
        const bucket = map.get(key) ?? [];
        bucket.push(entry);
        map.set(key, bucket);
    }
    return map;
}

const movableTypes = [...types, "Bug"];
const boardTypes = ["Task", "Bug", "Story", "Epic"];
const customSprintDuration = { value: "custom", label: "Custom" };
const sprintDurations = [1, 2, 3, 4].map((weeks) => ({
    value: String(weeks),
    label: `${weeks} ${weeks === 1 ? "week" : "weeks"}`,
}));

const sprintTimeOptions = Array.from({ length: 48 }, (_, index) => {
    const hour = String(Math.floor(index / 2)).padStart(2, "0");
    return `${hour}:${index % 2 ? "30" : "00"}`;
});

function formatSprintTime(value) {
    if (!value) return "";
    const [hour, minute] = value.split(":");
    const hours = Number(hour);
    return `${hours % 12 || 12}:${minute} ${hours < 12 ? "AM" : "PM"}`;
}

function parseSprintTime(value) {
    const match = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i.exec(value.trim());
    if (!match) return "";
    const [, hour, minute, period] = match;
    const hours = Number(hour);
    if (Number(minute) > 59 || (period ? hours < 1 || hours > 12 : hours > 23)) return "";
    const normalized = period ? hours % 12 + (period.toUpperCase() === "PM" ? 12 : 0) : hours;
    return `${String(normalized).padStart(2, "0")}:${minute}`;
}

function SprintTimeField({ label, value, onChange, readOnly = false, required }) {
    const menuId = useId();
    const input = useRef(null);
    const menu = useRef(null);
    const trigger = useRef(null);
    const [draft, setDraft] = useState(null);

    return (
        <div className={styles.sprintTimeField}>
            <input
                ref={input}
                type="text"
                aria-label={label}
                autoComplete="off"
                placeholder={readOnly ? "—" : "Select time"}
                value={readOnly ? formatSprintTime(value) : draft ?? formatSprintTime(value)}
                readOnly={readOnly}
                required={required}
                onChange={(event) => {
                    const text = event.target.value;
                    const parsed = parseSprintTime(text);
                    event.target.setCustomValidity(text && !parsed ? "Enter a time such as 9:30 AM or 14:30." : "");
                    setDraft(text);
                    onChange(parsed);
                }}
                onBlur={(event) => {
                    if (event.target.validity.valid) setDraft(null);
                }}
            />
            {readOnly ? (
                <Clock3 className={styles.sprintTimeIcon} size={14} aria-hidden="true" />
            ) : (
                <>
                    <button ref={trigger} type="button" className={styles.sprintTimeTrigger} popoverTarget={menuId} aria-label={`Choose ${label.toLowerCase()}`}>
                        <Clock3 size={14} aria-hidden="true" />
                    </button>
                    <div id={menuId} ref={menu} popover="auto" className={styles.sprintTimeMenu} role="group" aria-label={label}>
                        {sprintTimeOptions.map((time) => (
                            <button key={time} type="button" aria-pressed={time === value} onClick={() => {
                                input.current.setCustomValidity("");
                                onChange(time);
                                setDraft(null);
                                menu.current.hidePopover();
                                trigger.current.focus();
                            }}>
                                {formatSprintTime(time)}
                            </button>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}
const statuses = ["To do", "In progress", "Done"];
const filters = { assignee: "Assignee", status: "Status", type: "Work type", sprint: "Sprint", attention: "Attention" };
const emptyFilters = { assignee: [], status: [], type: [], sprint: [], attention: [] };
const backlogFilterTypes = [...movableTypes, "Subtask"];
const dependencyKeyList = new Intl.ListFormat("en", { type: "conjunction" });
const workItemDragType = "application/x-devsphere-work-item";

function isProductBacklogItem(item) {
    return !item.sprint && movableTypes.includes(item.type);
}

function readSequence(key, persistent) {
    return (persistent ? readDemoValue(key, true) : null) ?? readDemoValue(key) ?? 0;
}

function nextSequence(items, storageKey, persistent) {
    const lastDeleted = readSequence(`${storageKey}:lastSequence`, persistent);
    return items.reduce((largest, item) => Math.max(largest, item.sequence), lastDeleted) + 1;
}

function readCurrentProjectAccess(user, slug) {
    const workspace = workspaceList(user.email).find((entry) => entry.slug === slug && entry.status === "ACTIVE");
    const project = workspace && readProject(user.email, slug);
    const members = workspace?.members ?? [];
    const member = members.find((entry) => entry.status === "ACTIVE" && entry.email?.toLowerCase() === user.email.toLowerCase());
    return { project, members, member, isManager: isProjectManager(project, workspace, user) };
}

function BacklogFilters({ options, selection, onChange, assigneeFilters, onOpenDeleted }) {
    const { t } = useLocale();
    const [field, setField] = useState("assignee");
    const [query, setQuery] = useState("");
    const root = useRef(null);
    const total = Object.values(selection).reduce((sum, values) => sum + values.length, 0);
    const label = filters[field];
    const fieldOptions = options[field];
    const labelFor = (value) => field === "assignee" ? assigneeFilters.get(value)?.displayName || "Unassigned" : value;
    const search = query.trim().toLowerCase();
    const matches = fieldOptions.filter((value) => labelFor(value).toLowerCase().includes(search)
        || (field === "assignee" && assigneeFilters.get(value)?.email?.toLowerCase().includes(search)));

    useEffect(() => {
        function closeOutside(event) {
            if (root.current.open && !root.current.contains(event.target)) root.current.open = false;
        }
        document.addEventListener("pointerdown", closeOutside);
        return () => document.removeEventListener("pointerdown", closeOutside);
    }, []);

    return (
        <details ref={root} className={styles.filters} onKeyDown={(event) => {
            if (event.key === "Escape" && root.current.open) {
                root.current.open = false;
                root.current.querySelector("summary").focus();
            }
        }}>
            <summary className={`devsphere-button ${styles.filterTrigger}`}>
                <ListFilter size={16} aria-hidden="true" /> {t("Filters")}
                {total > 0 && <span className={styles.filterCount} aria-label={`${total} selected filters`}>{total}</span>}
            </summary>
            <div className={styles.filterMenu}>
                <div className={styles.filterGroups} role="group" aria-label="Filter fields">
                    {Object.entries(filters).filter(([key]) => Object.hasOwn(options, key)).map(([key, title]) => (
                        <button key={key} type="button" aria-pressed={field === key} onClick={() => {
                            setField(key);
                            setQuery("");
                        }}>
                            {title}
                        </button>
                    ))}
                </div>
                <div className={styles.filterValues} role="group" aria-label={`${label} options`}>
                    <label className={styles.filterSearch}>
                        <Search size={15} aria-hidden="true" />
                        <input type="search" aria-label={`Search ${label.toLowerCase()}`} placeholder={`Search ${label.toLowerCase()}…`} value={query} onChange={(event) => setQuery(event.target.value)} />
                    </label>
                    <div className={styles.filterOptions}>
                        {matches.map((value) => {
                            const person = field === "assignee" ? assigneeFilters.get(value) : null;
                            return (
                                <label key={value} className={styles.filterOption}>
                                    <input type="checkbox" checked={selection[field].includes(value)} onChange={(event) => {
                                        const values = event.target.checked ? [...selection[field], value] : selection[field].filter((item) => item !== value);
                                        onChange({ ...selection, [field]: values });
                                    }} />
                                    {person && <span className={styles.assignee} style={avatarStyle(person)} aria-hidden="true">{avatarInitials(person.displayName)}</span>}
                                    {person?.showEmail ? (
                                        <span className={styles.assigneeIdentity}>
                                            <span>{person.displayName}</span>
                                            <small className={styles.assigneeEmail} title={person.email}>{person.email}</small>
                                        </span>
                                    ) : <span>{labelFor(value)}</span>}
                                </label>
                            );
                        })}
                        {!matches.length && <p role="status">{query ? "No matching options." : "No options yet."}</p>}
                    </div>
                    <div className={styles.filterSelection}>
                        <button type="button" className={styles.clearField} aria-label={`Clear ${label.toLowerCase()} filters`} disabled={!selection[field].length} onClick={() => onChange({ ...selection, [field]: [] })}>Clear</button>
                        <span aria-live="polite">{selection[field].length} of {fieldOptions.length}</span>
                    </div>
                </div>
                <div className={styles.filterFooter}>
                    <button type="button" className="devsphere-button" disabled={!total} onClick={() => onChange(emptyFilters)}>Clear all</button>
                    {onOpenDeleted && <button type="button" className="devsphere-button" aria-haspopup="dialog" onClick={(event) => {
                        const summary = root.current.querySelector("summary");
                        root.current.open = false;
                        onOpenDeleted(event, summary);
                    }}>Deleted work items</button>}
                </div>
            </div>
        </details>
    );
}

function WorkItemStatusCounts({ items }) {
    return (
        <div className={styles.workItemStatusCounts} role="group" aria-label="Work items by status">
            {taskStatuses.map((status) => {
                const count = items.filter((item) => item.status === status).length;
                return (
                    <span key={status} data-status={status} title={status}>
                        <svg className={shared.countRing} viewBox="0 0 28 28" aria-hidden="true">
                            <circle cx="14" cy="14" r="12" pathLength="6" />
                        </svg>
                        <span className={shared.countLabel}>{status}: {count || "No work items"}</span>
                        {count > 0 ? <span aria-hidden="true">{count}</span> : null}
                    </span>
                );
            })}
        </div>
    );
}

function SelectGroupItems({ name, items, selectedItems, onSelect }) {
    const selectedCount = items.filter(({ id }) => selectedItems.has(id)).length;
    const allSelected = items.length > 0 && selectedCount === items.length;

    return (
        <input type="checkbox" className={styles.selectionCheckbox}
            aria-label={`Select all work items in ${name}`}
            disabled={!items.length} checked={allSelected}
            ref={(input) => { if (input) input.indeterminate = selectedCount > 0 && !allSelected; }}
            onChange={(event) => onSelect(items.map(({ id }) => id), event.target.checked)} />
    );
}

const sprintStatusLabels = { PLANNED: "Planned", ACTIVE: "Active", COMPLETED: "Completed" };

function sprintDates(sprint, locale = "en") {
    return [sprint.start, sprint.end].map((date) => {
        const iso = date?.slice(0, 10);
        return iso ? formatLocaleDate(locale, `${iso}T00:00:00Z`, { day: "numeric", month: "short", timeZone: "UTC" }, "—") : "—";
    }).join(" – ");
}

function BoardSprintPopover({ sprint, canEdit, onManage }) {
    const id = useId();
    const trigger = useRef(null);
    const panel = useRef(null);
    const name = /^SCRUM(?:\s|$)/i.test(sprint.name) ? sprint.name : `SCRUM ${sprint.name}`;
    const today = new Date();
    const endDay = Date.parse(sprint.end?.slice(0, 10));
    const daysLeft = (endDay - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000;
    const timeLeft = daysLeft < 0 ? "Overdue" : daysLeft === 0 ? "Ends today"
        : Number.isFinite(daysLeft) ? `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left` : "";

    function manage(action) {
        panel.current.hidePopover();
        onManage(trigger.current, sprint, action);
    }

    return (
        <>
            <button ref={trigger} type="button" popoverTarget={id} title={name}
                className={`devsphere-button ${styles.sprintAction} ${boardStyles.sprintBadge}`}>
                <IterationCw size={16} aria-hidden="true" />
                <span>{name}</span>
            </button>
            <div ref={panel} id={id} popover="auto" className={boardStyles.sprintPopover}
                role="dialog" aria-labelledby={`${id}-title`}>
                <header className={boardStyles.sprintPopoverHeader}>
                    <h2 id={`${id}-title`}>Active sprint</h2>
                    <button type="button" className={styles.branchToggle} aria-label="Close active sprint" onClick={() => {
                        panel.current.hidePopover();
                        trigger.current.focus();
                    }}><X size={16} aria-hidden="true" /></button>
                </header>
                <div className={boardStyles.sprintPopoverBody}>
                    <div className={boardStyles.sprintPopoverRow}>
                        <div>
                            <h3>{name}</h3>
                            <p>{sprint.start || sprint.end ? sprintDates(sprint) : "No dates set"}{timeLeft && ` · ${timeLeft}`}</p>
                        </div>
                        {canEdit && <div className={boardStyles.sprintPopoverActions}>
                            <button type="button" className={`devsphere-button devsphere-button-primary ${boardStyles.completeSprint}`}
                                aria-haspopup="dialog" onClick={() => manage("completeSprint")}><Check size={14} aria-hidden="true" /> Complete</button>
                            <button type="button" className={styles.branchToggle} popoverTarget={`${id}-actions`}
                                aria-label="More sprint actions"><Ellipsis size={16} aria-hidden="true" /></button>
                            <div id={`${id}-actions`} popover="auto" className={`${styles.itemOptionMenu} ${styles.workItemActionMenu}`}
                                role="group" aria-label="Sprint actions">
                                <button type="button" aria-haspopup="dialog" onClick={() => manage("editSprint")}>Edit sprint</button>
                                <hr />
                                <button type="button" aria-haspopup="dialog" className={styles.deleteSprint}
                                    onClick={() => manage("deleteSprint")}>Delete sprint</button>
                            </div>
                        </div>}
                    </div>
                    <p className={boardStyles.sprintGoal}>{sprint.goal?.trim() || "No sprint goal"}</p>
                </div>
            </div>
        </>
    );
}

function SprintGroup({ sprint, sprintItems, visibleCount, selectableItems, selectedItems, onSelect, children, canEdit, onAdd, onMove, onManage, hidden }) {
    const status = sprintStatus(sprint);
    const isCompleted = status === "COMPLETED";
    const isActive = status === "ACTIVE";
    const [expanded, setExpanded] = useState(!isCompleted);
    const [dropTarget, setDropTarget] = useState(false);
    const menuId = useId();
    const menu = useRef(null);
    const menuButton = useRef(null);

    function openMenuAction(action) {
        menu.current.hidePopover();
        onManage(menuButton.current, sprint, action);
    }

    return (
        <section className={styles.sprintGroup} aria-label={sprint.name} hidden={hidden}>
            <div className={styles.planningGroup} data-collapsed={!expanded} data-drop-target={dropTarget}
                onDragOver={canEdit ? (event) => {
                    if (!event.dataTransfer.types.includes(workItemDragType)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDropTarget(true);
                } : undefined}
                onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(false);
                }}
                onDrop={canEdit ? (event) => {
                    const id = event.dataTransfer.getData(workItemDragType);
                    if (!id) return;
                    event.preventDefault();
                    setDropTarget(false);
                    onMove(id, sprint.name);
                    setExpanded(true);
                } : undefined}>
                <header className={styles.groupHeader}>
                    <div className={styles.sprintHeading}>
                        {isCompleted
                            ? <span className={styles.selectionPlaceholder} aria-hidden="true" />
                            : <SelectGroupItems name={sprint.name} items={selectableItems} selectedItems={selectedItems} onSelect={onSelect} />}
                        <button type="button" className={styles.groupToggle} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                            <ChevronRight size={16} aria-hidden="true" />
                            <strong>{sprint.name}</strong>
                            <span className={styles.status} data-sprint-status={status}>{sprintStatusLabels[status]}</span>
                            <span className={styles.sprintMeta}>
                                {sprint.start || sprint.end ? sprintDates(sprint) : "No dates set"}
                                {!isCompleted && !sprintItems.length && " (0 work items)"}
                            </span>
                        </button>
                    </div>
                    <div className={styles.sprintActions}>
                        <WorkItemStatusCounts items={sprintItems} />
                        {isCompleted && <button type="button" className={`devsphere-button ${styles.sprintAction}`} aria-haspopup="dialog"
                            onClick={(event) => onManage(event.currentTarget, sprint, "sprintSummary")}>View summary</button>}
                        {canEdit && <>
                            <button type="button" className={`devsphere-button ${styles.sprintAction}`} aria-haspopup="dialog"
                                onClick={(event) => onManage(event.currentTarget, sprint, isActive ? "completeSprint" : "startSprint")}>
                                {isActive ? <><CheckCircle2 size={14} aria-hidden="true" /> Complete Sprint</>
                                    : <><Play size={14} aria-hidden="true" /> Start Sprint</>}
                            </button>
                            <button ref={menuButton} type="button" className={styles.branchToggle} popoverTarget={menuId} aria-label={`Actions for ${sprint.name}`}><Ellipsis size={16} aria-hidden="true" /></button>
                            <div ref={menu} id={menuId} popover="auto" className={`${styles.itemOptionMenu} ${styles.workItemActionMenu}`} role="group" aria-label="Sprint actions">
                                <button type="button" aria-haspopup="dialog" onClick={() => openMenuAction("editSprint")}>Edit sprint</button>
                                {status === "PLANNED" && <button type="button" aria-haspopup="dialog" onClick={() => openMenuAction("availableHours")}>Set available hours</button>}
                                <hr />
                                <button type="button" aria-haspopup="dialog" className={styles.deleteSprint}
                                    onClick={() => openMenuAction("deleteSprint")}>Delete sprint</button>
                            </div>
                        </>}
                    </div>
                </header>
                {expanded && (
                    <>
                        {children}
                        {canEdit && <QuickCreate defaultType="Task" typeOptions={movableTypes} onCreate={onAdd} />}
                    </>
                )}
            </div>
            {expanded && (
                <p className={styles.sprintFooter}>
                    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"
                        fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m6 3.5 2-2 2 2M2.5 6.5h11M2.5 9.5h11m-7.5 3 2 2 2-2" />
                    </svg>
                    <span className={styles.sprintFooterCount}>
                        {visibleCount} of {sprintItems.length} {sprintItems.length === 1 ? "work item" : "work items"} visible
                    </span>
                </p>
            )}
        </section>
    );
}

function SprintWorkList({ title, carryover = false, items, keyFor }) {
    if (!items.length) return null;
    return (
        <section className={styles.sprintReviewList} data-carryover={carryover} aria-label={title} tabIndex={carryover ? 0 : undefined}>
            {!carryover && <h3>{title}</h3>}
            <ul>{items.map((item) => (
                <li key={item.id}>
                    <span className={styles.sprintReviewItem}>
                        <span className={styles.itemKey}>{keyFor(item)}</span>{" "}
                        <span className={styles.sprintReviewTitle} title={carryover ? item.title : undefined}>{item.title}</span>
                    </span>
                    <WorkItemStatusLabel item={item} />
                </li>
            ))}</ul>
        </section>
    );
}

function SprintCompletionStats({ review, committedPoints }) {
    const { locale } = useLocale();
    const committed = Number.isFinite(committedPoints) ? formatLocaleNumber(locale, committedPoints, { maximumFractionDigits: 2 }) : "—";
    return (
        <dl className={styles.sprintCompletionStats}>
            <div><dt>Done</dt><dd>{formatLocaleNumber(locale, review.done.length)}</dd></div>
            <div><dt>Unfinished</dt><dd>{formatLocaleNumber(locale, review.unfinished.length)}</dd></div>
            <div>
                <dt title="Completed / committed">Story points</dt>
                <dd>{formatLocaleNumber(locale, review.points, { maximumFractionDigits: 2 })} / {committed}</dd>
            </div>
        </dl>
    );
}

const sprintNoteFields = [
    { name: "review", label: "Review", fieldLabel: "Sprint review (optional)", placeholder: "What did the team deliver?" },
    { name: "retrospective", label: "Retrospective", fieldLabel: "Sprint retrospective (optional)", placeholder: "What should the team improve next sprint?" },
];

function SprintNoteEditor() {
    const id = useId();
    const [openField, setOpenField] = useState(null);

    return (
        <div className={styles.sprintNoteEditor}>
            <div className={styles.sprintNoteActions}>
                {sprintNoteFields.map(({ name, label }) => {
                    const expanded = openField === name;
                    const Icon = expanded ? Minus : Plus;
                    return (
                        <button key={name} type="button" aria-controls={`${id}-${name}`} aria-expanded={expanded}
                            onClick={() => setOpenField(expanded ? null : name)}>
                            <Icon size={15} aria-hidden="true" />
                            {label}
                        </button>
                    );
                })}
            </div>
            {sprintNoteFields.map(({ name, fieldLabel, placeholder }) => (
                <div key={name} id={`${id}-${name}`} hidden={openField !== name}>
                    <textarea name={name} aria-label={fieldLabel} rows={3} maxLength={2000} placeholder={placeholder} />
                </div>
            ))}
        </div>
    );
}

function SprintLifecycleForm({ sprint, mode, work, preview, capacityWarnings, capacityChoices, keyFor, error, invalid, pending, onConfirm, onClose }) {
    const { locale } = useLocale();
    const starting = mode === "startSprint";
    const summary = mode === "sprintSummary";
    const completing = mode === "completeSprint";
    const review = summary ? sprint.summary : preview;
    const committedPoints = summary ? review.committedPoints ?? sprint.committedPoints : sprint.committedPoints;

    return (
        <form className={shared.form} onSubmit={(event) => {
            event.preventDefault();
            if (!summary) {
                const fields = new FormData(event.currentTarget);
                onConfirm({
                    note: String(fields.get("review") ?? "").trim(),
                    retrospective: String(fields.get("retrospective") ?? "").trim(),
                });
            }
        }}>
            <div className={completing ? `${shared.formFields} ${styles.sprintCompletionFields}` : shared.formFields}>
                {(completing || summary) && <SprintCompletionStats review={review} committedPoints={committedPoints} />}
                {starting && <dl className={styles.sprintReviewFacts}>
                    <dt>Goal</dt><dd>{sprint.goal || "No goal set"}</dd>
                    <dt>Schedule</dt><dd>{sprintDates(sprint, locale)}</dd>
                    <dt>Scope</dt><dd>{work.length} work items · {formatLocaleNumber(locale, sprintPoints(work), { maximumFractionDigits: 2 })} story points</dd>
                </dl>}
                {summary && <dl className={styles.sprintReviewFacts}>
                    <dt>Started</dt><dd>{formatLocaleDateTime(locale, sprint.startedAt)}</dd>
                    <dt>Completed</dt><dd>{formatLocaleDateTime(locale, sprint.completedAt)}</dd>
                </dl>}
                {starting && capacityWarnings.length > 0 && <section className={styles.sprintCapacityWarnings} aria-label="Capacity warnings">
                    <strong>Capacity warnings</strong>
                    <ul>{capacityWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
                </section>}
                {starting && capacityChoices}
                {completing && <>
                    {review.unfinished.length > 0 && <details className={styles.sprintCarryover}>
                        <summary><ChevronRight size={15} aria-hidden="true" />
                            Move {review.unfinished.length} {review.unfinished.length === 1 ? "item" : "items"} to Product Backlog
                        </summary>
                        <SprintWorkList title="Move to Product Backlog" carryover items={review.unfinished} keyFor={keyFor} />
                    </details>}
                    <SprintNoteEditor />
                </>}
                {summary && <>
                    <SprintWorkList title="Completed work" items={review.done} keyFor={keyFor} />
                    <SprintWorkList title="Unfinished work" items={review.unfinished} keyFor={keyFor} />
                    {review.unfinished.length > 0 && <p className={styles.sprintReviewNote}>
                        Unfinished work was moved to <strong>Product Backlog</strong>.
                    </p>}
                    {(review.note || review.retrospective) && <div className={styles.sprintNotes}>
                        {review.note && <section className={styles.sprintSavedNote} aria-label="Sprint review">
                            <h3>Sprint review</h3><p>{review.note}</p>
                        </section>}
                        {review.retrospective && <section className={styles.sprintSavedNote} aria-label="Retrospective">
                            <h3>Retrospective</h3><p>{review.retrospective}</p>
                        </section>}
                    </div>}
                </>}
                {error && <p className={styles.sprintLifecycleError} role="alert">{error}</p>}
            </div>
            <div className={`${shared.actions} ${styles.backlogModalFooter}`}>
                <div className={styles.backlogModalButtons} data-equal={!summary}>
                    <button type="button" className="devsphere-button" disabled={pending} onClick={onClose}>{summary ? "Close" : "Cancel"}</button>
                    {!summary && <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending || invalid}>
                        {starting ? (capacityWarnings.length && !invalid ? "Start with warnings" : "Start") : "Complete"}
                    </button>}
                </div>
            </div>
        </form>
    );
}

function DeleteConfirmationForm({ children, pending = false, onCancel, onDelete }) {
    return (
        <form className={`${shared.form} ${styles.deleteConfirmationForm}`} onSubmit={(event) => {
            event.preventDefault();
            onDelete();
        }}>
            {children}
            <div className={`${shared.actions} ${styles.backlogModalFooter}`}>
                <div className={styles.backlogModalButtons} data-equal="true">
                    <button type="button" className="devsphere-button" autoFocus disabled={pending} onClick={onCancel}>Cancel</button>
                    <button type="submit" className={`devsphere-button ${styles.deleteAction}`} disabled={pending}>Delete</button>
                </div>
            </div>
        </form>
    );
}

function readWorkItemDeletion(itemId, items) {
    const children = items.filter(({ parentId }) => parentId === itemId);
    const subtasks = children.filter(({ type }) => type === "Subtask");
    const linkedItems = children.filter(({ type }) => type !== "Subtask");
    const ids = new Set([itemId, ...subtasks.map(({ id }) => id)]);
    const dependents = items.filter((item) => !ids.has(item.id) && item.dependencyIds?.some((id) => ids.has(id)));
    const unfinishedIds = new Set(items.filter(({ id, status }) => ids.has(id) && status !== "Done").map(({ id }) => id));
    const waiting = new Set(dependents.filter((item) => item.status !== "Done"
        && item.dependencyIds.some((id) => unfinishedIds.has(id))).map(({ id }) => id));
    const signature = JSON.stringify([
        [...ids],
        linkedItems.map(({ id, type }) => [id, type]),
        dependents.map(({ id, title, dependencyIds }) => [id, title, dependencyIds.filter((dependencyId) => ids.has(dependencyId))]),
        [...waiting],
    ]);
    return { subtasks, linkedItems, dependents, waiting, ids, signature };
}

function DeleteWorkItemForm({ impact: { subtasks, linkedItems, dependents, waiting }, canRestore, keyFor, error, onCancel, onDelete }) {
    const linkedTypes = new Set(linkedItems.map(({ type }) => type));
    const linkedLabel = linkedTypes.size === 1 ? linkedItems[0].type.toLowerCase() : "work item";

    return (
        <DeleteConfirmationForm onCancel={onCancel} onDelete={onDelete}>
            {canRestore && <p className={`${shared.formFields} ${styles.deleteImpact}`}>You can restore this item from Deleted work items.</p>}
            {(subtasks.length > 0 || linkedItems.length > 0 || dependents.length > 0) && <ul className={`${shared.formFields} ${styles.deleteImpact}`}>
                {subtasks.length > 0 && <li>{subtasks.length} {subtasks.length === 1 ? "subtask" : "subtasks"} will also be deleted.</li>}
                {linkedItems.length > 0 && <li>{linkedItems.length} linked {linkedLabel}{linkedItems.length === 1 ? "" : "s"} will {canRestore ? "stay in the Backlog or Sprint" : "be kept and unlinked"}.</li>}
                {dependents.length > 0 && <li>{canRestore ? "Dependencies will stay linked to:" : "Dependencies will be removed from:"}
                    <ul>{dependents.map((item) => <li key={item.id}>{keyFor(item)} · {item.title}
                        {canRestore && waiting.has(item.id) && " · Will still be waiting"}
                    </li>)}</ul>
                </li>}
            </ul>}
            {error && <p className={`${shared.formFields} ${styles.deleteImpact}`} role="alert">{error}</p>}
        </DeleteConfirmationForm>
    );
}

function RestoreNotice({ message }) {
    return (
        <p className={styles.restoreNotice} role="status">
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>{message}</span>
        </p>
    );
}

function DeletedWorkItems({ items, deletedItems, keyFor, pending, error, onRestore }) {
    const { locale } = useLocale();
    const roots = deletedItems.filter(({ deletedWithParentId }) => !deletedWithParentId).toReversed();
    return (
        <div className={`${shared.formFields} ${styles.deletedWorkItems}`} aria-busy={pending}>
            {error && !roots.some(({ id }) => id === error.itemId) && <p role="alert" className={styles.restoreError}>{error.message}</p>}
            {roots.length === 0 ? <p>No deleted work items.</p> : (
                <ul className={styles.linkedWorkItems}>
                    {roots.map((item) => {
                        const children = deletedItems.filter(({ deletedWithParentId }) => deletedWithParentId === item.id).length;
                        const needsParent = item.type === "Subtask" && !items.some(({ id }) => id === item.parentId);
                        return (
                            <li key={item.id} className={styles.deletedWorkItem}>
                                <div>
                                    <strong>{keyFor(item)} · {item.title}</strong>
                                    <div>Deleted by {item.deletedBy} · <time dateTime={item.deletedAt}>{formatLocaleDateTime(locale, item.deletedAt)}</time></div>
                                    {children > 0 && <div>{children} {children === 1 ? "subtask" : "subtasks"} will be restored with this item.</div>}
                                    {needsParent && <div>Restore the parent work item first.</div>}
                                    {error?.itemId === item.id && <p className={styles.restoreError} role="alert">{error.message}</p>}
                                </div>
                                <button type="button" className="devsphere-button" aria-label={`Restore ${keyFor(item)}`}
                                    disabled={pending || needsParent} onClick={() => onRestore(item.id)}>Restore</button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

function SprintForm({ sprints, sprint, onSave, onCancel }) {
    const scheduleId = useId();
    const endDateInput = useRef(null);
    const lastSprintNumber = sprints.reduce((last, sprint) => {
        const match = /^Sprint\s+(\d+)$/i.exec(sprint.name.trim());
        return match ? Math.max(last, Number(match[1])) : last;
    }, 0);
    const [initialEndDate, initialEndTime = ""] = (sprint?.end ?? "").slice(0, 16).split("T");
    const [duration, setDuration] = useState(sprint?.duration ?? "custom");
    const [[startDate, startTime = ""], setStart] = useState(() => {
        if (sprint) return (sprint.start ?? "").slice(0, 16).split("T");

        const now = new Date();
        const pad = (value) => String(value).padStart(2, "0");
        return [
            `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
            `${pad(now.getHours())}:${pad(now.getMinutes())}`,
        ];
    });
    const [endDate, setEndDate] = useState(initialEndDate);
    const [endTime, setEndTime] = useState(initialEndTime);
    const startDateTime = startDate && startTime ? `${startDate}T${startTime}` : "";
    let scheduledDate = endDate;
    let scheduledTime = endTime;
    if (duration !== "custom") {
        const start = new Date(`${startDateTime}Z`);
        if (Number.isFinite(start.getTime())) {
            start.setUTCDate(start.getUTCDate() + Number(duration) * 7);
            [scheduledDate, scheduledTime] = start.toISOString().slice(0, 16).split("T");
        } else {
            scheduledDate = "";
            scheduledTime = "";
        }
    }

    function changeDuration(next) {
        if (next === "custom") {
            setEndDate(scheduledDate);
            setEndTime(scheduledTime);
        }
        endDateInput.current?.setCustomValidity("");
        setDuration(next);
    }

    return (
        <form className={sprint ? shared.form : `${shared.form} ${styles.sprintCreateForm}`} onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = form.elements.namedItem("name");
            const end = form.elements.namedItem("endDate");
            const values = Object.fromEntries(new FormData(form));
            const title = values.name.trim();
            name.setCustomValidity(!title ? "Enter a sprint name." : sprints.some((entry) => entry !== sprint && entry.name.toLowerCase() === title.toLowerCase()) ? "A sprint with this name already exists." : "");
            const endDateTime = scheduledDate && scheduledTime ? `${scheduledDate}T${scheduledTime}` : "";
            end.setCustomValidity(startDateTime && endDateTime && endDateTime <= startDateTime ? "End date and time must be after the start." : "");
            if (form.reportValidity()) onSave({ name: title, duration, start: startDateTime, end: endDateTime, goal: values.goal.trim() });
        }} onInput={(event) => {
            event.currentTarget.elements.namedItem("name").setCustomValidity("");
            event.currentTarget.elements.namedItem("endDate").setCustomValidity("");
        }}>
            <div className={`${shared.formFields} ${shared.editorFields} ${styles.sprintFields}`}>
                <label>Sprint name<input name="name" defaultValue={sprint?.name ?? `Sprint ${lastSprintNumber + 1}`} required /></label>
                {sprint ? (
                    <label>Duration
                        <span className={styles.sprintDuration}>
                            <select name="duration" value={duration} onChange={(event) => changeDuration(event.target.value)}>
                                {[customSprintDuration, ...sprintDurations].map(({ value, label }) => (
                                    <option key={value} value={value}>{label}</option>
                                ))}
                            </select>
                            <ChevronDown size={16} aria-hidden="true" />
                        </span>
                    </label>
                ) : (
                    <div className={styles.sprintCreateDuration}>
                        <span>Duration</span>
                        <WorkDetailPicker label="Duration" value={duration} emptyOption={customSprintDuration}
                            options={sprintDurations} onChange={changeDuration} />
                    </div>
                )}
                <div className={styles.sprintSchedule}>
                    <div className={styles.sprintScheduleRow}>
                        <label htmlFor={`${scheduleId}-start`}>Start date</label>
                        <div className={styles.dateTimeFields}>
                            <input id={`${scheduleId}-start`} type="date" name="startDate" value={startDate} data-empty={!startDate} required={duration !== "custom" || Boolean(startTime || endDate || endTime)} onChange={(event) => setStart([event.target.value, startTime])} />
                            <SprintTimeField label="Start time" value={startTime} required={Boolean(startDate)} onChange={(time) => setStart([startDate, time])} />
                        </div>
                    </div>
                    <div className={styles.sprintScheduleRow}>
                        <label htmlFor={`${scheduleId}-end`}>End date</label>
                        <div className={styles.dateTimeFields} data-calculated={duration !== "custom"}>
                            <input ref={endDateInput} id={`${scheduleId}-end`} type="date" name="endDate" value={scheduledDate} data-empty={!scheduledDate} readOnly={duration !== "custom"} required={duration === "custom" && Boolean(startDate || endTime)} onChange={(event) => setEndDate(event.target.value)} />
                            <SprintTimeField key={duration === "custom" ? "custom" : "calculated"} label="End time" value={scheduledTime} readOnly={duration !== "custom"} required={duration === "custom" && Boolean(endDate)} onChange={setEndTime} />
                        </div>
                    </div>
                </div>
                <label>Sprint goals
                    <textarea name="goal" rows={3} defaultValue={sprint?.goal} />
                </label>
            </div>
            <div className={`${shared.actions} ${shared.editorActions}`}>
                <button type="button" className="devsphere-button" onClick={onCancel}>Cancel</button>
                <button type="submit" className="devsphere-button devsphere-button-primary">{sprint ? "Save changes" : "Create"}</button>
            </div>
        </form>
    );
}

function InlineWorkItemField({ label, value = "", placeholder, multiline, inputType = "text", step, onChange }) {
    const Control = multiline ? "textarea" : "input";
    const [error, setError] = useState("");

    return (
        <>
            <Control aria-label={label} aria-invalid={Boolean(error)} placeholder={placeholder}
                defaultValue={value} rows={multiline ? 3 : undefined}
                {...(!multiline && { type: inputType, step, min: inputType === "number" ? 0 : undefined })}
                onChange={(event) => {
                    setError("");
                    if (inputType === "date" && event.currentTarget.validity.valid) onChange(event.currentTarget.value);
                }}
                onBlur={(event) => {
                    const field = event.currentTarget;
                    const next = field.value.trim();
                    if (!field.validity.valid || (label === "Title" && !next)) {
                        field.value = value;
                        setError(label === "Title" ? "Enter a title." : "Enter a valid value.");
                        return;
                    }
                    if (next !== String(value)) onChange(next);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        event.currentTarget.value = value;
                        event.currentTarget.blur();
                    } else if (event.key === "Enter" && !multiline) {
                        event.currentTarget.blur();
                    }
                }} />
            {error && <small role="alert" className={styles.workDetailError}>{error}</small>}
        </>
    );
}

function allowsManualStatus(item) {
    return item.type !== "Story" && !usesTaskReview(item);
}

function WorkItemStatusMenu({ value, label, className, onChange }) {
    const menuId = useId();

    return (
        <>
            <button type="button" className={className} data-status={value} popoverTarget={menuId}
                aria-label={`${label}: ${value || "Not set"}`}>
                {value || "—"} <ChevronDown size={12} aria-hidden="true" />
            </button>
            <div id={menuId} popover="auto" className={`${styles.itemOptionMenu} ${styles.workItemSelectionMenu}`}
                role="group" aria-label="Change status">
                {statuses.map((status) => (
                    <button key={status} type="button" aria-pressed={value === status} onClick={(event) => {
                        event.currentTarget.parentElement.hidePopover();
                        if (status !== value) onChange(status);
                    }}>
                        {status}
                        {value === status && <CheckCircle2 size={13} aria-hidden="true" />}
                    </button>
                ))}
            </div>
        </>
    );
}

function WorkItemPriorityMenu({ value, label, onChange, showLabel = false }) {
    const menuId = useId();
    const priority = value || "";
    const caption = priority || "No priority";
    const PriorityIcon = priorityIcons[priority];

    return (
        <>
            <button type="button"
                className={showLabel ? styles.workDetailPriority : `${styles.priority} ${styles.priorityIcon} ${styles.priorityEditor}`}
                data-priority={priority} popoverTarget={menuId} aria-label={`${label}: ${caption}`} title={caption}>
                {PriorityIcon ? <PriorityIcon size={16} aria-hidden="true" />
                    : showLabel ? <Flag size={14} aria-hidden="true" /> : <span aria-hidden="true">—</span>}
                {showLabel && (
                    <>
                        <span className={styles.workDetailFieldLabel}>Priority</span>
                        <span>{caption}</span>
                        <ChevronDown size={12} aria-hidden="true" />
                    </>
                )}
            </button>
            <WorkItemPriorityOptions id={menuId} value={value} onChange={onChange} />
        </>
    );
}

function WorkDetailAssigneeAvatar({ person }) {
    return (
        <span className={styles.workDetailAssigneeAvatar} style={person.displayName ? avatarStyle(person) : undefined} aria-hidden="true">
            {person.displayName ? avatarInitials(person.displayName) : <UserRound size={13} />}
        </span>
    );
}

function WorkItemStatusLabel({ item, className = styles.status, blockedReason = item.blockedReason }) {
    return (
        <span className={className} data-status={item.status}>
            {item.status || "—"}
            {blockedReason && <span className={styles.blockedDot} role="img" aria-label="Blocked" title={blockedReason} />}
        </span>
    );
}

function WorkItemParentField({ item, parent, deletedParent, items, sprints, keyFor, onChange, onOpen }) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const parentType = parentWorkTypes[item.type];
    const label = `Parent ${parentType}`;
    const titleFor = (entry) => `${keyFor(entry)} · ${entry.title}`;
    const iconFor = (type) => {
        const Icon = icons[type];
        return Icon && <Icon size={14} className={styles.workTypeIcon} data-type={type} aria-hidden="true" />;
    };
    const options = onChange ? items.filter((entry) => entry.type === parentType
        && (item.type !== "Subtask" || !entry.sprint || sprints.includes(entry.sprint)))
        .map((entry) => ({
            value: entry.id,
            label: titleFor(entry),
            icon: iconFor(entry.type),
            description: item.type === "Subtask" ? entry.sprint || "Product Backlog" : undefined,
        })) : [];
    const current = parent || deletedParent;

    async function saveParent(id) {
        if (pending) return;
        setPending(true);
        setError("");
        try {
            setError(await onChange(id) || "");
        } catch {
            setError("The parent could not be saved. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <div className={styles.workDetailParent} aria-busy={pending || undefined}>
            <span className={styles.workDetailFieldLabel}>{label}</span>
            {onChange ? (
                <div className={styles.workDetailParentPicker}>
                    <WorkDetailPicker label={label} value={item.parentId || ""} variant="related-work"
                        emptyOption={{ value: "", label: "No parent" }} showEmptyOption={false}
                        currentOption={current ? {
                            value: current.id, label: `${titleFor(current)}${deletedParent ? " · Deleted" : ""}`,
                            icon: iconFor(current.type),
                        } : undefined}
                        options={options} searchLabel={`Search ${parentType.toLowerCase()} work items`} onChange={saveParent} />
                    {parent && <button type="button" className={styles.openWorkItemParent} aria-label={`Open parent ${keyFor(parent)}`}
                        title={`Open ${titleFor(parent)}`} onClick={() => onOpen(parent.id)}>
                        <ArrowUpRight size={15} aria-hidden="true" />
                    </button>}
                </div>
            ) : parent ? (
                <button type="button" onClick={() => onOpen(parent.id)}>{titleFor(parent)}</button>
            ) : (
                <span>{deletedParent ? `${titleFor(deletedParent)} · Deleted` : "No parent"}</span>
            )}
            {error && <span className={styles.workDetailError} role="alert">{error}</span>}
        </div>
    );
}

function WorkItemDetails({ item, items, deletedItems, keyFor, today, canEdit, canManageItem, assignees, personForItem, mentionPeople, sprints, onUpdate, onChangeParent, onOpenChild, onUpdateChild,
    onCreateChild, onDeleteChild, reviewPermissions, initialReviewAction, onReviewAction, onCriterionAction, onProgressUpdate, isManager,
    notifiesPm, commentAuthorEmail, mentionMembers, openComments, onSaveComment, onDefinitionOfDoneSave, onGitHubChange,
    onOpenDependency, onDependencyChange, forecastFor, assigneeLoad, blockedReasons, isBacklog }) {
    const hasReview = usesTaskReview(item);
    const lateDays = hasReview ? actualLateDays(item, today / 86_400_000) : 0;
    const activityEntries = item.assignmentHistory?.length
        ? [...(item.reviewHistory ?? []), ...item.assignmentHistory]
        : item.reviewHistory;
    const showProgressHistory = isManager && hasReview && (!isBacklog || Boolean(item.progressHistory?.length));
    const githubDemo = isAuthMock && usesGitHubDemo(item);
    const showGitHubDemo = githubDemo && (requiredSubmissionKind(item) === "code" || canEditTaskGitHub(item, reviewPermissions));
    const dependencies = hasReview ? readWorkItemDependencies(item, items, deletedItems) : [];
    const dependents = hasReview ? items.filter((entry) => entry.dependencyIds?.includes(item.id)) : [];
    const waitingDependencies = dependencies.filter(({ item }) => item?.status !== "Done");
    const waitingCount = waitingDependencies.length;
    const waitingLabel = isBacklog && waitingCount
        ? `Waiting on ${waitingDependencies.map(({ item }) => (
            item ? `${keyFor(item)}${item.deletedAt ? " (deleted)" : ""}` : "an unavailable work item"
        )).join(", ")}.`
        : undefined;
    const assignee = personForItem(item);
    const canEditDependencies = canManageDependencies(item, reviewPermissions);
    const criteria = item.acceptanceCriteria ?? [];
    const submission = item.reviewEvidence;
    const isCodeSubmission = submission?.kind === "code";
    const submissionKind = isCodeSubmission ? "PR" : "MANUAL";
    const submissionValue = (isCodeSubmission ? submission.pullRequest : submission?.note)?.trim();
    const linkedEvidence = hasReview && submissionValue
        ? criteria.flatMap((criterion) => criterion.evidence ?? [])
            .find(({ kind, value }) => kind === submissionKind && value?.trim() === submissionValue)
        : undefined;
    const legacyCriteria = !item.criteriaConverted && item.criteria?.trim();
    const verifiedCriteria = criteria.filter((criterion) => criterionStatus(criterion) === "Verified").length;
    const criterionPrefix = useId();
    const acceptanceSection = useRef(null);
    const dependenciesSection = useRef(null);
    const commentsSection = useRef(null);
    useEffect(() => {
        if (!openComments) return;
        const frame = requestAnimationFrame(() => commentsSection.current?.scrollIntoView({ block: "nearest" }));
        return () => cancelAnimationFrame(frame);
    }, [openComments]);
    const anchorFor = (id) => `${criterionPrefix}-${id}`;

    function openCriterion(id) {
        const row = document.getElementById(anchorFor(id));
        if (!row) return;
        acceptanceSection.current.open = true;
        row.open = true;
        row.scrollIntoView({ block: "nearest" });
        row.querySelector("summary")?.focus({ preventScroll: true });
    }
    const parent = parentWorkTypes[item.type] ? items.find(({ id }) => id === item.parentId) : null;
    const deletedParent = isBacklog && deletedItems.find(({ id }) => id === item.parentId);
    const childSection = childWorkSections[item.type];
    const linkedSection = item.type === "Task" ? null : childSection;
    const linkedWork = linkedSection ? items.filter(({ parentId, type }) => parentId === item.id && type === linkedSection.type) : [];
    const subtasks = items.filter(({ parentId, type }) => parentId === item.id && type === "Subtask");
    const subtasksWithCriteria = !hasReview ? subtasks.filter((subtask) => subtask.acceptanceCriteria?.length) : [];
    function textField(field, label, placeholder, options = {}) {
        return canEdit
            ? <InlineWorkItemField label={label} value={item[field]} placeholder={placeholder} {...options} onChange={(value) => onUpdate({ [field]: value })} />
            : <span>{item[field] || placeholder || "—"}</span>;
    }

    return (
        <div className={styles.workDetailPanel}>
            <section className={styles.workDetailIntro}>
                <div className={styles.workDetailTitle}>{textField("title", "Title", "Add a title")}</div>
                <div className={styles.workDetailActions}>
                    {canEdit && allowsManualStatus(item) ? (
                        <WorkItemStatusMenu value={item.status} label="Status"
                            className={styles.workDetailStatus} onChange={(status) => onUpdate({ status })} />
                    ) : <WorkItemStatusLabel item={item} className={styles.workDetailStatus} blockedReason="" />}
                    {canEdit ? (
                        <WorkItemPriorityMenu value={item.priority} label="Priority" showLabel
                            onChange={(priority) => onUpdate({ priority })} />
                    ) : (
                        <span className={styles.workDetailPriority}>
                            <Flag size={14} aria-hidden="true" />
                            <span className={styles.workDetailFieldLabel}>Priority</span>
                            <span>{item.priority || "No priority"}</span>
                        </span>
                    )}
                </div>
            </section>
            <div className={styles.workDetailScroll}>
                {hasReview && <TaskReviewControls item={item} items={items} keyFor={keyFor} permissions={reviewPermissions} githubDemo={githubDemo}
                    blockerLabel={isBacklog ? "Reported blocker" : undefined} dependencyWaitLabel={waitingLabel}
                    initialAction={initialReviewAction} onAction={onReviewAction} onOpenCriterion={openCriterion}
                    onOpenWorkItem={onOpenChild} notifiesPm={notifiesPm} onOpenDependencies={() => {
                        const section = dependenciesSection.current;
                        if (!section) return;
                        section.open = true;
                        section.scrollIntoView({ block: "nearest" });
                        section.querySelector("summary").focus({ preventScroll: true });
                    }} />}
                <div className={styles.workDetailQuickFacts}>
                    <div className={styles.workDetailFact} data-tone="blue">
                        <span className={styles.workDetailFactIcon}><UserRound size={15} aria-hidden="true" /></span>
                        <div>
                            <span className={styles.workDetailFieldLabel}>Assignee</span>
                            <WorkDetailPicker label="Assignee" value={assignees.idFor(item) ?? ""}
                                variant="assignee" searchLabel="Search people" getForecast={canEdit ? () => forecastFor(item) : undefined}
                                emptyOption={{ value: "", label: "Unassigned", icon: <WorkDetailAssigneeAvatar person={{ displayName: "" }} /> }}
                                currentOption={assignee.displayName ? {
                                    value: assignee.id, label: assignee.displayName,
                                    icon: <WorkDetailAssigneeAvatar person={assignee} />,
                                } : undefined}
                                options={assignees.choices.map((person) => ({
                                    value: person.id, label: person.displayName, email: person.email, showEmail: person.showEmail,
                                    icon: <WorkDetailAssigneeAvatar person={person} />,
                                }))}
                                onChange={canEdit ? (id) => onUpdate({ assigneeId: id || null }) : undefined} />
                        </div>
                    </div>
                    <div className={styles.workDetailFact} data-tone="violet">
                        <span className={styles.workDetailFactIcon}><CalendarRange size={15} aria-hidden="true" /></span>
                        <div>
                            <span className={styles.workDetailFieldLabel}>Sprint</span>
                            <WorkDetailPicker label="Sprint" value={item.sprint} emptyOption={{ value: "", label: "Backlog" }}
                                options={sprints.map((name) => ({ value: name, label: name }))}
                                 onChange={canEdit && movableTypes.includes(item.type) ? (sprint) => onUpdate({ sprint }) : undefined} />
                        </div>
                    </div>
                    {assigneeLoad && <div className={styles.assigneeLoadRow}>
                        <span aria-hidden="true">Assignee load</span>
                        <p className={styles.assigneeCurrentCapacity} data-warning={assigneeLoad.warning}
                            role="status" aria-label="Current Sprint capacity">{assigneeLoad.text}</p>
                    </div>}
                </div>
                <section className={styles.workDetailSection}>
                    <h3><AlignLeft size={15} data-tone="teal" aria-hidden="true" />Description</h3>
                    <div className={styles.workDetailText}>
                        {textField("description", "Description", "Add a description", { multiline: true })}
                    </div>
                </section>
                <details open className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={CalendarDays} tone="amber">Planning</WorkDetailSectionHeading>
                    <div className={styles.workDetailFields}>
                        {isBacklog && parentWorkTypes[item.type] && (
                            <WorkItemParentField item={item} parent={parent} deletedParent={deletedParent} items={items}
                                sprints={sprints} keyFor={keyFor} onChange={canEdit ? onChangeParent : undefined} onOpen={onOpenChild} />
                        )}
                        {!isBacklog && item.type === "Subtask" && <div className={styles.workDetailParent}>
                            <span className={styles.workDetailFieldLabel}>Parent {parent?.type}</span>
                            <button type="button" onClick={() => onOpenChild(parent.id)} disabled={!parent}>
                                {parent ? `${keyFor(parent)} · ${parent.title}` : "No parent"}
                            </button>
                        </div>}
                        <div className={styles.workDetailDate}>
                            <span className={styles.workDetailFieldLabel}>Due date</span>
                            {textField("dueDate", "Due date", "", { inputType: "date" })}
                            {isWorkItemOverdue(item, today) && <span className={styles.sprintWarning} role="img" aria-label="Overdue" title="Overdue">
                                <TriangleAlert size="1em" aria-hidden="true" />
                            </span>}
                            {lateDays > 0 && <small className={styles.workDetailOverdue}>
                                {item.status === "Done" ? "Approved late" : "Overdue"} · {lateDays} {lateDays === 1 ? "day" : "days"}
                            </small>}
                        </div>
                        <div><span className={styles.workDetailFieldLabel}>Estimate</span>{textField("estimate", "Estimate (hours)", "Add hours", { inputType: "number", step: 0.25 })}</div>
                        <div><span className={styles.workDetailFieldLabel}>Story points</span>{textField("points", "Story points", "Add points", { inputType: "number", step: 0.01 })}</div>
                    </div>
                </details>
                {(canEditDependencies || dependencies.length > 0 || dependents.length > 0) && <details open ref={dependenciesSection} className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={Link2} tone="blue"
                        progress={waitingCount ? `Waiting on ${waitingCount}` : undefined}>Dependencies</WorkDetailSectionHeading>
                    <WorkItemDependencies item={item} items={items} dependencies={dependencies} dependents={dependents} keyFor={keyFor}
                        canManage={canEditDependencies} onOpen={onOpenDependency} onChange={onDependencyChange} />
                </details>}
                {hasReview && <details open className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={Clock3} tone="blue">Progress</WorkDetailSectionHeading>
                    <TaskProgress progress={item.progress} onSave={canUpdateTaskProgress(item, reviewPermissions) ? onProgressUpdate : undefined} />
                </details>}
                {(hasReview || subtasksWithCriteria.length > 0) && <details open ref={acceptanceSection} className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={ListChecks} tone="teal"
                        progress={hasReview && criteria.length ? `${verifiedCriteria} of ${criteria.length} passed` : undefined}>
                        Review checklist
                    </WorkDetailSectionHeading>
                    {hasReview ? (
                        <>
                            <TaskDefinitionOfDone item={item} permissions={reviewPermissions} onSave={onDefinitionOfDoneSave} githubDemo={githubDemo} />
                            <TaskAcceptanceCriteria item={item} legacyCriteria={legacyCriteria} permissions={reviewPermissions}
                                isManager={isManager} people={mentionPeople} anchorFor={anchorFor} onAction={onCriterionAction}
                                linkedEvidence={linkedEvidence} githubDemo={showGitHubDemo} />
                            <TaskReviewEvidence evidence={submission} isSubmission shownInCriterion={Boolean(linkedEvidence)} />
                        </>
                    ) : <SubtaskCriterionSummary subtasks={subtasksWithCriteria} keyFor={keyFor} />}
                </details>}
                {linkedSection && (canEdit || linkedWork.length > 0) && <details open className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={ListTree} count={linkedWork.length}>{linkedSection.label}</WorkDetailSectionHeading>
                    {linkedWork.length > 0 && <ul className={styles.linkedWorkItems}>
                        {linkedWork.map((child) => {
                            const Icon = icons[child.type];
                            return (
                                <li key={child.id}>
                                    <button type="button" className={`devsphere-button ${styles.linkedWorkItem}`}
                                        title={child.title} onClick={() => onOpenChild(child.id)}>
                                        <Icon size={15} className={styles.workTypeIcon} data-type={child.type} aria-hidden="true" />
                                        <span className={styles.itemKey}>{keyFor(child)}</span>
                                        <span className={styles.workDetailPickerLabel}>{child.title}</span>
                                        <ChevronRight size={15} aria-hidden="true" />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>}
                    {canEdit && <QuickCreate defaultType={linkedSection.type} fixedType onCreate={onCreateChild} />}
                </details>}
                {(item.type === "Task" || subtasks.length > 0) && <details open className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={ListTree} tone="violet" count={subtasks.length}>{childWorkSections.Task.label}</WorkDetailSectionHeading>
                    {subtasks.map((child) => (
                        <SubtaskCard key={child.id} item={child} itemKey={keyFor(child)} assignee={personForItem(child)} choices={assignees.choices} today={today}
                            blockedReason={blockedReasons.get(child.id)} onOpen={() => onOpenChild(child.id)}
                            getForecast={() => forecastFor(child)}
                            onUpdate={canManageItem(child) ? (changes) => onUpdateChild(child, changes) : undefined}
                            onDelete={canManageItem(child) ? () => onDeleteChild(child.id) : undefined} />
                    ))}
                    {canEdit && item.type === "Task"
                        ? <QuickCreate defaultType={childSection.type} fixedType onCreate={onCreateChild} />
                        : !subtasks.length && <p>No subtasks yet.</p>}
                </details>}
                <details className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={GitPullRequest}>
                        {githubDemo ? "GitHub & CI" : item._qualityGate ? "Quality Gate & GitHub" : "GitHub"}
                    </WorkDetailSectionHeading>
                    {showGitHubDemo ? <TaskGitHubPanel item={item} permissions={reviewPermissions} onChange={onGitHubChange} />
                        : item._qualityGate ? (
                            <div className={styles.liveQualityGate}>
                                <dl>
                                    <div>
                                        <dt>Gate status</dt>
                                        <dd>{item._qualityGate.status || "PENDING"}</dd>
                                    </div>
                                    {item._qualityGate.prNumber != null && (
                                        <div>
                                            <dt>Pull request</dt>
                                            <dd>#{item._qualityGate.prNumber}</dd>
                                        </div>
                                    )}
                                    {item._qualityGate.ciPassed != null && (
                                        <div>
                                            <dt>CI checks</dt>
                                            <dd>{item._qualityGate.ciPassed ? "Passed" : "Pending / Failed"}</dd>
                                        </div>
                                    )}
                                    {item._qualityGate.reviewPassed != null && (
                                        <div>
                                            <dt>Human review</dt>
                                            <dd>{item._qualityGate.reviewPassed ? "Passed" : "Pending"}</dd>
                                        </div>
                                    )}
                                </dl>
                                {item._qualityGate.blockers?.length > 0 && (
                                    <ul>
                                        {item._qualityGate.blockers.map((blocker, idx) => <li key={idx}>{blocker}</li>)}
                                    </ul>
                                )}
                            </div>
                        ) : <p>No GitHub activity linked.</p>}
                </details>
                {hasReview && commentAuthorEmail && <details ref={commentsSection} open={openComments || undefined} className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={MessageSquare} count={item.comments?.filter(({ deletedAt }) => !deletedAt).length ?? 0}>
                        Comments
                    </WorkDetailSectionHeading>
                    <TaskComments comments={item.comments} authorEmail={commentAuthorEmail}
                        mentionMembers={mentionMembers} onSave={onSaveComment} />
                </details>}
                <details className={styles.workDetailSection}>
                    <WorkDetailSectionHeading icon={Activity}>Activity</WorkDetailSectionHeading>
                    {showProgressHistory && <TaskProgressHistory entries={item.progressHistory} />}
                    {activityEntries?.length
                        ? <TaskReviewHistory entries={activityEntries} people={mentionPeople} />
                        : (!isBacklog || !showProgressHistory) && <p>{isBacklog ? "No activity yet." : "No review activity yet."}</p>}
                </details>
            </div>
        </div>
    );
}

function SubtaskCard({ item, itemKey, assignee, choices, today, blockedReason, onOpen, onUpdate, onDelete, getForecast }) {
    const actionMenuId = useId();
    const hasAlert = item.bugLabel || blockedReason || isWorkItemOverdue(item, today);

    return (
        <div className={styles.subtaskCard}>
            <div className={styles.subtaskCardText}>
                <CheckCircle2 size={16} className={styles.subtaskCreateIcon} aria-hidden="true" />
                <span className={styles.itemKey}>{itemKey}</span>
                <button type="button" className={styles.subtaskCardTitle} title={item.title} onClick={onOpen}>{item.title}</button>
            </div>
            <div className={styles.subtaskStatus}>
                <span className={styles.subtaskAlertSlot}>
                    {hasAlert && (
                        <button type="button" className={styles.subtaskAlert} aria-haspopup="dialog"
                             aria-label={`View alerts for ${itemKey}`} title={blockedReason || "View subtask alerts"} onClick={onOpen}>
                            <TriangleAlert size={14} aria-hidden="true" />
                        </button>
                    )}
                </span>
                <WorkItemStatusLabel item={item} blockedReason="" />
            </div>
            {onUpdate ? (
                <SprintAssigneePicker itemKey={itemKey} assignee={assignee} choices={choices} getForecast={getForecast}
                    onChange={(id) => onUpdate({ assigneeId: id })} />
            ) : (
                <span className={styles.assignee} style={assignee.displayName ? avatarStyle(assignee) : undefined}
                    role="img" aria-label={assignee.displayName || "Unassigned"} title={assignee.displayName || "Unassigned"}>
                    {assignee.displayName ? avatarInitials(assignee.displayName) : <User size={15} aria-hidden="true" />}
                </span>
            )}
            <button type="button" className={styles.branchToggle} popoverTarget={actionMenuId}
                aria-label={`Actions for ${itemKey}`}>
                <Ellipsis size={16} aria-hidden="true" />
            </button>
            <div id={actionMenuId} popover="auto" className={`${styles.itemOptionMenu} ${styles.workItemActionMenu}`}
                role="group" aria-label="Subtask actions">
                <button type="button" onClick={(event) => {
                    event.currentTarget.parentElement.hidePopover();
                    onOpen();
                }}>View details</button>
                {onUpdate && (
                    <button type="button" onClick={(event) => {
                        if (onUpdate({ bugLabel: !item.bugLabel })) event.currentTarget.parentElement.hidePopover();
                    }}>
                        {item.bugLabel ? "Remove Bug label" : "Add Bug label"}
                    </button>
                )}
                {onDelete && (
                    <>
                        <hr />
                        <button type="button" className={styles.deleteSprint} onClick={(event) => {
                            event.currentTarget.parentElement.hidePopover();
                            onDelete();
                        }}>Delete</button>
                    </>
                )}
            </div>
        </div>
    );
}

function WorkDetailSectionHeading({ icon: Icon, tone, children, count, progress }) {
    return (
        <summary>
            <Icon size={15} data-tone={tone} aria-hidden="true" />
            {children}
            {count !== undefined && <span>{count}</span>}
            {progress && <span className={styles.workDetailProgress} aria-live="polite">{progress}</span>}
            <ChevronRight size={15} className={styles.workDetailChevron} aria-hidden="true" />
        </summary>
    );
}

export default function ProjectBacklog({
    workspaceId, projectId, userId, roles = [], section,
    currentUser: propCurrentUser, storageEmail: userEmail, shared: persistent, slug,
    project: propProject, members: propMembers = [], canEdit: propCanEdit,
    isSampleProject = false, view: propView, linkedTaskId = null, focusLinkedComments = true,
    onDrawerClose, onBacklogChange, localGantt,
}) {
    const { locale, t } = useLocale();
    const live = Boolean(workspaceId && projectId);
    const view = propView ?? (section === "Board" ? "board" : section === "Sprints" ? "sprints" : "backlog");
    const isBoard = view === "board";
    const isSprints = live && view === "sprints";
    const drawerOnly = Boolean(onDrawerClose);
    const members = useMemo(
        () => (live ? normalizeLiveMembers(propMembers) : propMembers),
        [live, propMembers],
    );
    const currentUser = useMemo(
        () => (live ? resolveLiveCurrentUser(propCurrentUser, userId, members) : propCurrentUser),
        [live, propCurrentUser, userId, members],
    );
    const project = useMemo(
        () => propProject ?? { projectKey: "PRJ", name: "Project" },
        [propProject],
    );
    const isLivePm = live && Boolean(roles?.includes("PM"));
    const isLiveDeveloper = live && Boolean(roles?.includes("DEVELOPER"));
    const isLiveContributor = isLivePm || isLiveDeveloper;
    const canEdit = live
        ? (propCanEdit ?? Boolean(roles?.some((role) => ["PM", "PO", "SCRUM_MASTER"].includes(role))))
        : propCanEdit;

    const liveApi = useMemo(
        () => (live ? createLiveBacklogApi(workspaceId, projectId) : null),
        [live, workspaceId, projectId],
    );
    const boardPath = liveApi && (isBoard || isLivePm) ? liveApi.scope + "/board-workflow" : null;
    const workflow = useResource(boardPath);
    const [liveRevision, setLiveRevision] = useState(0);
    const [criteriaByItemId, setCriteriaByItemId] = useState(() => new Map());
    const [gatesByItemId, setGatesByItemId] = useState(() => new Map());
    const [liveCommentsByItemId, setLiveCommentsByItemId] = useState(() => new Map());
    const [liveEvidenceById, setLiveEvidenceById] = useState(() => new Map());
    const [liveStatusOverrides, setLiveStatusOverrides] = useState(() => new Map());
    const loadLiveSnapshot = useCallback(
        (signal) => (liveApi ? liveApi.loadSnapshot(signal) : null),
        [liveApi],
    );
    const liveResource = useRefreshableResource(live ? loadLiveSnapshot : null, { revision: liveRevision });
    useEffect(() => {
        if (!live || !liveResource.data) return;
        setLiveStatusOverrides((prev) => (prev.size === 0 ? prev : new Map()));
    }, [live, liveResource.data]);
    const liveBacklog = useMemo(() => {
        if (!live) return null;
        const rawItems = (liveResource.data?.workItems ?? []).map((raw) => {
            const override = liveStatusOverrides.get(raw.id);
            return override ? { ...raw, ...override } : raw;
        });
        return mapLiveBacklogState({
            workItems: rawItems,
            sprints: liveResource.data?.sprints ?? [],
            dependencies: liveResource.data?.dependencies ?? [],
            members,
            criteriaByItemId,
            gatesByItemId,
            commentsByItemId: liveCommentsByItemId,
            localEvidenceById: liveEvidenceById,
        });
    }, [live, liveResource.data, liveStatusOverrides, members, criteriaByItemId, gatesByItemId, liveCommentsByItemId, liveEvidenceById]);

    const itemsStorageKey = backlogStorageKey(userEmail, slug);
    const [demoBacklog, setBacklog] = useState(
        () => (live ? { items: [], sprints: [], deletedItems: [] } : readBacklogState(userEmail, slug, isSampleProject, persistent)),
    );
    const backlog = live ? liveBacklog : demoBacklog;
    const { items, sprints, deletedItems, boardSamplesAdded, subtaskSamplesAdded, subtaskCriterionSamplesAdded, reviewCriterionSampleAdded } = backlog;
    const [query, setQuery] = useState("");
    const [managedSprintName, setManagedSprintName] = useState(null);
    const [sprintError, setSprintError] = useState("");
    const [sprintPending, setSprintPending] = useState(false);
    const [selectedItems, setSelectedItems] = useState(() => new Set());
    const [activeFilters, setActiveFilters] = useState(emptyFilters);
    const [assignedToMe, setAssignedToMe] = useState(false);
    const [backlogExpanded, setBacklogExpanded] = useState(live || sprints.length > 0);
    const [selectedId, setSelectedId] = useState(linkedTaskId);
    const [dependencyPath, setDependencyPath] = useState([]);
    const [mode, setMode] = useState("details");
    const [boardReviewAction, setBoardReviewAction] = useState(null);
    const [boardMessage, setBoardMessage] = useState("");
    const [boardDropNotice, setBoardDropNotice] = useState(null);
    const [backlogOrderError, setBacklogOrderError] = useState("");
    const [deleteItemError, setDeleteItemError] = useState("");
    const [restorePending, setRestorePending] = useState(false);
    const [restoreError, setRestoreError] = useState(null);
    const [restoreNotice, setRestoreNotice] = useState(null);
    const [backlogDrop, setBacklogDrop] = useState(null);
    const backlogDragId = useRef(null);
    const dialog = useRef(null);
    const trigger = useRef(null);
    const deleteFromParent = useRef(false);
    const searchInput = useRef(null);
    const [workItemSyncAvailable, setWorkItemSyncAvailable] = useState(false);
    const syncGantt = !live && canEdit && (localGantt || usesGanttBackend(slug));
    const ganttWorkItemSignature = useMemo(() => syncGantt
        ? JSON.stringify(ganttWorkItems(backlog, project, members, isSampleProject)) : null,
    [syncGantt, backlog, project, members, isSampleProject]);

    useEffect(() => {
        if (!live || !liveApi || !selectedId) return;
        const controller = new AbortController();
        liveApi.loadItemExtras(selectedId, controller.signal).then(({ criteria, qualityGate }) => {
            if (controller.signal.aborted) return;
            setCriteriaByItemId((prev) => {
                const next = new Map(prev);
                next.set(selectedId, criteria);
                return next;
            });
            setGatesByItemId((prev) => {
                const next = new Map(prev);
                next.set(selectedId, qualityGate);
                return next;
            });
        });
        return () => controller.abort();
    }, [live, liveApi, selectedId, liveRevision]);

    useEffect(() => {
        if (ganttWorkItemSignature === null) return;
        let mounted = true;
        function synchronize() {
            // Read again inside the sync lock so queued saves use the latest Backlog.
            void refreshGanttWorkItems(slug, () => ganttWorkItems(
                readBacklogState(userEmail, slug, isSampleProject, persistent), project, members, isSampleProject))
                .then(({ snapshot }) => {
                    if (mounted && snapshot) setWorkItemSyncAvailable(Boolean(snapshot.workItemSync));
                })
                .catch(() => {}); // Backlog is already saved. Reconcile on reconnect or when Gantt opens.
        }
        synchronize();
        window.addEventListener("online", synchronize);
        return () => {
            mounted = false;
            window.removeEventListener("online", synchronize);
        };
    }, [ganttWorkItemSignature, slug, userEmail, isSampleProject, persistent, project, members]);

    useEffect(() => {
        if (!restoreNotice) return;
        const timeout = window.setTimeout(() => setRestoreNotice(null), 3000);
        return () => window.clearTimeout(timeout);
    }, [restoreNotice]);

    useEffect(() => {
        if (!boardDropNotice) return;
        const timeout = window.setTimeout(() => setBoardDropNotice(null), 5000);
        return () => window.clearTimeout(timeout);
    }, [boardDropNotice]);

    const selected = items.find(({ id }) => id === selectedId);
    const activeSprint = isBoard ? sprints.find((sprint) => sprintStatus(sprint) === "ACTIVE") : null;
    const completedSprints = useMemo(
        () => new Set(sprints.filter((sprint) => sprintStatus(sprint) === "COMPLETED").map(({ name }) => name)),
        [sprints],
    );
    const backlogParentIds = useMemo(
        () => new Set(items.filter(({ type, sprint, status }) => type === "Subtask" && !sprint && status !== "Done").map(({ parentId }) => parentId)),
        [items],
    );
    const backlogItems = useMemo(
        () => items.filter((item) => item.type !== "Subtask" && (!item.sprint || backlogParentIds.has(item.id))),
        [items, backlogParentIds],
    );
    const backlogOrderPeers = useMemo(() => backlogItems.filter(isProductBacklogItem), [backlogItems]);
    const managedSprint = sprints.find(({ name }) => name === managedSprintName);
    function isWorkEditable(item, currentSprints) {
        const sprint = currentSprints.find(({ name }) => name === item.sprint);
        return isBoard ? Boolean(sprint && sprintStatus(sprint) === "ACTIVE") : !sprint || sprintStatus(sprint) !== "COMPLETED";
    }
    const canManageItem = (item, currentSprints = sprints) => canEdit && isWorkEditable(item, currentSprints);
    const assignees = workItemAssignees(project, members);
    const carryoverIds = sprintCarryoverIds(sprints);
    function capacityReportFor(item) {
        const sprint = sprints.find(({ name }) => name === item.sprint);
        return sprint && sprintStatus(sprint) !== "COMPLETED"
            ? sprintCapacity(sprint, sprintWork(items, sprint.name), assignees, carryoverIds) : null;
    }
    function forecastFor(item) {
        if (!usesTaskReview(item) || item.status === "Done") return null;
        return assigneeCapacityForecast(item, capacityReportFor(item), assignees.idFor(item));
    }
    const demoPeople = isSampleProject ? demoPeopleByName : new Map();
    const personForItem = (item) => {
        const id = assignees.idFor(item);
        const person = assignees.byId.get(id);
        if (person) return person;
        const previousMember = id ? members.find((member) => member.id === id) : null;
        const displayName = previousMember?.displayName ?? item.assignee;
        return { ...demoPeople.get(displayName), ...previousMember, id: displayName && !id ? undefined : id, displayName };
    };
    const currentName = currentUser.displayName || currentUser.email;
    const currentMember = live
        ? members.find((member) => member.status === "ACTIVE" && member.id === currentUser.id)
        : members.find((member) => member.status === "ACTIVE"
            && member.email?.toLowerCase() === currentUser.email.toLowerCase());
    const isDeveloper = live
        ? isLiveDeveloper
        : Boolean(currentMember && projectMemberRole(project, currentMember) === "Developer");
    const commentAuthorEmail = (canEdit || isDeveloper) && currentUser.email ? currentUser.email.trim().toLowerCase() : null;
    const mentionMembers = !live && persistent ? taskMentionMembers(project, members).filter(({ email }) => email !== commentAuthorEmail) : [];
    const linkedWorkItem = linkedTaskId && items.find((item) => item.id === linkedTaskId && (live || usesTaskReview(item)));
    const opensLinkedItem = live
        ? Boolean(linkedWorkItem && selected?.id === linkedWorkItem.id)
        : Boolean(commentAuthorEmail && linkedWorkItem && selected?.id === linkedWorkItem.id);
    const showAssignedFilter = live
        ? Boolean(isLiveContributor && currentUser.id)
        : (isDeveloper && Boolean(currentMember?.id));
    const filterByAssignment = showAssignedFilter && assignedToMe;
    const currentAssigneeUserId = live ? currentUser.id : currentMember?.id;
    const isAssignedDeveloper = (item) => Boolean(
        (live ? isLiveDeveloper : showAssignedFilter)
        && currentAssigneeUserId
        && assignees.idFor(item) === currentAssigneeUserId,
    );
    const activeSprintName = activeSprint?.name;
    const subtasksByParent = useMemo(
        () => groupByKey(items.filter((item) => item.type === "Subtask" && (!isBoard || item.sprint === activeSprintName)), ({ parentId }) => parentId),
        [items, isBoard, activeSprintName],
    );
    const sprintNames = useMemo(() => sprints.map(({ name }) => name), [sprints]);
    const openSprintNames = useMemo(() => sprintNames.filter((name) => !completedSprints.has(name)), [sprintNames, completedSprints]);
    const itemsBySprint = useMemo(() => groupByKey(items.filter(({ type }) => movableTypes.includes(type)), ({ sprint }) => sprint), [items]);
    const boardWork = useMemo(
        () => activeSprintName ? items.filter(({ sprint, type }) => sprint === activeSprintName && boardTypes.includes(type)) : [],
        [items, activeSprintName],
    );
    const assigneeFilterKey = (item) => {
        const id = assignees.idFor(item);
        if (id) return "member:" + id;
        return item.assignee ? "legacy:" + item.assignee : "";
    };
    const assigneeFilters = new Map(isBoard ? [] : assignees.choices.map((person) => ["member:" + person.id, person]));
    const assigneeFilterItems = isBoard
        ? boardWork.flatMap((item) => [item, ...(subtasksByParent.get(item.id) ?? [])])
        : items;
    for (const item of assigneeFilterItems) {
        const key = assigneeFilterKey(item);
        if (key && !assigneeFilters.has(key)) assigneeFilters.set(key, personForItem(item));
    }
    const filterAssignees = ["", ...assigneeFilters.keys()];
    const { attention, sprint: selectedSprints, ...fieldFilters } = activeFilters;
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const itemKeyPrefix = isSampleProject ? "SCRUM" : project.projectKey;
    const sampleDeveloper = members.find((member) => member.status === "ACTIVE" && projectMemberRole(project, member) === "Developer");
    const sampleDeveloperEmail = sampleDeveloper?.email;
    const sampleDeveloperId = sampleDeveloper?.id;
    const sampleDeveloperName = sampleDeveloper?.displayName;
    const keyFor = useCallback((item) => item?.itemKey || `${itemKeyPrefix}-${item.sequence}`, [itemKeyPrefix]);
    const blockedReasons = useMemo(() => {
        const reasons = new Map();
        for (const item of items) {
            if (item.status === "Done") continue;
            const waiting = dependencyWaitReason(readWorkItemDependencies(item, items, deletedItems), keyFor);
            const reason = [waiting, item.blockedReason].filter(Boolean).join(" · ");
            if (reason) reasons.set(item.id, reason);
        }
        return reasons;
    }, [items, deletedItems, keyFor]);
    const searchText = query.trim().toLowerCase();
    const matchesSearch = (item) => `${keyFor(item)} ${item.title}`.toLowerCase().includes(searchText);
    const matchesFields = (item) => Object.entries(fieldFilters)
        .every(([field, values]) => !values.length || values.includes(field === "assignee" ? assigneeFilterKey(item) : item[field] ?? ""));
    const matchesAssignment = (item) => !filterByAssignment || isAssignedDeveloper(item);
    function rowBlockedReason(item, sprint = item.sprint ?? "") {
        const ownReason = (item.sprint ?? "") === sprint && matchesAssignment(item) && blockedReasons.get(item.id);
        const blockedChild = subtasksByParent.get(item.id)?.find((child) =>
            (child.sprint ?? "") === sprint && matchesAssignment(child) && blockedReasons.has(child.id));
        return ownReason || (blockedChild ? `Subtask ${keyFor(blockedChild)} · ${blockedReasons.get(blockedChild.id)}` : "");
    }
    const matchesWorkItemFilters = (item) => matchesAssignment(item) && matchesFields(item) && matchesSearch(item) && (
        !attention.length
        || (attention.includes("Blocked") && blockedReasons.has(item.id))
        || (attention.includes("Overdue") && isWorkItemOverdue(item, today))
    );
    function rowOverdueReason(item, sprint) {
        if ((item.sprint ?? "") === sprint && matchesWorkItemFilters(item) && isWorkItemOverdue(item, today)) return "Overdue";
        const overdueChild = subtasksByParent.get(item.id)?.find((child) =>
            (child.sprint ?? "") === sprint && matchesWorkItemFilters(child) && isWorkItemOverdue(child, today));
        return overdueChild ? `Subtask ${keyFor(overdueChild)} overdue` : "";
    }
    let assignedSprintWork = null;
    if (!isBoard && filterByAssignment) {
        const itemIds = new Set(items.map(({ id }) => id));
        assignedSprintWork = groupByKey(items.filter((item) => item.sprint && matchesWorkItemFilters(item)
            && (item.type !== "Subtask" || itemIds.has(item.parentId))), ({ sprint }) => sprint);
    }
    const sprintFilterOptions = assignedSprintWork
        ? sprintNames.filter((name) => assignedSprintWork.has(name) || selectedSprints.includes(name))
        : sprintNames;
    const options = isBoard
        ? { type: [...boardTypes, "Subtask"], status: taskStatuses, assignee: filterAssignees, attention: ["Blocked", "Overdue"] }
        : { type: backlogFilterTypes, status: taskStatuses, assignee: filterAssignees, sprint: sprintFilterOptions, attention: ["Blocked", "Overdue"] };
    const hasMatchingSubtask = (item, sprint) => subtasksByParent.get(item.id)
        ?.some((subtask) => (subtask.sprint ?? "") === sprint && matchesWorkItemFilters(subtask));
    function matchesBacklogRow(item, sprint) {
        return ((item.sprint ?? "") === sprint && matchesWorkItemFilters(item)) || hasMatchingSubtask(item, sprint);
    }
    const isFilteringBacklog = Boolean(searchText || filterByAssignment || Object.values(activeFilters).some((values) => values.length));
    const visibleBacklogItems = isFilteringBacklog ? backlogItems.filter((item) => matchesBacklogRow(item, "")) : backlogItems;
    const visibleBoardItems = boardWork.filter((item) => matchesWorkItemFilters(item) || hasMatchingSubtask(item, item.sprint));
    function boardSubtaskAlerts(item) {
        const children = (subtasksByParent.get(item.id) ?? [])
            .filter((child) => child.sprint === item.sprint && matchesWorkItemFilters(child));
        return {
            blocked: (!attention.length || attention.includes("Blocked")) && children.some((child) => blockedReasons.has(child.id)),
            overdue: (!attention.length || attention.includes("Overdue")) && children.some((child) => isWorkItemOverdue(child, today)),
        };
    }
    const needsInvitationCriterionSample = slug === "devsphere" && items.some(needsDevSphereInvitationCriterionSample);
    const needsReviewCriterionSample = !reviewCriterionSampleAdded && sprints.some((sprint) => sprintStatus(sprint) === "ACTIVE");
    const needsReviewedCriterionSamples = slug === "devsphere" && items.some(needsDevSphereReviewedCriterionSamples);
    const needsSubtaskCriterionMigration = slug === "devsphere" && needsDevSphereSubtaskCriterionMigration(items);
    const dependencyDemoDeveloper = members.find(({ email }) => email === dependencyDemoDeveloperEmail);
    const dependencyDemoDeveloperId = assignees.byId.has(dependencyDemoDeveloper?.id) ? dependencyDemoDeveloper.id : null;
    const dependencyDemoDeveloperName = dependencyDemoDeveloperId ? dependencyDemoDeveloper.displayName : null;
    const needsDependencySample = isSampleProject && (!dependencyDemoDeveloper || dependencyDemoDeveloperId)
        && needsDevSphereDependencySample(items, deletedItems);
    useEffect(() => {
        if (live || !persistent) return;
        const sprintStorageKey = legacySprintStorageKey(userEmail, slug);
        function syncItems(event) {
            if (event.storageArea !== window.localStorage
                || (event.key !== itemsStorageKey && event.key !== sprintStorageKey && event.key !== null)) return;
            setBacklog(readBacklogState(userEmail, slug, isSampleProject, persistent));
        }
        window.addEventListener("storage", syncItems);
        return () => window.removeEventListener("storage", syncItems);
    }, [live, persistent, itemsStorageKey, userEmail, slug, isSampleProject]);

    useEffect(() => {
        if (isBoard && !activeSprint && dialog.current?.open) dialog.current.close();
    }, [isBoard, activeSprint]);

    useEffect(() => {
        if (live || drawerOnly || !isAuthMock || !canEdit || slug !== "devsphere"
            || (!needsDependencySample && !needsInvitationCriterionSample && !needsReviewCriterionSample && !needsReviewedCriterionSamples
                && !needsSubtaskCriterionMigration && subtaskCriterionSamplesAdded
                && subtaskSamplesAdded && (!isBoard || boardSamplesAdded))) return;
        let mounted = true;
        if (needsDependencySample && (!persistent || !dependencyDemoDeveloperId)) {
            shareDevSphereDependencyDemo(currentUser).catch(() => {
                if (mounted) setBoardMessage("The DevSphere dependency demo could not be shared.");
            });
            return () => { mounted = false; };
        }
        function seed() {
            if (!mounted) return null;
            const latest = readBacklogState(userEmail, slug, isSampleProject, persistent);
            const options = {
                keyPrefix: itemKeyPrefix,
                manager: { email: currentUser.email.trim().toLowerCase(), displayName: currentName },
                developer: sampleDeveloperId ? { id: sampleDeveloperId, email: sampleDeveloperEmail, displayName: sampleDeveloperName } : null,
            };
            const withBoard = isBoard ? addDevSphereBoardSamples(latest, {
                ...options, nextSequence: nextSequence(latest.items, itemsStorageKey, persistent),
            }) : latest;
            const withSubtasks = addDevSphereSubtaskSamples(withBoard, {
                ...options, nextSequence: nextSequence(withBoard.items, itemsStorageKey, persistent),
            });
            const withSubtaskCriteria = addDevSphereSubtaskCriterionSamples(withSubtasks, {
                ...options, nextSequence: nextSequence(withSubtasks.items, itemsStorageKey, persistent),
            });
            const withInvitationCriterion = addDevSphereInvitationCriterionSample(withSubtaskCriteria, options);
            const withReviewTask = addDevSphereReviewCriterionSample(withInvitationCriterion, {
                ...options, nextSequence: nextSequence(withInvitationCriterion.items, itemsStorageKey, persistent),
            });
            const withReviewedCriteria = addDevSphereReviewedCriterionSamples(withReviewTask, options);
            const next = needsDependencySample ? addDevSphereDependencySample(withReviewedCriteria, {
                developer: { id: dependencyDemoDeveloperId, displayName: dependencyDemoDeveloperName },
                nextSequence: nextSequence(withReviewedCriteria.items, itemsStorageKey, persistent),
            }) : withReviewedCriteria;
            if (next !== latest && !writeBacklogState(itemsStorageKey, next, persistent)) return null;
            return next;
        }
        const run = persistent && navigator.locks ? navigator.locks.request(itemsStorageKey, seed) : Promise.resolve().then(seed);
        run.then((next) => {
            if (mounted && next) setBacklog(next);
        }).catch(() => {
            if (mounted) setBoardMessage("The Board sample data could not be saved.");
        });
        return () => { mounted = false; };
    }, [live, drawerOnly, isBoard, canEdit, slug, boardSamplesAdded, subtaskSamplesAdded, subtaskCriterionSamplesAdded,
        needsDependencySample, dependencyDemoDeveloperId, dependencyDemoDeveloperName, needsInvitationCriterionSample, needsReviewCriterionSample,
        needsReviewedCriterionSamples, needsSubtaskCriterionMigration,
        userEmail, isSampleProject, persistent, itemsStorageKey, itemKeyPrefix,
        currentUser, currentName, sampleDeveloperEmail, sampleDeveloperId, sampleDeveloperName]);

    useEffect(() => {
        if (opensLinkedItem && dialog.current && !dialog.current.open) dialog.current.showModal();
    }, [opensLinkedItem]);

    useEffect(() => {
        if (live || drawerOnly || !canEdit || !items.some((item) => item.assignee && !Object.hasOwn(item, "assigneeId"))) return;
        let mounted = true;
        function migrate() {
            if (!mounted) return;
            const access = persistent ? readCurrentProjectAccess(currentUser, slug) : { project, members, isManager: true };
            if (!access.isManager) return;
            const { idFor } = workItemAssignees(access.project, access.members);
            const latest = readBacklogState(userEmail, slug, isSampleProject, persistent);
            const next = migrateWorkItemAssignees(latest, idFor);
            if (next !== latest && writeBacklogState(itemsStorageKey, next, persistent)) setBacklog(next);
        }
        const run = persistent && navigator.locks ? navigator.locks.request(itemsStorageKey, migrate) : Promise.resolve().then(migrate);
        run.catch(() => {
            if (mounted) setBoardMessage("Existing assignments could not be updated.");
        });
        return () => { mounted = false; };
    }, [live, drawerOnly, canEdit, currentUser, isSampleProject, items, itemsStorageKey, members, persistent, project, slug, userEmail]);

    function readLatest() {
        return readBacklogState(userEmail, slug, isSampleProject, persistent);
    }

    function saveBacklog(state) {
        if (!writeBacklogState(itemsStorageKey, state, persistent)) return false;
        setBacklog(state);
        onBacklogChange?.(state);
        return true;
    }

    function bumpLive() {
        setLiveRevision((value) => value + 1);
        onBacklogChange?.();
    }

    function reviewPermissions(item, currentSprints = sprints, currentItems = items, currentDeletedItems = deletedItems) {
        const editable = isWorkEditable(item, currentSprints);
        if (live) {
            return {
                isManager: isLivePm && editable,
                doneRestricted: !workflow.data || (workflow.data.doneLocked
                    && (!workflow.data.owner || !item.acceptanceCriteria?.length)),
                canReopen: isLivePm && editable,
                isAssignedDeveloper: editable && (isLivePm || isAssignedDeveloper(item)),
                hasUnfinishedDependencies: hasUnfinishedDependencies(item, currentItems, currentDeletedItems),
            };
        }
        return {
            isManager: canEdit && editable,
            canReopen: syncGantt && workItemSyncAvailable,
            isAssignedDeveloper: editable && isAssignedDeveloper(item),
            hasUnfinishedDependencies: hasUnfinishedDependencies(item, currentItems, currentDeletedItems),
        };
    }

    async function updateTaskActivity(itemId, applyChange, { allowClosed = false } = {}) {
        function commit() {
            const latest = readLatest();
            const item = latest.items.find(({ id }) => id === itemId);
            if (!item) {
                setBacklog(latest);
                return "This task is no longer available.";
            }
            if (!allowClosed && !isWorkEditable(item, latest.sprints)) {
                setBacklog(latest);
                return isBoard ? "This work item is no longer in the active sprint." : "This sprint has been completed.";
            }
            const permissions = reviewPermissions(item, latest.sprints, latest.items, latest.deletedItems);
            if (persistent) {
                const access = readCurrentProjectAccess(currentUser, slug);
                const { byId, idFor } = workItemAssignees(access.project, access.members);
                const developerId = access.member?.id;
                const editable = isWorkEditable(item, latest.sprints);
                permissions.isManager = access.isManager && editable;
                permissions.isAssignedDeveloper = Boolean(access.project && editable && byId.has(developerId) && idFor(item) === developerId);
            }
            const result = applyChange(item, permissions, currentName, latest.items, latest.sprints, latest.deletedItems);
            if (result.error) {
                setBacklog(latest);
                return result.error;
            }
            if (result.item === item) return;
            const next = latest.items.map((entry) => entry.id === itemId ? result.item : entry);
            const blockerAlerts = result.blockerAlert ? [...latest.blockerAlerts, result.blockerAlert] : latest.blockerAlerts;
            const mentionAlerts = result.mentionAlerts?.length ? [...latest.mentionAlerts, ...result.mentionAlerts] : latest.mentionAlerts;
            if (!saveBacklog({ ...latest, items: next, blockerAlerts, mentionAlerts })) return "The task could not be saved. Try again.";
        }

        return persistent && navigator.locks ? navigator.locks.request(itemsStorageKey, commit) : commit();
    }

    function saveTaskComment(itemId, values) {
        if (live) {
            const item = items.find(({ id }) => id === itemId);
            if (!item || !commentAuthorEmail) return "You can’t comment on this work item.";
            const actor = currentMember?.displayName || currentName;
            const result = applyTaskComment(item, { email: commentAuthorEmail, displayName: actor }, values, []);
            if (result.error) return result.error;
            if (result.item) {
                setLiveCommentsByItemId((prev) => {
                    const next = new Map(prev);
                    next.set(itemId, result.item.comments ?? []);
                    return next;
                });
            }
            return "";
        }
        return updateTaskActivity(itemId, (item) => {
            const email = commentAuthorEmail;
            if (!email) return { error: "You can’t comment on this work item." };
            let eligible = [];
            if (persistent) {
                const workspace = workspaceList(email).find((entry) => entry.slug === slug && entry.status === "ACTIVE");
                const currentProject = workspace && readProject(email, slug);
                const member = workspace?.members?.find((entry) => entry.email === email && entry.status === "ACTIVE");
                if (!currentProject || !(isProjectManager(currentProject, workspace, currentUser)
                    || (member && projectMemberRole(currentProject, member) === "Developer"))) {
                    return { error: "You can’t comment on this work item." };
                }
                eligible = taskMentionMembers(currentProject, workspace.members);
            }
            const actor = currentMember?.displayName || currentName;
            const result = applyTaskComment(item, { email, displayName: actor }, values, eligible);
            if (!result.recipients?.length) return result;
            return {
                ...result,
                mentionAlerts: result.recipients.map((recipient) => ({
                    id: crypto.randomUUID(), recipient, taskId: item.id, key: keyFor(item), title: item.title, actor, at: result.at,
                })),
            };
        }, { allowClosed: true });
    }

    async function updateTaskReview(itemId, action, values = {}) {
        if (live && liveApi) {
            const item = items.find(({ id }) => id === itemId);
            if (!item) return "This task is no longer available.";
            try {
                if (action === "approve" && reviewPermissions(item).doneRestricted) {
                    workflow.reload();
                    return t("Check the Done lock and acceptance criteria before approval.");
                }
                await liveApi.runReviewAction(item, action, values);
                bumpLive();
                return "";
            } catch (error) {
                return error?.message || "The task could not be updated. Try again.";
            }
        }
        return updateTaskActivity(itemId, (item, permissions, actor, currentItems) => {
            const candidate = action === "block" && values.relatedWorkItemId
                ? currentItems.find(({ id }) => id === values.relatedWorkItemId) : null;
            const related = candidate ? { id: candidate.id, key: keyFor(candidate), title: candidate.title } : null;
            const result = applyTaskReviewAction(item, permissions, action, values, actor, related, { githubDemo: isAuthMock });
            if (!result.item || action !== "block" || !persistent) return result;
            const manager = readProject(currentUser.email, slug)?.pmAssignment;
            if (manager?.status !== "ACCEPTED" || !manager.email) return result;
            const entry = result.item.reviewHistory.at(-1);
            return {
                ...result,
                blockerAlert: {
                    id: crypto.randomUUID(), recipient: manager.email, key: keyFor(item), title: item.title,
                    actor: entry.actor, at: entry.at, reason: entry.reason, relatedWorkItem: related,
                },
            };
        });
    }

    async function updateTaskDependency(itemId, action, dependencyId) {
        if (live && liveApi) {
            const item = items.find(({ id }) => id === itemId);
            if (!item) return "This task is no longer available.";
            try {
                if (action === "add") await liveApi.addDependency(item, dependencyId);
                else if (action === "remove") await liveApi.removeDependency(item, dependencyId);
                bumpLive();
                return "";
            } catch (error) {
                return error?.message || "Dependencies could not be updated. Try again.";
            }
        }
        return updateTaskActivity(itemId, (item, permissions, actor, currentItems, currentSprints, currentDeletedItems) => {
            const result = applyWorkItemDependency(item, permissions, action, dependencyId, currentItems, actor, keyFor, currentDeletedItems);
            if (action !== "add" || !persistent || !result.item || permissions.hasUnfinishedDependencies) return result;
            if (!isBoard && !currentSprints.some((sprint) => sprint.name === item.sprint && sprintStatus(sprint) === "ACTIVE")) return result;
            const reason = dependencyWaitReason(readWorkItemDependencies(result.item, currentItems, currentDeletedItems), keyFor);
            const manager = readProject(currentUser.email, slug)?.pmAssignment;
            if (!reason || manager?.status !== "ACCEPTED" || !manager.email) return result;
            const entry = result.item.reviewHistory.at(-1);
            return {
                ...result,
                blockerAlert: {
                    id: crypto.randomUUID(), recipient: manager.email, key: keyFor(item), title: item.title,
                    actor, at: entry.at, reason, relatedWorkItem: entry.relatedWorkItem, kind: "dependency",
                },
            };
        });
    }

    function selectDetailItem(id) {
        setBoardReviewAction(null);
        setSelectedId(id);
    }

    function navigateDetailItem(id) {
        dialog.current.querySelector("[data-close]")?.focus();
        selectDetailItem(id);
    }

    function openItem(event, id, nextMode = "details", returnFocus = event.currentTarget, reviewAction = null) {
        trigger.current = returnFocus;
        deleteFromParent.current = false;
        setDeleteItemError("");
        setDependencyPath([]);
        setSelectedId(id);
        setBoardReviewAction(reviewAction);
        setMode(nextMode);
        dialog.current.showModal();
    }

    async function updateLiveCriterion(itemId, action, values) {
        const item = items.find(({ id }) => id === itemId);
        if (!item || !liveApi) return "This task is no longer available.";
        try {
            if (action === "addCriterionEvidence") {
                setLiveEvidenceById((prev) => {
                    const next = new Map(prev);
                    const existing = next.get(values.id) ?? [];
                    const crit = (item.acceptanceCriteria ?? []).find((c) => c.id === values.id);
                    next.set(values.id, [...existing, {
                        id: crypto.randomUUID(),
                        kind: crit?.kind || "MANUAL",
                        value: values.value,
                        actor: currentMember?.displayName || currentName,
                        at: new Date().toISOString(),
                    }]);
                    return next;
                });
                return "";
            }
            if (action === "saveCriterion") {
                if (values.id) await liveApi.replaceCriterion(item, values.id, values);
                else await liveApi.createCriterion(item, values);
            } else if (action === "verifyCriterion") {
                await liveApi.verifyCriterion(item, values.id, values.decision);
            }
            const { criteria, qualityGate } = await liveApi.loadItemExtras(itemId);
            setCriteriaByItemId((prev) => {
                const next = new Map(prev);
                next.set(itemId, criteria);
                return next;
            });
            setGatesByItemId((prev) => {
                const next = new Map(prev);
                next.set(itemId, qualityGate);
                return next;
            });
            return "";
        } catch (error) {
            return error?.message || "Could not update criterion. Try again.";
        }
    }

    async function updateLiveProgress(itemId, values) {
        const item = items.find(({ id }) => id === itemId);
        if (!item || !liveApi) return "This task is no longer available.";
        try {
            if (Object.hasOwn(values, "remainingHours")) {
                await liveApi.updateItemFields(item, {
                    remainingMinutes: Math.max(0, Math.round(Number(values.remainingHours) * 60)),
                });
                bumpLive();
            }
            return "";
        } catch (error) {
            return error?.message || "Progress could not be saved. Try again.";
        }
    }

    async function transitionBoardItem(event, id, target, returnFocus) {
        if (live && liveApi) {
            setBoardDropNotice(null);
            const item = items.find((entry) => entry.id === id);
            if (!item || item.status === target) return;
            const title = t("Couldn’t move {key}", { key: keyFor(item) });
            const permissions = reviewPermissions(item, sprints, items, deletedItems);
            if (!permissions.isManager && !permissions.isAssignedDeveloper) {
                setBoardDropNotice({
                    title,
                    detail: t("Only the assigned Developer or PM can move this work item."),
                    tone: "warning",
                });
                return;
            }
            if ((target === "Done" || item.status === "Done") && !permissions.isManager) {
                setBoardDropNotice({
                    title,
                    detail: t("Only the PM can move work items to or from Done."),
                    tone: "warning",
                });
                return;
            }
            if (target === "Done" && (!workflow.data || (workflow.data.doneLocked
                    && (!workflow.data.owner || item.status !== "In review")))) {
                setBoardDropNotice({ title, tone: "warning", detail: t(!workflow.data
                    ? "Cannot load board rules." : "Only the workspace owner with the PM role can approve a card from In review.") });
                workflow.reload();
                return;
            }
            const nextBackendStatus = toBackendWorkStatus(target);
            if (target !== "Done") setLiveStatusOverrides((prev) => {
                const next = new Map(prev);
                next.set(item.id, { status: nextBackendStatus });
                return next;
            });
            try {
                const updated = await liveApi.moveBoardStatus(item, target);
                setLiveStatusOverrides((prev) => {
                    const next = new Map(prev);
                    next.set(item.id, {
                        status: updated?.status ?? nextBackendStatus,
                        version: updated?.version ?? ((item._version ?? 0) + 1),
                        acceptedBy: updated?.acceptedBy ?? null,
                        completedAt: updated?.completedAt ?? null,
                    });
                    return next;
                });
                bumpLive();
            } catch (err) {
                setLiveStatusOverrides((prev) => {
                    const next = new Map(prev);
                    next.delete(item.id);
                    return next;
                });
                if (target === "Done") workflow.reload();
                setBoardDropNotice({
                    title,
                    detail: err?.code === "QUALITY_GATE_EVIDENCE_MISSING"
                        ? t("Check acceptance criteria, dependencies and quality checks before approval.")
                        : err?.message || t("Couldn’t save this change."),
                    tone: "error",
                });
            }
            return;
        }
        function rejectionFor(item, permissions, items, deletedItems) {
            const waiting = permissions.hasUnfinishedDependencies
                ? readWorkItemDependencies(item, items, deletedItems).filter(({ item }) => item?.status !== "Done")
                    .map(({ item }) => item ? keyFor(item) : "an unavailable work item")
                : [];
            const reason = waiting.length ? `Waiting for ${dependencyKeyList.format(waiting)} to be completed` : "";
            return boardDropError(item, target, permissions, reason);
        }

        setBoardDropNotice(null);
        const latest = readLatest();
        const item = latest.items.find((entry) => entry.id === id);
        const title = `Couldn’t move ${item ? keyFor(item) : "work item"}`;
        function showNotice(detail, tone = "warning") {
            setBoardDropNotice({ title, detail, tone });
        }

        if (!item || !isWorkEditable(item, latest.sprints)) {
            setBacklog(latest);
            showNotice(item ? "This work item is no longer in the active Sprint." : "This work item is no longer on the Board.");
            return;
        }
        if (item.status === target) {
            setBacklog(latest);
            return;
        }
        const permissions = reviewPermissions(item, latest.sprints, latest.items, latest.deletedItems);
        const action = boardDropAction(item, target, permissions);
        if (!action) {
            setBacklog(latest);
            showNotice(rejectionFor(item, permissions, latest.items, latest.deletedItems));
        } else if (action === "start") {
            let rejected = false;
            const error = await updateTaskActivity(id, (item, permissions, actor, items, sprints, deletedItems) => {
                if (item.status === target) return { item };
                if (!boardDropAction(item, target, permissions)) {
                    rejected = true;
                    return { error: rejectionFor(item, permissions, items, deletedItems) };
                }
                return applyTaskReviewAction(item, permissions, action, {}, actor);
            }).catch(() => "Couldn’t save this change. Try again.");
            if (error) showNotice(error, rejected ? "warning" : "error");
        } else {
            setBacklog(latest);
            openItem(event, id, "details", returnFocus, action);
        }
    }

    function openSprintAction(button, sprint, action) {
        trigger.current = button;
        setManagedSprintName(sprint.name);
        setSprintError("");
        setMode(action);
        dialog.current.showModal();
    }

    async function runSprintChange(commit) {
        if (!canEdit || sprintPending) return;
        setSprintPending(true);
        setSprintError("");
        const apply = () => dialog.current?.open ? commit() : undefined;
        try {
            const error = persistent && navigator.locks ? await navigator.locks.request(itemsStorageKey, apply) : apply();
            if (error) setSprintError(error);
        } catch {
            setSprintError("The sprint could not be saved. Try again.");
        } finally {
            setSprintPending(false);
        }
    }

    async function confirmSprint({ note, retrospective }) {
        if (!managedSprint) return;
        const starting = mode === "startSprint";
        if (live && liveApi) {
            if (!canEdit || sprintPending) return;
            setSprintPending(true);
            setSprintError("");
            try {
                if (starting) await liveApi.startSprint(managedSprint);
                else await liveApi.closeSprint(managedSprint, { note, retrospective });
                bumpLive();
                if (!starting) {
                    setBacklogExpanded(true);
                    setActiveFilters(emptyFilters);
                    setSelectedItems(new Set());
                    setQuery("");
                }
                dialog.current?.close();
            } catch (error) {
                setSprintError(error?.message || "The sprint could not be saved. Try again.");
            } finally {
                setSprintPending(false);
            }
            return;
        }
        return runSprintChange(() => {
            const latest = readLatest();
            const sprint = latest.sprints.find(({ name }) => name === managedSprintName);
            if (!sprint) return "This sprint is no longer available.";
            const work = sprintWork(latest.items, sprint.name);
            const validation = starting ? startSprintError(sprint, latest.sprints, work)
                : sprintStatus(sprint) !== "ACTIVE" ? "Only an active sprint can be completed." : "";
            if (validation) {
                setBacklog(latest);
                return validation;
            }

            if (starting) {
                const access = persistent ? readCurrentProjectAccess(currentUser, slug) : { project, members, isManager: canEdit };
                if (!access.isManager) return "Only the PM can start this sprint.";
                const currentAssignees = workItemAssignees(access.project, access.members);
                const warnings = sprintCapacityWarnings(sprintCapacity(sprint, work, currentAssignees, sprintCarryoverIds(latest.sprints)));
                if (JSON.stringify(warnings) !== JSON.stringify(capacityWarnings)) {
                    setBacklog(latest);
                    return "Sprint capacity changed. Review the updated warnings before starting.";
                }
            }

            let nextSprint;
            let nextItems = latest.items;
            if (starting) {
                nextSprint = { ...sprint, status: "ACTIVE", startedAt: new Date().toISOString(), committedPoints: sprintPoints(work) };
            } else {
                const { done, unfinished, carryIds, points } = completionPreview(work, latest.sprints);
                if (JSON.stringify([done, unfinished, points]) !== JSON.stringify([preview.done, preview.unfinished, preview.points])) {
                    setBacklog(latest);
                    return "Sprint work changed. Review the updated results before completing.";
                }
                nextSprint = { ...sprint, status: "COMPLETED", completedAt: new Date().toISOString(),
                    summary: { done, unfinished, points, committedPoints: sprint.committedPoints ?? null, note, retrospective } };
                nextItems = latest.items.map((item) => item.sprint === sprint.name && carryIds.has(item.id) ? { ...item, sprint: "" } : item);
            }

            const nextSprints = latest.sprints.map((entry) => entry === sprint ? nextSprint : entry);
            if (!saveBacklog({ ...latest, items: nextItems, sprints: nextSprints })) return "The sprint could not be saved. Try again.";
            if (!starting) {
                setBacklogExpanded(true);
                setActiveFilters(emptyFilters);
                setSelectedItems(new Set());
                setQuery("");
            }
            dialog.current.close();
        });
    }

    async function saveSprint(values) {
        if (!canEdit) return;
        if (live && liveApi) {
            setSprintPending(true);
            setSprintError("");
            try {
                if (managedSprint) await liveApi.updateSprint(managedSprint, values);
                else await liveApi.createSprint(values);
                bumpLive();
                setActiveFilters(emptyFilters);
                setQuery("");
                dialog.current?.close();
            } catch (error) {
                setSprintError(error?.message || "The sprint could not be saved. Try again.");
            } finally {
                setSprintPending(false);
            }
            return;
        }
        const latest = readLatest();
        const original = latest.sprints.find(({ name }) => name === managedSprintName);
        if ((mode === "editSprint" && (!original || sprintStatus(original) === "COMPLETED"))
            || latest.sprints.some((sprint) => sprint !== original && sprint.name.toLowerCase() === values.name.toLowerCase())) return;
        const next = original ? latest.sprints.map((sprint) => sprint === original ? { ...sprint, ...values } : sprint)
            : [...latest.sprints, { ...values, status: "PLANNED" }];
        const rename = (items) => original && values.name !== original.name
            ? items.map((item) => item.sprint === original.name ? { ...item, sprint: values.name } : item) : items;
        if (!saveBacklog({ ...latest, items: rename(latest.items), deletedItems: rename(latest.deletedItems), sprints: next })) return;
        setActiveFilters(emptyFilters);
        setQuery("");
        dialog.current.close();
    }

    async function saveSprintCapacity(sprintName, field, changes) {
        if (!canEdit) return "Only the PM can edit capacity.";

        function commit() {
            const access = persistent ? readCurrentProjectAccess(currentUser, slug) : { project, members, isManager: canEdit };
            if (!access.isManager) return "Only the PM can edit capacity.";
            const latest = readLatest();
            const sprint = latest.sprints.find(({ name }) => name === sprintName);
            if (!sprint || sprintStatus(sprint) !== "PLANNED") return "Capacity can only be edited for a planned sprint.";
            const currentAssignees = workItemAssignees(access.project, access.members);
            if (field === "capacityHours") {
                if (changes.some(([id]) => !currentAssignees.byId.has(id))) return "A Developer is no longer assigned to the project.";
                if (changes.some(([, value]) => value !== null && capacityHours(value) === null)) return "Enter nonnegative hours with up to two decimal places.";
            } else {
                const [[id, value]] = changes;
                if (value !== "" && !capacityEstimateModes.includes(value)) return "Choose whether to count the Task or the Subtasks.";
                const report = sprintCapacity(sprint, sprintWork(latest.items, sprint.name), currentAssignees, sprintCarryoverIds(latest.sprints));
                if (!report.overlaps.some(({ item }) => item.id === id)) return "These estimates changed. Review the current work items.";
            }

            const saved = { ...sprint[field] };
            for (const [id, value] of changes) {
                if (value === null || value === "") delete saved[id];
                else saved[id] = value;
            }
            const next = latest.sprints.map((entry) => entry === sprint ? { ...entry, [field]: saved } : entry);
            if (!saveBacklog({ ...latest, sprints: next })) return "Sprint capacity could not be saved. Try again.";
        }

        try {
            return persistent && navigator.locks ? await navigator.locks.request(itemsStorageKey, commit) : commit();
        } catch {
            return "Sprint capacity could not be saved. Try again.";
        }
    }

    async function confirmAvailableHours(changes) {
        if (!managedSprint || sprintPending) return;
        setSprintPending(true);
        setSprintError("");
        const error = await saveSprintCapacity(managedSprint.name, "capacityHours", changes);
        setSprintPending(false);
        if (error) setSprintError(error);
        else dialog.current?.close();
    }

    function deleteSprint() {
        return runSprintChange(() => {
            const latest = readLatest();
            const sprint = latest.sprints.find(({ name }) => name === managedSprintName);
            if (!sprint || !["PLANNED", "ACTIVE"].includes(sprintStatus(sprint))) {
                return "Only planned or active sprints can be deleted.";
            }
            const next = latest.sprints.filter((entry) => entry !== sprint);
            const clearSprint = (items) => items.map((item) => item.sprint === sprint.name ? { ...item, sprint: "" } : item);
            if (!saveBacklog({ ...latest, items: clearSprint(latest.items), deletedItems: clearSprint(latest.deletedItems), sprints: next })) {
                return "The sprint could not be deleted. Try again.";
            }
            setActiveFilters(emptyFilters);
            setQuery("");
            setBacklogExpanded(true);
            dialog.current.close();
        });
    }

    async function moveToSprint(id, sprint) {
        clearBacklogDrag();
        if (live && liveApi) {
            const item = items.find((entry) => entry.id === id);
            if (!item || !canManageItem(item, sprints) || (item.sprint || "") === sprint) return;
            const targetSprint = sprint ? sprints.find((entry) => entry.name === sprint && sprintStatus(entry) !== "COMPLETED") : null;
            if (sprint && !targetSprint) return;
            try {
                await liveApi.moveItemToSprint(item, targetSprint?.id ?? null);
                bumpLive();
                if (!sprint) setBacklogExpanded(true);
                setQuery("");
                setActiveFilters(emptyFilters);
            } catch {
                setBoardMessage("Could not move work item to sprint.");
            }
            return;
        }
        const latest = readLatest();
        const item = latest.items.find((entry) => entry.id === id);
        if (!item || !canManageItem(item, latest.sprints)
            || (!movableTypes.includes(item.type) && !(isBoard && item.type === "Subtask")) || (item.sprint || "") === sprint
            || (sprint && !latest.sprints.some((entry) => entry.name === sprint && sprintStatus(entry) !== "COMPLETED"))) return;
        const next = latest.items.map((entry) => entry.id === id || (entry.type === "Subtask" && entry.parentId === id
            && (entry.sprint || "") === (item.sprint || "")) ? { ...entry, sprint } : entry);
        if (!saveBacklog({ ...latest, items: next })) return;
        if (!sprint) setBacklogExpanded(true);
        setQuery("");
        setActiveFilters(emptyFilters);
    }

    function reorderSprintItem(id, targetId) {
        if (!canEdit || id === targetId) return;
        const latest = readLatest();
        const next = [...latest.items];
        const from = next.findIndex((item) => item.id === id);
        const to = next.findIndex((item) => item.id === targetId);
        if (from < 0 || to < 0 || next[from].sprint !== next[to].sprint || !canManageItem(next[from], latest.sprints)
            || (isBoard && next[from].status !== next[to].status)) return;
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        saveBacklog({ ...latest, items: next });
    }

    async function reorderProductBacklog(id, targetId, position) {
        if (!canEdit || isFilteringBacklog || id === targetId) return;
        setBacklogOrderError("");

        function commit() {
            if (persistent && !readCurrentProjectAccess(currentUser, slug).isManager) return;
            const latest = readLatest();
            const ordered = latest.items.filter(isProductBacklogItem);
            const from = ordered.findIndex((item) => item.id === id);
            const to = ordered.findIndex((item) => item.id === targetId);
            if (from < 0 || to < 0) return;
            const after = position ? position === "after" : from < to;
            const destination = to + Number(after) - Number(from < to);
            if (destination === from) return;

            const [item] = ordered.splice(from, 1);
            ordered.splice(destination, 0, item);
            // Reuse the backlog slots so Sprint work and Subtasks keep their order.
            let index = 0;
            const next = latest.items.map((entry) => isProductBacklogItem(entry) ? ordered[index++] : entry);
            if (!saveBacklog({ ...latest, items: next })) setBacklogOrderError("The backlog order could not be saved. Try again.");
        }

        try {
            if (persistent && navigator.locks) await navigator.locks.request(itemsStorageKey, commit);
            else commit();
        } catch {
            setBacklogOrderError("The backlog order could not be saved. Try again.");
        }
    }

    function clearBacklogDrag() {
        backlogDragId.current = null;
        setBacklogDrop(null);
    }

    function productBacklogDropPosition(event, targetId) {
        if (!backlogDragId.current || backlogDragId.current === targetId || !event.dataTransfer.types.includes(workItemDragType)) return null;
        const row = event.currentTarget.getBoundingClientRect();
        return event.clientY < row.top + row.height / 2 ? "before" : "after";
    }

    function openSubtaskDelete(id) {
        deleteFromParent.current = true;
        setDeleteItemError("");
        dialog.current.querySelector("[data-close]").focus();
        setSelectedId(id);
        setMode("deleteItem");
    }

    function returnFromDelete() {
        if (deleteFromParent.current && selected?.type === "Subtask" && items.some(({ id }) => id === selected.parentId)) {
            deleteFromParent.current = false;
            setSelectedId(selected.parentId);
            setMode("details");
            dialog.current.querySelector("[data-close]").focus();
            return;
        }
        dialog.current.close();
    }

    async function deleteWorkItem(confirmedSignature) {
        if (live && liveApi) {
            const item = items.find(({ id }) => id === selectedId);
            if (!item || !canManageItem(item, sprints)) {
                setDeleteItemError("This work item can no longer be deleted.");
                return;
            }
            try {
                await liveApi.deleteItem(item.id);
                bumpLive();
                selectItems([item.id], false);
                returnFromDelete();
            } catch (error) {
                setDeleteItemError(error?.message || "The work item could not be deleted. Try again.");
            }
            return;
        }
        function commit() {
            const latest = readLatest();
            const item = latest.items.find(({ id }) => id === selectedId);
            const access = persistent ? readCurrentProjectAccess(currentUser, slug) : null;
            if (!item || !canManageItem(item, latest.sprints)
                || (!movableTypes.includes(item.type) && item.type !== "Subtask")
                || (access && !access.isManager)) return "This work item can no longer be deleted.";
            const { ids, subtasks, signature } = readWorkItemDeletion(item.id, latest.items);
            if (signature !== confirmedSignature) {
                setBacklog(latest);
                return "The affected work items changed. Review the updated list before deleting.";
            }
            const sequenceKey = `${backlogStorageKey(userEmail, slug)}:lastSequence`;
            writeDemoValue(sequenceKey, Math.max(readSequence(sequenceKey, persistent), item.sequence, ...subtasks.map(({ sequence }) => sequence)), persistent);
            let next;
            if (!isBoard) {
                const manager = access?.member ?? currentMember;
                next = softDeleteWorkItem(latest, item.id, ids, {
                    actor: manager?.displayName || currentName, actorId: manager?.id ?? currentUser.email,
                });
            } else {
                const removed = new Map([item, ...subtasks].map((entry) => [entry.id, { id: entry.id, key: keyFor(entry), title: entry.title }]));
                const at = new Date().toISOString();
                const nextItems = latest.items.filter(({ id }) => !ids.has(id)).map((entry) => {
                    const kept = entry.parentId === item.id ? { ...entry, parentId: "" } : entry;
                    return removeWorkItemDependencies(kept, ids, currentName, at, (id) => removed.get(id));
                });
                next = { ...latest, items: nextItems, removedWorkItemIds: [...new Set([
                    ...(latest.removedWorkItemIds ?? []), ...[item, ...subtasks].filter(usesTaskReview).map(({ id }) => id),
                ])] };
            }
            if (!saveBacklog(next)) return "The work item could not be deleted. Try again.";
            selectItems(ids, false);
            returnFromDelete();
        }

        try {
            const error = persistent && navigator.locks ? await navigator.locks.request(itemsStorageKey, commit) : commit();
            setDeleteItemError(error ?? "");
        } catch {
            setDeleteItemError("The work item could not be deleted. Try again.");
        }
    }

    async function restoreDeletedWorkItem(itemId) {
        if (isBoard || !canEdit || restorePending) return;
        const saveError = "The work item could not be restored. Try again.";
        function commit() {
            const latest = readLatest();
            const access = persistent ? readCurrentProjectAccess(currentUser, slug) : null;
            if (access && !access.isManager) return { error: "Only the PM can restore work items." };
            const manager = access?.member ?? currentMember;
            const result = restoreWorkItem(latest, itemId, {
                actor: manager?.displayName || currentName, actorId: manager?.id ?? currentUser.email,
            });
            if (result.error) {
                setBacklog(latest);
                return result;
            }
            if (!saveBacklog(result.state)) return { error: saveError };
            return result;
        }

        setRestorePending(true);
        setRestoreNotice(null);
        setRestoreError(null);
        try {
            const result = persistent && navigator.locks ? await navigator.locks.request(itemsStorageKey, commit) : commit();
            if (result.error) {
                setRestoreError({ itemId, message: result.error });
                return;
            }
            if (!result.item.sprint) setBacklogExpanded(true);
            setRestoreNotice(`${keyFor(result.item)} restored to ${result.item.sprint || "Product Backlog"}.`);
        } catch {
            setRestoreError({ itemId, message: saveError });
        } finally {
            setRestorePending(false);
        }
    }

    function appendWorkItem(latest, title, type, sprint) {
        const item = { id: crypto.randomUUID(), sequence: nextSequence(latest.items, itemsStorageKey, persistent), title, type, sprint, status: statuses[0] };
        if (!saveBacklog({ ...latest, items: [...latest.items, item] })) return false;
        setQuery("");
        setActiveFilters(emptyFilters);
        return true;
    }

    async function createBacklogItem(title, type, sprint = "") {
        if (live && liveApi) {
            if ((!canEdit && !(isLiveDeveloper && type === "Bug")) || !title || !movableTypes.includes(type)) return false;
            const targetSprint = sprint ? sprints.find((entry) => entry.name === sprint && sprintStatus(entry) !== "COMPLETED") : null;
            if (sprint && !targetSprint) return false;
            try {
                await liveApi.createItem({ title, type, sprintId: targetSprint?.id ?? null });
                bumpLive();
                setQuery("");
                setActiveFilters(emptyFilters);
                return true;
            } catch {
                return false;
            }
        }
        function commit() {
            const latest = readLatest();
            if (!canEdit || !title || !movableTypes.includes(type)
                || (sprint && !latest.sprints.some((entry) => entry.name === sprint && sprintStatus(entry) !== "COMPLETED"))) return false;
            return appendWorkItem(latest, title, type, sprint);
        }
        if (!persistent || !navigator.locks) return commit();
        return navigator.locks.request(itemsStorageKey, () => {
            if (!readCurrentProjectAccess(currentUser, slug).isManager) return false;
            return commit();
        }).catch(() => false);
    }

    async function createBoardItem(title, type, sprint) {
        if (live && liveApi) {
            if (!canEdit && !(isLiveDeveloper && type === "Bug")) return "Only the PM can create work items on Board.";
            if (!title || !movableTypes.includes(type)) return "Enter a title and select a valid work type.";
            const targetSprint = sprint ? sprints.find((entry) => entry.name === sprint && sprintStatus(entry) === "ACTIVE") : null;
            if (!targetSprint) return "The sprint is no longer active. Your title is still here.";
            try {
                await liveApi.createItem({ title, type, sprintId: targetSprint.id });
                bumpLive();
                return null;
            } catch (error) {
                return error?.message || "The work item could not be saved. Try again.";
            }
        }
        function commit() {
            if (!canEdit || (persistent && !readCurrentProjectAccess(currentUser, slug).isManager)) {
                return "Only the PM can create work items on Board.";
            }
            if (!title || !movableTypes.includes(type)) return "Enter a title and select a valid work type.";
            const latest = readLatest();
            if (!sprint || !latest.sprints.some((entry) => entry.name === sprint && sprintStatus(entry) === "ACTIVE")) {
                setBacklog(latest);
                return "The sprint is no longer active. Your title is still here.";
            }
            return appendWorkItem(latest, title, type, sprint) ? null : "The work item could not be saved. Try again.";
        }

        try {
            return persistent && navigator.locks ? await navigator.locks.request(itemsStorageKey, commit) : commit();
        } catch {
            return "The work item could not be saved. Try again.";
        }
    }

    async function createChildItem(title, type) {
        if (live && liveApi) {
            const parent = items.find(({ id }) => id === selectedId);
            if (!title || !type || !parent || childWorkSections[parent.type]?.type !== type) return false;
            const allowed = canManageItem(parent, sprints)
                || (isLiveDeveloper && parent.assigneeId === currentUser.id && type === "Subtask");
            if (!allowed) return false;
            try {
                await liveApi.createItem({
                    title,
                    type,
                    parentId: parent.id,
                    sprintId: parent._sprintId ?? null,
                });
                bumpLive();
                return true;
            } catch {
                return false;
            }
        }
        const latest = readLatest();
        const parent = latest.items.find(({ id }) => id === selectedId);
        if (!title || !type || !parent || !canManageItem(parent, latest.sprints) || childWorkSections[parent.type]?.type !== type) return false;
        const item = { id: crypto.randomUUID(), sequence: nextSequence(latest.items, itemsStorageKey, persistent), parentId: parent.id,
            type, sprint: parent.sprint || "", title, status: statuses[0] };
        return saveBacklog({ ...latest, items: [...latest.items, item] });
    }

    function updateDetails(changes) {
        if (!canEdit || !selected) return;
        if (changes.sprint !== undefined && changes.sprint !== selected.sprint) {
            moveToSprint(selected.id, changes.sprint);
            return;
        }
        return updateSprintItem(selected, changes);
    }

    function changeWorkItemParent(itemId, parentId) {
        if (live && liveApi) {
            const item = items.find(({ id }) => id === itemId);
            if (!item || !canEdit) return Promise.resolve("Only the PM can change a parent in Backlog.");
            return liveApi.updateItemFields(item, { parentId: parentId || null })
                .then(() => { bumpLive(); return ""; })
                .catch((err) => err?.message || "The parent could not be saved. Try again.");
        }
        return updateTaskActivity(itemId, (item, permissions, actor, projectItems, currentSprints) => {
            if (isBoard || !permissions.isManager) return { error: "Only the PM can change a parent in Backlog." };
            return applyWorkItemParent(item, parentId, projectItems, currentSprints);
        });
    }

    function selectItems(ids, checked) {
        setSelectedItems((previous) => {
            const next = new Set(previous);
            for (const id of ids) {
                if (checked) next.add(id);
                else next.delete(id);
            }
            return next;
        });
    }

    function updateSprintItem(item, changes) {
        if (live && liveApi) {
            const editable = canManageItem(item, sprints)
                || (isLiveDeveloper && item.assigneeId === currentUser.id);
            if (!editable) return false;
            return liveApi.updateItemFields(item, changes)
                .then(() => { bumpLive(); return true; })
                .catch(() => false);
        }
        if (!canEdit || (Object.hasOwn(changes, "status") && !allowsManualStatus(item))) return false;
        const changesAssignee = Object.hasOwn(changes, "assigneeId");
        function commit() {
            const latest = readLatest();
            const saved = latest.items.find(({ id }) => id === item.id);
            if (!saved || !canManageItem(saved, latest.sprints)) return false;
            let updated = { ...saved, ...changes };
            if (changesAssignee) {
                const access = persistent ? readCurrentProjectAccess(currentUser, slug) : null;
                if (access && !access.isManager) return false;
                const currentAssignees = access ? workItemAssignees(access.project, access.members) : assignees;
                const person = currentAssignees.byId.get(changes.assigneeId);
                if (changes.assigneeId !== null && !person) return false;
                updated.assignee = person?.displayName ?? "";
                const manager = access?.member ?? currentMember;
                const assignmentEntry = workItemAssignmentEntry(saved, person, currentAssignees, access?.members ?? members, {
                    actor: manager?.displayName || currentName,
                    actorId: manager?.id ?? currentUser.email,
                });
                if (assignmentEntry) updated = { ...updated, assignmentHistory: [...(saved.assignmentHistory ?? []), assignmentEntry] };
            }
            const next = latest.items.map((entry) => entry === saved ? updated : entry);
            return saveBacklog({ ...latest, items: next });
        }

        if (changesAssignee && persistent && navigator.locks) {
            return navigator.locks.request(itemsStorageKey, commit).catch(() => false);
        }
        return commit();
    }

    function renderRows(workItems, inSprint, groupSprint) {
        return workItems.map((item) => {
            const Icon = icons[item.type];
            const isInGroup = groupSprint === undefined || (item.sprint ?? "") === groupSprint;
            const editable = isInGroup && canManageItem(item);
            const canReorderBacklog = !inSprint && editable && isProductBacklogItem(item);
            const reorderDrag = canReorderBacklog && !isFilteringBacklog ? {
                position: backlogDrop?.id === item.id ? backlogDrop.position : undefined,
                start: () => { backlogDragId.current = item.id; },
                end: clearBacklogDrag,
                over: (event) => {
                    const position = productBacklogDropPosition(event, item.id);
                    if (!position) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.dataTransfer.dropEffect = "move";
                    setBacklogDrop((current) => current?.id === item.id && current.position === position ? current : { id: item.id, position });
                },
                leave: (event) => {
                    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
                    setBacklogDrop((current) => current?.id === item.id ? null : current);
                },
                drop: (event) => {
                    const position = productBacklogDropPosition(event, item.id);
                    if (!position) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const id = event.dataTransfer.getData(workItemDragType);
                    clearBacklogDrag();
                    if (id) void reorderProductBacklog(id, item.id, position);
                },
            } : undefined;
            return (
                <WorkItemRow key={item.id} item={item} itemKey={keyFor(item)} Icon={Icon}
                    blockedReason={rowBlockedReason(item, groupSprint ?? "")}
                    assignee={personForItem(item)}
                    assigneeChoices={assignees.choices} getForecast={() => forecastFor(item)}
                    inSprint={inSprint}
                    overdueReason={rowOverdueReason(item, groupSprint ?? "")}
                    checked={selectedItems.has(item.id)}
                    onSelect={isInGroup && !completedSprints.has(item.sprint) ? (checked) => selectItems([item.id], checked) : undefined}
                    onUpdate={inSprint && editable ? (changes) => updateSprintItem(item, changes) : undefined}
                    draggable={editable && movableTypes.includes(item.type)} reorderDrag={reorderDrag}
                    open={(event, button) => openItem(event, item.id, "details", button)}
                    onDelete={editable && movableTypes.includes(item.type)
                        ? (event, button) => openItem(event, item.id, "deleteItem", button)
                        : undefined}
                    sprintPeers={inSprint ? (itemsBySprint.get(item.sprint) ?? []).filter((entry) => entry.type === item.type) : backlogOrderPeers}
                    sprintNames={openSprintNames}
                    onMoveTo={editable && movableTypes.includes(item.type) && (inSprint || openSprintNames.length > 0)
                        ? (destination) => moveToSprint(item.id, destination) : undefined}
                    orderDisabled={canReorderBacklog && isFilteringBacklog}
                    onReorder={canReorderBacklog ? (targetId) => reorderProductBacklog(item.id, targetId)
                        : inSprint && editable ? (targetId) => reorderSprintItem(item.id, targetId) : undefined} />
            );
        });
    }

    function renderTable(workItems, emptyMessage, inSprint = false, groupSprint) {
        if (!workItems.length) return <p className={styles.workItemsEmpty} role="status">{emptyMessage}</p>;

        const columns = ["Work item", "Blocked", "Status", "Due date", "Story points", "Priority", "Assignee", "Actions"];
        return (
            <div className={styles.panel}>
                <table className={styles.table}>
                    <thead className={styles.columnLabels}>
                        <tr>{columns.map((column) => (
                            <th key={column} scope="col" className={column === "Blocked" ? styles.blockedColumn : undefined}>
                                <span>{column}</span>
                            </th>
                        ))}</tr>
                    </thead>
                    <tbody>
                        {renderRows(workItems, inSprint, groupSprint)}
                    </tbody>
                </table>
            </div>
        );
    }

    const lifecycleMode = ["startSprint", "completeSprint", "sprintSummary"].includes(mode);
    const sprintScope = managedSprint && lifecycleMode ? sprintWork(items, managedSprint.name) : [];
    const startCapacity = mode === "startSprint" && managedSprint ? sprintCapacity(managedSprint, sprintScope, assignees, carryoverIds) : null;
    const capacityWarnings = startCapacity ? sprintCapacityWarnings(startCapacity) : [];
    const preview = mode === "completeSprint" ? completionPreview(sprintScope, sprints) : null;
    const lifecycleValidation = mode === "startSprint" && managedSprint ? startSprintError(managedSprint, sprints, sprintScope)
        : mode === "completeSprint" && managedSprint && sprintStatus(managedSprint) !== "ACTIVE" ? "Only an active sprint can be completed." : "";
    const drawerTitle = {
        sprint: "Create sprint",
        editSprint: "Edit sprint",
        availableHours: "Available hours",
        deleteSprint: "Delete sprint",
        deleteItem: selected ? `Delete ${selected.type} ${keyFor(selected)}` : "Delete work item",
        deletedItems: "Deleted work items",
        startSprint: `Start ${managedSprintName ?? "sprint"}`,
        completeSprint: `Complete ${managedSprintName ?? "sprint"}`,
        sprintSummary: `${managedSprintName ?? "Sprint"} summary`,
    }[mode] ?? "DevSphere";
    const showWorkItemDetails = mode === "details" && Boolean(selected);
    const selectedAssigneeId = showWorkItemDetails && canEdit && usesTaskReview(selected) ? assignees.idFor(selected) : null;
    const selectedAssigneeLoad = selectedAssigneeId ? currentAssigneeCapacity(capacityReportFor(selected), selectedAssigneeId) : null;
    const isDeleteDialog = mode === "deleteItem" || mode === "deleteSprint";
    const deletionImpact = mode === "deleteItem" && selected ? readWorkItemDeletion(selected.id, items) : null;
    const DetailIcon = showWorkItemDetails ? icons[selected.type] : null;
    const lastDependency = dependencyPath.at(-1);
    const dependencySource = showWorkItemDetails && lastDependency?.to === selected.id && items.find(({ id }) => id === lastDependency.from);
    const detailParent = dependencySource || (showWorkItemDetails && selected.parentId && items.find(({ id, type }) => id === selected.parentId
        && (selected.type === "Subtask" || childWorkSections[type]?.type === selected.type)));
    const dialogClass = [
        shared.drawer,
        drawerOnly && styles.embeddedDrawer,
        (showWorkItemDetails || mode === "sprint") && styles.workDetailDrawer,
        mode === "sprint" && styles.sprintCreateDrawer,
        (lifecycleMode || isDeleteDialog || mode === "availableHours" || mode === "deletedItems") && styles.backlogModal,
        mode === "availableHours" && styles.availableHoursModal,
        isDeleteDialog && styles.deleteDialog,
    ].filter(Boolean).join(" ");

    const filtersControl = (
        <BacklogFilters options={options} selection={activeFilters} assigneeFilters={assigneeFilters}
            onOpenDeleted={!live && !isBoard && canEdit ? (event, button) => {
                setRestoreError(null);
                setRestoreNotice(null);
                openItem(event, null, "deletedItems", button);
            } : undefined} onChange={(selection) => {
            setActiveFilters(selection);
            if (!isBoard && Object.values(selection).some((values) => values.length)) setBacklogExpanded(true);
        }} />
    );

    const toolbar = (
        <div className={`${shared.toolbar} ${styles.backlogToolbar}${isBoard ? ` ${boardStyles.toolbar}` : ""}`}>
                <label className={shared.search}>
                    <Search size={16} aria-hidden="true" />
                    <input ref={searchInput} type="search" aria-label={t("Search work items")} placeholder={t("Search work items…")} value={query}
                        onChange={(event) => {
                            setQuery(event.target.value);
                            if (!isBoard && event.target.value.trim()) setBacklogExpanded(true);
                        }} />
                </label>
                <div className={isBoard ? `${styles.toolbarActions} ${boardStyles.toolbarActions}` : styles.toolbarActions}>
                    {filtersControl}
                    {showAssignedFilter && (
                        <button type="button" className={`devsphere-button ${styles.sprintAction}`}
                            aria-pressed={assignedToMe} onClick={() => {
                                setAssignedToMe(!assignedToMe);
                                if (!isBoard && !assignedToMe) setBacklogExpanded(true);
                            }}>
                            <Check size={16} aria-hidden="true" />
                            {t("Assigned to me")}
                        </button>
                    )}
                    {canEdit && !isBoard && (
                        <button type="button" className={`devsphere-button ${styles.sprintAction}`} aria-haspopup="dialog" onClick={(event) => openItem(event, null, "sprint")}><Plus size={16} aria-hidden="true" /> Create sprint</button>
                    )}
                    {isBoard && boardPath && <BoardRules key={boardPath} path={boardPath} resource={workflow} />}
                    {isBoard && activeSprint && <BoardSprintPopover sprint={activeSprint} canEdit={canEdit} onManage={openSprintAction} />}
                </div>
        </div>
    );

    const Surface = drawerOnly ? Fragment : "main";
    const surfaceProps = drawerOnly ? {} : {
        className: isBoard ? `${styles.page} ${boardStyles.page}` : styles.page,
        "aria-label": isBoard ? "Board" : "Backlog",
    };

    if (isSprints) {
        return (
            <LiveSprintsView
                sprints={sprints}
                items={items}
                keyFor={keyFor}
                slug={slug}
                roles={roles}
                liveApi={liveApi}
                onMutated={bumpLive}
            />
        );
    }

    const liveBoardSprintHeader = live && isBoard && activeSprint ? (
        <div className={boardStyles.liveBoardHeader}>
            <div className={boardStyles.liveBoardTitle}>
                <h2>{activeSprint.name}</h2>
                {(activeSprint.start || activeSprint.end) && (
                    <span className={boardStyles.liveBoardDates}>{sprintDates(activeSprint, locale)}</span>
                )}
            </div>
            <div className={boardStyles.liveBoardActions}>
                {isLiveContributor && (
                    <ProjectAIAction
                        scope={liveApi.scope}
                        type="PROGRESS_EXPLAIN"
                        targetId={activeSprint.id}
                    />
                )}
            </div>
        </div>
    ) : null;

    return (
        <Surface {...surfaceProps}>
            {!drawerOnly && <>
            {!isBoard && toolbar}
            {(!live || !liveResource.loading) && linkedTaskId && !linkedWorkItem && (
                <p role="status">This work item is no longer available.</p>
            )}
            {isBoard ? <ProjectBoard live={live} sprint={activeSprint} rules={workflow.data}
                onCreateItem={canEdit ? createBoardItem : undefined} createTypes={movableTypes}
                items={visibleBoardItems} sprintItems={boardWork} sprintNames={openSprintNames} today={today}
                keyFor={keyFor} personForItem={personForItem} permissionsFor={reviewPermissions} toolbar={toolbar} message={boardMessage}
                dropNotice={boardDropNotice} onDismissDropNotice={() => setBoardDropNotice(null)}
                backlogHref={`/w/${encodeURIComponent(slug)}/projects?section=backlog`}
                sprintsHref={live && slug ? projectHref(slug, "sprints") : undefined}
                sprintHeader={liveBoardSprintHeader}
                canManageItem={canManageItem}
                assigneeChoices={assignees.choices} forecastFor={forecastFor} onUpdate={updateSprintItem} onOpen={openItem}
                blockedReasonFor={(item) => matchesAssignment(item) && blockedReasons.get(item.id)}
                subtaskAlertsFor={boardSubtaskAlerts}
                onMoveTo={moveToSprint} onReorder={reorderSprintItem} onTransition={transitionBoardItem} /> : (
            <div className={styles.planningGroups}>
                {sprints.filter(({ name }) => !selectedSprints.length || selectedSprints.includes(name)).map((sprint) => {
                    const sprintItems = items.filter((item) => item.type !== "Subtask" && (
                        item.sprint === sprint.name || (isFilteringBacklog && hasMatchingSubtask(item, sprint.name))
                    ));
                    const visibleItems = isFilteringBacklog ? sprintItems.filter((item) => matchesBacklogRow(item, sprint.name)) : sprintItems;
                    const matchingWork = assignedSprintWork?.get(sprint.name) ?? [];
                    return (
                        <SprintGroup key={`${sprint.name}:${completedSprints.has(sprint.name)}`} sprint={sprint}
                            hidden={Boolean(assignedSprintWork) && !visibleItems.length}
                            sprintItems={assignedSprintWork ? matchingWork : sprintItems}
                            selectableItems={visibleItems.filter((item) => item.sprint === sprint.name)}
                            visibleCount={assignedSprintWork ? matchingWork.length : visibleItems.length}
                            selectedItems={selectedItems} onSelect={selectItems} canEdit={canEdit && !completedSprints.has(sprint.name)} onMove={moveToSprint}
                            onManage={openSprintAction} onAdd={(title, type) => createBacklogItem(title, type, sprint.name)}>
                            {renderTable(visibleItems, sprintItems.length ? "No matching work items."
                                : canEdit ? "Drag work items here to plan your sprint." : "This sprint is empty.", true, sprint.name)}
                        </SprintGroup>
                    );
                })}
                {assignedSprintWork && selectedSprints.length > 0 && !selectedSprints.some((name) => assignedSprintWork.has(name))
                    && renderTable([], "No matching work items.")}
                {!selectedSprints.length && (
                    <section className={styles.planningGroup} aria-label="Product Backlog" data-collapsed={!backlogExpanded}
                        onDragOver={canEdit ? (event) => {
                            if (!event.dataTransfer.types.includes(workItemDragType)) return;
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                        } : undefined}
                        onDrop={canEdit ? (event) => {
                            const id = event.dataTransfer.getData(workItemDragType);
                            if (!id) return;
                            event.preventDefault();
                            moveToSprint(id, "");
                        } : undefined}>
                        <header className={styles.groupHeader}>
                            <div className={styles.sprintHeading}>
                                <SelectGroupItems name="Backlog" items={visibleBacklogItems} selectedItems={selectedItems} onSelect={selectItems} />
                                <h2 className={styles.backlogHeading}>
                                    <button type="button" className={styles.groupToggle} aria-expanded={backlogExpanded}
                                        onClick={() => setBacklogExpanded((expanded) => !expanded)}>
                                        <ChevronRight size={16} aria-hidden="true" />
                                        <strong>Backlog</strong>
                                    </button>
                                </h2>
                            </div>
                            <div className={styles.sprintActions}>
                                <WorkItemStatusCounts items={backlogItems} />
                            </div>
                        </header>
                        {backlogExpanded && <>
                            {renderTable(visibleBacklogItems,
                                backlogItems.length ? "No matching work items." : "Your backlog is empty.")}
                            {backlogOrderError && <p role="alert" className={styles.sprintLifecycleError}>{backlogOrderError}</p>}
                            {canEdit && <QuickCreate defaultType="Epic" typeOptions={movableTypes} onCreate={createBacklogItem} />}
                        </>}
                    </section>
                )}
            </div>
            )}
            </>}
            <dialog className={dialogClass}
                ref={dialog} aria-labelledby="backlog-drawer-title" aria-describedby={mode === "deleteSprint" ? "delete-sprint-prompt" : undefined} onCancel={(event) => {
                    if (sprintPending || restorePending) event.preventDefault();
                    if (mode === "deleteItem" && deleteFromParent.current) {
                        event.preventDefault();
                        returnFromDelete();
                    }
                }} onClose={() => {
                if (onDrawerClose) {
                    onDrawerClose();
                    return;
                }
                setMode("details");
                selectDetailItem(null);
                setDependencyPath([]);
                setManagedSprintName(null);
                setRestoreNotice(null);
                (trigger.current?.isConnected ? trigger.current : searchInput.current)?.focus();
            }}>
                <header className={showWorkItemDetails ? `${shared.header} ${styles.workDetailHeader}`
                    : mode === "sprint" ? `${shared.header} ${styles.sprintCreateHeader}`
                        : mode === "availableHours" ? `${shared.header} ${styles.availableHoursHeader}` : shared.header}>
                    <div className={showWorkItemDetails ? styles.workDetailHeaderIdentity : undefined}>
                        {detailParent && (
                            <button type="button" className={`devsphere-button ${styles.workDetailBack}`}
                                aria-label={`Back to ${detailParent.type} ${keyFor(detailParent)}`} title={`Back to ${detailParent.type}`}
                                onClick={() => {
                                    if (dependencySource) setDependencyPath((path) => path.slice(0, -1));
                                    navigateDetailItem(detailParent.id);
                                }}>
                                <ArrowLeft size={16} aria-hidden="true" />
                            </button>
                        )}
                        <h2 id="backlog-drawer-title">
                            {isDeleteDialog && <TriangleAlert size={18} className={styles.deleteWarningIcon} aria-hidden="true" />}
                            {(mode === "sprint" || mode === "editSprint") && <CalendarDays className={shared.editorIcon} size={18} aria-hidden="true" />}
                            {showWorkItemDetails ? (
                                <span className={styles.workDetailIdentity}>
                                    {DetailIcon && <DetailIcon size={15} className={styles.workTypeIcon} data-type={selected.type} aria-hidden="true" />}
                                    <span>{keyFor(selected)}</span>
                                    <span aria-hidden="true">·</span>
                                    {selected.type === "Bug" ? <span className={styles.bugBadge}>Bug</span> : selected.type}
                                    {selected.type === "Subtask" && selected.bugLabel && <span className={styles.bugBadge}>Bug</span>}
                                </span>
                            ) : drawerTitle}
                        </h2>
                        {mode === "availableHours" && managedSprint && <p className={styles.availableHoursSubtitle}>
                            {managedSprint.name}{(managedSprint.start || managedSprint.end) && ` · ${sprintDates(managedSprint)}`}
                        </p>}
                    </div>
                    {mode !== "deleteSprint" && <button type="button" data-close className="devsphere-button"
                        disabled={sprintPending || restorePending} aria-label={mode === "sprint" ? "Close create sprint"
                            : mode === "deletedItems" ? "Close deleted work items"
                                : lifecycleMode || mode === "availableHours" ? "Close sprint dialog" : "Close work item"} onClick={() => {
                        if (dialog.current.contains(document.activeElement)) document.activeElement.blur();
                        dialog.current.close();
                    }}><X size={18} aria-hidden="true" /></button>}
                </header>
                {lifecycleMode ? (managedSprint && (mode !== "sprintSummary" || managedSprint.summary) ? (
                    <SprintLifecycleForm sprint={managedSprint} mode={mode} work={sprintScope} preview={preview} keyFor={keyFor}
                        capacityWarnings={capacityWarnings} capacityChoices={startCapacity && <CapacityEstimateChoices
                            overlaps={startCapacity.overlaps} keyFor={keyFor} onPendingChange={setSprintPending}
                            onChange={(id, value) => saveSprintCapacity(managedSprint.name, "capacityEstimateModes", [[id, value]])} />}
                        error={lifecycleValidation || sprintError} invalid={Boolean(lifecycleValidation)} pending={sprintPending}
                        onConfirm={confirmSprint} onClose={() => dialog.current.close()} />
                ) : <p className={shared.formFields} role="status">{sprintError || "This sprint information is no longer available."}</p>) : mode === "sprint" || mode === "editSprint" ? (
                    <SprintForm sprints={sprints} sprint={managedSprint} onSave={saveSprint} onCancel={() => dialog.current.close()} />
                ) : mode === "availableHours" && managedSprint ? (
                    <AvailableHoursForm key={managedSprint.name} developers={assignees.choices} hours={managedSprint.capacityHours}
                        pending={sprintPending} error={sprintError} onSave={confirmAvailableHours} onClose={() => dialog.current.close()} />
                ) : mode === "deleteSprint" ? (
                    <DeleteConfirmationForm pending={sprintPending} onCancel={() => dialog.current.close()} onDelete={deleteSprint}>
                        <div className={`${shared.formFields} ${styles.deleteSprintPrompt}`}>
                            <p id="delete-sprint-prompt">Are you sure you want to delete sprint <strong>{managedSprintName}</strong>?</p>
                            {sprintError && <p className={styles.sprintLifecycleError} role="alert">{sprintError}</p>}
                        </div>
                    </DeleteConfirmationForm>
                ) : mode === "deletedItems" && canEdit && !isBoard ? (
                    <DeletedWorkItems items={items} deletedItems={deletedItems} keyFor={keyFor} error={restoreError}
                        pending={restorePending} onRestore={restoreDeletedWorkItem} />
                ) : deletionImpact ? (
                    <DeleteWorkItemForm impact={deletionImpact} canRestore={!live && !isBoard} keyFor={keyFor} error={deleteItemError} onCancel={returnFromDelete}
                        onDelete={() => deleteWorkItem(deletionImpact.signature)} />
                ) : selected && (
                    <WorkItemDetails key={selected.id} item={selected} items={items} deletedItems={deletedItems} keyFor={keyFor} today={today} isBacklog={!isBoard}
                        canEdit={canManageItem(selected)} canManageItem={canManageItem} assignees={assignees} personForItem={personForItem} mentionPeople={members}
                        forecastFor={forecastFor} assigneeLoad={selectedAssigneeLoad} blockedReasons={blockedReasons}
                        sprints={completedSprints.has(selected.sprint) ? sprintNames : openSprintNames}
                        onUpdate={updateDetails} onChangeParent={(id) => changeWorkItemParent(selected.id, id)}
                        onOpenChild={navigateDetailItem} onUpdateChild={updateSprintItem}
                        onOpenDependency={(id) => {
                            setDependencyPath((path) => [...path, { from: selected.id, to: id }]);
                            navigateDetailItem(id);
                        }}
                        onDependencyChange={(action, id) => updateTaskDependency(selected.id, action, id)}
                        reviewPermissions={reviewPermissions(selected)} initialReviewAction={boardReviewAction}
                        onReviewAction={(action, values) => updateTaskReview(selected.id, action, values)}
                        notifiesPm={!live && persistent && project.pmAssignment?.status === "ACCEPTED" && Boolean(project.pmAssignment.email)}
                        onCriterionAction={(action, values) => live
                            ? updateLiveCriterion(selected.id, action, values)
                            : updateTaskActivity(selected.id,
                                (item, permissions, actor) => applyCriterionAction(item, permissions, action, values, currentMember?.displayName || actor))}
                        onDefinitionOfDoneSave={live ? undefined : (kind) => updateTaskActivity(selected.id,
                            (item, permissions) => applyDefinitionOfDone(item, permissions, kind))}
                        onGitHubChange={(action, value) => updateTaskActivity(selected.id,
                            (item, permissions) => isAuthMock ? applyTaskGitHubChange(item, permissions, action, value)
                                : { error: "GitHub is not connected." })}
                        onProgressUpdate={(values) => live
                            ? updateLiveProgress(selected.id, values)
                            : updateTaskActivity(selected.id,
                                (item, permissions, actor) => applyTaskProgress(item, permissions, values, actor))}
                        commentAuthorEmail={commentAuthorEmail}
                        mentionMembers={mentionMembers} openComments={opensLinkedItem && focusLinkedComments}
                        onSaveComment={(values) => saveTaskComment(selected.id, values)}
                        isManager={canEdit}
                        onCreateChild={createChildItem} onDeleteChild={openSubtaskDelete} />
                )}
                {mode === "deletedItems" && restoreNotice && <RestoreNotice message={restoreNotice} />}
            </dialog>
        </Surface>
    );
}

function SprintAssigneePicker({ itemKey, assignee, choices, onChange, getForecast }) {
    const id = useId();

    return (
        <>
            <button type="button" className={`${styles.assignee} ${styles.assigneeTrigger}`} style={assignee.displayName ? avatarStyle(assignee) : undefined}
                popoverTarget={id} aria-label={`Change assignee for ${itemKey}: ${assignee.displayName || "Unassigned"}`}>
                {assignee.displayName ? avatarInitials(assignee.displayName) : <User size={15} aria-hidden="true" />}
            </button>
            <WorkItemAssigneeOptions id={id} assigneeId={assignee.displayName ? assignee.id : null} choices={choices} onChange={onChange} getForecast={getForecast} />
        </>
    );
}

const WorkItemRow = memo(function WorkItemRow({ item, itemKey, Icon, assignee, assigneeChoices, getForecast, inSprint, blockedReason, overdueReason, checked, onSelect, onUpdate, draggable,
    reorderDrag, open, onDelete, sprintPeers, sprintNames, onMoveTo, onReorder, orderDisabled }) {
    const { locale } = useLocale();
    const actionMenuId = useId();
    const actionButton = useRef(null);
    const PriorityIcon = priorityIcons[item.priority];
    const points = String(item.points ?? "");
    const dueDate = Date.parse(item.dueDate);
    const dueDateLabel = Number.isFinite(dueDate)
        ? <time dateTime={item.dueDate}>{formatLocaleDate(locale, dueDate, { month: "short", day: "numeric", timeZone: "UTC", englishVariant: "US" }, "—")}</time>
        : "—";
    const status = onUpdate && allowsManualStatus(item) ? (
        <WorkItemStatusMenu value={item.status} label={`Status for ${itemKey}`}
            className={`${styles.status} ${styles.statusEditor}`} onChange={(status) => onUpdate({ status })} />
    ) : <WorkItemStatusLabel item={item} blockedReason="" />;
    return (
        <tr draggable={draggable} onDragStart={draggable ? (event) => {
            event.dataTransfer.setData(workItemDragType, item.id);
            event.dataTransfer.effectAllowed = "move";
            reorderDrag?.start();
        } : undefined} onDragEnd={reorderDrag?.end} onDragOver={reorderDrag?.over} onDragLeave={reorderDrag?.leave}
            onDrop={reorderDrag?.drop} data-drop-position={reorderDrag?.position} data-selected={onSelect && checked ? "true" : undefined}>
            <td>
                <div className={styles.itemCell}>
                    {onSelect
                        ? <input type="checkbox" className={`${styles.selectionCheckbox} ${styles.rowCheckbox}`}
                            aria-label={`Select ${itemKey}`} checked={checked} onChange={(event) => onSelect(event.target.checked)} />
                        : <span className={styles.selectionPlaceholder} aria-hidden="true" />}
                    <button type="button" className={styles.itemButton} aria-haspopup="dialog" onClick={open}>
                        <Icon size={16} className={styles.workTypeIcon} data-type={item.type} aria-hidden="true" />
                        <span className={styles.itemKey}>{itemKey}</span>
                        <span>{item.title}</span>
                    </button>
                    {item.type === "Bug" && <span className={styles.bugBadge}>Bug</span>}
                </div>
            </td>
            <td className={styles.blockedColumn}>
                {blockedReason && (
                    <span className={styles.sprintWarning} role="img" aria-label="Blocked" title={blockedReason}>
                        <Flag size="1em" aria-hidden="true" />
                    </span>
                )}
            </td>
            <td>{status}</td>
            <td>{overdueReason ? (
                <span className={styles.sprintDueDate}>
                    {dueDateLabel}
                    <span className={styles.sprintWarning} role="img" aria-label={overdueReason} title={overdueReason}>
                        <TriangleAlert size="1em" aria-hidden="true" />
                    </span>
                </span>
            ) : dueDateLabel}</td>
            <td>
                {onUpdate ? (
                    <StoryPointsInput points={points} itemKey={itemKey} showErrors
                        className={`${styles.storyPoints} ${styles.storyPointsInput}`} onChange={(points) => onUpdate({ points })} />
                ) : points ? <span className={styles.storyPoints}>{points}</span> : "—"}
            </td>
            <td>
                {onUpdate ? (
                    <WorkItemPriorityMenu value={item.priority} label={`Priority for ${itemKey}`}
                        onChange={(priority) => onUpdate({ priority })} />
                ) : (PriorityIcon || !item.priority) ? (
                    <span className={`${styles.priority} ${styles.priorityIcon}`} data-priority={item.priority}
                        role="img" aria-label={`Priority: ${item.priority || "No priority"}`} title={item.priority || "No priority"}>
                        {PriorityIcon ? <PriorityIcon size={16} aria-hidden="true" /> : <span aria-hidden="true">—</span>}
                    </span>
                ) : <span className={styles.priority} data-priority={item.priority}>{item.priority || "—"}</span>}
            </td>
            <td>{onUpdate ? (
                <SprintAssigneePicker itemKey={itemKey} assignee={assignee} choices={assigneeChoices} getForecast={getForecast}
                    onChange={(id) => onUpdate({ assigneeId: id })} />
            ) : assignee.displayName ? (
                <span className={styles.assignee} style={avatarStyle(assignee)} title={assignee.displayName} role="img" aria-label={assignee.displayName}>
                    {avatarInitials(assignee.displayName)}
                </span>
            ) : "—"}</td>
            <td>
                {(onMoveTo || onReorder) && (
                    <>
                        <button ref={actionButton} className={styles.branchToggle} type="button" popoverTarget={actionMenuId}
                            aria-label={`Actions for ${itemKey}`}>
                            <Ellipsis size={16} aria-hidden="true" />
                        </button>
                        <WorkItemActionMenu id={actionMenuId} triggerRef={actionButton} item={item} inSprint={inSprint}
                            sprintPeers={sprintPeers} sprintNames={sprintNames} onMoveTo={onMoveTo} onReorder={onReorder}
                            orderLabel={inSprint ? "sprint" : "backlog"} orderDisabled={orderDisabled}
                            onOpen={(event) => open(event, actionButton.current)}
                            onDelete={onDelete && ((event) => onDelete(event, actionButton.current))} />
                    </>
                )}
            </td>
        </tr>
    );
});
