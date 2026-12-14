import { useId, useState } from "react";
import styles from "./ProjectBacklogTree.module.css";

export default function StoryPointsInput({ points, itemKey, className, inputRef, onChange, onBlur, showErrors = false }) {
    const errorId = useId();
    const [error, setError] = useState("");

    return (
        <>
            <input ref={inputRef} key={points} type="number" inputMode="decimal" min="0" step="0.01"
                defaultValue={points} placeholder="—" className={className} aria-label={`Story points for ${itemKey}`}
                aria-describedby={error ? errorId : undefined}
                onChange={error ? () => setError("") : undefined}
                onBlur={(event) => {
                    const input = event.currentTarget;
                    let message = "";
                    if (!input.validity.valid) message = "Use 0 or more, up to 2 decimals.";
                    else if (input.value !== points && onChange(input.value) === false) message = "Could not save story points.";
                    if (message) input.value = points;
                    if (showErrors) setError(message);
                    onBlur?.();
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        event.currentTarget.value = points;
                    }
                    if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
                }} />
            {error && <small id={errorId} role="alert" className={styles.storyPointsError}>{error}</small>}
        </>
    );
}
