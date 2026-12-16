import { ArrowUpRight, GitBranch, GitPullRequest, RefreshCw, Workflow } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { activityStatus, activityUrl, requestGitHub } from "./github-api";
import styles from "./ProjectGitHub.module.css";

const tabs = ["Activity", "Pull requests", "CI runs", "Unlinked activity"];
const labels = { branch: "Branch", commit: "Commit", pr: "Pull request", workflow: "Workflow", job: "Job", check: "Check" };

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

export function GitHubActivityList({ items, repository, slug, tasks, onSave }) {
    return <ul className={styles.list}>
        {items.map(({ activity, task, linkType }) => <li key={activity.id}>
            <div className={styles.activity}>
                <div>
                    <a className={styles.activityTitle} href={activityUrl(repository, activity)} target="_blank" rel="noreferrer">
                        {activity.kind === "pr" && `#${activity.number} `}{activity.title}<ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                    <span className={styles.meta}>{labels[activity.kind]}{activity.branch && ` · ${activity.branch}`}
                        {activity.sha && <> · <code title={activity.sha}>{activity.sha.slice(0, 7)}</code></>}
                    </span>
                </div>
                <span className={styles.badge} data-status={activity.conclusion || activity.status}>{activityStatus(activity)}</span>
            </div>
            {task && <Link className={styles.task} href={`/w/${encodeURIComponent(slug)}/projects?section=backlog&task=${encodeURIComponent(task.id)}&focus=details`}>
                {task.key} · {task.title} <small>{linkType === "manual" ? "Manually linked" : "Auto-linked"}</small>
            </Link>}
            {!task && tasks?.length > 0 && <LinkActivity slug={slug} activity={activity} tasks={tasks} onSave={onSave} />}
        </li>)}
    </ul>;
}

export default function ProjectGitHub({ slug, canManage }) {
    const [data, setData] = useState(null);
    const [tab, setTab] = useState("Activity");
    const [attempt, setAttempt] = useState(0);
    const [settled, setSettled] = useState(-1);
    const [error, setError] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            setData(result);
            setError("");
            setSettled(attempt);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setError(failure.message);
            setSettled(attempt);
        });
        return () => controller.abort();
    }, [slug, attempt]);

    const repository = data?.repository;
    const canConfigure = canManage && data?.configured;
    const activity = data?.items.filter(({ activity }) => ["branch", "commit", "pr"].includes(activity.kind)) ?? [];
    const unlinked = activity.filter(({ task }) => !task);
    const pullRequests = activity.filter(({ activity }) => activity.kind === "pr");
    const ci = data?.items.filter(({ activity }) => ["workflow", "job", "check"].includes(activity.kind)) ?? [];
    const visible = { Activity: activity, "Pull requests": pullRequests, "CI runs": ci, "Unlinked activity": unlinked }[tab];
    const counts = [activity.length, pullRequests.length, ci.length, unlinked.length];

    return <main className={styles.page} aria-labelledby="project-github-title">
        <header className={styles.heading}>
            <div><h1 id="project-github-title">GitHub &amp; CI</h1><p>Track repository activity, pull requests and checks linked to project tasks.</p></div>
            <button className="devsphere-button" type="button" disabled={settled !== attempt} onClick={() => setAttempt((value) => value + 1)}>
                <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
        </header>
        {settled !== attempt && <p className={styles.empty} role="status">Loading GitHub activity…</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        <section className={styles.panel} aria-label="Repository connection">
            <div className={styles.heading}>
                <h2><GitBranch size={17} aria-hidden="true" /> Repository</h2>
                {data && <span className={styles.badge} data-status={repository ? "success" : ""}>
                    {repository ? "Connected" : data.configured ? "Ready to connect" : "Not configured"}
                </span>}
            </div>
            {repository ? <div className={styles.repoFacts}>
                <div><span>Connected repository</span><a href={`https://github.com/${repository.name}`} target="_blank" rel="noreferrer">{repository.name} <ArrowUpRight size={13} aria-hidden="true" /></a></div>
                <div><span>Required workflow</span><strong>{repository.workflowName}</strong></div>
            </div> : data && <p>{data.configured ? "Choose an authorized repository and a workflow for code handoff."
                : "An administrator needs to authorize a GitHub App installation for this project."}</p>}
            {canConfigure && <RepositorySetup key={`${repository?.id}:${repository?.workflowId}`} slug={slug} repository={repository} onSave={setData} />}
        </section>
        <section className={styles.panel} aria-label="Repository activity">
            <div className={styles.tabs} role="group" aria-label="Activity view">
                {tabs.map((label, index) => <button key={label} type="button" aria-pressed={tab === label} onClick={() => setTab(label)}>
                    {label}{repository && <span>{counts[index]}</span>}
                </button>)}
            </div>
            {repository && visible.length ? <GitHubActivityList items={visible} repository={repository} slug={slug}
                tasks={tab === "Unlinked activity" && canManage ? data.tasks : undefined} onSave={setData} />
                : <p className={styles.empty}>{tab === "CI runs" ? <Workflow size={19} aria-hidden="true" /> : <GitPullRequest size={19} aria-hidden="true" />}
                    {repository ? `No ${tab.toLowerCase()} received yet.` : "Repository activity will appear after you connect GitHub."}</p>}
        </section>
    </main>;
}
