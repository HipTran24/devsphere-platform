"use client";

import { useCallback, useState } from "react";
import { GripVertical } from "lucide-react";
import Link from "next/link";
import { useLocale } from "../../appearance/LocaleProvider";
import { projectHref } from "../project-routes";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { getWorkActions, label, workHierarchy, workPriorities, workStatuses, workTypes } from "./delivery-model";
import styles from "./Delivery.module.css";
import WorkEvidence from "./WorkEvidence";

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

    function openItem(id) {
        setDraft(null);
        setEditing(false);
        setSelectedId(id);
    }

    return (
        <>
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
                    const activeDetail = draft || (editing && item)
                        ? <WorkEditor key={editing ? `${item.id}-${item.version}` : draft.parentId ?? "new"}
                            api={api} access={access} draft={draft} editing={editing ? item : null} items={items} action={action}
                            onCancel={() => { setEditing(false); setDraft(null); }} onSave={openItem} />
                        : item && (
                            <WorkDetail key={item.id} api={api} access={access} userId={userId} members={members}
                                item={item} items={items} action={action} onEdit={() => setEditing(true)}
                                onDecompose={!board && childTypes[item.type] && (access.pm ||
                                    (access.developer && item.assigneeId === userId && childTypes[item.type].includes("SUBTASK")))
                                    ? () => setDraft({ parentId: item.id, parentType: item.type, requirementId: item.requirementId }) : undefined} />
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
                                <section className={styles.panel} aria-label={t("Work item hierarchy")}>
                                    <ul className={styles.list}>{matches.map(({ item: row, depth }) => (
                                        <li key={row.id} style={{ paddingInlineStart: `${Math.min(depth, 5) * .7}rem` }}>
                                            <WorkRow item={row} selected={selectedId === row.id} onOpen={openItem} />
                                        </li>
                                    ))}</ul>
                                </section>
                            ) : <NoRecords title={activeFilters ? "No matching work items" : "No work items yet"} />}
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
    const { t } = useLocale();
    const [draggingId, setDraggingId] = useState(null);
    const draggedItem = items.find((item) => item.id === draggingId);
    const targetStatus = draggedItem ? getWorkActions(draggedItem, access, userId).nextStatus : null;

    function move(item, status) {
        if (action.pending || getWorkActions(item, access, userId).nextStatus !== status) return;
        action.run(() => api.moveWorkItem(item, status), "Work item moved.");
    }

    return (
        <div className={styles.board} aria-label={t("Active sprint board")}>
            {workStatuses.map((status) => {
                const lane = items.filter((item) => item.status === status);
                const canDrop = targetStatus === status && !action.pending;
                return (
                    <section className={`${styles.panel} ${styles.lane}`} key={status} aria-label={t(label(status))}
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
                        <h3>{t(label(status))} <span className={styles.subtle}>{lane.length}</span></h3>
                        <ul className={styles.list}>{lane.map((item) => {
                            const nextStatus = getWorkActions(item, access, userId).nextStatus;
                            return (
                                <li key={item.id} className={styles.boardCard}>
                                    {nextStatus && <span className={styles.dragHandle} draggable={!action.pending}
                                        title={t("Drag {key} to {status}", { key: item.itemKey, status: t(label(nextStatus)) })}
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
                                        aria-label={`${t(moveLabel(nextStatus))} · ${item.itemKey}`}
                                        onClick={() => move(item, nextStatus)}>{t(moveLabel(nextStatus))}</button>}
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
    const { t } = useLocale();
    return (
        <button type="button" className={styles.rowButton} aria-pressed={selected} onClick={() => onOpen(item.id)}>
            <span><span className={styles.identity}>{item.itemKey} · {t(label(item.type))}</span>{item.title}</span>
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
                ...(estimateMinutes ? { estimateMinutes: Number(estimateMinutes) } : {}),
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
    const [panel, setPanel] = useState(null);
    const assignee = members?.find((person) => (person.userId ?? person.id) === item.assigneeId);
    const parent = items.find(({ id }) => id === item.parentId);
    return (
        <section className={styles.panel} aria-label={t("Work item details")}>
            <span className={styles.identity}>{item.itemKey} · {t(label(item.type))}</span>
            <h2>{item.title}</h2>
            <div className={styles.toolbar}>
                <Status value={item.status} /><Status value={item.priority} />
                {item.isBlocked && <Status value="BLOCKED" />}
            </div>
            {item.description && <p className={styles.text}>{item.description}</p>}
            {item.isBlocked && item.blockedReason && <p className={styles.text}>{item.blockedReason}</p>}
            {parent && <p className={styles.subtle}>{t("Parent work item")} {parent.itemKey} {parent.title}</p>}
            {item.assigneeId && <p className={styles.subtle}>{t("Assigned to")} {assignee?.displayName ?? t(item.assigneeId === userId ? "you" : "project member")}</p>}
            <div className={styles.actions}>
                {capabilities.canEdit && (
                    <button className={styles.button} type="button" disabled={action.pending} onClick={onEdit}>
                        {t(access.pm ? "Edit work item" : "Update remaining time")}
                    </button>
                )}
                {onDecompose && <button className={styles.button} type="button" disabled={action.pending} onClick={onDecompose}>{t("Add child item")}</button>}
                {capabilities.canAssign && <button className={styles.button} type="button" disabled={action.pending}
                    onClick={() => setPanel(panel === "assign" ? null : "assign")}>{t("Assign developer")}</button>}
                {capabilities.nextStatus && <button className={styles.primary} type="button" disabled={action.pending}
                    onClick={() => action.run(() => api.moveWorkItem(item, capabilities.nextStatus), "Work item moved.")}>
                    {t(moveLabel(capabilities.nextStatus))}
                </button>}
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
