import { ArrowUpRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { requestGitHub } from "./github-api";
import GitHubDate from "./GitHubDate";
import styles from "./ProjectGitHub.module.css";

const states = {
    needs_review: "Needs review",
    approved: "Approved",
    changes_requested: "Changes requested",
    verification_unavailable: "Verification unavailable",
};
const decisions = { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", COMMENTED: "Commented", DISMISSED: "Dismissed" };
const reasons = {
    eligible: "Counts for this SHA",
    dismissed: "Dismissed on GitHub",
    missing_sha: "Commit SHA unavailable",
    outdated: "Earlier commit",
    comment_only: "Comment only",
    author_unverified: "PR author could not be verified",
    self_review: "PR author cannot approve their own PR",
    not_human: "Automated account",
    unlinked_account: "GitHub account is not linked to DevSphere",
    not_active_developer: "Reviewer is not an active project Developer",
    superseded: "Superseded by a newer decision",
    insufficient_permission: "Repository Write access is required",
    permission_unverified: "Repository access could not be verified",
};

function useReviews(slug, number) {
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState(null);
    const [error, setError] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { resource: "reviews", number, signal: controller.signal }).then((value) => {
            if (!value?.headSha || !Array.isArray(value.reviews)) throw new Error("Human Review is unavailable. Try again.");
            if (!controller.signal.aborted) setResult(value);
        }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
        return () => controller.abort();
    }, [slug, number, attempt]);
    function refresh() {
        setError("");
        setResult(null);
        setAttempt((value) => value + 1);
    }
    return { result, error, refresh };
}

function ReviewState({ state }) {
    return <span className={styles.badge} data-status={state === "approved" ? "success" : state === "changes_requested" ? "failure" : "queued"}>
        {states[state]}
    </span>;
}

function ReviewsList({ list, repository, number, groupLabel }) {
    return <ul className={styles.list} aria-label={groupLabel}>{list.map((review) => <li key={review.id}>
        <div className={styles.activity}>
            <div><strong>@{review.login}</strong><span className={styles.meta}><GitHubDate value={review.submittedAt} />
                {review.sha && <> · <code title={review.sha}>{review.sha.slice(0, 12)}</code></>}</span></div>
            <span className={styles.badge} data-status={review.counted && review.decision === "APPROVED" ? "success"
                : review.counted && review.decision === "CHANGES_REQUESTED" ? "failure" : ""}>
                {review.dismissed ? "Dismissed" : decisions[review.decision]}
            </span>
        </div>
        <span className={styles.meta}>{reasons[review.eligibility]}</span>
        {review.note && <p className={styles.reviewNote}>{review.note}</p>}
        <a className={styles.task} href={`https://github.com/${repository.name}/pull/${number}#pullrequestreview-${review.id}`} target="_blank" rel="noreferrer">
            Open review on GitHub <ArrowUpRight size={13} aria-hidden="true" />
        </a>
    </li>)}</ul>;
}

function ReviewRequests({ slug, number, canRequest }) {
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    async function load() {
        setPending(true);
        setError("");
        try { setData(await requestGitHub(slug, { resource: "reviewers", number })); }
        catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }
    async function submit(event) {
        event.preventDefault();
        const login = new FormData(event.currentTarget).get("login");
        setPending(true);
        setError("");
        try { setData(await requestGitHub(slug, { resource: "reviewers", method: "POST", body: { number, login } })); }
        catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }
    return <details className={styles.reviewHistory} onToggle={(event) => {
        if (event.currentTarget.open && !data && !pending) void load();
    }}>
        <summary>Review requests</summary>
        {pending && <p className={styles.meta} role="status">Updating review requests…</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {data && <p className={styles.meta}>{data.requested?.length
            ? data.requested.map((login) => `@${login}`).join(", ") : "No reviewers currently requested."}</p>}
        {canRequest && !!data?.candidates?.some((login) => !data.requested?.includes(login)) && <form className={styles.gateForm} onSubmit={submit}>
            <label>Developer<select name="login" required defaultValue="">
                <option value="">Choose a linked Developer</option>
                {data.candidates.filter((login) => !data.requested.includes(login)).map((login) => <option key={login} value={login}>@{login}</option>)}
            </select></label>
            <button className="devsphere-button" type="submit" disabled={pending}>Request review on GitHub</button>
        </form>}
    </details>;
}

export function GitHubHumanReview({ slug, repository, number, onRefresh, canRequest }) {
    const { result, error, refresh } = useReviews(slug, number);
    const current = result?.reviews?.filter(({ sha }) => sha === result.headSha) ?? [];
    const history = result?.reviews?.filter(({ sha }) => sha !== result.headSha) ?? [];
    return <section className={styles.detailGroup} aria-label="Human Review">
        <div className={styles.reviewHeading}><h3>Human Review</h3>
            <button type="button" className={`devsphere-button ${styles.smallAction}`} disabled={!result && !error} onClick={() => {
                onRefresh();
                refresh();
            }}>
                <RefreshCw size={13} aria-hidden="true" /> Refresh reviews
            </button>
        </div>
        {error ? <p className={styles.error} role="alert">{error}</p> : !result ? <p className={styles.meta} role="status">Loading Human Review…</p> : <>
            <div className={styles.reviewHeading} aria-live="polite"><span className={styles.meta}>
                Current SHA <code title={result.headSha}>{result.headSha.slice(0, 12)}</code> · {result.approvals} {result.approvals === 1 ? "approval" : "approvals"}
                {result.changesRequested > 0 && ` · ${result.changesRequested} requested changes`}</span><ReviewState state={result.status} />
            </div>
            {current.length > 0 ? <ReviewsList list={current} repository={repository} number={number} groupLabel="Reviews on the current SHA" />
                : <p className={styles.meta}>No review on this commit.</p>}
            {history.length > 0 && <details open className={styles.reviewHistory}>
                <summary>Review history · {history.length}</summary>
                <ReviewsList list={history} repository={repository} number={number} groupLabel="Review history" />
            </details>}
        </>}
        <ReviewRequests slug={slug} number={number} canRequest={canRequest} />
    </section>;
}

export function TaskHumanReview({ slug, pull, onOpen }) {
    const { result, error } = useReviews(slug, pull.number);
    return <div className={styles.reviewHeading} aria-label="Task Human Review">
        <strong>Human Review · PR #{pull.number}</strong>
        {result?.status ? <ReviewState state={result.status} /> : <span className={styles.meta} role="status">{error ? "Unavailable" : "Loading review…"}</span>}
        <button className={`devsphere-button ${styles.smallAction}`} type="button" onClick={() => onOpen(pull.id)}>Open PR details</button>
    </div>;
}
