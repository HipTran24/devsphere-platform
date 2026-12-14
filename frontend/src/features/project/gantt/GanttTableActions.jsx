import { createLucideIcon, Ellipsis, Lock, LockOpen } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { workItemIcons } from "../backlog/work-item-types";
import backlogStyles from "../backlog/ProjectBacklogTree.module.css";
import styles from "./ProjectGantt.module.css";

const easeOut = "cubic-bezier(.22, 1, .36, 1)";
const issueMotionId = "gantt-issue-icon";

export function animateGanttPress(button) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = "gantt-button-press";
    button.getAnimations().filter((animation) => animation.id === id).forEach((animation) => animation.cancel());
    return button.animate([
        { scale: .94 },
        { scale: 1.05, boxShadow: "0 0 0 3px color-mix(in srgb, var(--color-white) 18%, transparent)", offset: .45 },
        { scale: 1 },
    ], { id, duration: 280, easing: "ease-out" });
}

const Clock = createLucideIcon("GanttClock", [
    ["circle", { key: "face", cx: 12, cy: 12, r: 10 }],
    ["polyline", { key: "hands", points: "12 6 12 12 16 14" }],
]);

function animateTracks(element, tracks, duration, id) {
    return Object.entries(tracks).map(([property, values]) => {
        const keyframes = values.map((value) => ({ [property]: value, easing: easeOut }));
        return element.animate(keyframes, { id, duration });
    });
}

export function GanttIssueIcon({ type, label, isRowHovered }) {
    const bug = type === "Bug";
    const Icon = workItemIcons[type];
    const button = useRef(null);
    const [clickTick, setClickTick] = useState(0);
    const clicked = clickTick > 0;
    const hoverBug = bug && isRowHovered;
    const lastAnimatedClick = useRef(0);

    useLayoutEffect(() => {
        const element = button.current;
        const newClick = clickTick !== lastAnimatedClick.current;
        lastAnimatedClick.current = clickTick;
        if (bug && clicked && !newClick && !hoverBug) return;

        const animations = element.getAnimations().filter(({ id }) => id === issueMotionId);
        const returning = bug && !hoverBug && !clicked && animations.length > 0;
        let restingTracks;
        if (returning) {
            const { rotate, scale } = getComputedStyle(element);
            restingTracks = { rotate: [rotate, "0deg"], scale: [scale, 1] };
        }

        animations.forEach((animation) => animation.cancel());
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

        if (bug && (hoverBug || newClick)) {
            animateTracks(element, {
                rotate: ["0deg", "-18deg", "18deg", "-12deg", "12deg", "0deg"],
                scale: [1, 1.22, 1],
            }, 450, issueMotionId);
        } else if (clicked) {
            animateTracks(element, { scale: [.75, 1.25, 1], rotate: ["0deg", "-10deg", "0deg"] }, 380, issueMotionId);
        } else if (returning) {
            animateTracks(element, restingTracks, 450, issueMotionId);
        }
    }, [bug, clicked, clickTick, hoverBug]);

    return (
        <button ref={button} type="button" className={styles.workIcon} data-type={type} data-clicked={clicked}
            aria-label={`Highlight ${label}`} title={type} onClick={() => setClickTick((tick) => tick + 1)}>
            <Icon size={15} className={backlogStyles.workTypeIcon} data-type={type} aria-hidden="true" />
        </button>
    );
}

export function GanttScheduleButton({ label, scheduled, frozen, onClick }) {
    const action = scheduled ? "Edit schedule" : "Schedule";

    function flipOnHover(event) {
        if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        animateScheduleFlip(event.currentTarget);
    }

    return (
        <button type="button" className={`devsphere-button ${styles.scheduleButton}`} aria-label={`${action} ${label}`}
            disabled={frozen} title={frozen ? "Schedule frozen" : undefined}
            onPointerEnter={frozen ? undefined : flipOnHover} onPointerLeave={frozen ? undefined : flipOnHover} onClick={onClick}>
            <span className={styles.scheduleSweep} data-schedule-motion="sweep" aria-hidden="true" />
            <span className={styles.scheduleStage} aria-hidden="true">
                <span className={styles.scheduleFace} data-schedule-motion="outgoing">
                    <Clock size={13} strokeWidth={2.1} />
                    <span>{action}</span>
                </span>
                <span className={styles.scheduleFace} data-schedule-motion="incoming">
                    <Clock size={13} strokeWidth={2.1} />
                    <span>{action}</span>
                </span>
            </span>
        </button>
    );
}

export function GanttTaskMenu({ label, frozen, onToggleFreeze }) {
    const menuId = useId();
    const trigger = useRef(null);
    const menu = useRef(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const Icon = frozen ? LockOpen : Lock;

    async function toggleFreeze() {
        setPending(true);
        setError("");
        try {
            const problem = await onToggleFreeze(!frozen);
            if (problem) {
                setError(problem);
            } else {
                if (menu.current?.matches(":popover-open")) menu.current.hidePopover();
                trigger.current?.focus();
            }
        } finally {
            setPending(false);
        }
    }

    return (
        <>
            <button ref={trigger} type="button" className={styles.taskMenuTrigger}
                aria-label={`Actions for ${label}`} popoverTarget={menuId}>
                <Ellipsis size={16} aria-hidden="true" />
            </button>
            <div ref={menu} id={menuId} popover="auto" role="group" aria-label={`Actions for ${label}`}
                className={`${backlogStyles.itemOptionMenu} ${backlogStyles.workItemActionMenu} ${styles.taskMenu}`}
                onToggle={(event) => { if (event.newState === "closed") setError(""); }}>
                <button type="button" disabled={pending} onClick={toggleFreeze}>
                    {frozen ? "Unfreeze schedule" : "Freeze schedule"}
                    <Icon size={14} aria-hidden="true" />
                </button>
                {error && <p role="alert">{error}</p>}
            </div>
        </>
    );
}

function animateScheduleFlip(button) {
    const outgoing = button.querySelector('[data-schedule-motion="outgoing"]');
    const incoming = button.querySelector('[data-schedule-motion="incoming"]');
    const timing = { id: "gantt-schedule-flip", duration: 320, easing: easeOut };
    const straight = { transform: "translateY(0) rotateX(0) scale(1)", opacity: 1 };

    for (const face of [outgoing, incoming]) {
        face.getAnimations().filter(({ id }) => id === timing.id).forEach((animation) => animation.cancel());
    }
    outgoing.animate([straight, { transform: "translateY(-16px) rotateX(85deg) scale(.9)", opacity: 0 }], timing);
    incoming.animate([{ transform: "translateY(16px) rotateX(-85deg) scale(.9)", opacity: 0 }, straight], timing);
}

export function animateGanttSchedule(button) {
    animateScheduleFlip(button);
    const sweep = button.querySelector('[data-schedule-motion="sweep"]');
    return [
        sweep.animate([{ translate: "-130%", opacity: .85 }, { translate: "140%", opacity: 0 }], { duration: 550, easing: "ease-out" }),
    ];
}
