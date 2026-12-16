import { Check, Ellipsis, Flag, Pencil, TriangleAlert, UserRound, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { formatLocaleDate } from "../../appearance/locale";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { priorityIcons } from "./work-item-priority";
import { isWorkItemOverdue } from "./work-item-dates";
import { workItemIcons } from "./work-item-types";
import StoryPointsInput from "./StoryPointsInput";
import { WorkItemActionMenu, WorkItemAssigneeOptions, WorkItemPriorityOptions } from "./WorkItemCardMenus";
import backlogStyles from "./ProjectBacklogTree.module.css";
import styles from "./ProjectBoard.module.css";

export default function BoardWorkItemCard({
    item, itemKey, personForItem, today, canEdit, assigneeChoices, getForecast, onUpdate, blockedReason, subtaskAlerts,
    sprintPeers, sprintNames, boundsRef, onMoveTo, onReorder, onOpen, canDrag, isDragging, onDragStart, onDragEnd,
}) {
    const { locale, t } = useLocale();
    const menuId = useId();
    const priorityId = `${menuId}-priority`;
    const assigneeId = `${menuId}-assignee`;
    const cardButton = useRef(null);
    const menuButton = useRef(null);
    const menu = useRef(null);
    const editor = useRef(null);
    const pointsInput = useRef(null);
    const [editingTouchPoints, setEditingTouchPoints] = useState(false);
    const [editingTitle, setEditingTitle] = useState(false);
    const [error, setError] = useState("");
    const Icon = workItemIcons[item.type];
    const PriorityIcon = Object.hasOwn(priorityIcons, item.priority) ? priorityIcons[item.priority] : null;
    const dueDate = Date.parse(item.dueDate);
    const hasDueDate = Number.isFinite(dueDate);
    const overdue = isWorkItemOverdue(item, today);
    const blocked = Boolean(blockedReason) || subtaskAlerts.blocked;
    const showOverdueBadge = subtaskAlerts.overdue && !overdue;
    const points = String(item.points ?? "").trim();
    const hasPoints = points !== "" && Number.isFinite(Number(points));
    const person = personForItem(item);
    const assignee = person.displayName ? person : null;
    useLayoutEffect(() => {
        if (editingTouchPoints) pointsInput.current?.focus();
    }, [editingTouchPoints]);

    function openDueDate() {
        menu.current.hidePopover();
        editor.current.querySelector("form")?.reset();
        setError("");
        editor.current.showPopover({ source: menuButton.current });
        editor.current.querySelector("input")?.focus();
    }

    function endTitleEdit() {
        setEditingTitle(false);
        setError("");
        cardButton.current.focus();
    }

    function openOptions(id) {
        menu.current.hidePopover();
        setError("");
        document.getElementById(id)?.showPopover({ source: menuButton.current });
    }

    function updateField(name, value) {
        if (onUpdate(item, { [name]: value })) return true;
        setError("This change could not be saved.");
        return false;
    }

    async function updateAssignee(assigneeId) {
        setError("");
        if (await onUpdate(item, { assigneeId })) return true;
        setError("This change could not be saved.");
        return false;
    }

    function save(event, name) {
        event.preventDefault();
        const value = new FormData(event.currentTarget).get("value").trim();
        if (name === "title" && !value) {
            setError("Enter a title.");
            return;
        }
        if (!updateField(name, value)) return;
        if (name === "title") endTitleEdit();
        else editor.current.hidePopover();
    }

    return (
        <div className={styles.cardShell} data-editable={canEdit} data-editing-title={editingTitle}
            data-editing-points={editingTouchPoints}>
            <button ref={cardButton} type="button" className={styles.card} aria-haspopup="dialog" draggable={canDrag}
                data-dragging={isDragging} data-blocked={blocked}
                onClick={(event) => onOpen(event, item.id)} onDragStart={onDragStart} onDragEnd={onDragEnd}>
                <span className={styles.cardTitle}>{item.title}</span>
                {(hasDueDate || item.type === "Bug") && <span className={styles.dueDate}>
                    {hasDueDate && <time dateTime={item.dueDate}>{formatLocaleDate(locale, dueDate, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC", englishVariant: "US" }, "")}</time>}
                    {overdue && <span className={styles.overdueIcon} role="img" aria-label={t("Overdue")} title={t("Overdue")}>
                        <TriangleAlert size={13} aria-hidden="true" />
                    </span>}
                    {item.type === "Bug" && <span className={backlogStyles.bugBadge}>Bug</span>}
                </span>}
                {(blocked || showOverdueBadge) && <span className={styles.cardAlerts}>
                    {blocked && <span className={styles.alertBadge} title={blockedReason || undefined}>
                        <Flag size={13} aria-hidden="true" /> {t("Blocked")}
                    </span>}
                    {showOverdueBadge && <span className={styles.alertBadge}>
                        <TriangleAlert size={13} aria-hidden="true" /> {t("Overdue")}
                    </span>}
                </span>}
                <span className={styles.cardFooter}>
                    <span className={styles.identity}>
                        <Icon size={15} role={item.type === "Bug" ? undefined : "img"}
                            aria-label={item.type === "Bug" ? undefined : item.type} aria-hidden={item.type === "Bug" || undefined}
                            className={backlogStyles.workTypeIcon} data-type={item.type} /> {itemKey}
                    </span>
                    <span className={styles.cardMetrics}>
                        {hasPoints && <span className={styles.points} role="img"
                            aria-label={`Story points: ${points}`} title={`Story points: ${points}`}>{points}</span>}
                        {PriorityIcon && <span className={backlogStyles.priorityIcon} role="img"
                            aria-label={`Priority: ${item.priority}`} title={`Priority: ${item.priority}`}>
                            <PriorityIcon size={15} aria-hidden="true" />
                        </span>}
                        {assignee && <span className={styles.avatar} role="img" aria-label={`Assigned to ${assignee.displayName}`}
                            title={assignee.displayName} style={avatarStyle(assignee)}>{avatarInitials(assignee.displayName)}</span>}
                    </span>
                </span>
            </button>
            <div className={styles.cardActions}>
                {canEdit && <button type="button" className={styles.editTitleButton} aria-label="Edit title" title="Edit title"
                    onClick={() => { setError(""); setEditingTitle(true); }}><Pencil size={14} aria-hidden="true" /></button>}
                <button ref={menuButton} type="button" popoverTarget={menuId} aria-label="More card actions" title="More card actions">
                    <Ellipsis size={16} aria-hidden="true" />
                </button>
                <WorkItemActionMenu id={menuId} menuRef={menu} triggerRef={menuButton} className={styles.cardMenu}
                    item={item} inSprint sprintPeers={sprintPeers} sprintNames={sprintNames} orderLabel="column" boundsRef={boundsRef}
                    onMoveTo={canEdit ? (name) => onMoveTo(item.id, name) : undefined}
                    onReorder={canEdit ? (targetId) => onReorder(item.id, targetId) : undefined}
                    onOpen={(event) => onOpen(event, item.id, "details", cardButton.current)}
                    onDelete={canEdit ? (event) => onOpen(event, item.id, "deleteItem", cardButton.current) : undefined}>
                    {canEdit && <>
                        <button type="button" className={styles.touchAction} onClick={openDueDate}>
                            {hasDueDate ? "Change" : "Add"} due date
                        </button>
                        <button type="button" className={styles.touchAction} onClick={() => {
                            menu.current.hidePopover();
                            setError("");
                            setEditingTitle(true);
                        }}>Edit title</button>
                        <button type="button" className={styles.touchAction}
                            onClick={() => {
                                menu.current.hidePopover();
                                setEditingTouchPoints(true);
                            }}>Story points</button>
                        <button type="button" className={styles.touchAction} onClick={() => openOptions(priorityId)}>Priority</button>
                        <button type="button" className={styles.touchAction} onClick={() => openOptions(assigneeId)}>Assignee</button>
                    </>}
                </WorkItemActionMenu>
            </div>
            {canEdit && <>
                <div className={styles.cardShortcuts}>
                    <StoryPointsInput inputRef={pointsInput} points={hasPoints ? points : ""} itemKey={itemKey}
                        className={`${styles.points} ${styles.pointsInput} ${backlogStyles.storyPointsInput}`}
                        onChange={(value) => onUpdate(item, { points: value })} onBlur={() => setEditingTouchPoints(false)} />
                    <button type="button" aria-label={PriorityIcon ? `Priority: ${item.priority}` : "Set priority"}
                        title="Priority" className={PriorityIcon ? `${styles.priorityButton} ${backlogStyles.priorityIcon}` : styles.priorityButton}
                        popoverTarget={priorityId} onClick={() => setError("")}>
                        {PriorityIcon ? <PriorityIcon size={15} aria-hidden="true" /> : <Flag size={14} aria-hidden="true" />}
                    </button>
                    <button type="button" aria-label={assignee ? `Change assignee: ${assignee.displayName}` : "Assign work item"} title={assignee?.displayName || "Assign work item"}
                        className={assignee ? styles.avatar : undefined} style={assignee ? avatarStyle(assignee) : undefined}
                        popoverTarget={assigneeId} onClick={() => setError("")}>
                        {assignee ? avatarInitials(assignee.displayName) : <UserRound size={15} aria-hidden="true" />}
                    </button>
                </div>
                <WorkItemPriorityOptions id={priorityId} value={item.priority} error={error}
                    onChange={(value) => updateField("priority", value)} />
                <WorkItemAssigneeOptions id={assigneeId} assigneeId={assignee ? assignee.id : null} choices={assigneeChoices}
                    error={error} getForecast={getForecast} onChange={updateAssignee} />
                {editingTitle && <form className={styles.titleEditor} onSubmit={(event) => save(event, "title")} onKeyDown={(event) => {
                    if (event.key === "Escape") endTitleEdit();
                }}>
                    <input name="value" aria-label="Work item title" defaultValue={item.title} required autoFocus />
                    <button type="submit" aria-label="Save title"><Check size={14} aria-hidden="true" /></button>
                    <button type="button" aria-label="Cancel title edit" onClick={endTitleEdit}><X size={14} aria-hidden="true" /></button>
                    {error && <span role="alert">{error}</span>}
                </form>}
                <div ref={editor} popover="auto" className={`${backlogStyles.itemOptionSurface} ${styles.fieldEditor}`}
                    role="dialog" aria-label="Due date">
                    <form onSubmit={(event) => save(event, "dueDate")}>
                        <label>
                            Due date
                            <input name="value" type="date" defaultValue={item.dueDate ?? ""} />
                        </label>
                        {error && <span role="alert">{error}</span>}
                        <div className={styles.fieldEditorActions}>
                            <button type="button" className="devsphere-button" onClick={() => editor.current.hidePopover()}>Cancel</button>
                            <button type="submit" className="devsphere-button devsphere-button-primary">Save</button>
                        </div>
                    </form>
                </div>
            </>}
        </div>
    );
}
