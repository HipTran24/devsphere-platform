import { ChevronRight, Layers, ListFilter, Search, TriangleAlert, Users } from "lucide-react";
import { useId, useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import backlogStyles from "../backlog/ProjectBacklogTree.module.css";
import styles from "./ProjectGantt.module.css";

const fieldIcons = { sprint: Layers, assignee: Users, alert: TriangleAlert };

export default function GanttFilters({ sprint, assignee, alert, extraFields, menuLabel = "Gantt filters" }) {
    const menuId = useId();
    const [field, setField] = useState("sprint");
    const [query, setQuery] = useState("");
    const fields = { sprint, ...(assignee && { assignee }), ...(alert && { alert }), ...extraFields };
    const activeField = fields[field] ?? sprint;
    const total = Object.values(fields).filter(({ value }) => value).length;
    const search = query.trim().toLowerCase();
    const matches = activeField.options?.filter(({ label, person }) => (
        label.toLowerCase().includes(search) || person?.email?.toLowerCase().includes(search)
    ));

    return (
        <>
            <button type="button" className={`devsphere-button ${backlogStyles.filterTrigger}`} popoverTarget={menuId}>
                <ListFilter size={16} aria-hidden="true" /> Filters
                {total > 0 && <span className={backlogStyles.filterCount} aria-label={`${total} selected filters`}>{total}</span>}
            </button>
            <div id={menuId} popover="auto" className={`${backlogStyles.filterMenu} ${styles.filterMenu}`} role="group" aria-label={menuLabel}>
                <div className={`${backlogStyles.filterGroups} ${styles.filterFields}`}
                    style={{ "--filter-field-index": Math.max(0, Object.keys(fields).indexOf(field)) }}
                    role="group" aria-label="Filter fields">
                    {Object.entries(fields).map(([key, option]) => {
                        const Icon = fieldIcons[key] ?? option.icon;
                        const isActive = activeField === option;

                        return (
                            <button type="button" className={styles.filterField} key={key} aria-pressed={isActive}
                                onClick={() => {
                                    setField(key);
                                    setQuery("");
                                }}>
                                <Icon size={14} aria-hidden="true" />
                                <span>{option.label}</span>
                                {isActive && <ChevronRight className={styles.filterFieldArrow} size={12} aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
                <div className={backlogStyles.filterValues} role="group" aria-label={`${activeField.label} options`}>
                    {activeField.control ?? <>
                        <label className={backlogStyles.filterSearch}>
                            <Search size={15} aria-hidden="true" />
                            <input type="search" aria-label={`Search ${activeField.label.toLowerCase()}`}
                                placeholder={`Search ${activeField.label.toLowerCase()}…`} value={query}
                                onChange={(event) => setQuery(event.target.value)} />
                        </label>
                        <div className={backlogStyles.filterOptions}>
                            {matches.map(({ value, label, person }) => (
                                <label key={value} className={backlogStyles.filterOption}>
                                    <input type="radio" name={`${menuId}-${activeField.label}`} checked={activeField.value === value}
                                        onChange={() => activeField.onChange(value)} />
                                    {person && <span className={backlogStyles.assignee} style={avatarStyle(person)}
                                        aria-hidden="true">{avatarInitials(label)}</span>}
                                    {person?.showEmail ? (
                                        <span className={backlogStyles.assigneeIdentity}>
                                            <span>{label}</span>
                                            <small className={backlogStyles.assigneeEmail} title={person.email}>{person.email}</small>
                                        </span>
                                    ) : <span>{label}</span>}
                                </label>
                            ))}
                            {!matches.length && <p role="status">No matching options.</p>}
                        </div>
                        <div className={backlogStyles.filterSelection}>
                            <button type="button" className={backlogStyles.clearField} disabled={!activeField.value}
                                aria-label={`Clear ${activeField.label.toLowerCase()} filters`}
                                onClick={() => activeField.onChange("")}>Clear</button>
                            <span aria-live="polite">{Number(Boolean(activeField.value))} of {activeField.options.length}</span>
                        </div>
                    </>}
                </div>
                <div className={backlogStyles.filterFooter}>
                    <button type="button" className="devsphere-button" disabled={!total}
                        onClick={() => Object.values(fields).forEach(({ onChange }) => onChange(""))}>Clear all</button>
                </div>
            </div>
        </>
    );
}
