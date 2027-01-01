import { IterationCw, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import ProjectToast from "../ProjectToast";
import BoardWorkItemCard from "./BoardWorkItemCard";
import QuickCreate from "./QuickCreate";
import { boardDropAction, taskStatuses, usesTaskReview } from "./task-review";
import styles from "./ProjectBoard.module.css";

const dragType = "application/x-devsphere-board-card";

function groupByStatus(list = []) {
    const map = new Map();
    for (const item of list) {
        const bucket = map.get(item.status) ?? [];
        bucket.push(item);
        map.set(item.status, bucket);
    }
    return map;
}

export default function ProjectBoard({ live = false, rules, sprint, items, sprintItems, sprintNames, keyFor, personForItem, permissionsFor, today,
    backlogHref, sprintsHref, sprintHeader, toolbar, message, dropNotice, onDismissDropNotice, canManageItem, assigneeChoices, forecastFor, blockedReasonFor, onUpdate, onOpen, onMoveTo, onReorder,
    subtaskAlertsFor, onTransition, onCreateItem, createTypes }) {
    const { t } = useLocale();
    const [draggedId, setDraggedId] = useState(null);
    const [highlighted, setHighlighted] = useState(null);
    const [draft, setDraft] = useState({ title: "", type: "Task", expanded: false });
    const [draftSprint, setDraftSprint] = useState("");
    const [createError, setCreateError] = useState("");
    const dragSource = useRef(null);
    const scrollerRef = useRef(null);
    const todoCards = useRef(null);
    const dragged = items.find(({ id }) => id === draggedId);
    const grouped = groupByStatus(items);
    const sprintColumns = groupByStatus(sprintItems);
    const draftSprintEnded = Boolean(draftSprint && sprint?.name !== draftSprint && (draft.expanded || draft.title.trim()));

    function clearDrag() {
        dragSource.current = null;
        setDraggedId(null);
        setHighlighted(null);
    }

    async function addWorkItem(title, type) {
        setCreateError("");
        const error = await onCreateItem(title, type, draftSprint);
        if (error) {
            setCreateError(error);
            return false;
        }
        requestAnimationFrame(() => {
            const list = todoCards.current;
            if (list) list.scrollTop = list.scrollHeight;
        });
        return true;
    }

    const quickCreate = onCreateItem && (
        <div className={styles.createWorkItem}>
            <QuickCreate defaultType="Task" typeOptions={createTypes} iconLabel="Create work item"
                placeholder="Enter title…" onCreate={addWorkItem} draft={draftSprintEnded ? { ...draft, expanded: true } : draft}
                onDraftChange={setDraft} onOpen={() => {
                    if (!draft.title.trim()) setDraftSprint(sprint?.name ?? "");
                    setCreateError("");
                }}
                error={draftSprintEnded ? "The sprint is no longer active. Your title is still here." : createError}
                submitDisabled={draftSprintEnded} />
        </div>
    );

    return (
        <>
            {toolbar}
            {dropNotice && <ProjectToast {...dropNotice} onDismiss={onDismissDropNotice} />}
            {!sprint ? <section className={styles.empty} aria-labelledby="empty-board-title">
                <span className={styles.emptyIcon} aria-hidden="true"><IterationCw size={22} /></span>
                <h2 id="empty-board-title">{t("No active sprint")}</h2>
                <p>{t("Plan and start a sprint in Backlog to see work items here.")}</p>
                {sprintsHref ? (
                    <div className={styles.emptyActions}>
                        <Link className="devsphere-button devsphere-button-primary" href={backlogHref}>{t("Go to Backlog")}</Link>
                        <Link className="devsphere-button" href={sprintsHref}>{t("Open Sprints")}</Link>
                    </div>
                ) : (
                    <Link className="devsphere-button devsphere-button-primary" href={backlogHref}>{t("Go to Backlog")}</Link>
                )}
                {draftSprintEnded && quickCreate}
            </section> : <>
                {sprintHeader}
                {message && <p className={styles.message} role="alert">{message}</p>}
                <div ref={scrollerRef} className={styles.scroller} tabIndex={0} role="region" aria-label={t("Sprint board")}>
                    <div className={styles.columns}>
                        {taskStatuses.map((status, index) => {
                            const cards = grouped.get(status) ?? [];
                            const draggedPermissions = dragged ? permissionsFor(dragged) : null;
                            const canDrop = Boolean(dragged && (live
                                ? (dragged.status !== status && (
                                    (draggedPermissions?.isManager && (status !== "Done" || (rules
                                        && (!rules.doneLocked || (rules.owner && dragged.status === "In review")))))
                                    || (draggedPermissions?.isAssignedDeveloper && status !== "Done" && dragged.status !== "Done")
                                ))
                                : boardDropAction(dragged, status, draggedPermissions)));
                            const headingId = `board-column-${index}`;

                            return (
                                <section key={status} className={styles.column} data-status={status} aria-labelledby={headingId}
                                    data-drop-ready={canDrop || undefined}
                                    data-drop-target={canDrop && highlighted === status} onDragOver={(event) => {
                                        if (!draggedId || !event.dataTransfer.types.includes(dragType)) return;
                                        event.preventDefault();
                                        // Receive invalid drops too so the Board can explain why the card stays put.
                                        event.dataTransfer.dropEffect = "move";
                                        setHighlighted(canDrop ? status : null);
                                    }} onDragLeave={(event) => {
                                        if (!event.currentTarget.contains(event.relatedTarget)) setHighlighted(null);
                                    }} onDrop={(event) => {
                                        if (!draggedId || event.dataTransfer.getData(dragType) !== draggedId) return;
                                        event.preventDefault();
                                        const source = dragSource.current;
                                        clearDrag();
                                        onTransition(event, draggedId, status, source);
                                    }}>
                                    <h2 id={headingId}><span className={styles.dot} aria-hidden="true" />{t(status)}
                                        {status === "Done" && rules?.doneLocked && <LockKeyhole size={14} aria-label={t("Done locked")} />}
                                        <span className={styles.count} aria-label={`${cards.length} work items`}>{cards.length}</span>
                                    </h2>
                                    <div ref={status === "To do" ? todoCards : undefined} className={styles.cards}
                                        role="group" aria-label={`${status} cards`}>
                                        {cards.map((item) => {
                                            const permissions = permissionsFor(item);
                                            const canDrag = live
                                                ? Boolean(permissions.isManager || (permissions.isAssignedDeveloper && item.status !== "Done"))
                                                : (usesTaskReview(item) && item.status !== "Done"
                                                    && (permissions.isManager || permissions.isAssignedDeveloper));
                                            return <BoardWorkItemCard key={item.id} item={item} blockedReason={blockedReasonFor(item)}
                                                subtaskAlerts={subtaskAlertsFor(item)}
                                                boundsRef={scrollerRef}
                                                itemKey={keyFor(item)} personForItem={personForItem} today={today}
                                                canEdit={canManageItem(item)} assigneeChoices={assigneeChoices} getForecast={() => forecastFor(item)} onUpdate={onUpdate}
                                                sprintPeers={sprintColumns.get(status)} sprintNames={sprintNames} onMoveTo={onMoveTo} onReorder={onReorder}
                                                onOpen={onOpen} canDrag={canDrag} isDragging={draggedId === item.id}
                                                onDragStart={(event) => {
                                                    if (!canDrag) return;
                                                    event.dataTransfer.setData(dragType, item.id);
                                                    event.dataTransfer.effectAllowed = "move";
                                                    dragSource.current = event.currentTarget;
                                                    setDraggedId(item.id);
                                                }} onDragEnd={clearDrag} />;
                                        })}
                                    </div>
                                    {status === "To do" && quickCreate}
                                </section>
                            );
                        })}
                    </div>
                </div>
            </>}
        </>
    );
}
