import { Calendar, Check, Diamond, Search, X } from "lucide-react";
import { dateDay, dayLabel } from "./gantt-schedule";
import styles from "./GanttMilestoneForm.module.css";

export default function GanttMilestoneForm({ titleId, milestoneId, values, onChange, matching, taskIds, keyFor, names,
    onTaskChange, onClearTasks, transferNotice, needsApproval, error, pending, saved, closing, onClose, onSubmit }) {
    const { name, dueDate, description, query } = values;
    const date = dateDay(dueDate);
    const blocked = pending || saved || closing;
    const editing = Boolean(milestoneId);

    return <form onSubmit={onSubmit} className={styles.form}>
        <header className={styles.header}>
            <div className={styles.heading}>
                <span className={styles.diamond} data-ready={Boolean(name.trim())}>
                    <Diamond size={12} fill="currentColor" aria-hidden="true" />
                </span>
                <h2 id={titleId}>{editing ? "Edit milestone" : "New milestone"}</h2>
            </div>
            <button type="button" className={styles.close} aria-label="Close milestone form" disabled={blocked} onClick={onClose}>
                <X size={18} aria-hidden="true" />
            </button>
        </header>
        <fieldset className={styles.columns} disabled={blocked}>
            <div className={styles.details}>
                <div className={styles.dates}>
                    <label className={styles.fieldLabel}>
                        Name
                        <span className={styles.field}>
                            <input autoFocus required maxLength={160} value={name} placeholder="e.g. Sprint 3 · Beta Release"
                                onChange={(event) => onChange.name(event.target.value)} />
                        </span>
                    </label>
                    <label className={styles.fieldLabel}>
                        Due date
                        <span className={`${styles.field} ${styles.dateField}`}>
                            <input type="date" required value={dueDate} onChange={(event) => onChange.dueDate(event.target.value)} />
                            <Calendar size={15} aria-hidden="true" />
                        </span>
                    </label>
                </div>
                <label className={styles.fieldLabel}>
                    <span>Description <span className={styles.muted}>Optional</span></span>
                    <span className={styles.field}>
                        <textarea rows={3} value={description} placeholder="Add milestone scope or notes…"
                            onChange={(event) => onChange.description(event.target.value)} />
                    </span>
                </label>
            </div>
            <div className={styles.picker}>
                <div className={styles.pickerHeading}>
                    <span>Linked tasks <span className={styles.muted} aria-live="polite">· {taskIds.length} selected</span></span>
                    {taskIds.length > 0 && <button type="button" className={styles.clear}
                        aria-label="Clear linked tasks" onClick={onClearTasks}>Clear</button>}
                </div>
                <label className={`${styles.field} ${styles.searchField}`}>
                    <Search size={14} aria-hidden="true" />
                    <input type="search" aria-label="Search linked tasks" value={query} placeholder="Search by task key or name"
                        onChange={(event) => onChange.query(event.target.value)} />
                </label>
                <ul className={styles.taskList}>
                    {matching.map((item) => {
                        const checked = taskIds.includes(item.id);
                        return <li key={item.id}>
                            <label className={styles.taskRow} data-selected={checked}>
                                <input type="checkbox" checked={checked} onChange={(event) => onTaskChange(item.id, event.target.checked)} />
                                <span className={styles.checkbox} aria-hidden="true">
                                    {checked && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                                        strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M20 6 9 17l-5-5" pathLength="1" />
                                    </svg>}
                                </span>
                                <span className={styles.taskKey}>{keyFor(item)}</span>
                                <span className={styles.taskText}>
                                    <span className={styles.taskTitle} title={item.title}>{item.title}</span>
                                    {item.milestoneId && item.milestoneId !== milestoneId
                                        && <small className={styles.muted}>{names.get(item.milestoneId) ?? "Another milestone"}</small>}
                                </span>
                            </label>
                        </li>;
                    })}
                    {matching.length === 0 && <li className={styles.empty}>No matching tasks.</li>}
                </ul>
            </div>
            {transferNotice}
        </fieldset>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <footer className={styles.footer}>
            <span className={styles.summary}>
                {taskIds.length} linked · {Number.isFinite(date) ? dayLabel(date, true) : "No due date"}
            </span>
            <div className={styles.actions}>
                <button type="button" className={styles.cancel} disabled={blocked} onClick={onClose}>Cancel</button>
                <button type="submit" className={styles.submit} data-saved={saved}
                    disabled={blocked || needsApproval || !name.trim() || !dueDate}
                    aria-live="polite">
                    {saved ? <>{editing ? "Milestone saved" : "Milestone created"} <Check size={13} aria-hidden="true" /></>
                        : pending ? (editing ? "Saving…" : "Creating…") : (editing ? "Save" : "Create")}
                </button>
            </div>
        </footer>
    </form>;
}
