import { useEffect, useId, useState } from "react";
import { ChevronDown, Info, Link2, Send } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import { milestoneReviewLabels, requestMilestoneReview } from "./milestone-review";
import styles from "./MilestoneReview.module.css";

export default function GanttMilestoneReview({ slug, id, linkedTasks, keyFor }) {
    const { t, formatDateTime } = useLocale();
    const heading = useId();
    const historyId = useId();
    const [review, setReview] = useState(null);
    const [drafting, setDrafting] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [copyResult, setCopyResult] = useState(null);
    const [handoff, setHandoff] = useState("");
    const [publishedTaskIds, setPublishedTaskIds] = useState([]);
    const [deliveryLinks, setDeliveryLinks] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        requestMilestoneReview(slug, { id, signal: controller.signal }).then(({ data, error }) => {
            if (controller.signal.aborted) return;
            if (data) setReview(data);
            else setError(error);
        }).catch(() => {
            if (!controller.signal.aborted) setError("Could not load the review.");
        });
        return () => controller.abort();
    }, [slug, id, attempt]);

    useEffect(() => {
        if (!copyResult?.copied) return;
        const timeout = window.setTimeout(() => setCopyResult(null), 3000);
        return () => window.clearTimeout(timeout);
    }, [copyResult]);

    async function copyReviewLink() {
        const url = new URL(`/w/${encodeURIComponent(slug)}/milestones`, window.location.origin).href;
        try {
            await navigator.clipboard.writeText(url);
            setCopyResult({ copied: true });
        } catch {
            setCopyResult({ url });
        }
    }

    async function submit(event) {
        event.preventDefault();
        if (!review || pending) return;
        setPending(true);
        setError("");
        try {
            const { data, error, status } = await requestMilestoneReview(slug, { id, action: "submit-milestone",
                payload: { expectedEvent: review.event, comment: handoff, publishedTaskIds,
                    deliveryLinks: deliveryLinks.split(/\r?\n/).map((link) => link.trim()).filter(Boolean) } });
            if (data) {
                setReview(data);
                setHandoff("");
                setPublishedTaskIds([]);
                setDeliveryLinks("");
                setDrafting(false);
            } else {
                setError(error);
                if (status === 409) {
                    setDrafting(false);
                    setAttempt((previous) => previous + 1);
                }
            }
        } catch {
            setError("Could not send the milestone. Try again.");
        } finally {
            setPending(false);
        }
    }

    const canSubmit = review && (review.status === "NOT_SUBMITTED" || review.status === "CHANGES_REQUESTED");
    return <section className={styles.review} aria-labelledby={heading}>
        <div className={styles.header}>
            <h3 id={heading}>{t("Client review")}</h3>
            {review && <span className={styles.status} role="status">{t(milestoneReviewLabels[review.status])}</span>}
        </div>
        {!review && !error && <p role="status">{t("Loading review…")}</p>}
        {error && <p role="alert">{error}</p>}
        {!review && error && <button type="button" className={`devsphere-button ${styles.button}`}
            onClick={() => { setError(""); setAttempt((previous) => previous + 1); }}>{t("Retry")}</button>}
        {canSubmit && !drafting && <button type="button" className={`devsphere-button ${styles.button}`}
            onClick={() => { setError(""); setDrafting(true); }}>
            {t(review.status === "CHANGES_REQUESTED" ? "Resubmit for review" : "Submit for review")}
        </button>}
        {canSubmit && drafting && <form className={`${styles.form} ${styles.submitForm}`} onSubmit={submit}>
            <p className={styles.visibilityNote}>
                <Info size={13} aria-hidden="true" />
                <span>{t("Shares milestone details, selected work items, delivery links and your note with the Client.")}</span>
            </p>
            {linkedTasks.length > 0 && <fieldset className={styles.publishWorkItems} disabled={pending}>
                <legend>{t("Work items to publish")}</legend>
                {linkedTasks.map((task) => <label key={task.id}>
                    <input type="checkbox" checked={publishedTaskIds.includes(task.id)} onChange={(event) => {
                        const checked = event.target.checked;
                        setPublishedTaskIds((current) => checked ? [...current, task.id] : current.filter((id) => id !== task.id));
                    }} />
                    <span><small>{keyFor(task)}</small> {task.title}</span>
                </label>)}
            </fieldset>}
            <label>
                <span className={styles.noteLabel}><span>{t("Delivery links")}</span><small>{t("Optional")}</small></span>
                <textarea value={deliveryLinks} rows={2} maxLength={20500} disabled={pending}
                    placeholder={t("One HTTP or HTTPS link per line")} onChange={(event) => setDeliveryLinks(event.target.value)} />
            </label>
            <label>
                <span className={styles.noteLabel}><span>{t("Handoff note")}</span><small>{t("Optional")}</small></span>
                <textarea value={handoff} maxLength={2000} rows={2} disabled={pending}
                    placeholder={t("Add a note or delivery link")} onChange={(event) => setHandoff(event.target.value)} />
            </label>
            <div className={styles.actions}>
                <button type="button" className={`devsphere-button ${styles.button}`} disabled={pending}
                    onClick={() => setDrafting(false)}>{t("Cancel")}</button>
                <button type="submit" className={`devsphere-button ${styles.button} ${styles.primary}`} disabled={pending}>
                    <Send size={13} aria-hidden="true" />
                    {t(pending ? "Sending…" : "Send to Client")}
                </button>
            </div>
        </form>}
        {review?.history.length > 0 && <>
            <div className={styles.reviewLinks}>
                <button type="button" className={`devsphere-button ${styles.button}`} onClick={copyReviewLink}>
                    <Link2 size={12} aria-hidden="true" />
                    <span aria-live="polite">{t(copyResult?.copied ? "Link copied" : "Copy review link")}</span>
                </button>
                <button type="button" className={`devsphere-button ${styles.button}`} aria-expanded={historyOpen}
                    aria-controls={historyId} onClick={() => setHistoryOpen((open) => !open)}>
                    {t("Review history")} <ChevronDown size={12} aria-hidden="true" />
                </button>
            </div>
            {copyResult?.url && <input type="url" className={styles.reviewLinkField}
                aria-label={t("Client review link")} readOnly value={copyResult.url} onFocus={(event) => event.target.select()} />}
            <ol id={historyId} aria-label={t("Review history")} className={styles.history} hidden={!historyOpen}>
                {review.history.map(({ event, status, actor, occurredAt, comment }) => <li key={event}>
                    <div className={styles.eventHeader}>
                        <strong>{t(status === "PENDING_REVIEW" ? "Sent for review" : milestoneReviewLabels[status])}</strong>
                        <time dateTime={occurredAt}>{formatDateTime(occurredAt)}</time>
                    </div>
                    <small>{actor}</small>
                    {comment && <p>{comment}</p>}
                </li>)}
            </ol>
        </>}
    </section>;
}
