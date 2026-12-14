import { IterationCw } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import ProjectToast from "../ProjectToast";
import BoardWorkItemCard from "./BoardWorkItemCard";
import QuickCreate from "./QuickCreate";
import { boardDropAction, taskStatuses, usesTaskReview } from "./task-review";
import styles from "./ProjectBoard.module.css";

const dragType = "application/x-devsphere-board-card";

export default function ProjectBoard({ sprint, items, sprintItems, sprintNames, keyFor, personForItem, permissionsFor, today,
    backlogHref, toolbar, message, dropNotice, onDismissDropNotice, canManageItem, assigneeChoices, forecastFor, blockedReasonFor, onUpdate, onOpen, onMoveTo, onReorder,
    subtaskAlertsFor, onTransition, onCreateItem, createTypes }) {
    const [draggedId, setDraggedId] = useState(null);
    const [highlighted, setHighlighted] = useState(null);
    const [draft, setDraft] = useState({ title: "", type: "Task", expanded: false });
    const [draftSprint, setDraftSprint] = useState("");
    const [createError, setCreateError] = useState("");
    const dragSource = useRef(null);
    const scrollerRef = useRef(null);
    const todoCards = useRef(null);
    const dragged = items.find(({ id }) => id === draggedId);
    const grouped = Map.groupBy(items, ({ status }) => status);
    const sprintColumns = Map.groupBy(sprintItems, ({ status }) => status);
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
                <h2 id="empty-board-title">No active sprint</h2>
                <p>Plan and start a sprint in Backlog to see work items here.</p>
                <Link className="devsphere-button devsphere-button-primary" href={backlogHref}>Go to Backlog</Link>
                {draftSprintEnded && quickCreate}
            </section> : <>
                {message && <p className={styles.message} role="alert">{message}</p>}
                <div ref={scrollerRef} className={styles.scroller} tabIndex={0} role="region" aria-label="Sprint board">
                    <div className={styles.columns}>
                        {taskStatuses.map((status, index) => {
                            const cards = grouped.get(status) ?? [];
                            const canDrop = Boolean(dragged && boardDropAction(dragged, status, permissionsFor(dragged)));
                            const headingId = `board-column-${index}`;

                            return (
                                <section key={status} className={styles.column} data-status={status} aria-labelledby={headingId}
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
                                    <h2 id={headingId}><span className={styles.dot} aria-hidden="true" />{status}
                                        <span className={styles.count} aria-label={`${cards.length} work items`}>{cards.length}</span>
                                    </h2>
                                    <div ref={status === "To do" ? todoCards : undefined} className={styles.cards}
                                        role="group" aria-label={`${status} cards`}>
                                        {cards.map((item) => {
                                            const permissions = permissionsFor(item);
                                            const canDrag = usesTaskReview(item) && item.status !== "Done"
                                                && (permissions.isManager || permissions.isAssignedDeveloper);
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
