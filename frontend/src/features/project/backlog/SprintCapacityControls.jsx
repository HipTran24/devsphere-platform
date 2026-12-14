import { useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { capacityDeveloperName, capacityHours } from "./sprint-capacity";
import shared from "../requirements/ProjectRequirements.module.css";
import styles from "./ProjectBacklogTree.module.css";

export function AvailableHoursForm({ developers, hours, pending, error, onSave, onClose }) {
    const [draft, setDraft] = useState({});
    const changes = developers.flatMap(({ id }) => {
        if (!Object.hasOwn(draft, id)) return [];
        const value = capacityHours(draft[id]);
        if (draft[id] !== "" && value === null) return [];
        return value === capacityHours(hours?.[id]) ? [] : [[id, value]];
    });

    return (
        <form className={shared.form} onSubmit={(event) => {
            event.preventDefault();
            if (changes.length && !pending) onSave(changes);
        }}>
            <div className={`${shared.formFields} ${styles.availableHoursBody}`}>
                {developers.length ? <div className={styles.sprintCapacityFields}>
                    <div className={styles.availableHoursColumns} aria-hidden="true"><span>Developer</span><span>Hours</span></div>
                    <div className={styles.availableHoursRows}>
                        {developers.map((person) => <label key={person.id} className={styles.availableHoursRow}>
                            <span className={styles.availableHoursPerson}>
                                <span className={styles.assignee} style={avatarStyle(person)} aria-hidden="true">{avatarInitials(person.displayName)}</span>
                                <span className={styles.assigneeIdentity}>
                                    <span>{person.displayName}</span>
                                    {person.email && <small className={styles.availableHoursEmail}>{person.email}</small>}
                                </span>
                            </span>
                            <span className={styles.availableHoursInput}>
                                <input type="number" min="0" step="0.01" inputMode="decimal"
                                    aria-label={`Available hours for ${capacityDeveloperName(person)}`} placeholder="—" disabled={pending}
                                    value={draft[person.id] ?? capacityHours(hours?.[person.id]) ?? ""}
                                    onChange={(event) => {
                                        const value = event.target.value;
                                        setDraft((previous) => ({ ...previous, [person.id]: value }));
                                    }} />
                                <span aria-hidden="true">h</span>
                            </span>
                        </label>)}
                    </div>
                </div> : <p>No Developers assigned to the project.</p>}
                {error && <p className={styles.sprintLifecycleError} role="alert">{error}</p>}
            </div>
            <div className={`${shared.actions} ${styles.availableHoursFooter}`}>
                <div className={styles.backlogModalButtons} data-equal="true">
                    <button type="button" className="devsphere-button" disabled={pending} onClick={onClose}>Cancel</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending || !changes.length}>Save hours</button>
                </div>
            </div>
        </form>
    );
}

export function CapacityEstimateChoices({ overlaps, keyFor, onChange, onPendingChange }) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    if (!overlaps.length) return null;

    return (
        <details className={styles.sprintEstimateChoices}>
            <summary>Review overlapping estimates</summary>
            {overlaps.map(({ item, hours, children, mode }) => (
                <label key={item.id}>
                    <span>{keyFor(item)} · {item.title} · {hours} h</span>
                    <small>{children.map(({ item: child, hours: estimate }) => `${keyFor(child)} ${estimate === null ? "missing estimate" : `${estimate} h`}`).join(" · ")}</small>
                    <select value={mode ?? ""} aria-label={`Count estimates for ${keyFor(item)}`} disabled={pending}
                        onChange={async (event) => {
                            setPending(true);
                            onPendingChange(true);
                            try {
                                const message = await onChange(item.id, event.target.value);
                                setError(message || "");
                            } finally {
                                setPending(false);
                                onPendingChange(false);
                            }
                        }}>
                        <option value="">Choose which estimate to count</option>
                        <option value="task">Task only</option>
                        <option value="subtasks">Subtasks only</option>
                    </select>
                </label>
            ))}
            {error && <p className={styles.sprintLifecycleError} role="alert">{error}</p>}
        </details>
    );
}
