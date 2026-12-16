"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Calendar, Check, ChevronDown, ChevronRight, Clock, Diamond, FileText, MessageSquareText, RefreshCw } from "lucide-react";
import { milestoneReviewLabels, requestMilestoneReview } from "./milestone-review";
import { dateDay, dayLabel } from "./gantt-schedule";
import MilestoneClientSignIn from "./MilestoneClientSignIn";
import { requestReports } from "../reports/reports-api";
import { PublishedForecast, ReportDownloads } from "../reports/ReportPublication";
import styles from "./MilestoneReview.module.css";

const reviewTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const reviewStates = [
    ["PENDING_REVIEW", "Awaiting review", Clock],
    ["ACCEPTED", "Accepted", Check],
    ["CHANGES_REQUESTED", "Changes requested", MessageSquareText],
];

function PortalSummary({ milestones }) {
    const counts = new Map();
    for (const { status } of milestones) counts.set(status, (counts.get(status) ?? 0) + 1);

    return <dl className={styles.clientSummary} aria-label="Published milestone status">
        {reviewStates.map(([status, label, Icon]) => <div key={status}>
            <dt><Icon size={15} aria-hidden="true" />{label}</dt>
            <dd>{counts.get(status) ?? 0}</dd>
        </div>)}
    </dl>;
}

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
            <p id={descriptionId}>{requestingChanges ? "Your comment will be sent to the project manager." : "Confirm that the published deliverables are ready for acceptance."}</p>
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

function PublishedMilestone({ slug, entry, authorization, update, refresh, onAccessError }) {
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
            } else if (result.status === 401 || result.status === 403) {
                onAccessError(result.status);
            } else if (result.status === 409) {
                setError("This review changed. Check the latest milestone before submitting again.");
                setDecisionToConfirm(null);
                void refresh();
            } else {
                setError(result.error);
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
            <div><dt><Calendar size={13} aria-hidden="true" /> Milestone due date</dt><dd>{dayLabel(dateDay(publication.dueDate), true)}</dd></div>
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
        {(entry.status === "ACCEPTED" || entry.status === "CHANGES_REQUESTED") && <>
            <MilestoneReviewReceipt entry={entry} />
            {error && comment && <div className={styles.clientUnsent}>
                <label htmlFor={`${commentHintId}-unsent`}>Your unsent comment</label>
                <textarea id={`${commentHintId}-unsent`} rows={2} readOnly value={comment} />
            </div>}
        </>}
    </article>;
}

function MilestoneWorkspace({ milestones, slug, authorization, refresh, update, onAccessError }) {
    const [selection, setSelection] = useState({ id: null, showDetails: false });
    const [filter, setFilter] = useState("");
    const statusFilterId = useId();
    const listRef = useRef(null);
    const backRef = useRef(null);
    const visible = milestones.filter(({ status }) => !filter || status === filter).sort((first, second) =>
        (first.publication.dueDate ?? "9999-12-31").localeCompare(second.publication.dueDate ?? "9999-12-31")
        || first.publication.code.localeCompare(second.publication.code));
    const active = visible.find((entry) => entry.id === selection.id)
        ?? visible.find((entry) => entry.status === "PENDING_REVIEW") ?? visible[0];
    const showMobileDetails = selection.showDetails && active?.id === selection.id;

    useEffect(() => {
        if (!selection.id) return;
        const back = backRef.current;
        if (showMobileDetails && back?.getClientRects().length) back.focus();
        if (!showMobileDetails) listRef.current?.querySelector('[aria-current="true"]')?.focus();
    }, [selection, showMobileDetails]);

    if (!milestones.length) return <p role="status" className={styles.clientEmpty}>No published milestones yet.</p>;

    return <div className={styles.clientWorkspace} data-mobile-details={showMobileDetails}>
        <nav ref={listRef} className={styles.clientList} aria-label="Published roadmap">
            <h2>Published roadmap <span>{visible.length}/{milestones.length}</span></h2>
            <div className={styles.clientFilter}>
                <label htmlFor={statusFilterId}>Milestone status</label>
                <select id={statusFilterId} value={filter} onChange={(event) => setFilter(event.target.value)}>
                    <option value="">All milestones</option>
                    {reviewStates.map(([status, label]) => <option key={status} value={status}>{label}</option>)}
                </select>
            </div>
            {!visible.length && <p className={styles.clientListEmpty} role="status">No milestones match this status.</p>}
            <ul>
                {visible.map((entry) => <li key={entry.id}>
                    <button type="button" className={styles.clientItem} aria-current={entry.id === active?.id || undefined}
                        onClick={() => setSelection({ id: entry.id, showDetails: true })}>
                        <Diamond size={15} aria-hidden="true" />
                        <span>
                            <strong>{entry.publication.name}</strong>
                            <small>{entry.publication.dueDate ? dayLabel(dateDay(entry.publication.dueDate), true) : "No due date"}</small>
                            <small>{milestoneReviewLabels[entry.status]}</small>
                        </span>
                        <ChevronRight size={15} aria-hidden="true" />
                    </button>
                </li>)}
            </ul>
        </nav>
        <div className={styles.clientDetail} role="region" aria-label="Milestone details" tabIndex={0}>
            {active && <button ref={backRef} type="button" className={styles.clientBack}
                onClick={() => setSelection({ id: active.id, showDetails: false })}>
                <ArrowLeft size={16} aria-hidden="true" /> Back to milestones
            </button>}
            <div className={styles.clientDeck}>
                {!active && <p className={styles.clientListEmpty}>Select another status to see more milestones.</p>}
                {milestones.map((entry) => <div className={styles.clientPane} key={entry.id}
                    hidden={entry.id !== active?.id} inert={entry.id !== active?.id}>
                    <PublishedMilestone slug={slug} entry={entry} authorization={authorization} refresh={refresh} onAccessError={onAccessError} update={(next) => {
                        if (filter && filter !== next.status) setFilter("");
                        setSelection((current) => current.id ? current : { ...current, id: next.id });
                        update(next);
                    }} />
                </div>)}
            </div>
        </div>
    </div>;
}

function ClientReports({ slug, authorization, refreshCount }) {
    const [result, setResult] = useState(null);
    useEffect(() => {
        const controller = new AbortController();
        requestReports(slug, { client: true, authorization, signal: controller.signal }).then((next) => {
            if (!controller.signal.aborted) setResult({ ...next, refreshCount });
        }).catch(() => {
            if (!controller.signal.aborted) setResult({ error: "Could not load published reports. Try refreshing.", refreshCount });
        });
        return () => controller.abort();
    }, [slug, authorization, refreshCount]);

    return <section className={styles.clientReportList} aria-label="Published reports">
        <h2>Published reports</h2>
        {result?.refreshCount !== refreshCount ? <p role="status">Loading reports…</p>
            : result.error ? <p role="alert">{result.error}</p>
                : result.data.length ? result.data.map((entry) => <article key={entry.id} className={styles.clientReport}>
                    <div><h3>{entry.type[0].toUpperCase() + entry.type.slice(1)} report</h3>
                        <p>{dayLabel(dateDay(entry.periodStart), true)} – {dayLabel(dateDay(entry.periodEnd), true)}</p></div>
                    <p className={styles.publicText}>{entry.summary}</p>
                    {entry.forecast && <PublishedForecast forecast={entry.forecast} />}
                    <time dateTime={entry.publishedAt}>Published {reviewTime.format(new Date(entry.publishedAt))}</time>
                    <ReportDownloads slug={slug} id={entry.id} authorization={authorization} />
                </article>) : <p role="status">No reports shared yet.</p>}
    </section>;
}

export default function ClientMilestones({ slug }) {
    const [authorization, setAuthorization] = useState(null);
    const [milestones, setMilestones] = useState(null);
    const [loading, setLoading] = useState(true);
    const [signingIn, setSigningIn] = useState(false);
    const [failure, setFailure] = useState(null);
    const [refreshCount, setRefreshCount] = useState(0);
    const [section, setSection] = useState("milestones");
    const request = useRef(null);

    useEffect(() => {
        const controller = new AbortController();
        request.current = controller;
        requestMilestoneReview(slug, { client: true, signal: controller.signal }).then(({ data, error, status }) => {
            if (controller.signal.aborted) return;
            if (data) setMilestones(data);
            else setFailure({ status, message: status === 401 ? "" : error });
            setLoading(false);
        }).catch(() => {
            if (!controller.signal.aborted) {
                setFailure({ message: "Could not load the milestones. Try again." });
                setLoading(false);
            }
        });
        return () => request.current?.abort();
    }, [slug]);

    function onAccessError(status, invalidCredentials = false) {
        request.current?.abort();
        setMilestones(null);
        setAuthorization(null);
        setLoading(false);
        setFailure({
            status, invalidCredentials,
            message: status === 403 ? "This account does not have access to this Client Portal."
                : invalidCredentials ? "Email or password is incorrect." : "Sign in again to access your milestones.",
        });
    }

    async function load(credentials, { isSignIn = false } = {}) {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        setLoading(true);
        setFailure(null);
        try {
            const { data, error, status } = await requestMilestoneReview(slug, {
                client: true, authorization: credentials, signal: controller.signal,
            });
            if (controller.signal.aborted) return;
            if (data) {
                setMilestones((previous) => {
                    const current = new Map((previous ?? []).map((entry) => [entry.id, entry]));
                    return data.map((entry) => {
                        const latest = current.get(entry.id);
                        return latest?.event > entry.event ? latest : entry;
                    });
                });
                setAuthorization(credentials);
            } else if (status === 401 || status === 403) {
                onAccessError(status, isSignIn && status === 401);
            } else {
                setFailure({ status, message: error, signIn: isSignIn });
            }
        } catch {
            if (!controller.signal.aborted) setFailure({
                message: "Could not load the milestones. Check your connection and try again.", signIn: isSignIn,
            });
        } finally {
            if (!controller.signal.aborted) setLoading(false);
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

    if (!milestones && (signingIn || failure?.signIn || failure?.status === 401)) {
        return <MilestoneClientSignIn failure={failure} pending={signingIn} onSubmit={signIn} />;
    }

    const refresh = () => load(authorization);

    return <main className={styles.clientPage}>
        <header className={styles.clientHeader}>
            <div><small><Diamond size={13} fill="currentColor" aria-hidden="true" /> DevSphere</small><h1>Client Portal</h1></div>
            {milestones && <button type="button" className={`devsphere-button ${styles.button} ${styles.clientRefresh}`} disabled={loading}
                onClick={() => { setRefreshCount((count) => count + 1); void refresh(); }}>
                <RefreshCw key={refreshCount} className={refreshCount ? styles.clientSpinning : undefined} size={14} aria-hidden="true" /> Refresh
            </button>}
        </header>
        {failure && <div className={styles.clientLoadError}>
            <p role="alert">{failure.message}{milestones && " Showing the last loaded milestones."}</p>
            {!milestones && (failure.status === 403
                ? <button type="button" className={`devsphere-button ${styles.button}`}
                    onClick={() => setFailure({ status: 401 })}>Use another account</button>
                : <button type="button" className={`devsphere-button ${styles.button}`} onClick={refresh}>Try again</button>)}
        </div>}
        {loading && <p role="status" className={styles.clientLoading}>{milestones ? "Refreshing milestones…" : "Loading milestones…"}</p>}
        {milestones && <>
            <div className={styles.clientSections} role="group" aria-label="Portal section">
                <button type="button" className={`devsphere-button ${styles.button}`} aria-pressed={section === "milestones"}
                    onClick={() => setSection("milestones")}>Milestones</button>
                <button type="button" className={`devsphere-button ${styles.button}`} aria-pressed={section === "reports"}
                    onClick={() => setSection("reports")}>Reports</button>
            </div>
            {section === "milestones" ? <>
                <PortalSummary milestones={milestones} />
                <MilestoneWorkspace key={slug} milestones={milestones} slug={slug} authorization={authorization}
                    refresh={refresh} onAccessError={onAccessError} update={(next) => setMilestones((previous) =>
                        previous?.map((item) => item.id === next.id && item.event <= next.event ? next : item) ?? null)} />
            </> : <ClientReports slug={slug} authorization={authorization} refreshCount={refreshCount} />}
        </>}
    </main>;
}
