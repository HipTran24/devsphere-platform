"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import { formatLocaleDate } from "../../appearance/locale";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Calendar, Check, ChevronDown, ChevronRight, Clock, Diamond, FileText, MessageSquareText, RefreshCw } from "lucide-react";
import { milestoneReviewLabels, requestMilestoneReview } from "./milestone-review";
import { normalizeCriterionEvidence } from "../backlog/task-review";
import BrandMark from "../../../components/ui/BrandMark";
import MilestoneClientSignIn from "./MilestoneClientSignIn";
import styles from "./MilestoneReview.module.css";

function ConfirmMilestoneReview({ publication, decision, comment, pending, error, onCancel, onConfirm }) {
    const { t, translateError } = useLocale();
    const dialog = useRef(null);
    const titleId = useId();
    const descriptionId = useId();
    const requestingChanges = decision === "CHANGES_REQUESTED";

    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    return <dialog ref={dialog} className={styles.clientConfirm} aria-labelledby={titleId} aria-describedby={descriptionId}
        onCancel={(event) => { event.preventDefault(); if (!pending) onCancel(); }}>
        <form onSubmit={(event) => { event.preventDefault(); void onConfirm(); }} aria-busy={pending}>
            <h3 id={titleId}>{t(requestingChanges ? "Confirm change request" : "Confirm acceptance")}</h3>
            <p id={descriptionId}>{t(requestingChanges ? "Your comment will be sent to the project manager." : "You’re accepting 1 milestone.")}</p>
            <div className={styles.clientConfirmMilestone}><small>{publication.code}</small><strong>{publication.name}</strong></div>
            {requestingChanges && <div className={styles.clientConfirmComment}>
                <small>{t("Your comment")}</small><p className={styles.publicText}>{comment.trim()}</p>
            </div>}
            {error && <p role="alert">{translateError(error)}</p>}
            <div className={styles.clientActions}>
                <button type="button" className={`devsphere-button ${styles.button}`} disabled={pending} onClick={onCancel}>{t("Cancel")}</button>
                <button type="submit" className={`devsphere-button ${styles.button} ${styles.primary}`} disabled={pending}>
                    {t(requestingChanges ? (pending ? "Sending…" : "Send request") : (pending ? "Confirming…" : "Confirm acceptance"))}
                </button>
            </div>
        </form>
    </dialog>;
}

function PreviousMilestoneReviews({ reviews }) {
    const { t, formatDateTime } = useLocale();
    if (!reviews?.length) return null;

    return <details className={styles.clientPreviousReviews}>
        <summary>{t("Previous review")} <ChevronDown size={15} aria-hidden="true" /></summary>
        <ol>
            {reviews.map(({ event, status, reviewedAt, feedback }) => {
                const accepted = status === "ACCEPTED";
                const Icon = accepted ? Check : MessageSquareText;
                return <li key={event}>
                    <Icon size={15} aria-hidden="true" />
                    <div className={styles.clientPreviousEvent}>
                        <div className={styles.clientPreviousHeading}>
                            <strong>{t(accepted ? "Milestone accepted" : milestoneReviewLabels[status])}</strong>
                            <time dateTime={reviewedAt}>{formatDateTime(reviewedAt)}</time>
                        </div>
                        {feedback && <p className={styles.publicText}>{feedback}</p>}
                    </div>
                </li>;
            })}
        </ol>
    </details>;
}

function MilestoneReviewReceipt({ entry }) {
    const { t, formatDateTime } = useLocale();
    const accepted = entry.status === "ACCEPTED";
    const Icon = accepted ? Check : MessageSquareText;
    return <section className={`${styles.clientSection} ${styles.clientResponse}`}>
        <h3>{t("Your review")}</h3>
        <div className={styles.clientReceipt}>
            <Icon size={17} aria-hidden="true" />
            <div>
                <strong>{t(accepted ? "Milestone accepted" : "Changes requested")}</strong>
                {entry.reviewedAt && <time dateTime={entry.reviewedAt}>{formatDateTime(entry.reviewedAt)}</time>}
                {entry.feedback && <div className={styles.clientReceiptComment}>
                    <small>{t("Your comment")}</small><p className={styles.publicText}>{entry.feedback}</p>
                </div>}
            </div>
        </div>
        <PreviousMilestoneReviews key={entry.event} reviews={entry.previousReviews} />
    </section>;
}

function PublishedMilestone({ slug, entry, authorization, update, refresh }) {
    const { locale, t, translateError } = useLocale();
    const [comment, setComment] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [decisionToConfirm, setDecisionToConfirm] = useState(null);
    const confirmationKey = useRef(null);
    const commentHintId = useId();
    const { publication, id } = entry;

    function openConfirmation(decision) {
        setError("");
        confirmationKey.current = crypto.randomUUID();
        setDecisionToConfirm(decision);
    }

    async function decide() {
        if (pending || !decisionToConfirm || (decisionToConfirm === "CHANGES_REQUESTED" && !comment.trim())) return;
        setPending(true);
        setError("");
        try {
            const result = await requestMilestoneReview(slug, { client: true, id, action: "review-milestone", authorization,
                idempotencyKey: confirmationKey.current,
                payload: { expectedEvent: entry.event, decision: decisionToConfirm, comment } });
            if (result.data) {
                setDecisionToConfirm(null);
                update(result.data);
                setComment("");
            } else {
                setError(result.error);
                if (result.status === 409) {
                    setDecisionToConfirm(null);
                    void refresh();
                }
            }
        } catch {
            setError("Could not send your response. Try again.");
        } finally {
            setPending(false);
        }
    }

    return <article className={styles.clientCard} aria-label={publication.name}>
        <div className={styles.clientDetailHeader}>
            <div><small>{publication.code}</small><h2>{publication.name}</h2></div>
            <span role="status" className={styles.clientStatus} data-accepted={entry.status === "ACCEPTED"}>
                {entry.status === "ACCEPTED" && <Check size={14} aria-hidden="true" />}
                {t(milestoneReviewLabels[entry.status])}
            </span>
        </div>
        <dl className={styles.dates}>
            <div><dt><Calendar size={13} aria-hidden="true" /> {t("Due date")}</dt><dd>{formatLocaleDate(locale, publication.dueDate, undefined, t("Not set"))}</dd></div>
            <div><dt><Clock size={13} aria-hidden="true" /> {t("Forecast when sent")}</dt><dd data-muted={!publication.forecastDate}>
                {publication.forecastDate ? formatLocaleDate(locale, publication.forecastDate, undefined, t("Not set"))
                : t(publication.forecastIncomplete ? "Incomplete schedule" : "Not available")}</dd></div>
        </dl>
        {publication.description && <section className={styles.clientSection}>
            <h3>{t("Description")}</h3><p className={styles.publicText}>{publication.description}</p>
        </section>}
        {publication.handoff && <section className={`${styles.clientSection} ${styles.clientHandoff}`}>
            <h3><FileText size={13} aria-hidden="true" /> {t("Handoff note")}</h3><p className={styles.publicText}>{publication.handoff}</p>
        </section>}
        {(publication.workItems?.length > 0 || publication.deliveryLinks?.length > 0) && <section className={styles.clientSection}>
            <h3>{t("Deliverables")}</h3>
            <ul className={styles.clientDeliverables}>
                {publication.workItems?.map(({ key, title }) => <li key={key}><small>{key}</small> {title}</li>)}
                {publication.deliveryLinks?.map((link) => {
                    const href = normalizeCriterionEvidence("LINK", link);
                    return <li key={link}>{href
                        ? <a href={href} target="_blank" rel="noopener noreferrer">{link}</a>
                        : <span>{link}</span>}</li>;
                })}
            </ul>
        </section>}
        {error && !decisionToConfirm && <p role="alert">{translateError(error)}</p>}
        {entry.status === "PENDING_REVIEW" && <section className={`${styles.clientSection} ${styles.clientResponse}`} aria-busy={pending}>
            <label htmlFor={`${commentHintId}-input`}>{t("Your review")}</label>
            <textarea id={`${commentHintId}-input`} rows={2} value={comment} maxLength={2000} disabled={pending}
                aria-describedby={commentHintId} placeholder={t("Add a comment")} onChange={(event) => setComment(event.target.value)} />
            <small id={commentHintId}>{t("A comment is required to request changes.")}</small>
            <div className={styles.clientActions}>
                <button type="button" className={`devsphere-button ${styles.button}`} disabled={pending || !comment.trim()}
                    onClick={() => openConfirmation("CHANGES_REQUESTED")}>{t("Request changes")}</button>
                <button type="button" className={`devsphere-button ${styles.button} ${styles.primary}`} disabled={pending}
                    onClick={() => openConfirmation("ACCEPTED")}>{t("Accept")}</button>
            </div>
            <PreviousMilestoneReviews key={entry.event} reviews={entry.previousReviews} />
            {decisionToConfirm && <ConfirmMilestoneReview publication={publication} decision={decisionToConfirm} comment={comment}
                pending={pending} error={error} onCancel={() => { setDecisionToConfirm(null); setError(""); }} onConfirm={decide} />}
        </section>}
        {(entry.status === "ACCEPTED" || entry.status === "CHANGES_REQUESTED") && <MilestoneReviewReceipt entry={entry} />}
    </article>;
}

function MilestoneWorkspace({ milestones, slug, authorization, refresh, update }) {
    const { t } = useLocale();
    const [selection, setSelection] = useState({ id: null, showDetails: false });
    const listRef = useRef(null);
    const backRef = useRef(null);
    const active = milestones.find((entry) => entry.id === selection.id)
        ?? milestones.find((entry) => entry.status === "PENDING_REVIEW") ?? milestones[0];
    const showMobileDetails = selection.showDetails && active?.id === selection.id;

    useEffect(() => {
        if (!selection.id) return;
        const back = backRef.current;
        if (showMobileDetails && back?.getClientRects().length) back.focus();
        if (!showMobileDetails) listRef.current?.querySelector('[aria-current="true"]')?.focus();
    }, [selection, showMobileDetails]);

    if (!active) return <p className={styles.clientEmpty}>{t("No published milestones yet.")}</p>;

    return <div className={styles.clientWorkspace} data-mobile-details={showMobileDetails}>
        <nav ref={listRef} className={styles.clientList} aria-label={t("Milestones")}>
            <h2>{t("Milestones")} <span>{milestones.length}</span></h2>
            <ul>
                {milestones.map((entry) => <li key={entry.id}>
                    <button type="button" className={styles.clientItem} aria-current={entry.id === active.id || undefined}
                        onClick={() => setSelection({ id: entry.id, showDetails: true })}>
                        <Diamond size={15} aria-hidden="true" />
                        <span><strong>{entry.publication.name}</strong><small>{t(milestoneReviewLabels[entry.status])}</small></span>
                        <ChevronRight size={15} aria-hidden="true" />
                    </button>
                </li>)}
            </ul>
        </nav>
        <div className={styles.clientDetail} role="region" aria-label={t("Milestone details")} tabIndex={0}>
            <button ref={backRef} type="button" className={styles.clientBack}
                onClick={() => setSelection({ id: active.id, showDetails: false })}>
                <ArrowLeft size={16} aria-hidden="true" /> {t("Back to milestones")}
            </button>
            <div className={styles.clientDeck}>
                {milestones.map((entry) => <div className={styles.clientPane} key={entry.id}
                    hidden={entry.id !== active.id} inert={entry.id !== active.id}>
                    <PublishedMilestone slug={slug} entry={entry} authorization={authorization} refresh={refresh} update={(next) => {
                        setSelection((current) => current.id ? current : { ...current, id: next.id });
                        update(next);
                    }} />
                </div>)}
            </div>
        </div>
    </div>;
}

export default function ClientMilestones({ slug }) {
    const { t } = useLocale();
    const [authorization, setAuthorization] = useState(null);
    const [milestones, setMilestones] = useState(null);
    const [loading, setLoading] = useState(true);
    const [signingIn, setSigningIn] = useState(false);
    const [failure, setFailure] = useState(null);
    const [refreshCount, setRefreshCount] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        requestMilestoneReview(slug, { client: true, signal: controller.signal }).then(({ data, error, status }) => {
            if (controller.signal.aborted) return;
            if (data) setMilestones(data);
            else if (status !== 401) setFailure({ message: error });
            setLoading(false);
        }).catch(() => {
            if (!controller.signal.aborted) {
                setFailure({ message: "Could not load the milestones. Try again." });
                setLoading(false);
            }
        });
        return () => controller.abort();
    }, [slug]);

    async function load(credentials, { isSignIn = false } = {}) {
        setLoading(true);
        setFailure(null);
        try {
            const { data, error, status } = await requestMilestoneReview(slug, { client: true, authorization: credentials });
            if (data) {
                setMilestones(data);
                setAuthorization(credentials);
            } else {
                setFailure(isSignIn && status === 401
                    ? { message: "Email or password is incorrect.", invalidCredentials: true }
                    : { message: error });
                if (status === 401 || status === 403) setMilestones(null);
            }
        } catch {
            setFailure({ message: "Could not load the milestones. Try again." });
        } finally {
            setLoading(false);
        }
    }

    async function signIn(event) {
        event.preventDefault();
        if (signingIn) return;
        const form = new FormData(event.currentTarget);
        const bytes = new TextEncoder().encode(`${String(form.get("email")).trim()}:${form.get("password")}`);
        event.currentTarget.elements.namedItem("password").value = "";
        setSigningIn(true);
        try {
            await load("Basic " + btoa(String.fromCharCode(...bytes)), { isSignIn: true });
        } finally {
            setSigningIn(false);
        }
    }

    if (!milestones && (!loading || signingIn)) {
        return <MilestoneClientSignIn failure={failure} pending={signingIn} onSubmit={signIn} />;
    }

    const refresh = () => load(authorization);

    return <main className={styles.clientPage}>
        <header className={styles.clientHeader}>
            <div><small><BrandMark size={21} /> DevSphere</small><h1>{t("Milestone review")}</h1></div>
            {milestones && <button type="button" className={`devsphere-button ${styles.button} ${styles.clientRefresh}`} disabled={loading}
                onClick={() => { setRefreshCount((count) => count + 1); void refresh(); }}>
                <RefreshCw key={refreshCount} className={refreshCount ? styles.clientSpinning : undefined} size={14} aria-hidden="true" /> {t("Refresh")}
            </button>}
        </header>
        {failure && <p role="alert">{t(failure.message)}</p>}
        {loading && <p role="status">{t("Loading milestones…")}</p>}
        {milestones && <MilestoneWorkspace key={slug} milestones={milestones} slug={slug} authorization={authorization}
            refresh={refresh} update={(next) => setMilestones((previous) =>
                previous?.map((item) => item.id === next.id ? next : item) ?? null)} />}
    </main>;
}
