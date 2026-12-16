"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/components/AuthProvider";
import { safeSignInDestination } from "../auth/sign-in-destination";
import useWorkspaceProject from "../workspace-home/useWorkspaceProject";
import LoadingState from "../../components/ui/LoadingState";
import useResource from "./useResource";
import { displayDate } from "./WorkflowState";
import {
    confirmClientDeadline, deadlineProposalIdPattern, deadlineProposalPath, deadlineReviewHref, deadlineReviewState,
} from "./deadline-review-api";
import styles from "./Governance.module.css";

export default function ClientDeadlineReview({ slug, proposalId }) {
    const { ready, session } = useAuth();
    const valid = deadlineProposalIdPattern.test(proposalId) && safeSignInDestination(deadlineReviewHref(slug, proposalId));
    const signInQuery = new URLSearchParams({ deadlineWorkspace: slug, deadlineProposal: proposalId });
    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <header className={styles.top}><h1>Review proposed deadline</h1></header>
            {!ready ? <LoadingState label="Checking your session…" /> : valid && session?.isReal ? (
                <ScopedReview key={JSON.stringify([session.user.id, slug, proposalId])}
                    slug={slug} userId={session.user.id} proposalId={proposalId} />
            ) : valid && !session ? (
                <Link className="devsphere-button devsphere-button-primary" href={`/login?${signInQuery}`}>Sign in to review</Link>
            ) : <p role="status">This deadline review is unavailable.</p>}
            <div><Link className="devsphere-button" href="/workspace-home">Workspace Home</Link></div>
        </main>
    );
}

function ScopedReview({ slug, userId, proposalId }) {
    const scope = useWorkspaceProject(slug, userId);
    if (scope.loading) return <LoadingState label="Loading deadline review…" />;
    if (scope.error && ![401, 403, 404].includes(scope.error.status)) {
        return <div className={styles.panel}>
            <p role="alert">Could not load this review.</p>
            <div><button className="devsphere-button" type="button" onClick={scope.retry}>Retry</button></div>
        </div>;
    }
    const connection = scope.connection;
    if (!connection?.project || !connection.roles.includes("CLIENT")) return <p role="status">This deadline review is unavailable for your account.</p>;
    const path = deadlineProposalPath(connection.workspace.id, connection.project.id, proposalId);
    return <ConsentReview path={path} />;
}

function ConsentReview({ path }) {
    const consent = useResource(path + "/deadline-consent");
    const active = useRef(null);
    const lock = useRef(false);
    const [record, setRecord] = useState(null);
    const [failure, setFailure] = useState(null);
    const [pending, setPending] = useState(false);
    const [acknowledged, setAcknowledged] = useState(false);
    const review = record ?? consent.data;
    const error = failure ?? consent.error;
    const state = deadlineReviewState(review, error);

    useEffect(() => {
        const operation = new AbortController();
        active.current = operation;
        return () => operation.abort();
    }, []);

    function reload() {
        setRecord(null);
        setFailure(null);
        setAcknowledged(false);
        consent.reload();
    }

    async function confirm(event) {
        event.preventDefault();
        if (!acknowledged || state !== "ready" || lock.current) return;
        const signal = active.current?.signal;
        if (!signal || signal.aborted) return;
        lock.current = true;
        setPending(true);
        try {
            const confirmed = await confirmClientDeadline(path, review, signal);
            if (!signal.aborted) setRecord(confirmed);
        } catch (error) {
            if (!signal.aborted) setFailure(error);
        } finally {
            lock.current = false;
            if (!signal.aborted) setPending(false);
        }
    }

    if (consent.pending) return <LoadingState label="Loading proposed deadline…" />;
    if (state === "denied") return <p role="status">Your account cannot confirm this proposal.</p>;
    return (
        <section className={styles.panel} aria-label="Deadline decision">
            {review && <dl className={styles.metrics}>
                <div><dt>Current committed deadline</dt><dd>{displayDate(review.currentCommittedDeadline)}</dd></div>
                <div><dt>Proposed committed deadline</dt><dd>{displayDate(review.proposedCommittedDeadline)}</dd></div>
            </dl>}
            {state === "confirmed" && <p role="status">Deadline confirmed{review.confirmedAt ? ` on ${displayDate(review.confirmedAt)}` : ""}.</p>}
            {state === "unavailable" && <p role="status">This proposal is unavailable for confirmation.</p>}
            {(state === "conflict" || state === "error") && (
                <>
                    <p role="alert">{state === "conflict"
                        ? "The proposal or project changed. Reload the review before confirming."
                        : "Could not complete the deadline review. Reload to check its current state."}</p>
                    <div><button className="devsphere-button" type="button" onClick={reload}>Reload review</button></div>
                </>
            )}
            {state === "ready" && <form className={styles.stack} onSubmit={confirm} aria-busy={pending}>
                <div className={styles.deadlineConfirmation}>
                    <input id="deadline-confirmation" type="checkbox" checked={acknowledged} disabled={pending} required
                        onChange={(event) => setAcknowledged(event.target.checked)} />
                    <label htmlFor="deadline-confirmation">I confirm this proposed deadline.</label>
                </div>
                <div><button type="submit" className="devsphere-button devsphere-button-primary" disabled={!acknowledged || pending}>
                    {pending ? "Confirming…" : "Confirm deadline"}
                </button></div>
            </form>}
        </section>
    );
}
