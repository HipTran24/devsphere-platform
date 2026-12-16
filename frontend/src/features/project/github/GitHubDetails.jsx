import { ArrowLeft, ArrowUpRight, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { activityStatus, activityUrl, requestGitHub } from "./github-api";
import { gitHubTime } from "./GitHubDate";
import { GitHubHumanReview } from "./GitHubHumanReview";
import { GitHubQualityGate } from "./GitHubQualityGate";
import { GitHubAiReview } from "./GitHubAiReview";
import styles from "./ProjectGitHub.module.css";

function JobList({ jobs, repository, number }) {
    if (!jobs.length) return <p className={styles.empty}>No jobs received for this run.</p>;
    return <ul className={styles.list} aria-label="Workflow jobs">
        {jobs.map((job) => <li key={job.id}>
            <div className={styles.activity}><div><strong>{job.name}</strong>
                <span className={styles.meta}>{gitHubTime(job.startedAt)}{job.completedAt && ` → ${gitHubTime(job.completedAt)}`}</span></div>
                <span className={styles.badge} data-status={job.conclusion || job.status}>{activityStatus(job)}</span>
            </div>
            <a className={styles.task} href={`https://github.com/${repository.name}/actions/runs/${number}${job.githubId ? `/job/${job.githubId}` : ""}`}
                target="_blank" rel="noreferrer">Open logs on GitHub <ArrowUpRight size={13} aria-hidden="true" /></a>
        </li>)}
    </ul>;
}

function Artifact({ slug, repository, number, attempt, artifact }) {
    const [summary, setSummary] = useState(null);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    async function read() {
        setError("");
        setLoading(true);
        try { setSummary(await requestGitHub(slug, { resource: "run", number, attempt, artifactId: artifact.id })); }
        catch (failure) { setError(failure.message); }
        finally { setLoading(false); }
    }
    return <li>
        <div className={styles.activity}>
            {!artifact.expired ? <a href={`https://github.com/${repository.name}/actions/runs/${number}/artifacts/${artifact.id}`} target="_blank" rel="noreferrer">{artifact.name}</a>
                : <span>{artifact.name}</span>}
            <span className={styles.meta}>{artifact.expired ? "Expired" : `${Math.ceil(artifact.size / 1024)} KB`}</span>
        </div>
        {!artifact.expired && <button className={`devsphere-button ${styles.smallAction}`} type="button" disabled={loading} onClick={read}>
            {loading ? "Reading report…" : "Read test, coverage or lint summary"}
        </button>}
        {summary && <div className={styles.meta} role="status">
            {summary.tests != null && <p>{summary.tests} tests · {summary.failures} failed · {summary.errors} errors · {summary.skipped} skipped</p>}
            {summary.linesCovered != null && <p>{summary.linesCovered} covered lines · {summary.linesMissed} missed</p>}
            {summary.lintErrors != null && <p>{summary.lintErrors} lint errors · {summary.lintWarnings} warnings</p>}
            {summary.checkstyleFindings != null && <p>Checkstyle · {summary.checkstyleFindings} findings</p>}
            {summary.spotbugsFindings != null && <p>SpotBugs · {summary.spotbugsFindings} findings</p>}
            {summary.semgrepFindings != null && <p>Semgrep · {summary.semgrepFindings} findings</p>}
            {[summary.tests, summary.linesCovered, summary.lintErrors, summary.checkstyleFindings, summary.spotbugsFindings,
                summary.semgrepFindings].every((value) => value == null) && <p>No supported report in this artifact.</p>}
        </div>}
        {error && <p className={styles.error} role="alert">{error}</p>}
    </li>;
}

function RunResults({ details, slug }) {
    const { repository, item } = details;
    const { number, attempt } = item.activity;
    const [live, setLive] = useState(null);
    const [error, setError] = useState("");
    const [retryCount, setRetryCount] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { resource: "run", number, attempt, signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            setLive(result);
            setError("");
        }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
        return () => controller.abort();
    }, [slug, number, attempt, retryCount]);
    const jobs = live?.jobs.map((job) => ({ ...job, githubId: job.id })) ?? details.jobs.map(({ activity }) => ({
        id: activity.id, name: activity.title, status: activity.status, conclusion: activity.conclusion, startedAt: activity.updatedAt,
    }));
    return <>
        <section className={styles.detailGroup} aria-label="Jobs">
            <h3>Jobs</h3>
            <JobList jobs={jobs} repository={repository} number={number} />
        </section>
        <section className={styles.detailGroup} aria-label="Artifacts">
            <h3>Artifacts</h3>
            {error ? <div><p className={styles.error}>{error}</p><button type="button" className="devsphere-button"
                onClick={() => { setError(""); setRetryCount((value) => value + 1); }}>Retry GitHub request</button></div>
                : !live ? <p className={styles.meta} role="status">Loading jobs and artifacts…</p>
                : live.artifacts.length ? <ul className={styles.list}>
                    {live.artifacts.map((artifact) => <Artifact key={artifact.id} artifact={artifact} repository={repository} slug={slug} number={number} attempt={attempt} />)}
                </ul> : <p className={styles.meta}>This run has no published artifacts.</p>}
        </section>
    </>;
}

function WorkflowList({ name, items, onOpen, empty }) {
    return <section className={styles.detailGroup} aria-label={name}>
        <h3>{name}</h3>
        {items.length ? <ul className={styles.list}>{items.map(({ activity }) => <li key={activity.id}>
            <div className={styles.activity}><div><button type="button" className={styles.detailLink} onClick={() => onOpen(activity.id)}>
                {activity.title} · Run #{activity.number}</button><span className={styles.meta}><code>{activity.sha.slice(0, 12)}</code>
                    {` · Attempt ${activity.attempt} · ${gitHubTime(activity.updatedAt)}`}</span></div>
                <span className={styles.badge} data-status={activity.conclusion || activity.status}>{activityStatus(activity)}</span>
            </div>
        </li>)}</ul> : <p className={styles.meta}>{empty}</p>}
    </section>;
}

export default function GitHubDetails({ slug, selection, onClose }) {
    const id = useId();
    const dialog = useRef(null);
    const [activityId, setActivityId] = useState(selection);
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState(null);
    const [error, setError] = useState(null);
    useEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { resource: "details", activityId, signal: controller.signal }).then((details) => {
            if (!controller.signal.aborted) setResult({ activityId, details });
        }).catch((failure) => { if (!controller.signal.aborted) setError({ activityId, message: failure.message }); });
        return () => controller.abort();
    }, [slug, activityId, revision]);

    const details = result?.activityId === activityId ? result.details : null;
    const activity = details?.item.activity;
    const task = details?.item.task;
    return <dialog ref={dialog} className={styles.details} aria-labelledby={id} onClose={(event) => event.stopPropagation()} onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
    }}
        onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <div className={styles.detailFrame}>
            <header className={styles.detailHeader}>
                <div>
                    {selection !== activityId && <button type="button" className={styles.detailLink} onClick={() => setActivityId(selection)}>
                        <ArrowLeft size={14} aria-hidden="true" /> Back to pull request</button>}
                    <h2 id={id}>{activity ? `${activity.kind === "pr" ? `PR #${activity.number} · ` : ""}${activity.title}` : "GitHub details"}</h2>
                </div>
                <button className="devsphere-button" type="button" aria-label="Close GitHub details" onClick={onClose}><X size={17} /></button>
            </header>
            <div className={styles.detailBody}>
                {error?.activityId === activityId ? <p className={styles.error} role="alert">{error.message}</p>
                    : !activity ? <p className={styles.empty} role="status">Loading GitHub details…</p> : <>
                    <dl className={styles.detailFacts}>
                        <div><dt>{activity.kind === "pr" ? "Current head SHA" : "Commit SHA"}</dt><dd><code>{activity.sha}</code></dd></div>
                        <div><dt>Status</dt><dd><span className={styles.badge} data-status={activity.conclusion || activity.status}>{activityStatus(activity)}</span></dd></div>
                        <div><dt>Task</dt><dd>{task ? <Link href={`/w/${encodeURIComponent(slug)}/projects?section=backlog&task=${encodeURIComponent(task.id)}&focus=details`}>
                            {task.key} · {task.title}</Link> : "Unlinked"}</dd></div>
                        <div><dt>Updated</dt><dd>{gitHubTime(activity.updatedAt)}</dd></div>
                        {activity.kind === "workflow" && <div><dt>Run</dt><dd>#{activity.number} · Attempt {activity.attempt}</dd></div>}
                    </dl>
                    <a className={styles.task} href={activityUrl(details.repository, activity)} target="_blank" rel="noreferrer">Open on GitHub <ArrowUpRight size={13} /></a>
                    {["pr", "commit"].includes(activity.kind) &&
                        <GitHubAiReview key={`${activity.id}:${activity.sha}`} slug={slug} activity={activity}
                            onReview={() => setRevision((value) => value + 1)} />}
                    {activity.kind === "pr" && <>
                        <GitHubHumanReview key={`${activity.number}:${activity.sha}`} slug={slug} repository={details.repository} number={activity.number}
                            canRequest={activity.status === "open"} onRefresh={() => setRevision((value) => value + 1)} />
                        <GitHubQualityGate key={`${activity.number}:${activity.sha}:${revision}`} slug={slug} number={activity.number} sha={activity.sha} />
                        <WorkflowList name="Checks on the current SHA" items={details.currentRuns} onOpen={setActivityId} empty="No CI run received for this SHA." />
                        {details.olderRuns.length > 0 && <WorkflowList name="Checks on older SHAs" items={details.olderRuns} onOpen={setActivityId} />}
                    </>}
                    {activity.kind === "workflow" && <RunResults key={`${activity.number}:${activity.attempt}`} slug={slug} details={details} />}
                </>}
            </div>
        </div>
    </dialog>;
}
