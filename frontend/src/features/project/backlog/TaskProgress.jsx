import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { progressFields } from "./task-progress";
import reviewStyles from "./TaskReviewControls.module.css";
import styles from "./ProjectBacklogTree.module.css";

const saveDelay = 500;

function formatValue(value, unit) {
    if (value == null) return "—";
    return unit === "%" ? `${value}%` : `${value} ${unit}`;
}

export default function TaskProgress({ progress, onSave }) {
    const [draft, setDraft] = useState({});
    const [feedback, setFeedback] = useState(null);
    const edits = useRef({});
    const timer = useRef(null);
    const onSaveRef = useRef(onSave);
    const mounted = useRef(false);
    const saving = useRef(false);
    const saveRequested = useRef(false);
    const invalidField = progressFields.find(({ key }) => draft[key]?.valid === false);

    const save = useCallback(async function flushProgress() {
        clearTimeout(timer.current);
        if (saving.current) {
            saveRequested.current = true;
            return;
        }
        const entries = Object.entries(edits.current).filter(([, edit]) => edit.valid);
        if (!entries.length || !onSaveRef.current) return;
        saving.current = true;
        let error;
        try {
            error = await onSaveRef.current(Object.fromEntries(entries.map(([key, edit]) => [key, edit.value])));
            if (!error) {
                for (const [key, edit] of entries) {
                    if (edits.current[key] === edit) delete edits.current[key];
                }
            }
        } catch {
            error = "Progress could not be saved. Try again.";
        } finally {
            saving.current = false;
        }
        if (mounted.current) {
            setDraft({ ...edits.current });
            setFeedback(error ? { error } : { message: "Progress updated." });
        }
        if (saveRequested.current) {
            saveRequested.current = false;
            void flushProgress();
        }
    }, []);

    useEffect(() => {
        onSaveRef.current = onSave;
    }, [onSave]);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            void save();
        };
    }, [save]);

    function changeField(key, input) {
        const { value, validity: { valid } } = input;
        edits.current[key] = { value, valid };
        setDraft({ ...edits.current });
        setFeedback(null);
        clearTimeout(timer.current);
        timer.current = setTimeout(save, saveDelay);
    }

    if (!onSave) {
        return (
            <dl className={styles.progressValues}>
                {progressFields.map(({ key, label, unit }) => (
                    <div key={key}>
                        <dt className={styles.workDetailFieldLabel}>{label}</dt>
                        <dd>{formatValue(progress?.[key], unit)}</dd>
                    </div>
                ))}
            </dl>
        );
    }

    return (
        <div className={reviewStyles.form} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) void save();
        }} onKeyDown={(event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                void save();
            }
        }}>
            <div className={styles.progressValues}>
                {progressFields.map(({ key, label, unit, max }) => (
                    <label key={key}>
                        <span className={styles.workDetailFieldLabel}>{label} ({unit})</span>
                        <input type="number" min="0" max={max} step="0.01" inputMode="decimal" aria-invalid={draft[key]?.valid === false}
                            value={draft[key]?.value ?? progress?.[key] ?? ""} onChange={(event) => changeField(key, event.currentTarget)} />
                    </label>
                ))}
            </div>
            {invalidField && <span className={reviewStyles.error} role="alert">Enter a valid value for {invalidField.label.toLowerCase()}.</span>}
            {feedback?.error && <span className={reviewStyles.error} role="alert">{feedback.error}</span>}
            {feedback?.message && <span className={reviewStyles.hint} role="status">{feedback.message}</span>}
        </div>
    );
}

export function TaskProgressHistory({ entries = [] }) {
    const { t, formatDateTime } = useLocale();
    return (
        <div className={styles.progressHistory}>
            <h4>{t("Progress updates")}</h4>
            {entries.length === 0 ? <p>{t("No progress updates yet.")}</p> : (
                <ol className={reviewStyles.history}>
                    {entries.toReversed().map(({ actor, at, changes }, index) => (
                        <li key={`${at}-${index}`}>
                            <strong>{t("{actor} updated progress", { actor })}</strong>
                            <time className={reviewStyles.hint} dateTime={at}>{formatDateTime(at)}</time>
                            {changes.map(({ key, previous, value }) => {
                                const field = progressFields.find((entry) => entry.key === key);
                                return <span key={key}>{t(field.label)} · {formatValue(previous, field.unit)} → {formatValue(value, field.unit)}</span>;
                            })}
                        </li>
                    ))}
                </ol>
            )}
        </div>
    );
}
