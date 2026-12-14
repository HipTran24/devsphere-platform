import { ChevronRight, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { usesTaskReview } from "./task-review";
import { workItemIcons } from "./work-item-types";
import WorkDetailPicker from "./WorkDetailPicker";
import reviewStyles from "./TaskReviewControls.module.css";
import styles from "./ProjectBacklogTree.module.css";

const addDependencyOption = { value: "", label: "Add dependency", icon: <Plus size={14} aria-hidden="true" /> };

function WorkTypeIcon({ type }) {
    const Icon = workItemIcons[type];
    return Icon && <Icon size={14} className={styles.workTypeIcon} data-type={type} aria-hidden="true" />;
}

function DependencyLink({ item, itemKey, onOpen }) {
    return (
        <button type="button" className={`devsphere-button ${styles.linkedWorkItem} ${styles.dependencyLink}`}
            title={item.title} onClick={() => onOpen(item.id)}>
            <WorkTypeIcon type={item.type} />
            <span className={styles.itemKey}>{itemKey}</span>
            <span className={styles.workDetailPickerLabel}>{item.title}</span>
            <span className={styles.status} data-status={item.status}>{item.status}</span>
            <ChevronRight size={14} aria-hidden="true" />
        </button>
    );
}

export default function WorkItemDependencies({ item, items, dependencies, dependents, keyFor, canManage, onOpen, onChange }) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [removingId, setRemovingId] = useState(null);
    const removalTrigger = useRef(null);
    const addPicker = useRef(null);
    const removing = dependencies.find(({ id }) => id === removingId);
    const linkedIds = new Set(dependencies.map(({ id }) => id));
    const options = canManage ? items.filter((entry) => entry.id !== item.id && usesTaskReview(entry) && !linkedIds.has(entry.id))
        .map((entry) => ({ value: entry.id, label: `${keyFor(entry)} · ${entry.title}`, icon: <WorkTypeIcon type={entry.type} /> })) : [];

    async function changeDependency(action, id) {
        if (pending) return;
        setPending(true);
        setError("");
        try {
            const message = await onChange(action, id);
            if (message) setError(message);
            else {
                setRemovingId(null);
                if (action === "remove") addPicker.current?.querySelector("button")?.focus();
            }
        } catch {
            setError("Dependencies could not be saved. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <div className={styles.dependencies} aria-busy={pending}>
            {dependencies.length > 0 && <ul className={styles.linkedWorkItems}>
                {dependencies.map(({ id, item: dependency }) => (
                    <li key={id} className={styles.dependencyRow}>
                        {dependency?.deletedAt ? (
                            <span className={`${styles.linkedWorkItem} ${styles.dependencyLink}`} title={dependency.title}>
                                <WorkTypeIcon type={dependency.type} />
                                <span className={styles.itemKey}>{keyFor(dependency)}</span>
                                <span className={styles.workDetailPickerLabel}>{dependency.title}</span>
                                <span className={styles.status}>Deleted · {dependency.status}</span>
                            </span>
                        ) : dependency ? (
                            <DependencyLink item={dependency} itemKey={keyFor(dependency)} onOpen={onOpen} />
                        ) : <span>Work item unavailable</span>}
                        {canManage && <button type="button" className={`devsphere-button ${styles.removeDependency}`}
                            aria-label={`Remove dependency${dependency ? ` ${keyFor(dependency)}` : ""}`}
                            title="Remove dependency" disabled={pending} onClick={(event) => {
                                removalTrigger.current = event.currentTarget;
                                setError("");
                                setRemovingId(id);
                            }}>
                            <X size={14} aria-hidden="true" />
                        </button>}
                    </li>
                ))}
            </ul>}
            {canManage && removing && <section className={styles.dependencyConfirmation} aria-label="Confirm dependency removal">
                <p>{keyFor(item)} · {item.title} will no longer depend on {removing.item ? `${keyFor(removing.item)} · ${removing.item.title}` : "the unavailable work item"}.</p>
                <div className={reviewStyles.actions}>
                    <button type="button" className={`devsphere-button ${reviewStyles.ghostAction}`} autoFocus
                        disabled={pending} onClick={() => {
                            setRemovingId(null);
                            removalTrigger.current?.focus();
                        }}>Cancel</button>
                    <button type="button" className={`devsphere-button ${reviewStyles.whiteAction}`}
                        disabled={pending} onClick={() => changeDependency("remove", removing.id)}>Confirm removal</button>
                </div>
            </section>}
            {canManage && <div className={styles.addDependency} ref={addPicker}>
                <WorkDetailPicker label="Dependency" value="" emptyOption={addDependencyOption} options={options}
                    variant="related-work" searchLabel="Search work items" showEmptyOption={false}
                    onChange={(id) => changeDependency("add", id)} />
            </div>}
            {dependents.length > 0 && <section className={styles.dependentItems} aria-label="Work items depending on this">
                <strong>Work items depending on this</strong>
                <ul className={styles.linkedWorkItems}>
                    {dependents.map((entry) => <li key={entry.id} className={styles.dependencyRow}>
                        <DependencyLink item={entry} itemKey={keyFor(entry)} onOpen={onOpen} />
                    </li>)}
                </ul>
            </section>}
            {error && <span className={reviewStyles.error} role="alert">{error}</span>}
        </div>
    );
}
