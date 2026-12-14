import { Plus, X } from "lucide-react";
import styles from "./ProjectGantt.module.css";

export default function GanttScheduleHeader({ titleId, taskKey, title, caption, closeLabel, disabled, onClose }) {
    return (
        <>
            <span className={styles.scheduleCorners} aria-hidden="true">
                <Plus size={9} /><Plus size={9} /><Plus size={9} /><Plus size={9} />
            </span>
            <header className={styles.dialogHeader}>
                <div>
                    <p className={styles.scheduleKey}>{taskKey} <span>· {caption}</span></p>
                    <h2 id={titleId}>{title}</h2>
                </div>
                <button type="button" className={`devsphere-button ${styles.closeSchedule}`} aria-label={closeLabel}
                    disabled={disabled} onClick={onClose}>
                    <X size={18} aria-hidden="true" />
                </button>
            </header>
        </>
    );
}
