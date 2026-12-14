import { CheckCircle2, ChevronDown, CornerDownLeft, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { workItemIcons as icons, workItemTypes as types } from "./work-item-types";
import styles from "./ProjectBacklogTree.module.css";

export default function QuickCreate({ defaultType, fixedType = false, typeOptions = types, iconLabel, placeholder, onCreate,
    draft, onDraftChange, onOpen, error, submitDisabled = false }) {
    const [localDraft, setLocalDraft] = useState({ expanded: false, title: "", type: defaultType });
    const { expanded, title, type } = draft ?? localDraft;
    const setDraft = onDraftChange ?? setLocalDraft;
    const [pending, setPending] = useState(false);
    const TypeIcon = icons[type];
    const typeMenuId = useId();
    const form = useRef(null);
    const titleInput = useRef(null);
    const trigger = useRef(null);

    useEffect(() => {
        if (!expanded) return;
        titleInput.current?.focus();

        function collapseOnOutsideClick(event) {
            if (!form.current?.contains(event.target)) setDraft((current) => ({ ...current, expanded: false }));
        }

        document.addEventListener("pointerdown", collapseOnOutsideClick);
        return () => document.removeEventListener("pointerdown", collapseOnOutsideClick);
    }, [expanded, setDraft]);

    function close() {
        setDraft({ title: "", type: defaultType, expanded: false });
        requestAnimationFrame(() => trigger.current?.focus());
    }

    if (!expanded) {
        return (
            <button ref={trigger} type="button" className={styles.addToSprint} aria-label={iconLabel}
                onClick={() => {
                    onOpen?.();
                    setDraft((current) => ({ ...current, expanded: true }));
                }}>
                <Plus size={16} aria-hidden="true" /> {!iconLabel && (fixedType ? `Add ${defaultType}` : "Create")}
            </button>
        );
    }

    return (
        <form ref={form} className={styles.quickCreate} onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                setDraft((current) => ({ ...current, expanded: false }));
            }
        }} onKeyDown={(event) => {
            if (event.key === "Escape" && (fixedType || event.target === titleInput.current)) {
                if (fixedType) event.preventDefault();
                close();
            }
        }} onSubmit={async (event) => {
            event.preventDefault();
            if (!title.trim() || pending || submitDisabled) return;
            setPending(true);
            try {
                if (await onCreate(title.trim(), type)) close();
            } finally {
                setPending(false);
            }
        }}>
            {fixedType ? <TypeIcon size={16} className={styles.workTypeIcon} data-type={type} aria-hidden="true" /> : <div>
                <button type="button" className={styles.quickCreateType} data-type={type}
                    popoverTarget={typeMenuId} aria-label={`Work type: ${type}`}>
                    <TypeIcon size={16} className={styles.workTypeIcon} data-type={type} aria-hidden="true" />
                    <ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <div id={typeMenuId} popover="auto" className={`${styles.itemOptionMenu} ${styles.workTypeMenu}`}
                    role="group" aria-label="Choose work type">
                    {typeOptions.map((option) => {
                        const OptionIcon = icons[option];
                        return (
                            <button key={option} type="button" data-type={option} aria-pressed={type === option} onClick={(event) => {
                                event.currentTarget.parentElement.hidePopover();
                                setDraft((current) => ({ ...current, type: option }));
                                titleInput.current?.focus();
                            }}>
                                <OptionIcon size={16} className={styles.workTypeIcon} data-type={option} aria-hidden="true" />
                                <span>{option}</span>
                                {type === option && <CheckCircle2 size={13} aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
            </div>}
            <input ref={titleInput} aria-label={fixedType ? `${type} title` : "Title"} value={title}
                onChange={(event) => {
                    const value = event.target.value;
                    setDraft((current) => ({ ...current, title: value }));
                }}
                placeholder={placeholder ?? (fixedType || type === "Bug" ? `Enter ${type.toLowerCase()} name…` : "Describe what needs to be done…")} required />
            <button type="button" className="devsphere-button" aria-label="Cancel creating work item" onClick={close}><X size={16} aria-hidden="true" /></button>
            <button type="submit" className={`devsphere-button devsphere-button-primary ${styles.quickCreateSubmit}`}
                disabled={pending || submitDisabled || !title.trim()}>
                Create <CornerDownLeft size={16} aria-hidden="true" />
            </button>
            {error && <span className={styles.quickCreateError} role="alert">{error}</span>}
        </form>
    );
}
