"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, GitBranch, GitCommit, GitPullRequest, Plus, RefreshCw, Search, ShieldCheck, Workflow, X } from "lucide-react";
import EmptyState from "../../../components/ui/EmptyState";
import { apiFetch } from "../../../lib/api-client";
import { activityTabs, buildActivityPage, evidenceUrl, repositoryUrl } from "../github/live-activity.js";
import { projectHref } from "../project-routes.js";
import github from "../github/ProjectGitHub.module.css";
import {
    displayDate, enumLabel, projectToolsAccess, projectToolsPath, selectHeadEvidence, toolsPost,
} from "./tools-api.js";
import {
    StructuredValue, ToolsActionError, ToolsDenied, ToolsResource, ToolsStatus, useToolsAction, useToolsResource,
} from "./tools-ui";
import styles from "./Tools.module.css";

export default function ProjectGitHub(props) {
    const access = projectToolsAccess(props.roles, props.workspaceId, props.projectId, props.userId);
    if (!access.read) return <ToolsDenied />;
    return <GitHub key={access.key} scope={projectToolsPath(props.workspaceId, props.projectId)}
        access={access} slug={props.slug} projectId={props.projectId} userId={props.userId} />;
}

function GitHub({ scope, access, slug, projectId, userId }) {
    const { t } = useLocale();
    const [selected, setSelected] = useState(null);
    const [connecting, setConnecting] = useState(false);
    const [notice, setNotice] = useState("");
    const repos = useToolsResource(scope, "/github/repositories");
    const current = repos.data?.find((repo) => repo.id === selected)
        ?? repos.data?.find((repo) => repo.active)
        ?? repos.data?.[0];
    const canConnect = access.manage && repos.data && !repos.data.some((repo) => repo.active);

    return <main className={github.page} id="main-content" tabIndex={-1} aria-labelledby="project-github-title">
        <header className={github.heading}>
            <div><h1 id="project-github-title">GitHub &amp; CI</h1><p>Track repository activity, pull requests and checks linked to project tasks.</p></div>
            {canConnect && !connecting && <button className="devsphere-button devsphere-button-primary" type="button"
                onClick={() => { setNotice(""); setConnecting(true); }}><Plus size={16} aria-hidden="true" /> {t("Connect repository")}</button>}
        </header>
        {connecting && canConnect && <ConnectRepository scope={scope} onCancel={() => setConnecting(false)}
            onSuccess={(repo) => { setSelected(repo.id); setConnecting(false); setNotice("Repository connected."); repos.refresh(); }} />}
        <p role="status" className={styles.notice}>{t(notice)}</p>
        <ToolsResource resource={repos} label="repositories">
            {(rows) => current ? <RepositoryEvidence key={current.id} scope={scope} repository={current}
                access={access} slug={slug} projectId={projectId} userId={userId} rows={rows} onSelect={(id) => { setSelected(id); setNotice(""); }}
                onChanged={repos.refresh} onNotice={setNotice} />
                : <>
                    <section className={github.panel} aria-label="Repository connection">
                        <h2><GitBranch size={17} aria-hidden="true" /> {t("Repository")}</h2>
                        <EmptyState icon={GitBranch} compact title={t("No GitHub repository connected")}
                            description={access.manage ? "Connect a repository from an existing GitHub App installation to start collecting evidence." : "A project manager can connect a repository."} />
                    </section>
                    <section className={github.panel} aria-label="Repository activity">
                        <EmptyState icon={GitCommit} compact title={t("No repository activity")}
                            description="Activity, pull requests and CI runs appear after a repository is connected and synchronized." />
                    </section>
                </>}
        </ToolsResource>
    </main>;
}

function ConnectRepository({ scope, onCancel, onSuccess }) {
    const { t } = useLocale();
    const action = useToolsAction();
    const [invalid, setInvalid] = useState(false);
    const grants = useToolsResource(scope, "/github/repository-options");
    const available = grants.data?.repositories ?? [];
    const grantedOnly = grants.data?.required;

    function connect(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const selection = fields.get("grant");
        const option = selection ? available[Number(selection)] : null;
        const githubInstallationId = option?.installationId ?? fields.get("installation");
        const githubRepoId = option?.repositoryId ?? fields.get("repository");
        if ((grantedOnly && !option) || ![githubInstallationId, githubRepoId].every((id) => /^[1-9][0-9]{0,18}$/.test(id ?? ""))) {
            setInvalid(true);
            return;
        }
        setInvalid(false);
        const payload = {
            githubInstallationId,
            githubRepoId,
            fullName: option?.fullName ?? String(fields.get("name")).trim(),
            defaultBranch: String(fields.get("branch")).trim(),
            isPrivate: fields.get("private") === "on",
        };
        action.run((signal) => toolsPost(scope, "/github/repositories", payload, signal), onSuccess);
    }

    return (
        <form className={styles.form} onSubmit={connect}>
            <h2>{t("Connect repository")}</h2>
            <ToolsResource resource={grants} label="repository access">{() => grantedOnly ? (
                available.length > 0 ? <div className={styles.formGrid}>
                    <label>{t("Repository name")}
                        <select name="grant" defaultValue="" required>
                            <option value="">{t("Select a repository")}</option>
                            {available.map((option, index) => <option key={`${option.installationId}:${option.repositoryId}`} value={index}>{option.fullName}</option>)}
                        </select>
                    </label>
                    <label>{t("Default branch")}<input name="branch" type="text" maxLength={120} required /></label>
                    <label className={styles.checkField}><input name="private" type="checkbox" /> {t("Private repository")}</label>
                </div> : <p role="status">{t("No GitHub repository has been granted to this project.")}</p>
            ) : <>
            <p>Use the IDs from an existing GitHub App installation and repository.</p>
            <div className={styles.formGrid}>
                <label>{t("Repository name")}<input name="name" placeholder="owner/repository" pattern="[^\/\s]+\/[^\/\s]+" maxLength={255} required /></label>
                <label>{t("Default branch")}<input name="branch" type="text" maxLength={120} pattern=".*\S.*" required /></label>
                <label>{t("Installation ID")}<input name="installation" inputMode="numeric" pattern="[1-9][0-9]*" required /></label>
                <label>{t("Repository ID")}<input name="repository" inputMode="numeric" pattern="[1-9][0-9]*" required /></label>
                <label className={styles.checkField}><input name="private" type="checkbox" /> {t("Private repository")}</label>
            </div>
            </>}</ToolsResource>
            {invalid && <p className={styles.error} role="alert">Enter valid positive numeric IDs.</p>}
            <ToolsActionError error={action.error} fallback="Could not connect the repository. Check the installation details and refresh before trying again." />
            <div className={styles.actions}>
                <button type="submit" className={styles.primary} disabled={action.pending || !grants.data || (grantedOnly && available.length === 0)}>
                    {t(action.pending ? "Connecting…" : "Connect repository")}
                </button>
                <button type="button" disabled={action.pending} onClick={onCancel}>{t("Cancel")}</button>
            </div>
        </form>
    );
}

function RepositoryEvidence({ scope, repository, access, slug, projectId, userId, rows, onSelect, onChanged, onNotice }) {
    const { t } = useLocale();
    const [selected, setSelected] = useState(null);
    const [confirm, setConfirm] = useState(false);
    const [tab, setTab] = useState("activity");
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(1);
    const action = useToolsAction();
    const activities = useToolsResource(scope, "/github/activities");
    const ciRuns = useToolsResource(scope, "/ci-runs");
    const workItems = useToolsResource(scope, "/work-items");
    const result = buildActivityPage(repository.id, {
        activities: activities.data ?? [], ciRuns: ciRuns.data ?? [], workItems: workItems.data ?? [],
    }, { tab, search, status, page });
    const url = repositoryUrl(repository.fullName);
    const list = tab === "ci" ? ciRuns : activities;

    function refresh() {
        activities.refresh();
        ciRuns.refresh();
        workItems.refresh();
    }

    function change(operation) {
        onNotice("");
        action.run((signal) => toolsPost(scope, `/github/repositories/${repository.id}/${operation}`, undefined, signal),
            () => {
                onNotice(operation === "sync" ? "Repository sync complete." : "Repository disconnected.");
                onChanged();
            },
        );
    }

    return <>
        <section className={github.panel} aria-label="Repository connection">
            <div className={github.heading}>
                <h2><GitBranch size={17} aria-hidden="true" /> {t("Repository")}</h2>
                <ToolsStatus value={repository.active ? "CONNECTED" : "DISCONNECTED"} tone={repository.active ? "good" : "neutral"} />
            </div>
            <div className={github.repoFacts}>
                <div><span>{t("Connected repository")}</span>{url
                    ? <a href={url} target="_blank" rel="noreferrer">{repository.fullName} <ArrowUpRight size={13} aria-hidden="true" /></a>
                    : <strong>{repository.fullName}</strong>}</div>
                <div><span>{t("Default branch")}</span><strong>{repository.defaultBranch || "Unknown"}</strong></div>
            </div>
            {rows.length > 1 && <label className={styles.inlineField}>{t("Repository")}
                <select value={repository.id} disabled={action.pending} onChange={(event) => onSelect(event.target.value)}>
                    {rows.map((repo) => <option key={repo.id} value={repo.id}>{repo.fullName}{!repo.active && " (disconnected)"}</option>)}
                </select>
            </label>}
            <div className={github.health} aria-label="Integration health">
                <div><strong>{t("Last sync")}</strong><span>{repository.lastSyncedAt ? displayDate(repository.lastSyncedAt) : "No completed sync recorded"}</span></div>
                <div className={github.rowActions}>
                    <button className="devsphere-button" type="button" disabled={action.pending}
                        onClick={refresh}><RefreshCw size={15} aria-hidden="true" /> {t("Refresh evidence")}</button>
                    {access.manage && repository.active && <>
                        <button className="devsphere-button devsphere-button-primary" type="button" disabled={action.pending || confirm}
                            onClick={() => change("sync")}>{action.pending && !confirm ? "Syncing…" : "Sync now"}</button>
                        {!confirm && <button className="devsphere-button" type="button" disabled={action.pending} onClick={() => setConfirm(true)}>{t("Disconnect")}</button>}
                    </>}
                </div>
            </div>
            {confirm && access.manage && repository.active && <div className={styles.confirmBox}>
                <p>Disconnect this repository from the project?</p>
                <div className={github.rowActions}>
                    <button className="devsphere-button" type="button" disabled={action.pending}
                        onClick={() => change("disconnect")}>{action.pending ? "Disconnecting…" : "Confirm disconnect"}</button>
                    <button className="devsphere-button" type="button" disabled={action.pending} onClick={() => setConfirm(false)}>{t("Cancel")}</button>
                </div>
            </div>}
            <ToolsActionError error={action.error} fallback="Could not complete the repository action. Try again." />
        </section>
        <section className={github.panel} aria-label="Repository activity">
            <div className={github.tabs} role="group" aria-label="Activity view">
                {Object.entries(activityTabs).map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key}
                    onClick={() => { setTab(key); setStatus(""); setPage(1); }}>
                    {label}{!activities.loading && !ciRuns.loading && <span>{result.counts[key]}</span>}
                </button>)}
            </div>
            <div className={github.filters}>
                <form onSubmit={(event) => {
                    event.preventDefault();
                    setSearch(new FormData(event.currentTarget).get("search").trim());
                    setPage(1);
                }}>
                    <input name="search" type="search" aria-label={t("Search GitHub activity")} placeholder={t("Task key, PR number or SHA")} maxLength={120} />
                    <button className="devsphere-button" type="submit"><Search size={14} aria-hidden="true" /> {t("Search")}</button>
                </form>
                <label>{t("Status")} <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
                    <option value="">{t("All statuses")}</option>
                    {result.statuses.map((value) => <option key={value} value={value}>{t(enumLabel(value))}</option>)}
                </select></label>
            </div>
            <ToolsResource resource={list} label={tab === "ci" ? "CI runs" : "repository activity"}>
                {() => <ToolsResource resource={tab === "unlinked" ? ciRuns : {}} label="unlinked CI runs">{() => result.items.length
                    ? <ul className={github.list}>
                        {result.items.map((item) => {
                            const href = evidenceUrl(repository, item);
                            return <li key={`${item.kind}:${item.id}`}>
                                <div className={github.activity}>
                                    <div>
                                        {href ? <a className={github.activityTitle} href={href} target="_blank" rel="noreferrer">
                                            {item.title} <ArrowUpRight size={13} aria-hidden="true" />
                                        </a> : <strong>{item.title}</strong>}
                                        <span className={github.meta}>{item.label} · {displayDate(item.happenedAt)}
                                            {(item.prHeadSha || item.commitSha) && <> · <code>{(item.prHeadSha || item.commitSha).slice(0, 7)}</code></>}
                                        </span>
                                    </div>
                                    <div className={github.rowActions}>
                                        {item.displayStatus && <ToolsStatus value={item.displayStatus} />}
                                        <button className={`devsphere-button ${github.smallAction}`} type="button"
                                            aria-label={`View details for ${item.title}`} onClick={() => setSelected(item)}>{t("Details")}</button>
                                    </div>
                                </div>
                                {item.workItemId && <Link className={github.task} href={projectHref(slug, "backlog", { task: item.workItemId, project: projectId })}>
                                    {item.task ? `${item.task.key || item.task.itemKey} · ${item.task.title}` : "Open linked work item"}
                                </Link>}
                            </li>;
                        })}
                    </ul>
                    : <EmptyState icon={tab === "ci" ? Workflow : GitCommit} compact title={search || status
                        ? "No activity matches these filters"
                        : `No ${tab === "pulls" ? "pull requests" : tab === "ci" ? "CI runs" : "activity"} recorded`}
                        description="Repository evidence appears after GitHub delivers an event or sync completes." />}</ToolsResource>}
            </ToolsResource>
            {!list.loading && !list.error && result.total > 0 && <nav className={github.pagination} aria-label="Activity pagination">
                <span>Page {result.current} of {result.pages} · {result.total} results</span>
                <button type="button" className="devsphere-button" disabled={result.current <= 1} onClick={() => setPage(result.current - 1)}>{t("Previous")}</button>
                <button type="button" className="devsphere-button" disabled={result.current >= result.pages} onClick={() => setPage(result.current + 1)}>{t("Next")}</button>
            </nav>}
        </section>
        {selected && <ActivityDialog key={selected.id} scope={scope} activity={selected} onClose={() => setSelected(null)}
            canReview={access.contribute && repository.active}
            linkableItems={access.contribute && repository.active && selected.kind === "PULL_REQUEST" && !selected.workItemId
                ? workItems.data?.filter((item) => ["TASK", "SUBTASK", "BUG"].includes(item.type) && item.status !== "DONE"
                    && (access.manage || item.assigneeId === userId))
                : undefined}
            onLinked={(updated) => {
                setSelected((item) => item?.id === updated.id ? { ...item, ...updated } : item);
                refresh();
                onNotice("Pull request linked.");
            }} />}
    </>;
}

function ActivityDialog({ scope, activity, onClose, canReview, linkableItems, onLinked }) {
    const dialog = useRef(null);
    const titleId = useId();
    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);
    return <dialog className={github.details} ref={dialog} aria-labelledby={titleId}
        onCancel={(event) => { event.preventDefault(); onClose(); }}>
        <div className={github.detailFrame}>
            <header className={github.detailHeader}>
                <h2 id={titleId}>{activity.title}</h2>
                <button className="devsphere-button" type="button" onClick={onClose} aria-label="Close activity details">
                    <X size={17} aria-hidden="true" />
                </button>
            </header>
            <div className={github.detailBody}>
                {linkableItems?.length > 0 && <LinkWorkItem scope={scope} activity={activity} items={linkableItems} onLinked={onLinked} />}
                <EvidenceChain scope={scope} activity={activity} canReview={canReview} />
            </div>
        </div>
    </dialog>;
}

function LinkWorkItem({ scope, activity, items, onLinked }) {
    const { t } = useLocale();
    const action = useToolsAction();
    return <form className={styles.form} onSubmit={(event) => {
        event.preventDefault();
        const workItemId = new FormData(event.currentTarget).get("workItem");
        if (!workItemId) return;
        action.run((signal) => apiFetch(`${scope}/github/activities/${encodeURIComponent(activity.id)}/work-item`, {
            method: "PATCH", body: { workItemId }, signal, cache: "no-store", redirect: "error",
        }), onLinked);
    }}>
        <label>{t("Link to work item")}<select name="workItem" defaultValue="" required>
            <option value="">{t("Select a work item")}</option>
            {items.map((item) => <option key={item.id} value={item.id}>{item.itemKey} · {item.title}</option>)}
        </select></label>
        <ToolsActionError error={action.error} fallback={t("Could not link the pull request. Refresh the evidence and try again.")} />
        <button className="devsphere-button" type="submit" disabled={action.pending}>{t("Link pull request")}</button>
    </form>;
}

function SubmitHumanReview({ scope, activity, onSaved }) {
    const { t } = useLocale();
    const action = useToolsAction();
    const [saved, setSaved] = useState(false);
    function submit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        const summary = fields.get("summary").trim();
        if (!summary) return;
        setSaved(false);
        action.run((signal) => toolsPost(scope, "/code-reviews", {
            repositoryId: activity.repositoryId, scope: "PR", prNumber: activity.prNumber,
            headSha: activity.prHeadSha, workItemId: activity.workItemId, status: fields.get("status"), summary,
        }, signal), () => { form.reset(); setSaved(true); onSaved(); });
    }
    return <details className={github.detailGroup}>
        <summary>{t("Record human review")}</summary>
        <p>Reviewers must link their GitHub identity and be independent of the pull request author. <Link href="/account/github">GitHub account settings</Link></p>
        <form className={styles.form} onSubmit={submit}>
            <label>{t("Review outcome")}<select name="status" required>
                <option value="">Choose an outcome</option><option value="PASS">Pass</option>
                <option value="REQUIRES_CHANGES">Requires changes</option>
            </select></label>
            <label>{t("Review summary")}<textarea name="summary" rows={3} maxLength={4000} required /></label>
            <div className={github.rowActions}><button className="devsphere-button devsphere-button-primary" type="submit"
                disabled={action.pending}>{action.pending ? "Saving review…" : "Save review"}</button></div>
            <ToolsActionError error={action.error} fallback="Could not save the independent review. Check the current head and your GitHub account." />
            {saved && <p role="status">Review saved.</p>}
        </form>
    </details>;
}

function EvidenceChain({ scope, activity, canReview }) {
    const { t } = useLocale();
    const head = activity.prHeadSha || activity.commitSha;
    const filter = activity.prNumber != null ? `?prNumber=${activity.prNumber}`
        : head ? `?headSha=${encodeURIComponent(head)}` : "";
    const ci = useToolsResource(scope, `/ci-runs${filter}`);
    const byHead = useToolsResource(scope, activity.prNumber != null && head ? `/ci-runs?headSha=${encodeURIComponent(head)}` : null);
    const reviews = useToolsResource(scope, `/code-reviews${filter}`);
    const gate = useToolsResource(scope, activity.workItemId ? `/work-items/${activity.workItemId}/quality-gate` : null);

    return (
        <ol className={styles.chain} aria-label="Evidence chain">
            <EvidenceStep icon={activity.kind === "CI_RUN" ? Workflow : activity.prNumber ? GitPullRequest : GitCommit}
                title={activity.label || enumLabel(activity.kind)}>
                {activity.title && <p>{activity.title}</p>}
                <div className={styles.evidenceMeta}>
                    {activity.state && <ToolsStatus value={activity.state} />}
                    <span>{displayDate(activity.happenedAt)}</span>
                    {activity.actorLogin && <span>{activity.actorLogin}</span>}
                </div>
                {head ? <p>Head SHA <code>{head}</code></p> : <p>Head SHA is unavailable.</p>}
            </EvidenceStep>
            <EvidenceStep icon={Workflow} title={t("CI evidence")}>
                <ToolsResource resource={ci} label="CI evidence">
                    {(entries) => <ToolsResource resource={byHead} label="CI evidence for the head SHA">{(additional) => (
                        <HeadEvidence activity={activity} entries={mergeEvidence(entries, additional)} label="CI run" includeUnlinked renderEntry={(run) => (
                        <>
                            <div className={styles.evidenceMeta}><ToolsStatus value={run.conclusion || run.status} /><span>{displayDate(run.completedAt || run.startedAt || run.createdAt)}</span></div>
                            {run.checks?.length > 0 && <details><summary>{t("Checks")}</summary><StructuredValue value={run.checks} /></details>}
                        </>
                        )} />
                    )}</ToolsResource>}
                </ToolsResource>
            </EvidenceStep>
            <EvidenceStep icon={GitPullRequest} title={t("Code review")}>
                <ToolsResource resource={reviews} label="code reviews">
                    {(entries) => <HeadEvidence activity={activity} entries={entries} label="review" renderEntry={(review) => (
                        <>
                            <div className={styles.evidenceMeta}><ToolsStatus value={review.status} /><span>{enumLabel(review.reviewerKind)}</span><span>{displayDate(review.completedAt || review.createdAt)}</span></div>
                            {review.summary && <p>{review.summary}</p>}
                            {review.findings?.length > 0 && <details><summary>{t("Findings")}</summary><StructuredValue value={review.findings} /></details>}
                        </>
                    )} />}
                </ToolsResource>
                {canReview && activity.kind === "PULL_REQUEST" && activity.prNumber && /^[a-f0-9]{40}$/i.test(activity.prHeadSha || "")
                    && <SubmitHumanReview scope={scope} activity={activity} onSaved={reviews.refresh} />}
            </EvidenceStep>
            <EvidenceStep icon={ShieldCheck} title={t("Quality gate")}>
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
