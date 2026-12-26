"use client";

import { useId, useState } from "react";
import { GitBranch, GitCommit, GitPullRequest, Plus, RefreshCw, ShieldCheck, Workflow } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import ProjectAIAction from "../ai/ProjectAIAction";
import EmptyState from "../../../components/ui/EmptyState";
import GitHubIdGuide from "../github/GitHubIdGuide";
import {
    displayDate, enumLabel, gitReviewType, projectToolsAccess, projectToolsPath, selectHeadEvidence, toolsPost,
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
    const { t } = useLocale();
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
                actions={canConnect && !connecting && <button className={styles.primary} type="button" onClick={() => { setNotice(""); setConnecting(true); }}><Plus size={16} /> {t("Connect repository")}</button>} />
            {connecting && canConnect && <ConnectRepository scope={scope} onCancel={() => setConnecting(false)}
                onSuccess={(repo) => { setSelected(repo.id); setConnecting(false); setNotice("Repository connected."); repos.refresh(); }} />}
            <p role="status" className={styles.notice}>{t(notice)}</p>
            <ToolsResource resource={repos} label="repositories">
                {(rows) => current ? (
                    <>
                        <div className={styles.repoSelect}>
                            <label className={styles.inlineField}>{t("Repository")}
                                <select value={current.id} onChange={(event) => { setSelected(event.target.value); setNotice(""); }}>
                                    {rows.map((repo) => <option key={repo.id} value={repo.id}>{repo.fullName}{!repo.active && ` (${t("disconnected")})`}</option>)}
                                </select>
                            </label>
                        </div>
                        <RepositoryEvidence key={current.id} scope={scope} repository={current} canManage={access.manage}
                            canReview={access.contribute && current.active} onChanged={repos.refresh} onNotice={setNotice} />
                    </>
                ) : <EmptyState icon={GitBranch} compact title="No GitHub repository connected"
                    description={access.manage ? "Connect a repository from an existing GitHub App installation to start collecting evidence." : "A project manager can connect a repository."} />}
            </ToolsResource>
        </main>
    );
}

function ConnectRepository({ scope, onCancel, onSuccess }) {
    const { t } = useLocale();
    const action = useToolsAction();
    const [invalid, setInvalid] = useState(false);
    const [fullNameInput, setFullNameInput] = useState("");
    const installHintId = useId();
    const repoHintId = useId();
    const [ownerPart = "", repoPart = ""] = fullNameInput.trim().split("/");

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
            <h2>{t("Connect repository")}</h2>
            <p>{t("Use the IDs from an existing GitHub App installation and repository.")}</p>
            <div className={styles.formGrid}>
                <label>{t("Repository name")}<input name="name" placeholder="owner/repository" pattern="[^\/\s]+\/[^\/\s]+" maxLength={255} onChange={(event) => setFullNameInput(event.target.value)} required /></label>
                <label>{t("Default branch")}<input name="branch" type="text" maxLength={120} pattern=".*\S.*" required /></label>
                <div>
                    <label>{t("Installation ID")}<input name="installation" placeholder="12345678" inputMode="numeric" pattern="[1-9][0-9]*" aria-describedby={installHintId} required /></label>
                    <p id={installHintId} className={styles.fieldHint}>{t("Number at the end of your GitHub App installation URL.")}</p>
                </div>
                <div>
                    <label>{t("Repository ID")}<input name="repository" placeholder="1501938054" inputMode="numeric" pattern="[1-9][0-9]*" aria-describedby={repoHintId} required /></label>
                    <p id={repoHintId} className={styles.fieldHint}>{t("Numeric id field returned by the GitHub repository API.")}</p>
                </div>
                <label className={styles.checkField}><input name="private" type="checkbox" /> {t("Private repository")}</label>
            </div>
            <GitHubIdGuide owner={ownerPart} repoName={repoPart} />
            {invalid && <p className={styles.error} role="alert">{t("Enter valid positive numeric IDs.")}</p>}
            <ToolsActionError error={action.error} fallback="Could not connect the repository. Check the installation details and refresh before trying again." />
            <div className={styles.actions}>
                <button type="submit" className={styles.primary} disabled={action.pending}>{t(action.pending ? "Connecting…" : "Connect repository")}</button>
                <button type="button" disabled={action.pending} onClick={onCancel}>{t("Cancel")}</button>
            </div>
        </form>
    );
}

function RepositoryEvidence({ scope, repository, canManage, canReview, onChanged, onNotice }) {
    const { locale, t } = useLocale();
    const [selected, setSelected] = useState(null);
    const [confirm, setConfirm] = useState(false);
    const action = useToolsAction();
    const activities = useToolsResource(scope, "/github/activities");
    const rows = activities.data?.filter((activity) => activity.repositoryId === repository.id) ?? [];
    const activity = rows.find((row) => row.id === selected) ?? rows[0];

    function refreshEvidence() {
        activities.refresh();
        onChanged();
    }

    function change(operation) {
        onNotice("");
        action.run((signal) => toolsPost(scope, `/github/repositories/${repository.id}/${operation}`, undefined, signal),
            () => {
                onNotice(operation === "sync" ? "Repository sync complete." : "Repository disconnected.");
                refreshEvidence();
            },
        );
    }

    return (
        <>
            <div className={styles.repositoryStatus}>
                <div>
                    <ToolsStatus value={repository.active ? "CONNECTED" : "DISCONNECTED"} tone={repository.active ? "good" : "neutral"} />
                    <span>{repository.defaultBranch ? `${t("Branch")} ${repository.defaultBranch}` : t("Default branch unknown")}</span>
                    <span>{repository.lastSyncedAt ? `${t("Last synced")} ${displayDate(repository.lastSyncedAt, locale)}` : t("No completed sync recorded")}</span>
                </div>
                <div className={styles.actions}>
                    <button type="button" disabled={action.pending} onClick={refreshEvidence}><RefreshCw size={15} /> {t("Refresh evidence")}</button>
                    {canManage && repository.active && (
                        <>
                            <button type="button" className={styles.primary} disabled={action.pending || confirm} onClick={() => change("sync")}>{t(action.pending && !confirm ? "Syncing…" : "Sync repository")}</button>
                            {!confirm && <button type="button" disabled={action.pending} onClick={() => setConfirm(true)}>{t("Disconnect")}</button>}
                        </>
                    )}
                </div>
            </div>
            {confirm && canManage && repository.active && (
                <div className={styles.confirmBox}>
                    <p>{t("Disconnect this repository from the project?")}</p>
                    <div className={styles.actions}>
                        <button type="button" disabled={action.pending} onClick={() => change("disconnect")}>{t(action.pending ? "Disconnecting…" : "Confirm disconnect")}</button>
                        <button type="button" disabled={action.pending} onClick={() => setConfirm(false)}>{t("Cancel")}</button>
                    </div>
                </div>
            )}
            <ToolsActionError error={action.error} fallback="Could not complete the repository action. Try again." />
            <ToolsResource resource={activities} label="repository activity">
                {() => activity ? (
                    <div className={styles.evidenceLayout}>
                        <section className={styles.evidenceActivity} aria-label={t("Repository activity")}>
                            <div className={styles.sectionHeading}><h2>{t("Activity")}</h2></div>
                            <ul>{rows.map((row) => (
                                <li key={row.id}>
                                    <button type="button" aria-pressed={activity.id === row.id} onClick={() => setSelected(row.id)}>
                                        {row.prNumber ? <GitPullRequest size={17} /> : <GitCommit size={17} />}
                                        <span><strong>{row.title || (row.prNumber ? `${t("Pull request")} #${row.prNumber}` : t(enumLabel(row.kind)))}</strong>
                                            <small>{displayDate(row.happenedAt, locale)}</small></span>
                                    </button>
                                </li>
                            ))}</ul>
                        </section>
                        <EvidenceChain key={activity.id} scope={scope} activity={activity}
                            reviewType={gitReviewType(activity, canReview && !action.pending)} />
                    </div>
                ) : <EmptyState icon={GitCommit} compact title="No activity recorded for this repository" description={repository.active ? "Activity appears after a webhook or a successful sync." : "There is no recorded activity for this disconnected repository."} />}
            </ToolsResource>
        </>
    );
}

function EvidenceChain({ scope, activity, reviewType }) {
    const { locale, t } = useLocale();
    const head = activity.prHeadSha || activity.commitSha;
    const filter = activity.prNumber != null ? `?prNumber=${activity.prNumber}`
        : head ? `?headSha=${encodeURIComponent(head)}` : "";
    const ci = useToolsResource(scope, `/ci-runs${filter}`);
    const byHead = useToolsResource(scope, activity.prNumber != null && head ? `/ci-runs?headSha=${encodeURIComponent(head)}` : null);
    const reviews = useToolsResource(scope, `/code-reviews${filter}`);
    const gate = useToolsResource(scope, activity.workItemId ? `/work-items/${activity.workItemId}/quality-gate` : null);

    return (
        <ol className={styles.chain} aria-label={t("Evidence chain")}>
            <EvidenceStep icon={activity.prNumber ? GitPullRequest : GitCommit} title={activity.prNumber ? `${t("Pull request")} #${activity.prNumber}` : t(enumLabel(activity.kind))}>
                {activity.title && <p>{activity.title}</p>}
                <div className={styles.evidenceMeta}>
                    {activity.state && <ToolsStatus value={activity.state} />}
                    <span>{displayDate(activity.happenedAt, locale)}</span>
                    {activity.actorLogin && <span>{activity.actorLogin}</span>}
                </div>
                {head ? <p>Head SHA <code>{head}</code></p> : <p>{t("Head SHA is unavailable.")}</p>}
                {reviewType && <ProjectAIAction key={head} scope={scope} type={reviewType} targetId={activity.id} />}
            </EvidenceStep>
            <EvidenceStep icon={Workflow} title={t("CI evidence")}>
                <ToolsResource resource={ci} label="CI evidence">
                    {(entries) => <ToolsResource resource={byHead} label="CI evidence for the head SHA">{(additional) => (
                        <HeadEvidence activity={activity} entries={mergeEvidence(entries, additional)} label="CI run" includeUnlinked renderEntry={(run) => (
                        <>
                            <div className={styles.evidenceMeta}><ToolsStatus value={run.conclusion || run.status} /><span>{displayDate(run.completedAt || run.startedAt || run.createdAt, locale)}</span></div>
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
                            <div className={styles.evidenceMeta}><ToolsStatus value={review.status} /><span>{t(enumLabel(review.reviewerKind))}</span><span>{displayDate(review.completedAt || review.createdAt, locale)}</span></div>
                            {review.summary && <p>{review.summary}</p>}
                            {review.findings?.length > 0 && <details><summary>{t("Findings")}</summary><StructuredValue value={review.findings} /></details>}
                        </>
                    )} />}
                </ToolsResource>
            </EvidenceStep>
            <EvidenceStep icon={ShieldCheck} title={t("Quality gate")}>
                <ToolsResource resource={gate} label="quality gate">
                    {(value) => {
                        if (!value) return <p>{t("No work item is linked to this activity.")}</p>;
                        if (activity.prNumber && value.prNumber && value.prNumber !== activity.prNumber) {
                            return <p className={styles.warning}>{t("The current work-item gate evaluates pull request #{number}.", { number: value.prNumber })}</p>;
                        }
                        if (head && value.headSha && value.headSha.toLowerCase() !== head.toLowerCase()) {
                            return <p className={styles.warning}>{t("The current work-item gate evaluates a different head SHA.")}</p>;
                        }
                        return <>
                            {(!head || !value.headSha) && <p className={styles.warning}>{t("The work-item gate could not be matched to this activity by head SHA.")}</p>}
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
    const { t } = useLocale();
    const { matches, mismatched } = selectHeadEvidence(activity, entries ?? [], { includeUnlinked });
    if (!activity.prHeadSha && !activity.commitSha) return <p>{t("A head SHA is required to match evidence.")}</p>;
    return (
        <>
            {matches.length === 0 && <p>{t("No {item} is available for this head SHA.", { item: t(label) })}</p>}
            {mismatched && <p className={styles.warning}>{t("Recorded {item} evidence also exists for a different head SHA.", { item: t(label) })}</p>}
            {matches.length > 0 && <ul className={styles.evidenceEntries}>{matches.map((entry) => <li key={entry.id}>{renderEntry(entry)}</li>)}</ul>}
        </>
    );
}
