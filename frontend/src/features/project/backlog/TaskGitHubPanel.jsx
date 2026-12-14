import { ArrowUpRight, ChevronRight } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { canEditTaskGitHub, readTaskGitHub, remainingGitHubDemoDelay } from "./task-github";
import { PullRequestField } from "./TaskReviewControls";
import reviewStyles from "./TaskReviewControls.module.css";
import styles from "./TaskGitHubPanel.module.css";

export default function TaskGitHubPanel({ item, permissions, onChange }) {
    const github = readTaskGitHub(item);
    const canEdit = canEditTaskGitHub(item, permissions);
    const [linking, setLinking] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const passed = github?.checks.filter(({ status }) => status === "Passed").length ?? 0;
    const checkStatus = github?.checks.some(({ status }) => status === "Failed") ? "Failed"
        : github?.checks.length === passed ? "Passed" : "Running";
    const runningPullRequest = canEdit && !linking && !pending && github?.state === "running" ? github.pullRequest : null;
    const readyAt = item.githubDemo?.readyAt;

    const completeChecks = useEffectEvent(async (pullRequest) => {
        try {
            const message = await onChange("completeChecks", pullRequest);
            if (message) setError(message);
        } catch {
            setError("The PR checks could not be updated. Open the work item again to retry.");
        }
    });

    useEffect(() => {
        if (!runningPullRequest) return;
        const timer = setTimeout(() => completeChecks(runningPullRequest), remainingGitHubDemoDelay(readyAt));
        return () => clearTimeout(timer);
    }, [readyAt, runningPullRequest]);

    async function savePullRequest(value) {
        if (pending) return;
        setPending(true);
        setError("");
        try {
            const message = await onChange("link", value);
            if (message) setError(message);
            else setLinking(false);
        } catch {
            setError("The pull request could not be saved. Try again.");
        } finally {
            setPending(false);
        }
    }

    function openForm() {
        setError("");
        setLinking(true);
    }

    const showForm = canEdit && linking;

    return (
        <section className={styles.panel} aria-label="GitHub & CI" aria-busy={pending}>
            {showForm ? (
                <form className={styles.linkForm} onSubmit={(event) => {
                    event.preventDefault();
                    savePullRequest(new FormData(event.currentTarget).get("pullRequest"));
                }}>
                    <PullRequestField criteria={item.acceptanceCriteria ?? []} disabled={pending} error={error}
                        placeholder="https://github.com/owner/repo/pull/42"
                        initialUrl={github?.pullRequest ?? item.reviewEvidence?.pullRequest ?? ""} />
                    <div className={reviewStyles.actions}>
                        <button type="button" className={`devsphere-button ${reviewStyles.ghostAction}`} disabled={pending}
                            onClick={() => { setLinking(false); setError(""); }}>Cancel</button>
                        <button type="submit" className={`devsphere-button ${reviewStyles.whiteAction}`} disabled={pending}>Save</button>
                    </div>
                </form>
            ) : github ? (
                <>
                    <div className={styles.pullRequest}>
                        <div className={styles.pullRequestInfo}>
                            <strong>{github.label}</strong>
                            <span className={styles.prStatus}>{github.pullRequestStatus || "Previously reported"}</span>
                        </div>
                        <a className={styles.openLink} href={github.pullRequest} target="_blank" rel="noreferrer">
                            Open PR <ArrowUpRight size={14} aria-hidden="true" />
                        </a>
                    </div>
                    {github.checks.length ? <details className={styles.checks} data-status={checkStatus}>
                        <summary>
                            <span className={styles.checksProgress}>
                                <span className={styles.checksCount}><strong>{passed}/{github.checks.length}</strong> checks passed</span>
                                <progress value={passed} max={github.checks.length} aria-hidden="true" />
                            </span>
                            <span className={styles.checksResult}>
                                <span className={styles.checksStatus}>{checkStatus}</span>
                                <ChevronRight size={14} aria-hidden="true" />
                            </span>
                        </summary>
                        <ul>
                            {github.checks.map(({ name, status }) => <li key={name}>
                                <span>{name}</span><span data-status={status}>{status}</span>
                            </li>)}
                        </ul>
                        {github.state === "ready" && github.submitted && <p className={styles.note}>Technical checks passed</p>}
                    </details> : <p className={styles.note}>PR and checks were reported manually in an earlier submission.</p>}
                    {canEdit && <div className={`${reviewStyles.actions} ${styles.prActions}`}>
                        <button type="button" className={`devsphere-button ${reviewStyles.ghostAction}`} disabled={pending}
                            onClick={openForm}>Change PR</button>
                    </div>}
                </>
            ) : (
                <div className={styles.actions}>
                    <span className={styles.note}>No pull request linked</span>
                    {canEdit && <div className={reviewStyles.actions}>
                        <button type="button" className={`devsphere-button ${reviewStyles.whiteAction}`} disabled={pending}
                            onClick={openForm}>Link PR</button>
                    </div>}
                </div>
            )}
            {!showForm && error && <p className={reviewStyles.error} role="alert">{error}</p>}
        </section>
    );
}
