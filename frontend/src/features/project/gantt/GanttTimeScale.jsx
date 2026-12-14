import { CalendarRange, Sun } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import styles from "./ProjectGantt.module.css";

const options = [
    { id: "day", label: "Days", Icon: Sun, rotation: "-360deg" },
    { id: "week", label: "Weeks", Icon: CalendarRange, rotation: "-15deg" },
];
const pillInset = 2;

export default function GanttTimeScale({ value, onChange }) {
    const control = useRef(null);
    const indicator = useRef(null);

    useLayoutEffect(() => {
        const group = control.current;
        const pill = indicator.current;
        const selected = group.querySelector('button[aria-pressed="true"]');

        function positionPill() {
            if (!selected.offsetWidth) return;
            pill.style.transform = `translate(${selected.offsetLeft + pillInset}px, ${selected.offsetTop + pillInset}px)`;
            pill.style.width = `${selected.offsetWidth - pillInset * 2}px`;
            pill.style.height = `${selected.offsetHeight - pillInset * 2}px`;
            pill.dataset.positioned = "true";
        }

        positionPill();
        const observer = new ResizeObserver(positionPill);
        observer.observe(group);
        observer.observe(selected);
        return () => observer.disconnect();
    }, [value]);

    return (
        <div ref={control} className={styles.scale} role="group" aria-label="Time scale">
            <span ref={indicator} className={styles.scalePill} aria-hidden="true" />
            {options.map(({ id, label, Icon, rotation }) => (
                <button key={id} type="button" className="devsphere-button" data-unit={id} aria-pressed={value === id}
                    onClick={() => onChange(id)}>
                    <span className={styles.scaleIcon} style={{ "--scale-icon-rotation": rotation }} aria-hidden="true">
                        <Icon size={14} strokeWidth={value === id ? 2.25 : 1.75} />
                    </span>
                    <span>{label}</span>
                </button>
            ))}
        </div>
    );
}
