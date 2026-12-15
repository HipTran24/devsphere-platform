"use client";

import { useCallback, useState } from "react";
import { GripVertical } from "lucide-react";
import Link from "next/link";
import { projectHref } from "../project-routes";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { getWorkActions, label, workHierarchy, workPriorities, workStatuses, workTypes } from "./delivery-model";
import styles from "./Delivery.module.css";
import WorkEvidence from "./WorkEvidence";

export default function WorkDelivery({ api, access, userId, members, board, linkedTaskId, slug }) {
    const [selectedId, setSelectedId] = useState(linkedTaskId);
    const [draft, setDraft] = useState(null);
    const [editing, setEditing] = useState(false);
    const [query, setQuery] = useState("");
    const action = useDeliveryAction();
    const load = useCallback(async () => {
        const [items, sprints] = await Promise.all([api.workItems(), board ? api.sprints() : []]);
        return { items, activeSprint: sprints.find(({ status }) => status === "ACTIVE") };
    }, [api, board]);
    const data = useDeliveryData(load, action.revision);
    const canCreate = access.pm || access.developer;
    const title = board ? "Board" : "Backlog";

    function openItem(id) {
        setDraft(null);
        setEditing(false);
        setSelectedId(id);
    }

    return (
        <>
            <SectionHeader title={title}>
                {board && <div className={styles.actions}>
                    <Link className={styles.button} href={projectHref(slug, "sprints")}>Open Sprints</Link>
                    <Link className={styles.button} href={projectHref(slug, "backlog")}>Open Backlog</Link>
                </div>}
                {!board && canCreate && <button type="button" className={styles.primary}
                    onClick={() => { setDraft({}); setEditing(false); }}>New work item</button>}
            </SectionHeader>
            {!board && <div className={styles.toolbar}>
                <Field label="Search backlog" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>}
            <ActionFeedback action={action} />
            <DataView result={data} noun={board ? "active sprint board" : "backlog"}>
                {({ items, activeSprint }) => {
                    const scopedItems = board ? items.filter(({ sprintId }) => activeSprint && sprintId === activeSprint.id) : items;
                    const item = scopedItems.find(({ id }) => id === selectedId);
                    const match = query.trim().toLowerCase();
                    const matches = workHierarchy(scopedItems).filter(({ item }) => `${item.itemKey} ${item.title}`.toLowerCase().includes(match));
                    const activeDetail = draft || (editing && item)
                        ? <WorkEditor key={editing ? `${item.id}-${item.version}` : draft.parentId ?? "new"}
                            api={api} draft={draft} editing={editing ? item : null} items={items} action={action}
                            onCancel={() => { setEditing(false); setDraft(null); }} onSave={openItem} />
                        : item && (
                            <WorkDetail key={item.id} api={api} access={access} userId={userId} members={members}
                                item={item} items={items} action={action} onEdit={() => setEditing(true)}
                                onDecompose={!board && canCreate ? () => setDraft({ parentId: item.id, requirementId: item.requirementId }) : undefined} />
                        );
                    if (board) {
                        if (!activeSprint) return <NoRecords title="No active sprint" description="Start a sprint in Sprints to use the board." />;
                        return (
                            <>
                                <h2>{activeSprint.name}</h2>
                                <SprintBoard items={scopedItems} access={access} userId={userId}
                                    selectedId={selectedId} onOpen={openItem} action={action} api={api} />
                                {activeDetail}
                            </>
                        );
                    }
                    return (
                        <div className={styles.columns}>
                            {matches.length ? (
                                <section className={styles.panel} aria-label="Work item hierarchy">
                                    <ul className={styles.list}>{matches.map(({ item: row, depth }) => (
                                        <li key={row.id} style={{ paddingInlineStart: `${Math.min(depth, 5) * .7}rem` }}>
                                            <WorkRow item={row} selected={selectedId === row.id} onOpen={openItem} />
                                        </li>
                                    ))}</ul>
                                </section>
                            ) : <NoRecords title={match ? "No matching work items" : "No work items yet"} />}
                            {activeDetail ?? (linkedTaskId && selectedId === linkedTaskId && !item &&
                                <NoRecords title="Work item unavailable" description="The linked item is no longer available in this backlog." />)}
                        </div>
                    );
                }}
            </DataView>
        </>
    );
}

const workDragType = "application/x-devsphere-work-item";

function SprintBoard({ items, access, userId, selectedId, onOpen, action, api }) {
    const [draggingId, setDraggingId] = useState(null);
    const draggedItem = items.find((item) => item.id === draggingId);
    const targetStatus = draggedItem ? getWorkActions(draggedItem, access, userId).nextStatus : null;

    function move(item, status) {
        if (action.pending || getWorkActions(item, access, userId).nextStatus !== status) return;
        action.run(() => api.moveWorkItem(item, status), "Work item moved.");
    }

    return (
        <div className={styles.board} aria-label="Active sprint board">
            {workStatuses.map((status) => {
                const lane = items.filter((item) => item.status === status);
                const canDrop = targetStatus === status && !action.pending;
                return (
                    <section className={`${styles.panel} ${styles.lane}`} key={status} aria-label={label(status)}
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
                        <h3>{label(status)} <span className={styles.subtle}>{lane.length}</span></h3>
                        <ul className={styles.list}>{lane.map((item) => {
                            const nextStatus = getWorkActions(item, access, userId).nextStatus;
                            return (
                                <li key={item.id} className={styles.boardCard}>
                                    {nextStatus && <span className={styles.dragHandle} draggable={!action.pending}
                                        title={`Drag ${item.itemKey} to ${label(nextStatus)}`}
                                        onDragStart={(event) => {
                                            if (action.pending) {
                                                event.preventDefault();
                                                return;
                                            }
                                            event.dataTransfer.effectAllowed = "move";
                                            event.dataTransfer.setData(workDragType, item.id);
                                            setDraggingId(item.id);
                                        }}
                                        onDragEnd={() => setDraggingId(null)}>
                                        <GripVertical size={16} aria-hidden="true" />
                                    </span>}
                                    <WorkRow item={item} selected={selectedId === item.id} onOpen={onOpen} />
                                    {nextStatus && <button type="button" className={styles.boardMove} disabled={action.pending}
                                        aria-label={`${moveLabel(nextStatus)} for ${item.itemKey}`}
                                        onClick={() => move(item, nextStatus)}>{moveLabel(nextStatus)}</button>}
                                </li>
                            );
                        })}</ul>
                    </section>
                );
            })}
        </div>
    );
}

function moveLabel(status) {
    return status === "IN_PROGRESS" ? "Start work" : "Send to review";
}

function WorkRow({ item, selected, onOpen }) {
    return (
        <button type="button" className={styles.rowButton} aria-pressed={selected} onClick={() => onOpen(item.id)}>
            <span><span className={styles.identity}>{item.itemKey} · {label(item.type)}</span>{item.title}</span>
            <Status value={item.isBlocked ? "BLOCKED" : item.status} />
        </button>
    );
}

function WorkEditor({ api, editing, draft, items, action, onCancel, onSave }) {
    const requirements = useDeliveryData(api.requirements);
    return (
        <form className={styles.panel} aria-busy={action.pending} onSubmit={async (event) => {
            const { requirementId, parentId, estimateMinutes, ...form } = formValues(event);
            if (!form.title) return;
            const fields = {
                ...form,
                ...(requirementId ? { requirementId } : {}),
                ...(parentId ? { parentId } : {}),
                ...(estimateMinutes ? { estimateMinutes: Number(estimateMinutes) } : {}),
            };
            let saved;
            if (await action.run(async () => {
                saved = await (editing ? api.updateWorkItem(editing, fields) : api.createWorkItem(fields));
            }, editing ? "Work item updated." : "Work item created.")) onSave(saved.id);
        }}>
            <h2>{editing ? "Edit work item" : draft.parentId ? "New child work item" : "New work item"}</h2>
            <Field label="Title" name="title" maxLength={255} defaultValue={editing?.title} required />
            {!editing && <Choice label="Type" name="type" defaultValue="TASK">
                {workTypes.map((type) => <option key={type} value={type}>{label(type)}</option>)}
            </Choice>}
            {!editing && <Choice label="Work kind" name="workKind" defaultValue="NON_CODE">
                <option value="NON_CODE">Non-code</option><option value="CODE">Code</option>
            </Choice>}
            <TextField label="Description" name="description" defaultValue={editing?.description} />
            {!editing && <>
                <Choice label="Parent work item" name="parentId" defaultValue={draft.parentId ?? ""}>
                    <option value="">None</option>
                    {items.map((item) => <option key={item.id} value={item.id}>{item.itemKey} {item.title}</option>)}
                </Choice>
                <DataView result={requirements} noun="requirements">
                    {(rows) => rows.length > 0 && (
                        <Choice label="Requirement" name="requirementId" defaultValue={draft.requirementId ?? ""}>
                            <option value="">None</option>
                            {rows.map((item) => <option key={item.id} value={item.id}>{item.code} {item.title}</option>)}
                        </Choice>
                    )}
                </DataView>
            </>}
            <Choice label="Priority" name="priority" defaultValue={editing?.priority ?? "MEDIUM"}>
                {workPriorities.map((priority) => <option key={priority} value={priority}>{label(priority)}</option>)}
            </Choice>
            <Field label="Estimate in minutes" name="estimateMinutes" type="number" min="0" step="1" defaultValue={editing?.estimateMinutes} />
            <div className={styles.actions}>
                <Submit pending={action.pending}>{editing ? "Save work item" : "Create work item"}</Submit>
                <button className={styles.button} disabled={action.pending} type="button" onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}

function WorkDetail({ api, access, userId, members, item, items, action, onEdit, onDecompose }) {
    const capabilities = getWorkActions(item, access, userId);
    const [panel, setPanel] = useState(null);
    const assignee = members?.find((person) => (person.userId ?? person.id) === item.assigneeId);
    const parent = items.find(({ id }) => id === item.parentId);
    return (
        <section className={styles.panel} aria-label="Work item details">
            <span className={styles.identity}>{item.itemKey} · {label(item.type)}</span>
            <h2>{item.title}</h2>
            <div className={styles.toolbar}>
                <Status value={item.status} /><Status value={item.priority} />
                {item.isBlocked && <Status value="BLOCKED" />}
            </div>
            {item.description && <p className={styles.text}>{item.description}</p>}
            {item.isBlocked && item.blockedReason && <p className={styles.text}>{item.blockedReason}</p>}
            {parent && <p className={styles.subtle}>Parent work item {parent.itemKey} {parent.title}</p>}
            {item.assigneeId && <p className={styles.subtle}>Assigned to {assignee?.displayName ?? (item.assigneeId === userId ? "you" : "project member")}</p>}
            <div className={styles.actions}>
                {capabilities.canEdit && <button className={styles.button} type="button" disabled={action.pending} onClick={onEdit}>Edit work item</button>}
                {onDecompose && <button className={styles.button} type="button" disabled={action.pending} onClick={onDecompose}>Add child item</button>}
                {capabilities.canAssign && <button className={styles.button} type="button" disabled={action.pending}
                    onClick={() => setPanel(panel === "assign" ? null : "assign")}>Assign developer</button>}
                {capabilities.nextStatus && <button className={styles.primary} type="button" disabled={action.pending}
                    onClick={() => action.run(() => api.moveWorkItem(item, capabilities.nextStatus), "Work item moved.")}>
                    {moveLabel(capabilities.nextStatus)}
                </button>}
                {capabilities.canBlock && <button className={styles.button} type="button" disabled={action.pending} onClick={() => {
                    if (item.isBlocked) action.run(() => api.setBlocked(item, false), "Work item unblocked.");
                    else setPanel(panel === "block" ? null : "block");
                }}>{item.isBlocked ? "Unblock" : "Block"}</button>}
                {capabilities.canReview && <>
                    <button className={styles.primary} type="button" disabled={action.pending}
                        onClick={() => action.run(() => api.acceptWorkItem(item), "Work item accepted.")}>Accept work</button>
                    <button className={styles.button} type="button" disabled={action.pending}
                        onClick={() => setPanel(panel === "reject" ? null : "reject")}>Return to progress</button>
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
    const data = useDeliveryData(api.developers);
    return (
        <DataView result={data} noun="active developers">
            {(developers) => <form className={styles.fields} onSubmit={async (event) => {
                const { assigneeId } = formValues(event);
                if (await action.run(() => api.assignWorkItem(item, assigneeId || null), "Assignment updated.")) onSaved();
            }}>
                <Choice label="Developer" name="assigneeId" defaultValue={item.assigneeId ?? ""}>
                    <option value="">Unassigned</option>
                    {developers.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </Choice>
                <Submit pending={action.pending}>Save assignment</Submit>
            </form>}
        </DataView>
    );
}

function WorkCriteria({ api, item, access, action }) {
    const load = useCallback(() => api.criteria(item.id), [api, item.id]);
    const data = useDeliveryData(load, action.revision);
    const canVerify = access.pm && item.status !== "DONE";
    return (
        <section className={styles.fields} aria-label="Acceptance criteria">
            <h3>Acceptance criteria</h3>
            <DataView result={data} noun="acceptance criteria">
                {(criteria) => criteria.length === 0 ? <p className={styles.subtle}>No acceptance criteria yet.</p> : (
                    <ul className={styles.history}>
                        {criteria.map((criterion) => <li key={criterion.id}>
                            <p className={styles.text}>{criterion.description}</p>
                            <div className={styles.toolbar}>
                                <Status value={criterion.status} />
                                {canVerify && criterion.evidenceKind === "MANUAL" && criterion.status !== "VERIFIED" && (
                                    <button type="button" className={styles.button} disabled={action.pending}
                                        onClick={() => action.run(() => api.verifyCriterion(item, criterion, "VERIFIED"), "Criterion verified.")}>
                                        Verify criterion
                                    </button>
                                )}
                                {canVerify && criterion.evidenceKind === "MANUAL" && criterion.status !== "NOT_MET" && (
                                    <button type="button" className={styles.button} disabled={action.pending}
                                        onClick={() => action.run(() => api.verifyCriterion(item, criterion, "NOT_MET"), "Criterion marked not met.")}>
                                        Mark not met
                                    </button>
                                )}
                            </div>
                        </li>)}
                    </ul>
                )}
            </DataView>
            {canVerify && <form className={styles.fields} onSubmit={(event) => {
                const { description } = formValues(event);
                if (description) action.run(() => api.createCriterion(item, description), "Criterion added.");
            }}>
                <TextField label="Manual criterion" name="description" required />
                <Submit pending={action.pending}>Add criterion</Submit>
            </form>}
        </section>
    );
}
