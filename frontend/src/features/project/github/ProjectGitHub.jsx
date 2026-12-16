import { ArrowUpRight, GitBranch, GitPullRequest, RefreshCw, Search, Workflow } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { activityStatus, activityUrl, requestGitHub } from "./github-api";
import GitHubDetails from "./GitHubDetails";
import GitHubAccount from "./GitHubAccount";
import { gitHubTime } from "./GitHubDate";
import styles from "./ProjectGitHub.module.css";

const tabs = { activity: "Activity", pulls: "Pull requests", ci: "CI runs", unlinked: "Unlinked activity" };
const labels = { branch: "Branch", commit: "Commit", pr: "Pull request", workflow: "Workflow", job: "Job", check: "Check" };
const activityStatuses = ["pushed", "open", "closed", "merged"];
const ciStatuses = ["queued", "in_progress", "success", "failure", "cancelled", "skipped", "timed_out", "action_required", "neutral"];

function RepositorySetup({ slug, repository, onSave }) {
    const [repositories, setRepositories] = useState([]);
    const [workflows, setWorkflows] = useState([]);
    const [name, setName] = useState(repository?.name ?? "");
    const [workflow, setWorkflow] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    async function loadRepositories() {
        setPending(true);
        setError("");
        try {
            if (repository) await loadWorkflows(repository.name);
            else setRepositories(await requestGitHub(slug, { resource: "repositories" }));
        } catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }

    async function loadWorkflows(value) {
        setName(value);
        setWorkflow("");
        setWorkflows([]);
        if (!value) return;
        setPending(true);
        setError("");
        try { setWorkflows(await requestGitHub(slug, { resource: "repositories", repository: value })); }
        catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }

    async function save(event) {
        event.preventDefault();
        setPending(true);
        setError("");
        try {
            onSave(await requestGitHub(slug, { resource: "repository", body: { repository: name, workflowId: Number(workflow) } }));
        } catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }

    return <form className={styles.setup} onSubmit={save}>
        {!repositories.length && !workflows.length && <button type="button" className="devsphere-button" disabled={pending} onClick={loadRepositories}>
            {pending ? "Loading…" : repository ? "Change required workflow" : "Find repositories"}
        </button>}
        {!repository && repositories.length > 0 && <label>Repository
            <select value={name} onChange={(event) => loadWorkflows(event.target.value)} disabled={pending}>
                <option value="">Choose a repository</option>
                {repositories.map((entry) => <option key={entry.id} value={entry.name}>{entry.name}</option>)}
            </select>
        </label>}
        {(workflows.length > 0 || (!repository && name && !pending)) && <label>Required workflow
            <select value={workflow} onChange={(event) => setWorkflow(event.target.value)} disabled={pending || !workflows.length}>
                <option value="">{workflows.length ? "Choose a workflow" : "No active workflows"}</option>
                {workflows.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
        </label>}
        {workflows.length > 0 && <button className="devsphere-button devsphere-button-primary" disabled={pending || !workflow}>
            {repository ? "Save workflow" : "Connect repository"}
        </button>}
        {error && <p className={styles.error} role="alert">{error}</p>}
    </form>;
}

function LinkActivity({ slug, activity, tasks, onSave }) {
    const [taskId, setTaskId] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    async function save(event) {
        event.preventDefault();
        setPending(true);
        setError("");
        try { onSave(await requestGitHub(slug, { resource: "link", body: { activityId: activity.id, taskId } })); }
        catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }
    return <form className={styles.linkForm} onSubmit={save}>
        <select aria-label={`Task for ${activity.title}`} value={taskId} onChange={(event) => setTaskId(event.target.value)} disabled={pending}>
            <option value="">Choose a task</option>
            {tasks.map((task) => <option key={task.id} value={task.id}>{task.key} · {task.title}</option>)}
        </select>
        <button className="devsphere-button" disabled={!taskId || pending}>Link task</button>
        {error && <p className={styles.error} role="alert">{error}</p>}
    </form>;
}

export function GitHubActivityList({ items, repository, slug, tasks, onSave, onOpen, showLinkIssue }) {
    return <ul className={styles.list}>
        {items.map(({ activity, task, linkType, linkIssue }) => <li key={activity.id}>
            <div className={styles.activity}>
                <div>
                    <a className={styles.activityTitle} href={activityUrl(repository, activity)} target="_blank" rel="noreferrer">
                        {activity.kind === "pr" && `#${activity.number} `}{activity.title}<ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                    <span className={styles.meta}>{labels[activity.kind]}{activity.branch && ` · ${activity.branch}`}
                        {activity.sha && <> · <code title={activity.sha}>{activity.sha.slice(0, 7)}</code></>}
                    </span>
                </div>
                <div className={styles.rowActions}>
                    <span className={styles.badge} data-status={activity.conclusion || activity.status}>{activityStatus(activity)}</span>
                    {onOpen && ["commit", "pr", "workflow", "job"].includes(activity.kind) && <button className={`devsphere-button ${styles.smallAction}`}
                        type="button" aria-label={`View details for ${activity.title}`} onClick={() => onOpen(activity.id)}>Details</button>}
                </div>
            </div>
            {task && <Link className={styles.task} href={`/w/${encodeURIComponent(slug)}/projects?section=backlog&task=${encodeURIComponent(task.id)}&focus=details`}>
                {task.key} · {task.title} <small>{linkType === "manual" ? "Manually linked" : "Auto-linked"}</small>
            </Link>}
            {!task && showLinkIssue && <p className={styles.meta}>{linkIssue ?? "No linked task"}</p>}
            {!task && tasks?.length > 0 && <LinkActivity slug={slug} activity={activity} tasks={tasks} onSave={onSave} />}
        </li>)}
    </ul>;
}

function RepositorySync({ slug, health, canManage, onFinish }) {
    const [progress, setProgress] = useState(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const sync = progress?.sync ?? health?.sync;
    const running = sync?.status === "running";
    useEffect(() => {
        if (!running) return;
        const controller = new AbortController();
        let timer;
        async function poll() {
            try {
                const result = await requestGitHub(slug, { resource: "health", signal: controller.signal });
                if (controller.signal.aborted) return;
                setProgress(result);
                setError("");
                if (result.sync?.status === "running") timer = setTimeout(poll, 2000);
                else onFinish();
            } catch (failure) {
                if (controller.signal.aborted) return;
                setError(failure.message);
                timer = setTimeout(poll, 5000);
            }
        }
        timer = setTimeout(poll, 1500);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [slug, running, onFinish]);

    async function synchronize() {
        setPending(true);
        setError("");
        try {
            const result = await requestGitHub(slug, { resource: "sync", method: "POST" });
            setProgress(result);
            if (result.sync?.status !== "running") onFinish();
        } catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }

    const webhookAt = [health?.lastWebhookAt, progress?.lastWebhookAt].filter(Boolean).toSorted().at(-1);
    return <div className={styles.health} aria-label="Integration health">
        <div>
            <strong>Last webhook</strong>
            <span>{webhookAt ? gitHubTime(webhookAt) : (health?.webhookConfigured === false ? "Webhook secret missing" : "No active delivery received yet")}</span>
        </div>
        <div aria-live="polite">
            <strong>Last sync{sync?.finishedAt && ` · ${gitHubTime(sync.finishedAt)}`}</strong>
            <span>{running ? "Sync in progress…" : sync?.status === "success"
                ? `${sync.pullRequests} pull request${sync.pullRequests === 1 ? "" : "s"} · ${sync.workflowRuns} workflow run${sync.workflowRuns === 1 ? "" : "s"}${sync.limited ? " · Recent activity limit reached" : ""}`
                : sync?.status === "failed" ? "Sync failed" : "No sync run yet"}</span>
        </div>
        {canManage && <button className="devsphere-button" type="button" disabled={pending || running} onClick={synchronize}>
            <RefreshCw size={14} aria-hidden="true" /> {pending || running ? "Syncing…" : "Sync now"}
        </button>}
        {(error || sync?.error) && <p className={styles.error} role="alert">{error || sync.error}</p>}
    </div>;
}

function RepositoryOperations({ slug, revision }) {
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [retrying, setRetrying] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { resource: "operations", signal: controller.signal }).then((result) => {
            if (!controller.signal.aborted) { setData(result); setError(""); }
        }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
        return () => controller.abort();
    }, [slug, revision]);
    async function retry(deliveryId) {
        setRetrying(deliveryId);
        setError("");
        try {
            const response = await requestGitHub(slug, { resource: "delivery-retry", method: "POST", body: { deliveryId } });
            setData((previous) => ({ ...previous, history: response.history }));
        } catch (failure) { setError(failure.message); }
        finally { setRetrying(""); }
    }
    return <details className={styles.detailGroup}>
        <summary>Installation and activity history</summary>
        {data?.installationUrl && <a href={data.installationUrl} className={styles.task} target="_blank" rel="noreferrer">Install or manage GitHub App <ArrowUpRight size={13} /></a>}
        {data?.installation && <div className={styles.repoFacts}>
            <div><span>Installation state</span><strong>{data.installation.status.replaceAll("_", " ")}</strong></div>
            {!!Object.keys(data.installation.permissions ?? {}).length && <div><span>Repository permissions</span>
                {Object.entries(data.installation.permissions).map(([name, access]) => <span key={name}>{name.replaceAll("_", " ")} · {access}</span>)}
            </div>}
        </div>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {data?.history?.length ? <ul className={styles.list}>
            {data.history.map((entry) => <li key={entry.id}>
                <div className={styles.activity}>
                    <strong>{entry.kind.replaceAll("_", " ")}</strong><span>{entry.status} · {gitHubTime(entry.at)}</span>
                </div>
                {entry.error && <p className={styles.error}>{entry.error}</p>}
                {entry.status === "failed" && entry.kind !== "sync" && <button className="devsphere-button" type="button"
                    disabled={Boolean(retrying)} onClick={() => retry(entry.id)}>Retry delivery</button>}
            </li>)}
        </ul> : data && <p className={styles.meta}>No recorded deliveries or sync jobs yet.</p>}
    </details>;
}

export default function ProjectGitHub({ slug, canManage, accountResult }) {
    const [data, setData] = useState(null);
    const [tab, setTab] = useState("activity");
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(1);
    const [selection, setSelection] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const [settled, setSettled] = useState(-1);
    const [loadedQuery, setLoadedQuery] = useState("");
    const [error, setError] = useState("");
    const refresh = useCallback(() => setAttempt((value) => value + 1), []);
    const query = JSON.stringify([tab, search, status, page]);
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { tab, search, status, page, signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            setData(result);
            setLoadedQuery(query);
            setError("");
            setSettled(attempt);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setError(failure.message);
            setSettled(attempt);
        });
        return () => controller.abort();
    }, [slug, attempt, tab, search, status, page, query]);

    const repository = data?.repository;
    const canConfigure = canManage && data?.configured;
    const changingQuery = loadedQuery !== query;
    const visible = changingQuery ? [] : data?.items ?? [];
    const counts = data?.page?.counts;
    const options = tab === "ci" ? ciStatuses : tab === "pulls" ? activityStatuses.slice(1) : activityStatuses;

    return <main className={styles.page} aria-labelledby="project-github-title">
        <header className={styles.heading}>
            <div><h1 id="project-github-title">GitHub &amp; CI</h1><p>Track repository activity, pull requests and checks linked to project tasks.</p></div>
            <button className="devsphere-button" type="button" disabled={settled !== attempt} onClick={refresh}>
                <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
        </header>
        {settled !== attempt && <p className={styles.empty} role="status">Loading GitHub activity…</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        <section className={styles.panel} aria-label="Repository connection">
            <div className={styles.heading}>
                <h2><GitBranch size={17} aria-hidden="true" /> Repository</h2>
                {data && <span className={styles.badge} data-status={repository ? (data.configured ? "success" : "failure") : ""}>
                    {repository ? (data.configured ? "Connected" : "Check configuration") : data.configured ? "Ready to connect" : "Not configured"}
                </span>}
            </div>
            {repository ? <div className={styles.repoFacts}>
                <div><span>Connected repository</span><a href={`https://github.com/${repository.name}`} target="_blank" rel="noreferrer">{repository.name} <ArrowUpRight size={13} aria-hidden="true" /></a></div>
                <div><span>Required workflow</span><strong>{repository.workflowName}</strong></div>
            </div> : data && <p>{data.configured ? "Choose an authorized repository and a workflow for code handoff."
                : "An administrator needs to authorize a GitHub App installation for this project."}</p>}
            {repository && <RepositorySync slug={slug} health={data.health} canManage={canConfigure} onFinish={refresh} />}
            {canManage && <RepositoryOperations slug={slug} revision={attempt} />}
            {repository && <GitHubAccount slug={slug} result={accountResult} />}
            {canConfigure && <RepositorySetup key={`${repository?.id}:${repository?.workflowId}`} slug={slug} repository={repository} onSave={refresh} />}
        </section>
        <section className={styles.panel} aria-label="Repository activity">
            <div className={styles.tabs} role="group" aria-label="Activity view">
                {Object.entries(tabs).map(([value, label]) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => {
                    if (tab === value) return;
                    setTab(value);
                    setStatus("");
                    setPage(1);
                }}>
                    {label}{counts && <span>{counts[value]}</span>}
                </button>)}
            </div>
            {repository && <div className={styles.filters}>
                <form onSubmit={(event) => {
                    event.preventDefault();
                    setSearch(new FormData(event.currentTarget).get("search").trim());
                    setPage(1);
                }}>
                    <input name="search" type="search" aria-label="Search GitHub activity" placeholder="Task key, PR number or SHA" maxLength={120} />
                    <button className="devsphere-button" type="submit"><Search size={14} aria-hidden="true" /> Search</button>
                </form>
                <label>Status <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
                    <option value="">All statuses</option>
                    {options.map((option) => <option key={option} value={option}>{option.replaceAll("_", " ")}</option>)}
                </select></label>
            </div>}
            {repository && changingQuery ? <p className={styles.empty} role="status">{error ? "This activity view is unavailable." : "Loading activity…"}</p>
                : repository && visible.length ? <GitHubActivityList items={visible} repository={repository} slug={slug}
                tasks={tab === "unlinked" ? data.tasks : undefined} showLinkIssue={tab === "unlinked"} onSave={refresh} onOpen={setSelection} />
                : <p className={styles.empty}>{tab === "ci" ? <Workflow size={19} aria-hidden="true" /> : <GitPullRequest size={19} aria-hidden="true" />}
                    {repository ? (search || status ? "No activity matches these filters." : `No ${tabs[tab].toLowerCase()} received yet.`)
                        : "Repository activity will appear after you connect GitHub."}</p>}
            {!changingQuery && data?.page?.total > 0 && <nav className={styles.pagination} aria-label="Activity pagination">
                <span>Page {data.page.current} of {data.page.pages} · {data.page.total} results</span>
                <button type="button" className="devsphere-button" disabled={data.page.current <= 1} onClick={() => setPage(data.page.current - 1)}>Previous</button>
                <button type="button" className="devsphere-button" disabled={data.page.current >= data.page.pages} onClick={() => setPage(data.page.current + 1)}>Next</button>
            </nav>}
        </section>
        {selection && <GitHubDetails key={selection} slug={slug} selection={selection} onClose={() => setSelection(null)} />}
    </main>;
}
