import { CheckCircle2, ChevronRight, Search, User } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { priorityIcons } from "./work-item-priority";
import styles from "./ProjectBacklogTree.module.css";

const priorities = Object.keys(priorityIcons);

function getMoveMenuSide(menu, bounds, branch) {
    const board = bounds.getBoundingClientRect();
    const popup = menu.getBoundingClientRect();
    const sizing = getComputedStyle(branch);
    const spaceNeeded = parseFloat(sizing.getPropertyValue("--move-submenu-width"))
        + parseFloat(sizing.getPropertyValue("--move-submenu-offset"));

    if (board.width <= 520) return "inline";
    if (Math.min(board.right, document.documentElement.clientWidth) - popup.right >= spaceNeeded) return "right";
    if (popup.left - Math.max(0, board.left) >= spaceNeeded) return "left";
    return "inline";
}

export function WorkItemActionMenu({
    id, menuRef, triggerRef, item, inSprint, sprintPeers, sprintNames, onMoveTo, onReorder,
    onOpen, onDelete, orderLabel = "sprint", orderDisabled = false, boundsRef, className, children,
}) {
    const moveMenuId = useId();
    const moveBranch = useRef(null);
    const [moveMenuOpen, setMoveMenuOpen] = useState(false);
    const [moveMenuSide, setMoveMenuSide] = useState("inline");
    const itemIndex = sprintPeers?.findIndex(({ id }) => id === item.id);

    useEffect(() => {
        const bounds = boundsRef?.current;
        if (!bounds || !moveMenuOpen) return;
        const update = () => {
            if (menuRef.current?.matches(":popover-open") && moveBranch.current) {
                setMoveMenuSide(getMoveMenuSide(menuRef.current, bounds, moveBranch.current));
            }
        };
        const observer = new ResizeObserver(update);
        observer.observe(bounds);
        bounds.addEventListener("scroll", update, { passive: true });
        return () => {
            observer.disconnect();
            bounds.removeEventListener("scroll", update);
        };
    }, [boundsRef, menuRef, moveMenuOpen]);

    function openMoveMenu(fromHover = false) {
        if (boundsRef?.current) {
            const side = getMoveMenuSide(menuRef.current, boundsRef.current, moveBranch.current);
            if (fromHover && side === "inline") return;
            setMoveMenuSide(side);
        }
        setMoveMenuOpen(true);
    }

    function closeMenu(event) {
        event.currentTarget.closest("[popover]").hidePopover();
    }

    function move(event, action, destination) {
        closeMenu(event);
        action(destination);
        triggerRef.current?.focus();
    }

    return (
        <div ref={menuRef} id={id} popover="auto"
            className={`${styles.itemOptionMenu} ${styles.workItemActionMenu}${className ? ` ${className}` : ""}`}
            role="group" aria-label="Work item actions"
            data-move-side={boundsRef && moveMenuOpen ? moveMenuSide : undefined} onToggle={(event) => {
                if (event.newState === "closed") setMoveMenuOpen(false);
            }}>
            {onReorder || (inSprint && onMoveTo) ? (
                <>
                    <div ref={moveBranch} className={styles.moveMenuBranch}
                        onPointerEnter={inSprint ? (event) => { if (event.pointerType === "mouse") openMoveMenu(true); } : undefined}
                        onPointerLeave={(event) => {
                            if (inSprint && event.pointerType === "mouse" && (!boundsRef || moveMenuSide !== "inline")) setMoveMenuOpen(false);
                        }}
                        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setMoveMenuOpen(false); }}>
                        <button type="button" aria-expanded={moveMenuOpen} aria-controls={moveMenuId}
                            onClick={() => {
                                if (!inSprint && moveMenuOpen) setMoveMenuOpen(false);
                                else openMoveMenu();
                            }}>
                            Move work item <ChevronRight size={14} aria-hidden="true" />
                        </button>
                        <div id={moveMenuId} className={`${styles.itemOptionMenu} ${styles.moveSubmenu}`} hidden={!moveMenuOpen}
                            role="group" aria-label="Move work item">
                            {[
                                [`To top of ${orderLabel}`, sprintPeers[0]],
                                ["Up", sprintPeers[itemIndex - 1]],
                                ["Down", sprintPeers[itemIndex + 1]],
                                [`To bottom of ${orderLabel}`, sprintPeers.at(-1)],
                            ].map(([label, target]) => (
                                <button key={label} type="button" disabled={orderDisabled || !onReorder || !target || target.id === item.id}
                                    onClick={(event) => move(event, onReorder, target.id)}>{label}</button>
                            ))}
                            {orderDisabled && <p className={styles.moveHint}>Clear filters to reorder</p>}
                            {onMoveTo && sprintNames.length > 0 && <div className={styles.moveDestinations}>
                                {sprintNames.map((name) => (
                                    <button key={name} type="button" disabled={name === item.sprint}
                                        onClick={(event) => move(event, onMoveTo, name)}>
                                        {name}
                                        {name === item.sprint && <small>Current</small>}
                                    </button>
                                ))}
                            </div>}
                        </div>
                    </div>
                    {inSprint && onMoveTo && <button type="button" onClick={(event) => move(event, onMoveTo, "")}>Move to backlog</button>}
                </>
            ) : onMoveTo && sprintNames.map((name) => (
                <button key={name} type="button" onClick={(event) => move(event, onMoveTo, name)}>Move to {name}</button>
            ))}
            <button type="button" aria-haspopup="dialog" onClick={(event) => {
                closeMenu(event);
                onOpen(event);
            }}>View details</button>
            {onDelete && <>
                <hr />
                <button type="button" className={styles.deleteSprint} aria-haspopup="dialog" onClick={(event) => {
                    closeMenu(event);
                    onDelete(event);
                }}>Delete</button>
            </>}
            {children}
        </div>
    );
}

export function WorkItemPriorityOptions({ id, value, onChange, error }) {
    const priority = value || "";
    const options = ["", ...priorities];
    if (priority && !priorities.includes(priority)) options.push(priority);

    return (
        <div id={id} popover="auto" className={`${styles.itemOptionMenu} ${styles.workItemSelectionMenu}`}
            role="group" aria-label="Change priority">
            {options.map((option) => {
                const OptionIcon = priorityIcons[option];
                const selected = option === priority;
                return (
                    <button key={option} type="button" aria-pressed={selected} onClick={(event) => {
                        if (!selected && onChange(option) === false) return;
                        event.currentTarget.parentElement.hidePopover();
                    }}>
                        <span className={styles.priorityOption}>
                            <span className={styles.priority} data-priority={option} aria-hidden="true">
                                {OptionIcon ? <OptionIcon size={16} /> : "—"}
                            </span>
                            {option || "No priority"}
                        </span>
                        {selected && <CheckCircle2 size={13} aria-hidden="true" />}
                    </button>
                );
            })}
            {error && <p role="alert">{error}</p>}
        </div>
    );
}

export function WorkItemAssigneeOptions({ id, assigneeId, choices, onChange, error, getForecast }) {
    const popover = useRef(null);
    const searchInput = useRef(null);
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const forecast = open ? getForecast?.() : null;
    const search = query.trim().toLowerCase();
    const options = [{ id: null, displayName: "" }, ...choices].filter((person) =>
        (person.displayName || "Unassigned").toLowerCase().includes(search)
        || person.email?.toLowerCase().includes(search),
    );

    return (
        <div ref={popover} id={id} popover="auto" className={styles.assigneePicker} data-capacity-picker={forecast?.byId ? "true" : undefined} role="group" aria-label="Choose assignee"
            onToggle={(event) => {
                if (getForecast) setOpen(event.newState === "open");
                if (event.newState === "open") {
                    setQuery("");
                    searchInput.current?.focus();
                }
            }}>
            <label className={styles.assigneeSearch}>
                <Search size={15} aria-hidden="true" />
                <input ref={searchInput} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search people" aria-label="Search people" />
            </label>
            {forecast?.message && <p className={styles.assigneeCapacityHint}>{forecast.message}</p>}
            <div className={styles.assigneeOptions}>
                {options.map((person) => {
                    const projection = forecast?.byId?.get(person.id);
                    const descriptionId = projection ? `${id}-forecast-${person.id}` : undefined;
                    return <button key={person.id ?? "unassigned"} type="button" aria-pressed={person.id === assigneeId} aria-describedby={descriptionId}
                        onClick={async () => {
                            const result = onChange(person.id);
                            if ((result instanceof Promise ? await result : result) !== false
                                && popover.current?.matches(":popover-open")) popover.current.hidePopover();
                        }}>
                        <span className={styles.assignee} style={person.displayName ? avatarStyle(person) : undefined} aria-hidden="true">
                            {person.displayName ? avatarInitials(person.displayName) : <User size={15} />}
                        </span>
                        <span className={styles.assigneeIdentity}>
                            <span className={styles.assigneeNameLine}>
                                <span className={styles.assigneeName} title={person.displayName}>{person.displayName || "Unassigned"}</span>
                            </span>
                            {person.showEmail && person.email && person.email !== person.displayName && (
                                <small className={styles.assigneeEmail} title={person.email}>{person.email}</small>
                            )}
                            {projection && <small id={descriptionId} className={styles.assigneeCapacity} data-warning={projection.warning} aria-hidden="true">{projection.text}</small>}
                        </span>
                    </button>;
                })}
                {!options.length && <p role="status">No people found.</p>}
            </div>
            {error && <p role="alert">{error}</p>}
        </div>
    );
}
