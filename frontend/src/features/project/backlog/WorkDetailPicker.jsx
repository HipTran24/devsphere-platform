import { CheckCircle2, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import styles from "./ProjectBacklogTree.module.css";

export default function WorkDetailPicker({ label, value, emptyOption, currentOption, options, onChange, onSelectCurrent, variant, searchLabel, showEmptyOption = true, getForecast, disabled }) {
    const menuId = useId();
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const forecast = open ? getForecast?.() : null;
    const current = options.find((option) => option.value === value) ?? currentOption ?? emptyOption;
    const queryText = query.trim().toLowerCase();
    const visibleOptions = queryText ? options.filter((option) => option.label.toLowerCase().includes(queryText)
        || option.email?.toLowerCase().includes(queryText)) : options;
    const usesPlaceholder = variant === "related-work";
    const showsPlaceholder = usesPlaceholder && current === emptyOption;

    function renderOption(option) {
        const selected = current.value === option.value;
        const isPlaceholder = usesPlaceholder && option === emptyOption;
        const projection = forecast?.byId?.get(option.value);
        const detail = option.description ?? (option.showEmail ? option.email : null);
        const descriptionId = projection ? `${menuId}-forecast-${option.value}` : undefined;
        return (
            <button key={option.value} type="button" disabled={option.disabled} aria-pressed={selected} aria-describedby={descriptionId}
                data-capacity-option={projection ? "true" : undefined} onClick={async (event) => {
                const popover = event.currentTarget.closest("[popover]");
                if (variant !== "assignee") popover.hidePopover();
                const result = selected ? onSelectCurrent?.(option.value) : onChange(option.value);
                if (variant === "assignee" && (result instanceof Promise ? await result : result) !== false
                    && popover.matches(":popover-open")) popover.hidePopover();
            }}>
                {option.icon}
                {detail || projection ? (
                    <span className={styles.assigneeIdentity}>
                        <span className={styles.assigneeName} title={option.label}>{option.label}</span>
                        {detail && <small className={styles.assigneeEmail} title={detail}>{detail}</small>}
                        {projection && <small id={descriptionId} className={styles.assigneeCapacity} data-warning={projection.warning} aria-hidden="true">{projection.text}</small>}
                    </span>
                ) : (
                    <span className={styles.workDetailPickerLabel} title={option.label}
                        data-placeholder={isPlaceholder || undefined}>{option.label}</span>
                )}
                {selected && !isPlaceholder && <CheckCircle2 size={13} aria-hidden="true" />}
            </button>
        );
    }

    return onChange ? (
        <>
            <button type="button" disabled={disabled} className={styles.workDetailPickerTrigger} popoverTarget={menuId}
                aria-label={`${label}: ${current.label}`} title={current.label}>
                {current.icon}
                <span className={styles.workDetailPickerLabel}
                    data-placeholder={showsPlaceholder || undefined}>{current.label}</span>
                <ChevronDown size={12} aria-hidden="true" />
            </button>
            <div id={menuId} popover="auto" className={`${styles.itemOptionMenu} ${styles.workDetailPickerMenu}`}
                data-variant={variant} data-capacity-picker={forecast?.byId ? "true" : undefined} role="group" aria-label={`Choose ${label.toLowerCase()}`}
                onToggle={searchLabel || getForecast ? (event) => {
                    if (event.newState === "closed") setQuery("");
                    if (getForecast) setOpen(event.newState === "open");
                } : undefined}>
                {searchLabel && <input type="search" className={styles.workDetailPickerSearch} aria-label={searchLabel}
                    placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} />}
                {forecast?.message && <p className={styles.assigneeCapacityHint}>{forecast.message}</p>}
                {showEmptyOption && renderOption(emptyOption)}
                {visibleOptions.length > 0 && <div className={styles.workDetailPickerList}>{visibleOptions.map(renderOption)}</div>}
                {searchLabel && !visibleOptions.length && <span className={styles.workDetailPickerEmpty} role="status">
                    {variant === "assignee" ? "No developers found." : "No work items found."}
                </span>}
            </div>
        </>
    ) : (
        <span className={styles.workDetailPickerTrigger}>
            {current.icon}<span className={styles.workDetailPickerLabel} title={current.label}>{current.label}</span>
        </span>
    );
}
