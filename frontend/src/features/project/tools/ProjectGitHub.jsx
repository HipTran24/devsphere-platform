"use client";

import { useState } from "react";
import { GitBranch, GitCommit, GitPullRequest, Plus, RefreshCw, ShieldCheck, Workflow } from "lucide-react";
import EmptyState from "../../../components/ui/EmptyState";
import {
    displayDate, enumLabel, projectToolsAccess, projectToolsPath, selectHeadEvidence, toolsPost,
} from "./tools-api.js";
import {
    StructuredValue, ToolsActionError, ToolsDenied, ToolsHeading, ToolsResource, ToolsStatus, useToolsAction, useToolsResource,
} from "./tools-ui";
import styles from "./Tools.module.css";

export default function ProjectGitHub(props) {
    const access = projectToolsAccess(props.roles, props.workspaceId, props.projectId, props.userId);
    if (!access.read) return <ToolsDenied />;
    return <GitHub key={access.key} scope={projectToolsPath(props.workspaceId, props.projectId)} access={access} />;
}

function GitHub({ scope, access }) {
    const [selected, setSelected] = useState(null);
    const [connecting, setConnecting] = useState(false);
    const [notice, setNotice] = useState("");
    const repos = useToolsResource(scope, "/github/repositories");
    const current = repos.data?.find((repo) => repo.id === selected)
        ?? repos.data?.find((repo) => repo.active)
        ?? repos.data?.[0];
    const canConnect = access.manage && repos.data && !repos.data.some((repo) => repo.active);

    return (
        <main className={styles.tools} id="main-content" tabIndex={-1}>
            <ToolsHeading title="GitHub and CI" description="Trace repository activity through CI, review and the quality gate."
                actions={canConnect && !connecting && <button className={styles.primary} type="button" onClick={() => { setNotice(""); setConnecting(true); }}><Plus size={16} /> Connect repository</button>} />
            {connecting && canConnect && <ConnectRepository scope={scope} onCancel={() => setConnecting(false)}
                onSuccess={(repo) => { setSelected(repo.id); setConnecting(false); setNotice("Repository connected."); repos.refresh(); }} />}
            <p role="status" className={styles.notice}>{notice}</p>
            <ToolsResource resource={repos} label="repositories">
                {(rows) => current ? (
                    <>
                        <div className={styles.repoSelect}>
                            <label className={styles.inlineField}>Repository
                                <select value={current.id} onChange={(event) => { setSelected(event.target.value); setNotice(""); }}>
                                    {rows.map((repo) => <option key={repo.id} value={repo.id}>{repo.fullName}{!repo.active && " (disconnected)"}</option>)}
                                </select>
                            </label>
                        </div>
                        <RepositoryEvidence key={current.id} scope={scope} repository={current} canManage={access.manage}
                            onChanged={repos.refresh} onNotice={setNotice} />
                    </>
                ) : <EmptyState icon={GitBranch} compact title="No GitHub repository connected"
                    description={access.manage ? "Connect a repository from an existing GitHub App installation to start collecting evidence." : "A project manager can connect a repository."} />}
            </ToolsResource>
        </main>
    );
}

function ConnectRepository({ scope, onCancel, onSuccess }) {
    const action = useToolsAction();
    const [invalid, setInvalid] = useState(false);

    function connect(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const githubInstallationId = Number(fields.get("installation"));
        const githubRepoId = Number(fields.get("repository"));
        if (![githubInstallationId, githubRepoId].every((id) => Number.isSafeInteger(id) && id > 0)) {
            setInvalid(true);
            return;
        }
        setInvalid(false);
        const payload = {
            githubInstallationId,
            githubRepoId,
            fullName: String(fields.get("name")).trim(),
            defaultBranch: String(fields.get("branch")).trim(),
            isPrivate: fields.get("private") === "on",
        };
        action.run((signal) => toolsPost(scope, "/github/repositories", payload, signal), onSuccess);
    }

    return (
        <form className={styles.form} onSubmit={connect}>
            <h2>Connect repository</h2>
            <p>Use the IDs from an existing GitHub App installation and repository.</p>
            <div className={styles.formGrid}>
                <label>Repository name<input name="name" placeholder="owner/repository" pattern="[^\/\s]+\/[^\/\s]+" maxLength={255} required /></label>
                <label>Default branch<input name="branch" type="text" maxLength={120} pattern=".*\S.*" required /></label>
                <label>Installation ID<input name="installation" inputMode="numeric" pattern="[1-9][0-9]*" required /></label>
                <label>Repository ID<input name="repository" inputMode="numeric" pattern="[1-9][0-9]*" required /></label>
                <label className={styles.checkField}><input name="private" type="checkbox" /> Private repository</label>
            </div>
            {invalid && <p className={styles.error} role="alert">Enter valid positive numeric IDs.</p>}
            <ToolsActionError error={action.error} fallback="Could not connect the repository. Check the installation details and refresh before trying again." />
            <div className={styles.actions}>
                <button type="submit" className={styles.primary} disabled={action.pending}>{action.pending ? "Connecting…" : "Connect repository"}</button>
                <button type="button" disabled={action.pending} onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}

function RepositoryEvidence({ scope, repository, canManage, onChanged, onNotice }) {
    const [selected, setSelected] = useState(null);
    const [confirm, setConfirm] = useState(false);
    const action = useToolsAction();
    const activities = useToolsResource(scope, "/github/activities");
    const rows = activities.data?.filter((activity) => activity.repositoryId === repository.id) ?? [];
    const activity = rows.find((row) => row.id === selected) ?? rows[0];

    function change(operation) {
        onNotice("");
        action.run((signal) => toolsPost(scope, `/github/repositories/${repository.id}/${operation}`, undefined, signal),
            () => {
                onNotice(operation === "sync" ? "Repository sync complete." : "Repository disconnected.");
                onChanged();
            },
        );
    }

    return (
        <>
            <div className={styles.repositoryStatus}>
                <div>
                    <ToolsStatus value={repository.active ? "CONNECTED" : "DISCONNECTED"} tone={repository.active ? "good" : "neutral"} />
                    <span>{repository.defaultBranch ? `Branch ${repository.defaultBranch}` : "Default branch unknown"}</span>
                    <span>{repository.lastSyncedAt ? `Last synced ${displayDate(repository.lastSyncedAt)}` : "No completed sync recorded"}</span>
                </div>
                <div className={styles.actions}>
                    <button type="button" disabled={action.pending} onClick={onChanged}><RefreshCw size={15} /> Refresh evidence</button>
                    {canManage && repository.active && (
                        <>
                            <button type="button" className={styles.primary} disabled={action.pending || confirm} onClick={() => change("sync")}>{action.pending && !confirm ? "Syncing…" : "Sync repository"}</button>
                            {!confirm && <button type="button" disabled={action.pending} onClick={() => setConfirm(true)}>Disconnect</button>}
                        </>
                    )}
                </div>
            </div>
            {confirm && canManage && repository.active && (
                <div className={styles.confirmBox}>
                    <p>Disconnect this repository from the project?</p>
                    <div className={styles.actions}>
                        <button type="button" disabled={action.pending} onClick={() => change("disconnect")}>{action.pending ? "Disconnecting…" : "Confirm disconnect"}</button>
                        <button type="button" disabled={action.pending} onClick={() => setConfirm(false)}>Cancel</button>
                    </div>
                </div>
            )}
            <ToolsActionError error={action.error} fallback="Could not complete the repository action. Try again." />
            <ToolsResource resource={activities} label="repository activity">
                {() => activity ? (
                    <div className={styles.evidenceLayout}>
                        <section className={styles.evidenceActivity} aria-label="Repository activity">
                            <div className={styles.sectionHeading}><h2>Activity</h2></div>
                            <ul>{rows.map((row) => (
                                <li key={row.id}>
                                    <button type="button" aria-pressed={activity.id === row.id} onClick={() => setSelected(row.id)}>
                                        {row.prNumber ? <GitPullRequest size={17} /> : <GitCommit size={17} />}
                                        <span><strong>{row.title || (row.prNumber ? `Pull request #${row.prNumber}` : enumLabel(row.kind))}</strong>
                                            <small>{displayDate(row.happenedAt)}</small></span>
                                    </button>
                                </li>
                            ))}</ul>
                        </section>
                        <EvidenceChain key={activity.id} scope={scope} activity={activity} />
                    </div>
                ) : <EmptyState icon={GitCommit} compact title="No activity recorded for this repository" description={repository.active ? "Activity appears after a webhook or a successful sync." : "There is no recorded activity for this disconnected repository."} />}
            </ToolsResource>
        </>
    );
}

function EvidenceChain({ scope, activity }) {
    const head = activity.prHeadSha || activity.commitSha;
    const filter = activity.prNumber != null ? `?prNumber=${activity.prNumber}`
        : head ? `?headSha=${encodeURIComponent(head)}` : "";
    const ci = useToolsResource(scope, `/ci-runs${filter}`);
    const byHead = useToolsResource(scope, activity.prNumber != null && head ? `/ci-runs?headSha=${encodeURIComponent(head)}` : null);
    const reviews = useToolsResource(scope, `/code-reviews${filter}`);
    const gate = useToolsResource(scope, activity.workItemId ? `/work-items/${activity.workItemId}/quality-gate` : null);

    return (
        <ol className={styles.chain} aria-label="Evidence chain">
            <EvidenceStep icon={activity.prNumber ? GitPullRequest : GitCommit} title={activity.prNumber ? `Pull request #${activity.prNumber}` : enumLabel(activity.kind)}>
                {activity.title && <p>{activity.title}</p>}
                <div className={styles.evidenceMeta}>
                    {activity.state && <ToolsStatus value={activity.state} />}
                    <span>{displayDate(activity.happenedAt)}</span>
                    {activity.actorLogin && <span>{activity.actorLogin}</span>}
                </div>
                {head ? <p>Head SHA <code>{head}</code></p> : <p>Head SHA is unavailable.</p>}
            </EvidenceStep>
            <EvidenceStep icon={Workflow} title="CI evidence">
                <ToolsResource resource={ci} label="CI evidence">
                    {(entries) => <ToolsResource resource={byHead} label="CI evidence for the head SHA">{(additional) => (
                        <HeadEvidence activity={activity} entries={mergeEvidence(entries, additional)} label="CI run" includeUnlinked renderEntry={(run) => (
                        <>
                            <div className={styles.evidenceMeta}><ToolsStatus value={run.conclusion || run.status} /><span>{displayDate(run.completedAt || run.startedAt || run.createdAt)}</span></div>
                            {run.checks?.length > 0 && <details><summary>Checks</summary><StructuredValue value={run.checks} /></details>}
                        </>
                        )} />
                    )}</ToolsResource>}
                </ToolsResource>
            </EvidenceStep>
            <EvidenceStep icon={GitPullRequest} title="Code review">
                <ToolsResource resource={reviews} label="code reviews">
                    {(entries) => <HeadEvidence activity={activity} entries={entries} label="review" renderEntry={(review) => (
                        <>
                            <div className={styles.evidenceMeta}><ToolsStatus value={review.status} /><span>{enumLabel(review.reviewerKind)}</span><span>{displayDate(review.completedAt || review.createdAt)}</span></div>
                            {review.summary && <p>{review.summary}</p>}
                            {review.findings?.length > 0 && <details><summary>Findings</summary><StructuredValue value={review.findings} /></details>}
                        </>
                    )} />}
                </ToolsResource>
            </EvidenceStep>
            <EvidenceStep icon={ShieldCheck} title="Quality gate">
                <ToolsResource resource={gate} label="quality gate">
                    {(value) => {
                        if (!value) return <p>No work item is linked to this activity.</p>;
                        if (activity.prNumber && value.prNumber && value.prNumber !== activity.prNumber) {
                            return <p className={styles.warning}>The current work-item gate evaluates pull request #{value.prNumber}.</p>;
                        }
                        if (head && value.headSha && value.headSha.toLowerCase() !== head.toLowerCase()) {
                            return <p className={styles.warning}>The current work-item gate evaluates a different head SHA.</p>;
                        }
                        return <>
                            {(!head || !value.headSha) && <p className={styles.warning}>The work-item gate could not be matched to this activity by head SHA.</p>}
                            <ToolsStatus value={value.status} />
                            {value.details && <p>{value.details}</p>}
                            {value.blockers?.length > 0 && <StructuredValue value={value.blockers} />}
                        </>;
                    }}
                </ToolsResource>
            </EvidenceStep>
        </ol>
    );
}

function EvidenceStep({ icon: Icon, title, children }) {
    return <li><span className={styles.chainIcon}><Icon size={17} aria-hidden="true" /></span><div><h3>{title}</h3>{children}</div></li>;
}

function mergeEvidence(first = [], second = []) {
    return [...new Map([...first, ...second].map((entry) => [entry.id, entry])).values()];
}

function HeadEvidence({ activity, entries, label, includeUnlinked, renderEntry }) {
    const { matches, mismatched } = selectHeadEvidence(activity, entries ?? [], { includeUnlinked });
    if (!activity.prHeadSha && !activity.commitSha) return <p>A head SHA is required to match evidence.</p>;
    return (
        <>
            {matches.length === 0 && <p>No {label} is available for this head SHA.</p>}
            {mismatched && <p className={styles.warning}>Recorded {label} evidence also exists for a different head SHA.</p>}
            {matches.length > 0 && <ul className={styles.evidenceEntries}>{matches.map((entry) => <li key={entry.id}>{renderEntry(entry)}</li>)}</ul>}
        </>
    );
}
