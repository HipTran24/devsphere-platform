"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Calendar, Check, ChevronDown, ChevronRight, Clock, Diamond, FileText, MessageSquareText, RefreshCw } from "lucide-react";
import { milestoneReviewLabels, requestMilestoneReview } from "./milestone-review";
import { dateDay, dayLabel } from "./gantt-schedule";
import MilestoneClientSignIn from "./MilestoneClientSignIn";
import styles from "./MilestoneReview.module.css";

const reviewTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function ConfirmMilestoneReview({ publication, decision, comment, pending, error, onCancel, onConfirm }) {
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
            <h3 id={titleId}>{requestingChanges ? "Confirm change request" : "Confirm acceptance"}</h3>
            <p id={descriptionId}>{requestingChanges ? "Your comment will be sent to the project manager." : "You’re accepting 1 milestone."}</p>
            <div className={styles.clientConfirmMilestone}><small>{publication.code}</small><strong>{publication.name}</strong></div>
            {requestingChanges && <div className={styles.clientConfirmComment}>
                <small>Your comment</small><p className={styles.publicText}>{comment.trim()}</p>
            </div>}
            {error && <p role="alert">{error}</p>}
            <div className={styles.clientActions}>
                <button type="button" className={`devsphere-button ${styles.button}`} disabled={pending} onClick={onCancel}>Cancel</button>
                <button type="submit" className={`devsphere-button ${styles.button} ${styles.primary}`} disabled={pending}>
                    {requestingChanges ? (pending ? "Sending…" : "Send request") : (pending ? "Confirming…" : "Confirm acceptance")}
                </button>
            </div>
        </form>
    </dialog>;
}

function PreviousMilestoneReviews({ reviews }) {
    if (!reviews?.length) return null;

    return <details className={styles.clientPreviousReviews}>
        <summary>Previous review <ChevronDown size={15} aria-hidden="true" /></summary>
        <ol>
            {reviews.map(({ event, status, reviewedAt, feedback }) => {
                const accepted = status === "ACCEPTED";
                const Icon = accepted ? Check : MessageSquareText;
                return <li key={event}>
                    <Icon size={15} aria-hidden="true" />
                    <div className={styles.clientPreviousEvent}>
                        <div className={styles.clientPreviousHeading}>
                            <strong>{accepted ? "Milestone accepted" : milestoneReviewLabels[status]}</strong>
                            <time dateTime={reviewedAt}>{reviewTime.format(new Date(reviewedAt))}</time>
                        </div>
                        {feedback && <p className={styles.publicText}>{feedback}</p>}
                    </div>
                </li>;
            })}
        </ol>
    </details>;
}

function MilestoneReviewReceipt({ entry }) {
    const accepted = entry.status === "ACCEPTED";
    const Icon = accepted ? Check : MessageSquareText;
    return <section className={`${styles.clientSection} ${styles.clientResponse}`}>
        <h3>Your review</h3>
        <div className={styles.clientReceipt}>
            <Icon size={17} aria-hidden="true" />
            <div>
                <strong>{accepted ? "Milestone accepted" : "Changes requested"}</strong>
                {entry.reviewedAt && <time dateTime={entry.reviewedAt}>{reviewTime.format(new Date(entry.reviewedAt))}</time>}
                {entry.feedback && <div className={styles.clientReceiptComment}>
                    <small>Your comment</small><p className={styles.publicText}>{entry.feedback}</p>
                </div>}
            </div>
        </div>
        <PreviousMilestoneReviews key={entry.event} reviews={entry.previousReviews} />
    </section>;
}

function PublishedMilestone({ slug, entry, authorization, update, refresh }) {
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
                {milestoneReviewLabels[entry.status]}
            </span>
        </div>
        <dl className={styles.dates}>
            <div><dt><Calendar size={13} aria-hidden="true" /> Due date</dt><dd>{dayLabel(dateDay(publication.dueDate), true)}</dd></div>
            <div><dt><Clock size={13} aria-hidden="true" /> Forecast when sent</dt><dd data-muted={!publication.forecastDate}>
                {publication.forecastDate ? dayLabel(dateDay(publication.forecastDate), true)
                : publication.forecastIncomplete ? "Incomplete schedule" : "Not available"}</dd></div>
        </dl>
        {publication.description && <section className={styles.clientSection}>
            <h3>Description</h3><p className={styles.publicText}>{publication.description}</p>
        </section>}
        {publication.handoff && <section className={`${styles.clientSection} ${styles.clientHandoff}`}>
            <h3><FileText size={13} aria-hidden="true" /> Handoff note</h3><p className={styles.publicText}>{publication.handoff}</p>
        </section>}
        {(publication.workItems?.length > 0 || publication.deliveryLinks?.length > 0) && <section className={styles.clientSection}>
            <h3>Deliverables</h3>
            <ul className={styles.clientDeliverables}>
                {publication.workItems?.map(({ key, title }) => <li key={key}><small>{key}</small> {title}</li>)}
                {publication.deliveryLinks?.map((link) => <li key={link}>
                    <a href={link} target="_blank" rel="noopener noreferrer">{link}</a>
                </li>)}
            </ul>
        </section>}
        {error && !decisionToConfirm && <p role="alert">{error}</p>}
        {entry.status === "PENDING_REVIEW" && <section className={`${styles.clientSection} ${styles.clientResponse}`} aria-busy={pending}>
            <label htmlFor={`${commentHintId}-input`}>Your review</label>
            <textarea id={`${commentHintId}-input`} rows={2} value={comment} maxLength={2000} disabled={pending}
                aria-describedby={commentHintId} placeholder="Add a comment" onChange={(event) => setComment(event.target.value)} />
            <small id={commentHintId}>A comment is required to request changes.</small>
            <div className={styles.clientActions}>
                <button type="button" className={`devsphere-button ${styles.button}`} disabled={pending || !comment.trim()}
                    onClick={() => openConfirmation("CHANGES_REQUESTED")}>Request changes</button>
                <button type="button" className={`devsphere-button ${styles.button} ${styles.primary}`} disabled={pending}
                    onClick={() => openConfirmation("ACCEPTED")}>Accept</button>
            </div>
            <PreviousMilestoneReviews key={entry.event} reviews={entry.previousReviews} />
            {decisionToConfirm && <ConfirmMilestoneReview publication={publication} decision={decisionToConfirm} comment={comment}
                pending={pending} error={error} onCancel={() => { setDecisionToConfirm(null); setError(""); }} onConfirm={decide} />}
        </section>}
        {(entry.status === "ACCEPTED" || entry.status === "CHANGES_REQUESTED") && <MilestoneReviewReceipt entry={entry} />}
    </article>;
}

function MilestoneWorkspace({ milestones, slug, authorization, refresh, update }) {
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

    if (!active) return <p className={styles.clientEmpty}>No published milestones yet.</p>;

    return <div className={styles.clientWorkspace} data-mobile-details={showMobileDetails}>
        <nav ref={listRef} className={styles.clientList} aria-label="Milestones">
            <h2>Milestones <span>{milestones.length}</span></h2>
            <ul>
                {milestones.map((entry) => <li key={entry.id}>
                    <button type="button" className={styles.clientItem} aria-current={entry.id === active.id || undefined}
                        onClick={() => setSelection({ id: entry.id, showDetails: true })}>
                        <Diamond size={15} aria-hidden="true" />
                        <span><strong>{entry.publication.name}</strong><small>{milestoneReviewLabels[entry.status]}</small></span>
                        <ChevronRight size={15} aria-hidden="true" />
                    </button>
                </li>)}
            </ul>
        </nav>
        <div className={styles.clientDetail} role="region" aria-label="Milestone details" tabIndex={0}>
            <button ref={backRef} type="button" className={styles.clientBack}
                onClick={() => setSelection({ id: active.id, showDetails: false })}>
                <ArrowLeft size={16} aria-hidden="true" /> Back to milestones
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
            <div><small><Diamond size={13} fill="currentColor" aria-hidden="true" /> DevSphere</small><h1>Milestone review</h1></div>
            {milestones && <button type="button" className={`devsphere-button ${styles.button} ${styles.clientRefresh}`} disabled={loading}
                onClick={() => { setRefreshCount((count) => count + 1); void refresh(); }}>
                <RefreshCw key={refreshCount} className={refreshCount ? styles.clientSpinning : undefined} size={14} aria-hidden="true" /> Refresh
            </button>}
        </header>
        {failure && <p role="alert">{failure.message}</p>}
        {loading && <p role="status">Loading milestones…</p>}
        {milestones && <MilestoneWorkspace key={slug} milestones={milestones} slug={slug} authorization={authorization}
            refresh={refresh} update={(next) => setMilestones((previous) =>
                previous?.map((item) => item.id === next.id ? next : item) ?? null)} />}
    </main>;
}
