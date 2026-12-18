"use client";

import { useCallback, useState } from "react";
import { GripVertical } from "lucide-react";
import Link from "next/link";
import EdgeDetailDrawer, { EdgeDetailStage } from "../../../components/ui/EdgeDetailDrawer";
import { useLocale } from "../../appearance/LocaleProvider";
import { projectHref } from "../project-routes";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { boardLanes, getBoardTargets, getWorkActions, label, workHierarchy, workPriorities, workStatuses, workTypes } from "./delivery-model";
import styles from "./Delivery.module.css";
import WorkEvidence from "./WorkEvidence";
import ProjectAIAction from "../ai/ProjectAIAction";

const childTypes = {
    EPIC: ["USER_STORY"],
    USER_STORY: ["TASK", "BUG"],
    TASK: ["SUBTASK"],
    BUG: ["SUBTASK"],
};

export default function WorkDelivery({ api, access, userId, members, board, linkedTaskId, slug }) {
    const { t } = useLocale();
    const [selectedId, setSelectedId] = useState(linkedTaskId);
    const [draft, setDraft] = useState(null);
    const [editing, setEditing] = useState(false);
    const [query, setQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState("");
    const [typeFilter, setTypeFilter] = useState("");
    const [mineOnly, setMineOnly] = useState(false);
    const action = useDeliveryAction();
    const load = useCallback(async (signal) => {
        const [items, sprints] = await Promise.all([api.workItems(signal), board ? api.sprints(signal) : []]);
        return { items, activeSprint: sprints.find(({ status }) => status === "ACTIVE") };
    }, [api, board]);
    const data = useDeliveryData(load, action.revision, editing);
    const canCreate = access.pm || access.developer || access.qa;
    const title = board ? "Board" : "Backlog";

    function openItem(id, { toggle = false } = {}) {
        if (toggle && selectedId === id && !draft && !editing) {
            setSelectedId(null);
            return;
        }
        setDraft(null);
        setEditing(false);
        setSelectedId(id);
    }

    function closeDrawer() {
        setSelectedId(null);
        setDraft(null);
        setEditing(false);
    }

    const hasOpenDrawer = Boolean(draft || selectedId);

    return (
        <EdgeDetailStage open={hasOpenDrawer} wide={board}>
            <SectionHeader title={title}>
                {board && <div className={styles.actions}>
                    <Link className={styles.button} href={projectHref(slug, "sprints")}>{t("Open Sprints")}</Link>
                    <Link className={styles.button} href={projectHref(slug, "backlog")}>{t("Open Backlog")}</Link>
                </div>}
                {!board && canCreate && <button type="button" className={styles.primary}
                    onClick={() => { setDraft({}); setEditing(false); }}>{t("New work item")}</button>}
            </SectionHeader>
            <div className={styles.toolbar}>
                {!board && <Field label="Search backlog" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />}
                <Choice label="Status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                    <option value="">{t("All statuses")}</option>
                    {workStatuses.map((value) => <option key={value} value={value}>{t(label(value))}</option>)}
                </Choice>
                <Choice label="Type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
                    <option value="">{t("All types")}</option>
                    {workTypes.map((value) => <option key={value} value={value}>{t(label(value))}</option>)}
                </Choice>
                <button type="button" className={styles.button} aria-pressed={mineOnly} onClick={() => setMineOnly((value) => !value)}>
                    {t("Assigned to me")}
                </button>
            </div>
            <ActionFeedback action={action} />
            <DataView result={data} noun={board ? "active sprint board" : "backlog"}>
                {({ items, activeSprint }) => {
                    const sprintItems = board ? items.filter(({ sprintId }) => activeSprint && sprintId === activeSprint.id) : items;
                    const scopedItems = sprintItems.filter((candidate) => (
                        (!statusFilter || candidate.status === statusFilter)
                        && (!typeFilter || candidate.type === typeFilter)
                        && (!mineOnly || candidate.assigneeId === userId)
                    ));
                    const item = sprintItems.find(({ id }) => id === selectedId);
                    const match = query.trim().toLowerCase();
                    const matches = workHierarchy(scopedItems).filter(({ item }) => `${item.itemKey} ${item.title}`.toLowerCase().includes(match));
                    const activeFilters = Boolean(match || statusFilter || typeFilter || mineOnly);
                    const missingLinkedItem = !board && linkedTaskId && selectedId === linkedTaskId && !item;
                    const activeDetail = draft || (editing && item)
                        ? <WorkEditor key={editing ? `${item.id}-${item.version}` : draft.parentId ?? "new"}
                            api={api} access={access} draft={draft} editing={editing ? item : null} items={items} action={action}
                            onCancel={() => {
                                if (editing && item) setEditing(false);
                                else closeDrawer();
                            }}
                            onSave={openItem} />
                        : item
                            ? (
                                <WorkDetail key={item.id} api={api} access={access} userId={userId} members={members}
                                    item={item} items={items} action={action} onEdit={() => setEditing(true)}
                                    onDecompose={!board && childTypes[item.type] && (access.pm ||
                                        (access.developer && item.assigneeId === userId && childTypes[item.type].includes("SUBTASK")))
                                        ? () => setDraft({ parentId: item.id, parentType: item.type, requirementId: item.requirementId }) : undefined} />
                            )
                            : missingLinkedItem
                                ? <NoRecords title="Work item unavailable" description="The linked item is no longer available in this backlog." />
                                : null;

                    const drawerBadge = draft
                        ? t("Create")
                        : editing && item
                            ? item.itemKey
                            : item
                                ? item.itemKey
                                : t("Backlog");
                    const drawerCaption = draft
                        ? t(draft.parentId ? "New child work item" : "New work item")
                        : item
                            ? t(label(item.type))
                            : t("Work item details");

                    if (board) {
                        if (!activeSprint) return <NoRecords title="No active sprint" description="Start a sprint in Sprints to use the board." />;
                        return (
                            <>
                                <div className={styles.toolbar}>
                                    <h2>{activeSprint.name}</h2>
                                    {(access.pm || access.developer) && (
                                        <ProjectAIAction scope={api.scope} type="PROGRESS_EXPLAIN" targetId={activeSprint.id} />
                                    )}
                                </div>
                                <SprintBoard members={members} items={scopedItems} access={access} userId={userId}
                                    selectedId={selectedId}
                                    onOpen={(id, options = { toggle: true }) => openItem(id, options)}
                                    action={action} api={api} />
                                <EdgeDetailDrawer
                                    open={Boolean(activeDetail)}
                                    onClose={closeDrawer}
                                    badge={drawerBadge}
                                    caption={drawerCaption}
                                    ariaLabel="Work item details panel"
                                >
                                    {activeDetail}
                                </EdgeDetailDrawer>
                            </>
                        );
                    }
                    return (
                        <>
                            <div className={styles.columns}>
                                {matches.length ? (
                                    <section className={styles.panel} aria-label={t("Work item hierarchy")}>
                                        <ul className={styles.list}>{matches.map(({ item: row, depth }) => (
                                            <li key={row.id} style={{ paddingInlineStart: `${Math.min(depth, 5) * .7}rem` }}>
                                                <WorkRow members={members} item={row} selected={selectedId === row.id} onOpen={(id) => openItem(id, { toggle: true })} />
                                            </li>
                                        ))}</ul>
                                    </section>
                                ) : <NoRecords title={activeFilters ? "No matching work items" : "No work items yet"} />}
                            </div>
                            <EdgeDetailDrawer
                                open={Boolean(activeDetail)}
                                onClose={closeDrawer}
                                badge={drawerBadge}
                                caption={drawerCaption}
                                ariaLabel="Work item details panel"
                            >
                                {activeDetail}
                            </EdgeDetailDrawer>
                        </>
                    );
                }}
            </DataView>
        </EdgeDetailStage>
    );
}

const workDragType = "application/x-devsphere-work-item";

function SprintBoard({ members, items, access, userId, selectedId, onOpen, action, api }) {
    const { t, formatNumber } = useLocale();
    const lanes = boardLanes(items);
    const [draggingId, setDraggingId] = useState(null);
    const draggedItem = items.find((item) => item.id === draggingId);
    const targetStatuses = draggedItem ? getBoardTargets(draggedItem, access, userId) : [];

    async function move(item, status) {
        const targets = getBoardTargets(item, access, userId);
        if (action.pending || !targets.includes(status)) return;
        if (status === "DONE") {
            const accepted = await action.run(() => api.acceptWorkItem(item), "Work item accepted.");
            if (!accepted) onOpen(item.id, { toggle: false });
            return;
        }
        await action.run(() => api.moveWorkItem(item, status), "Work item moved.");
    }

    function startCardDrag(event, item, cardElement) {
        const targets = getBoardTargets(item, access, userId);
        if (action.pending || targets.length === 0) {
            event.preventDefault();
            return;
        }
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(workDragType, item.id);
        if (cardElement && event.target !== cardElement && typeof event.dataTransfer.setDragImage === "function") {
            const rect = cardElement.getBoundingClientRect();
            const offsetX = Math.min(Math.max(event.clientX - rect.left, 16), Math.max(rect.width - 16, 16));
            const offsetY = Math.min(Math.max(event.clientY - rect.top, 16), Math.max(rect.height - 16, 16));
            event.dataTransfer.setDragImage(cardElement, offsetX, offsetY);
        }
        setDraggingId(item.id);
    }

    return (
        <>
        <nav className={styles.laneLinks} aria-label={t("Active sprint board")}>
            {lanes.map(({ status, lane }) => <button key={status} className={styles.button} type="button"
                aria-controls={`board-${status}`} onClick={() => {
                    const lane = document.getElementById(`board-${status}`);
                    lane?.focus({ preventScroll: true });
                    lane?.scrollIntoView({ block: "nearest", inline: "start" });
                }}>
                {t(label(status))} · {formatNumber(lane.length)}
            </button>)}
        </nav>
        <div className={styles.board} aria-label={t("Active sprint board")}>
            {lanes.map(({ status, lane }) => {
                const canDrop = targetStatuses.includes(status) && !action.pending;
                return (
                    <section className={`${styles.panel} ${styles.lane}`} id={`board-${status}`} tabIndex={-1} key={status} aria-label={t(label(status))}
                        data-drop-target={canDrop}
                        onDragOver={(event) => {
                            if (!canDrop || !event.dataTransfer.types.includes(workDragType)) return;
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                        }}
                        onDrop={(event) => {
                            if (!canDrop || event.dataTransfer.getData(workDragType) !== draggingId) return;
                            event.preventDefault();
                            setDraggingId(null);
                            move(draggedItem, status);
                        }}>
                        <h3>{t(label(status))} <span className={styles.subtle}>{formatNumber(lane.length)}</span></h3>
                        <ul className={styles.list}>{lane.map((item) => {
                            const targets = getBoardTargets(item, access, userId);
                            const canDrag = targets.length > 0 && !action.pending;
                            const dragTitle = targets.length > 0
                                ? t("Drag {key} to {status}", {
                                    key: item.itemKey,
                                    status: targets.map((target) => t(label(target))).join(" / "),
                                })
                                : undefined;
                            return (
                                <li key={item.id} className={styles.boardCard}
                                    draggable={canDrag || undefined}
                                    data-draggable={canDrag || undefined}
                                    data-dragging={draggingId === item.id || undefined}
                                    title={dragTitle}
                                    onDragStart={(event) => startCardDrag(event, item, event.currentTarget)}
                                    onDragEnd={() => setDraggingId(null)}>
                                    {targets.length > 0 && <span className={styles.dragHandle} aria-hidden="true">
                                        <GripVertical size={15} aria-hidden="true" />
                                    </span>}
                                    <WorkRow members={members} item={item} selected={selectedId === item.id} onOpen={onOpen}
                                        draggable={canDrag || undefined} />
                                    {targets.length > 0 && (
                                        <div className={styles.boardActions}>
                                            {targets.map((target) => (
                                                <button key={target} type="button"
                                                    className={styles.boardMove}
                                                    data-primary={target === "DONE" || target === "IN_REVIEW" || (item.status === "TO_DO" && target === "IN_PROGRESS") || undefined}
                                                    disabled={action.pending}
                                                    draggable={canDrag || undefined}
                                                    aria-label={`${t(moveLabel(target, item.status))} · ${item.itemKey}`}
                                                    onClick={() => move(item, target)}>
                                                    {t(moveLabel(target, item.status))}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </li>
                            );
                        })}</ul>
                    </section>
                );
            })}
        </div>
        </>
    );
}

function moveLabel(status, fromStatus) {
    if (status === "TO_DO") return "Move to To do";
    if (status === "IN_PROGRESS") return fromStatus === "IN_REVIEW" ? "Return to progress" : "Start work";
    if (status === "IN_REVIEW") return "Send to review";
    return "Accept work";
}

function WorkRow({ members, item, selected, onOpen, draggable }) {
    const assignee = item.assigneeId && members?.find((person) => (person.userId ?? person.id) === item.assigneeId);
    const { t } = useLocale();
    return (
        <button type="button" className={styles.rowButton} draggable={draggable} aria-pressed={selected} onClick={() => onOpen(item.id)}>
            <span><span className={styles.identity}>{item.itemKey} · {t(label(item.type))}</span>{item.title}
                {assignee?.displayName && <span className={styles.identity}>{t("Assigned to")} {assignee.displayName}</span>}
            </span>
            <Status value={item.isBlocked ? "BLOCKED" : item.status} />
        </button>
    );
}

function WorkEditor({ api, access, editing, draft, items, action, onCancel, onSave }) {
    const { t } = useLocale();
    const requirements = useDeliveryData(api.requirements);
    const availableTypes = childTypes[draft?.parentType] ?? (access.pm
        ? workTypes.filter((candidate) => candidate !== "SUBTASK" || items.some((item) => childTypes[item.type]?.includes(candidate)))
        : ["BUG"]);
    const [type, setType] = useState(draft?.parentType || !access.pm ? availableTypes[0] : "TASK");
    const parentOptions = items.filter((item) => childTypes[item.type]?.includes(type) &&
        (access.pm || type !== "SUBTASK" || draft?.parentId === item.id));
    if (editing && !access.pm) return <form className={styles.panel} onSubmit={async (event) => {
        const { remainingMinutes } = formValues(event);
        if (await action.run(() => api.updateWorkItem(editing, { remainingMinutes: Number(remainingMinutes) }), "Remaining time updated.")) onSave(editing.id);
    }}>
        <h2>{t("Update remaining time")}</h2>
        <Field label="Remaining minutes" name="remainingMinutes" type="number" min="0" step="1"
            defaultValue={editing.remainingMinutes ?? 0} required />
        <div className={styles.actions}>
            <Submit pending={action.pending}>Save remaining time</Submit>
            <button className={styles.button} disabled={action.pending} type="button" onClick={onCancel}>{t("Cancel")}</button>
        </div>
    </form>;
    return (
        <form className={styles.panel} aria-busy={action.pending} onSubmit={async (event) => {
            const { requirementId, parentId, estimateMinutes, ...form } = formValues(event);
            if (!form.title) return;
            const fields = {
                ...form,
                ...(access.pm && requirementId ? { requirementId } : {}),
                ...(parentId ? { parentId } : {}),
                ...(estimateMinutes ? { estimateMinutes: Number(estimateMinutes) }
                    : editing?.estimateMinutes != null ? { clearEstimateMinutes: true } : {}),
            };
            let saved;
            if (await action.run(async () => {
                saved = await (editing ? api.updateWorkItem(editing, fields) : api.createWorkItem(fields));
            }, editing ? "Work item updated." : "Work item created.")) onSave(saved.id);
        }}>
            <h2>{t(editing ? "Edit work item" : draft.parentId ? "New child work item" : "New work item")}</h2>
            <Field label="Title" name="title" maxLength={255} defaultValue={editing?.title} required />
            {!editing && <Choice label="Type" name="type" value={type} onChange={(event) => setType(event.target.value)}>
                {availableTypes.map((type) => <option key={type} value={type}>{t(label(type))}</option>)}
            </Choice>}
            {!editing && <Choice label="Work kind" name="workKind" defaultValue="NON_CODE">
                <option value="NON_CODE">{t("Non-code")}</option><option value="CODE">{t("Code")}</option>
            </Choice>}
            <TextField label="Description" name="description" defaultValue={editing?.description} />
            {!editing && <>
                {draft.parentId ? <input type="hidden" name="parentId" value={draft.parentId}/>
                    : parentOptions.length > 0 && <Choice key={type} label="Parent work item" name="parentId" defaultValue="" required={type === "SUBTASK"}>
                        <option value="" disabled={type === "SUBTASK"}>{t(type === "SUBTASK" ? "Choose parent" : "None")}</option>
                        {parentOptions.map((item) => <option key={item.id} value={item.id}>{item.itemKey} {item.title}</option>)}
                    </Choice>}
                {access.pm && <DataView result={requirements} noun="requirements">
                    {(rows) => rows.length > 0 && (
                        <Choice label="Requirement" name="requirementId" defaultValue={draft.requirementId ?? ""}>
                            <option value="">{t("None")}</option>
                            {rows.map((item) => <option key={item.id} value={item.id}>{item.code} {item.title}</option>)}
                        </Choice>
                    )}
                </DataView>}
            </>}
            <Choice label="Priority" name="priority" defaultValue={editing?.priority ?? "MEDIUM"}>
                {workPriorities.map((priority) => <option key={priority} value={priority}>{t(label(priority))}</option>)}
            </Choice>
            <Field label="Estimate in minutes" name="estimateMinutes" type="number" min="0" step="1" defaultValue={editing?.estimateMinutes} />
            <div className={styles.actions}>
                <Submit pending={action.pending}>{editing ? "Save work item" : "Create work item"}</Submit>
                <button className={styles.button} disabled={action.pending} type="button" onClick={onCancel}>{t("Cancel")}</button>
            </div>
        </form>
    );
}

function WorkDetail({ api, access, userId, members, item, items, action, onEdit, onDecompose }) {
    const { t } = useLocale();
    const capabilities = getWorkActions(item, access, userId);
    const boardTargets = getBoardTargets(item, access, userId);
    const [panel, setPanel] = useState(null);
    const assignee = members?.find((person) => (person.userId ?? person.id) === item.assigneeId);
    const parent = items.find(({ id }) => id === item.parentId);
    return (
        <section className={styles.panel} aria-label={t("Work item details")}>
            <div className={styles.detailHeaderCard}>
                <span className={styles.identity}>{item.itemKey} · {t(label(item.type))}</span>
                <h2>{item.title}</h2>
                <div className={styles.toolbar}>
                    <Status value={item.status} /><Status value={item.priority} />
                    {item.isBlocked && <Status value="BLOCKED" />}
                </div>
            </div>
            {(item.rejectionReason || item.description || (item.isBlocked && item.blockedReason) || parent || item.assigneeId) && (
                <div className={styles.detailCard}>
                    {item.rejectionReason && <p className={styles.text}><strong>{t("Review feedback")}</strong> · {item.rejectionReason}</p>}
                    {item.description && <p className={styles.text}>{item.description}</p>}
                    {item.isBlocked && item.blockedReason && <p className={styles.text}>{item.blockedReason}</p>}
                    {parent && <p className={styles.subtle}>{t("Parent work item")} {parent.itemKey} {parent.title}</p>}
                    {item.assigneeId && <p className={styles.subtle}>{t("Assigned to")} {assignee?.displayName ?? t(item.assigneeId === userId ? "you" : "project member")}</p>}
                </div>
            )}
            <div className={styles.actions}>
                {capabilities.canEdit && (
                    <button className={styles.button} type="button" disabled={action.pending} onClick={onEdit}>
                        {t(access.pm ? "Edit work item" : "Update remaining time")}
                    </button>
                )}
                {onDecompose && <button className={styles.button} type="button" disabled={action.pending} onClick={onDecompose}>{t("Add child item")}</button>}
                {capabilities.canAssign && <button className={styles.button} type="button" disabled={action.pending}
                    onClick={() => setPanel(panel === "assign" ? null : "assign")}>{t("Assign developer")}</button>}
                {boardTargets.includes("TO_DO") && <button className={styles.button} type="button" disabled={action.pending}
                    onClick={() => action.run(() => api.moveWorkItem(item, "TO_DO"), "Work item moved.")}>
                    {t("Move to To do")}
                </button>}
                {capabilities.nextStatus && <button className={styles.primary} type="button" disabled={action.pending}
                    onClick={() => action.run(() => api.moveWorkItem(item, capabilities.nextStatus), "Work item moved.")}>
                    {t(moveLabel(capabilities.nextStatus, item.status))}
                </button>}
                {!capabilities.canReview && boardTargets.includes("IN_PROGRESS") && item.status === "IN_REVIEW" && (
                    <button className={styles.button} type="button" disabled={action.pending}
                        onClick={() => action.run(() => api.moveWorkItem(item, "IN_PROGRESS"), "Work item moved.")}>
                        {t("Return to progress")}
                    </button>
                )}
                {capabilities.canBlock && <button className={styles.button} type="button" disabled={action.pending} onClick={() => {
                    if (item.isBlocked) action.run(() => api.setBlocked(item, false), "Work item unblocked.");
                    else setPanel(panel === "block" ? null : "block");
                }}>{t(item.isBlocked ? "Unblock" : "Block")}</button>}
                {capabilities.canReview && <>
                    <button className={styles.primary} type="button" disabled={action.pending}
                        onClick={() => action.run(() => api.acceptWorkItem(item), "Work item accepted.")}>{t("Accept work")}</button>
                    <button className={styles.button} type="button" disabled={action.pending}
                        onClick={() => setPanel(panel === "reject" ? null : "reject")}>{t("Return to progress")}</button>
                </>}
            </div>
            {panel === "assign" && capabilities.canAssign && <AssignDeveloper api={api} item={item} action={action} onSaved={() => setPanel(null)} />}
            <WorkCriteria api={api} item={item} access={access} action={action} />
            <WorkEvidence api={api} item={item} refresh={action.revision} />
            {(panel === "block" && capabilities.canBlock || panel === "reject" && capabilities.canReview) && (
                <form className={styles.fields} onSubmit={async (event) => {
                    const { reason } = formValues(event);
                    if (!reason) return;
                    const blocked = panel === "block";
                    const operation = blocked ? () => api.setBlocked(item, true, reason) : () => api.rejectWorkItem(item, reason);
                    if (await action.run(operation, blocked ? "Work item blocked." : "Work item returned to progress.")) setPanel(null);
                }}>
                    <TextField label={panel === "block" ? "Blocked reason" : "Review feedback"} name="reason" required />
                    <Submit pending={action.pending}>{panel === "block" ? "Block work item" : "Return to progress"}</Submit>
                </form>
            )}
        </section>
    );
}

function AssignDeveloper({ api, item, action, onSaved }) {
    const { t } = useLocale();
    const data = useDeliveryData(api.developers);
    return (
        <DataView result={data} noun="active developers">
            {(developers) => <form className={styles.fields} onSubmit={async (event) => {
                const { assigneeId } = formValues(event);
                if (await action.run(() => api.assignWorkItem(item, assigneeId || null), "Assignment updated.")) onSaved();
            }}>
                <Choice label="Developer" name="assigneeId" defaultValue={item.assigneeId ?? ""}>
                    <option value="">{t("Unassigned")}</option>
                    {developers.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </Choice>
                <Submit pending={action.pending}>Save assignment</Submit>
            </form>}
        </DataView>
    );
}

function WorkCriteria({ api, item, access, action }) {
    const { t } = useLocale();
    const load = useCallback((signal) => api.criteria(item.id, signal), [api, item.id]);
    const data = useDeliveryData(load, action.revision);
    const canVerify = (access.pm || access.qa) && item.status !== "DONE";
    return (
        <section className={styles.fields} aria-label={t("Acceptance criteria")}>
            <h3>{t("Acceptance criteria")}</h3>
            <DataView result={data} noun="acceptance criteria">
                {(criteria) => criteria.length === 0 ? <p className={styles.subtle}>{t("No acceptance criteria yet.")}</p> : (
                    <ul className={styles.history}>
                        {criteria.map((criterion) => <li key={criterion.id}>
                            <p className={styles.text}>{criterion.description}</p>
                            <div className={styles.toolbar}>
                                <Status value={criterion.status} />
                                {canVerify && criterion.evidenceKind === "MANUAL" && criterion.status !== "VERIFIED" && (
                                    <button type="button" className={styles.button} disabled={action.pending}
                                        onClick={() => action.run(() => api.verifyCriterion(item, criterion, "VERIFIED"), "Criterion verified.")}>
                                        {t("Verify criterion")}
                                    </button>
                                )}
                                {canVerify && criterion.evidenceKind === "MANUAL" && criterion.status !== "NOT_MET" && (
                                    <button type="button" className={styles.button} disabled={action.pending}
                                        onClick={() => action.run(() => api.verifyCriterion(item, criterion, "NOT_MET"), "Criterion marked not met.")}>
                                        {t("Mark not met")}
                                    </button>
                                )}
                            </div>
                        </li>)}
                    </ul>
                )}
            </DataView>
            {access.pm && item.status !== "DONE" && <form className={styles.fields} onSubmit={(event) => {
                const { description } = formValues(event);
                if (description) action.run(() => api.createCriterion(item, description), "Criterion added.");
            }}>
                <TextField label="Manual criterion" name="description" required />
                <Submit pending={action.pending}>Add criterion</Submit>
            </form>}
        </section>
    );
}
