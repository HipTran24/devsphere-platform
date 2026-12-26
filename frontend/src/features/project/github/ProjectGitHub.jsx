"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, GitBranch, GitCommit, GitPullRequest, Plus, RefreshCw, Search, Workflow } from "lucide-react";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import LoadingState from "../../../components/ui/LoadingState";
import { apiFetch } from "../../../lib/api-client.js";
import { useLocale } from "../../appearance/LocaleProvider";
import { projectHref } from "../project-routes.js";
import { displayDate, enumLabel, projectToolsAccess, projectToolsPath, toolsPost } from "../tools/tools-api.js";
import { ToolsActionError, ToolsDenied, useToolsAction } from "../tools/tools-ui";
import GitHubAccount from "./GitHubAccount";
import GitHubDetails from "./GitHubDetails";
import GitHubIdGuide from "./GitHubIdGuide";
import {
    activityTabs,
    buildActivityPage,
    createDemoGitHubState,
    evidenceUrl,
    isPullRequestActivity,
    repositoryUrl,
    statusBadgeKey,
} from "./live-activity.js";
import styles from "./ProjectGitHub.module.css";

export default function ProjectGitHub(props) {
    const live = Boolean(props.workspaceId && props.projectId);
    if (!live) {
        return <DemoProjectGitHub slug={props.slug} canManage={Boolean(props.canManage ?? props.roles?.includes("PM"))} />;
    }
    const access = projectToolsAccess(props.roles, props.workspaceId, props.projectId, props.userId);
    if (!access.read) return <ToolsDenied />;
    return (
        <LiveProjectGitHub
            key={access.key}
            scope={projectToolsPath(props.workspaceId, props.projectId)}
            workspaceId={props.workspaceId}
            projectId={props.projectId}
            slug={props.slug}
            roles={props.roles}
            access={access}
        />
    );
}

function LiveProjectGitHub({ scope, projectId, slug, roles, access }) {
    const { t } = useLocale();
    const [reposState, setReposState] = useState({ loading: true, data: null, error: null });
    const [evidenceState, setEvidenceState] = useState({ loading: true, activities: [], ciRuns: [], codeReviews: [], workItems: [], error: null });
    const [selectedRepoId, setSelectedRepoId] = useState(null);
    const [connecting, setConnecting] = useState(false);
    const [notice, setNotice] = useState("");
    const [attempt, setAttempt] = useState(0);

    const refresh = useCallback(() => {
        setAttempt((count) => count + 1);
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setReposState((prev) => ({ ...prev, loading: prev.data === null, error: null }));
        setEvidenceState((prev) => ({ ...prev, loading: prev.activities.length === 0 && prev.ciRuns.length === 0, error: null }));

        apiFetch(`${scope}/github/repositories`, { signal: controller.signal, cache: "no-store", redirect: "error" })
            .then((repos) => {
                if (!controller.signal.aborted) {
                    setReposState({ loading: false, data: Array.isArray(repos) ? repos : [], error: null });
                }
            })
            .catch((error) => {
                if (!controller.signal.aborted) {
                    setReposState({ loading: false, data: null, error });
                }
            });

        Promise.allSettled([
            apiFetch(`${scope}/github/activities`, { signal: controller.signal, cache: "no-store", redirect: "error" }),
            apiFetch(`${scope}/ci-runs`, { signal: controller.signal, cache: "no-store", redirect: "error" }),
            apiFetch(`${scope}/code-reviews`, { signal: controller.signal, cache: "no-store", redirect: "error" }),
            apiFetch(`${scope}/work-items`, { signal: controller.signal, cache: "no-store", redirect: "error" }),
        ]).then(([activitiesRes, ciRes, reviewsRes, workItemsRes]) => {
            if (controller.signal.aborted) return;
            setEvidenceState({
                loading: false,
                error: activitiesRes.status === "rejected" ? activitiesRes.reason : null,
                activities: activitiesRes.status === "fulfilled" && Array.isArray(activitiesRes.value) ? activitiesRes.value : [],
                ciRuns: ciRes.status === "fulfilled" && Array.isArray(ciRes.value) ? ciRes.value : [],
                codeReviews: reviewsRes.status === "fulfilled" && Array.isArray(reviewsRes.value) ? reviewsRes.value : [],
                workItems: workItemsRes.status === "fulfilled" && Array.isArray(workItemsRes.value) ? workItemsRes.value : [],
            });
        });

        return () => controller.abort();
    }, [scope, attempt]);

    const repositories = reposState.data ?? [];
    const currentRepo = repositories.find((repo) => repo.id === selectedRepoId)
        ?? repositories.find((repo) => repo.active)
        ?? repositories[0]
        ?? null;
    const hasActiveRepo = repositories.some((repo) => repo.active);
    const canConnect = access.manage && reposState.data !== null && !hasActiveRepo;
    const roleSet = useMemo(() => new Set(Array.isArray(roles) ? roles : []), [roles]);
    const canUseAi = Boolean(currentRepo?.active && (roleSet.has("PM") || roleSet.has("DEVELOPER")));
    const canContribute = Boolean(currentRepo?.active && access.contribute);

    return (
        <main className={styles.page} id="main-content" tabIndex={-1} aria-labelledby="project-github-title">
            <header className={styles.heading}>
                <div>
                    <h1 id="project-github-title">{t("GitHub & CI")}</h1>
                    <p>{t("Track repository activity, pull requests and checks linked to project tasks.")}</p>
                </div>
                <div className={styles.rowActions}>
                    {canConnect && !connecting && (
                        <button
                            className="devsphere-button devsphere-button-primary"
                            type="button"
                            onClick={() => {
                                setNotice("");
                                setConnecting(true);
                            }}
                        >
                            <Plus size={15} aria-hidden="true" /> {t("Connect repository")}
                        </button>
                    )}
                    <button
                        className="devsphere-button"
                        type="button"
                        disabled={reposState.loading}
                        onClick={refresh}
                    >
                        <RefreshCw size={15} aria-hidden="true" /> {t("Refresh")}
                    </button>
                </div>
            </header>

            {notice && <p role="status" className={styles.notice}>{t(notice)}</p>}

            {connecting && canConnect && (
                <ConnectRepositoryForm
                    live
                    scope={scope}
                    onCancel={() => setConnecting(false)}
                    onSuccess={(repo) => {
                        setSelectedRepoId(repo.id);
                        setConnecting(false);
                        setNotice("Repository connected.");
                        refresh();
                    }}
                />
            )}

            {reposState.loading ? (
                <LoadingState variant="inline" label={t("Loading repositories…")} />
            ) : reposState.error ? (
                <ErrorState
                    compact
                    headingLevel="h2"
                    title={reposState.error.status === 403 ? t("Access denied") : t("Could not load repositories")}
                    message={t("Check your connection and try again.")}
                    onRetry={reposState.error.status === 403 ? undefined : refresh}
                />
            ) : (
                <GitHubWorkspaceView
                    live
                    scope={scope}
                    slug={slug}
                    projectId={projectId}
                    repositories={repositories}
                    currentRepo={currentRepo}
                    onSelectRepo={(id) => {
                        setSelectedRepoId(id);
                        setNotice("");
                    }}
                    canManage={access.manage}
                    canConnect={canConnect}
                    onOpenConnect={() => {
                        setNotice("");
                        setConnecting(true);
                    }}
                    canUseAi={canUseAi}
                    canContribute={canContribute}
                    evidence={evidenceState}
                    onRefresh={refresh}
                    onNotice={setNotice}
                />
            )}
        </main>
    );
}

function DemoProjectGitHub({ slug, canManage = true }) {
    const { t } = useLocale();
    const [demo, setDemo] = useState(() => createDemoGitHubState(slug));
    const [selectedRepoId, setSelectedRepoId] = useState(demo.repositories[0]?.id ?? null);
    const [connecting, setConnecting] = useState(false);
    const [notice, setNotice] = useState("");

    const currentRepo = demo.repositories.find((repo) => repo.id === selectedRepoId)
        ?? demo.repositories.find((repo) => repo.active)
        ?? demo.repositories[0]
        ?? null;
    const canConnect = canManage && !demo.repositories.some((repo) => repo.active);

    return (
        <main className={styles.page} id="main-content" tabIndex={-1} aria-labelledby="project-github-title">
            <header className={styles.heading}>
                <div>
                    <h1 id="project-github-title">{t("GitHub & CI")}</h1>
                    <p>{t("Track repository activity, pull requests and checks linked to project tasks.")}</p>
                </div>
                <div className={styles.rowActions}>
                    {canConnect && !connecting && (
                        <button
                            className="devsphere-button devsphere-button-primary"
                            type="button"
                            onClick={() => {
                                setNotice("");
                                setConnecting(true);
                            }}
                        >
                            <Plus size={15} aria-hidden="true" /> {t("Connect repository")}
                        </button>
                    )}
                </div>
            </header>

            {notice && <p role="status" className={styles.notice}>{t(notice)}</p>}

            {connecting && canConnect && (
                <ConnectRepositoryForm
                    live={false}
                    onCancel={() => setConnecting(false)}
                    onSuccess={(repo) => {
                        setDemo((prev) => ({ ...prev, repositories: [repo, ...prev.repositories] }));
                        setSelectedRepoId(repo.id);
                        setConnecting(false);
                        setNotice("Repository connected.");
                    }}
                />
            )}

            <GitHubWorkspaceView
                live={false}
                slug={slug}
                repositories={demo.repositories}
                currentRepo={currentRepo}
                onSelectRepo={(id) => {
                    setSelectedRepoId(id);
                    setNotice("");
                }}
                canManage={canManage}
                canConnect={canConnect}
                onOpenConnect={() => {
                    setNotice("");
                    setConnecting(true);
                }}
                canUseAi={false}
                canContribute={Boolean(currentRepo?.active)}
                evidence={{
                    loading: false,
                    error: null,
                    activities: demo.activities,
                    ciRuns: demo.ciRuns,
                    codeReviews: demo.codeReviews,
                    workItems: demo.workItems,
                }}
                onDemoRepoOperation={(operation) => {
                    if (!currentRepo) return;
                    if (operation === "sync") {
                        setDemo((prev) => ({
                            ...prev,
                            repositories: prev.repositories.map((r) => (
                                r.id === currentRepo.id ? { ...r, lastSyncedAt: new Date().toISOString() } : r
                            )),
                        }));
                        setNotice("Repository sync complete.");
                    } else if (operation === "disconnect") {
                        setDemo((prev) => ({
                            ...prev,
                            repositories: prev.repositories.map((r) => (
                                r.id === currentRepo.id ? { ...r, active: false } : r
                            )),
                        }));
                        setNotice("Repository disconnected.");
                    }
                }}
                onDemoCiRecorded={(run) => {
                    setDemo((prev) => ({ ...prev, ciRuns: [run, ...prev.ciRuns] }));
                }}
                onDemoReviewSaved={(review) => {
                    setDemo((prev) => ({ ...prev, codeReviews: [review, ...prev.codeReviews] }));
                }}
                onNotice={setNotice}
            />
        </main>
    );
}

function ConnectRepositoryForm({ live, scope, onCancel, onSuccess }) {
    const { t } = useLocale();
    const action = useToolsAction();
    const [invalid, setInvalid] = useState(false);
    const [ownerInput, setOwnerInput] = useState("");
    const [repoInput, setRepoInput] = useState("");
    const installHintId = useId();
    const repoHintId = useId();

    function handleConnect(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const owner = String(fields.get("owner") || "").trim();
        const repoName = String(fields.get("repoName") || "").trim();
        const defaultBranch = String(fields.get("branch") || "main").trim() || "main";
        const githubInstallationId = Number(fields.get("installation"));
        const githubRepoId = Number(fields.get("repository"));
        const isPrivate = fields.get("private") === "on";

        if (!owner || !repoName || /[\/\s]/.test(owner) || /[\/\s]/.test(repoName)
            || ![githubInstallationId, githubRepoId].every((id) => Number.isSafeInteger(id) && id > 0)) {
            setInvalid(true);
            return;
        }
        setInvalid(false);
        const fullName = `${owner}/${repoName}`;

        if (!live) {
            onSuccess({
                id: `demo-repo-${Date.now()}`,
                fullName,
                defaultBranch,
                githubInstallationId,
                githubRepoId,
                isPrivate,
                active: true,
                lastSyncedAt: new Date().toISOString(),
            });
            return;
        }

        const payload = {
            githubInstallationId,
            githubRepoId,
            fullName,
            defaultBranch,
            isPrivate,
        };
        action.run((signal) => toolsPost(scope, "/github/repositories", payload, signal), onSuccess);
    }

    return (
        <form className={styles.setup} onSubmit={handleConnect}>
            <div className={styles.heading}>
                <h2>{t("Connect repository")}</h2>
            </div>
            <p className={styles.meta}>{t("Use the IDs from an existing GitHub App installation and repository.")}</p>
            <div className={styles.setupGrid}>
                <label>
                    {t("Repository owner")}
                    <input
                        name="owner"
                        placeholder="organization"
                        maxLength={120}
                        onChange={(event) => setOwnerInput(event.target.value)}
                        required
                    />
                </label>
                <label>
                    {t("Repository name")}
                    <input
                        name="repoName"
                        placeholder="repository"
                        maxLength={120}
                        onChange={(event) => setRepoInput(event.target.value)}
                        required
                    />
                </label>
                <label>
                    {t("Default branch")}
                    <input name="branch" type="text" defaultValue="main" maxLength={120} required />
                </label>
                <div className={styles.fieldStack}>
                    <label>
                        {t("Installation ID")}
                        <input
                            name="installation"
                            placeholder="12345678"
                            inputMode="numeric"
                            pattern="[1-9][0-9]*"
                            aria-describedby={installHintId}
                            required
                        />
                    </label>
                    <span id={installHintId} className={styles.fieldHint}>
                        {t("Number at the end of your GitHub App installation URL.")}
                    </span>
                </div>
                <div className={styles.fieldStack}>
                    <label>
                        {t("Repository ID")}
                        <input
                            name="repository"
                            placeholder="1501938054"
                            inputMode="numeric"
                            pattern="[1-9][0-9]*"
                            aria-describedby={repoHintId}
                            required
                        />
                    </label>
                    <span id={repoHintId} className={styles.fieldHint}>
                        {t("Numeric id field returned by the GitHub repository API.")}
                    </span>
                </div>
                <label className={styles.checkLabel}>
                    <input name="private" type="checkbox" defaultChecked /> {t("Private repository")}
                </label>
            </div>
            <GitHubIdGuide owner={ownerInput} repoName={repoInput} />
            {invalid && <p className={styles.error} role="alert">{t("Enter valid repository details and positive numeric IDs.")}</p>}
            <ToolsActionError
                error={action.error}
                fallback="Could not connect the repository. Check the installation details and refresh before trying again."
            />
            <div className={styles.rowActions}>
                <button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>
                    {t(action.pending ? "Connecting…" : "Connect repository")}
                </button>
                <button type="button" className="devsphere-button" disabled={action.pending} onClick={onCancel}>
                    {t("Cancel")}
                </button>
            </div>
        </form>
    );
}

function GitHubWorkspaceView({
    live,
    scope,
    slug,
    projectId,
    repositories,
    currentRepo,
    onSelectRepo,
    canManage,
    canConnect,
    onOpenConnect,
    canUseAi,
    canContribute,
    evidence,
    onRefresh,
    onNotice,
    onDemoRepoOperation,
    onDemoCiRecorded,
    onDemoReviewSaved,
}) {
    const { locale, t } = useLocale();
    const action = useToolsAction();
    const [confirmDisconnect, setConfirmDisconnect] = useState(false);
    const [tab, setTab] = useState("activity");
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(1);
    const [selectedId, setSelectedId] = useState(null);

    const activityPage = useMemo(() => {
        if (!currentRepo) {
            return { counts: { activity: 0, pulls: 0, ci: 0, unlinked: 0 }, statuses: [], allActivities: [], allMatched: [], items: [], total: 0, current: 1, pages: 1 };
        }
        return buildActivityPage(
            currentRepo.id,
            {
                activities: evidence.activities,
                ciRuns: evidence.ciRuns,
                workItems: evidence.workItems,
            },
            { tab, search, status, page },
        );
    }, [currentRepo, evidence.activities, evidence.ciRuns, evidence.workItems, tab, search, status, page]);

    const selectedActivity = useMemo(() => {
        if (!currentRepo) return null;
        const pool = [...activityPage.items, ...activityPage.allMatched, ...activityPage.allActivities];
        if (selectedId) {
            const match = pool.find((item) => item.id === selectedId);
            if (match) return match;
        }
        return activityPage.items[0] ?? activityPage.allActivities[0] ?? null;
    }, [currentRepo, selectedId, activityPage]);

    function runRepoOperation(operation) {
        if (!currentRepo) return;
        onNotice?.("");
        if (!live) {
            setConfirmDisconnect(false);
            onDemoRepoOperation?.(operation);
            return;
        }
        action.run(
            (signal) => toolsPost(scope, `/github/repositories/${encodeURIComponent(currentRepo.id)}/${operation}`, undefined, signal),
            () => {
                setConfirmDisconnect(false);
                onNotice?.(operation === "sync" ? "Repository sync complete." : "Repository disconnected.");
                onRefresh?.();
            },
        );
    }

    const repoHref = currentRepo ? repositoryUrl(currentRepo.fullName) : null;

    return (
        <>
            <section className={styles.panel} aria-label={t("Repository connection")}>
                <div className={styles.heading}>
                    <h2>
                        <GitBranch size={17} aria-hidden="true" />
                        {t("Repository")}
                    </h2>
                    <span
                        className={styles.badge}
                        data-status={currentRepo ? (currentRepo.active ? "connected" : "cancelled") : "pending"}
                    >
                        {t(currentRepo ? (currentRepo.active ? "Connected" : "Disconnected") : "Not connected")}
                    </span>
                </div>

                {currentRepo ? (
                    <>
                        <div className={styles.repoFacts}>
                            <div>
                                <span>{t("Connected repository")}</span>
                                {repoHref ? (
                                    <a href={repoHref} target="_blank" rel="noreferrer">
                                        {currentRepo.fullName} <ArrowUpRight size={13} aria-hidden="true" />
                                    </a>
                                ) : (
                                    <strong>{currentRepo.fullName}</strong>
                                )}
                            </div>
                            <div>
                                <span>{t("Default branch")}</span>
                                <strong>{currentRepo.defaultBranch || t("Unknown")}</strong>
                            </div>
                        </div>

                        {repositories.length > 1 && (
                            <label className={styles.repoPicker}>
                                {t("Repository")}
                                <select
                                    value={currentRepo.id}
                                    disabled={action.pending}
                                    onChange={(event) => {
                                        onSelectRepo(event.target.value);
                                        setSelectedId(null);
                                        setConfirmDisconnect(false);
                                    }}
                                >
                                    {repositories.map((repo) => (
                                        <option key={repo.id} value={repo.id}>
                                            {repo.fullName}{!repo.active ? ` (${t("disconnected")})` : ""}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}

                        <div className={styles.health} aria-label={t("Integration health")}>
                            <div>
                                <strong>{t("Last sync")}</strong>
                                <span>
                                    {currentRepo.lastSyncedAt
                                        ? displayDate(currentRepo.lastSyncedAt, locale)
                                        : t("No completed sync recorded")}
                                </span>
                            </div>
                            <div className={styles.healthActions}>
                                {live && (
                                    <button
                                        className="devsphere-button"
                                        type="button"
                                        disabled={action.pending}
                                        onClick={onRefresh}
                                    >
                                        <RefreshCw size={14} aria-hidden="true" /> {t("Refresh evidence")}
                                    </button>
                                )}
                                {canManage && currentRepo.active && (
                                    <>
                                        <button
                                            className="devsphere-button devsphere-button-primary"
                                            type="button"
                                            disabled={action.pending || confirmDisconnect}
                                            onClick={() => runRepoOperation("sync")}
                                        >
                                            <RefreshCw size={14} aria-hidden="true" />{" "}
                                            {t(action.pending && !confirmDisconnect ? "Syncing…" : "Sync now")}
                                        </button>
                                        {!confirmDisconnect && (
                                            <button
                                                className="devsphere-button"
                                                type="button"
                                                disabled={action.pending}
                                                onClick={() => setConfirmDisconnect(true)}
                                            >
                                                {t("Disconnect")}
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>

                        {confirmDisconnect && canManage && currentRepo.active && (
                            <div className={styles.confirmBox}>
                                <p>{t("Disconnect this repository from the project?")}</p>
                                <div className={styles.rowActions}>
                                    <button
                                        className="devsphere-button"
                                        type="button"
                                        disabled={action.pending}
                                        onClick={() => runRepoOperation("disconnect")}
                                    >
                                        {t(action.pending ? "Disconnecting…" : "Confirm disconnect")}
                                    </button>
                                    <button
                                        className="devsphere-button"
                                        type="button"
                                        disabled={action.pending}
                                        onClick={() => setConfirmDisconnect(false)}
                                    >
                                        {t("Cancel")}
                                    </button>
                                </div>
                            </div>
                        )}

                        <ToolsActionError
                            error={action.error}
                            fallback="Could not complete the repository action. Try again."
                        />
                    </>
                ) : (
                    <EmptyState
                        icon={GitBranch}
                        compact
                        title={t("No GitHub repository connected")}
                        description={t(canManage
                            ? "Connect a repository from an existing GitHub App installation to start collecting evidence."
                            : "A project manager can connect a repository.")}
                        actionLabel={canConnect ? t("Connect repository") : undefined}
                        onAction={canConnect ? onOpenConnect : undefined}
                    />
                )}

                <GitHubAccount live={live} />
            </section>

            <section className={styles.panel} aria-label={t("Repository activity")}>
                <div className={styles.tabs} role="group" aria-label={t("Activity view")}>
                    {Object.entries(activityTabs).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            aria-pressed={tab === key}
                            onClick={() => {
                                if (tab === key) return;
                                setTab(key);
                                setStatus("");
                                setPage(1);
                            }}
                        >
                            {t(label)}
                            {currentRepo && !evidence.loading && <span>{activityPage.counts[key]}</span>}
                        </button>
                    ))}
                </div>

                {currentRepo && (
                    <div className={styles.filters}>
                        <form
                            onSubmit={(event) => {
                                event.preventDefault();
                                const query = String(new FormData(event.currentTarget).get("search") || "").trim();
                                setSearch(query);
                                setPage(1);
                            }}
                        >
                            <input
                                name="search"
                                type="search"
                                aria-label={t("Search GitHub activity")}
                                placeholder={t("Task key, PR number or SHA")}
                                maxLength={120}
                            />
                            <button className="devsphere-button" type="submit">
                                <Search size={14} aria-hidden="true" /> {t("Search")}
                            </button>
                        </form>
                        <label>
                            {t("Status")}
                            <select
                                value={status}
                                onChange={(event) => {
                                    setStatus(event.target.value);
                                    setPage(1);
                                }}
                            >
                                <option value="">{t("All statuses")}</option>
                                {activityPage.statuses.map((value) => (
                                    <option key={value} value={value}>{t(enumLabel(value))}</option>
                                ))}
                            </select>
                        </label>
                    </div>
                )}

                {!currentRepo ? (
                    <p className={styles.empty}>
                        <GitPullRequest size={19} aria-hidden="true" />
                        {t("Repository activity will appear after you connect GitHub.")}
                    </p>
                ) : evidence.loading ? (
                    <LoadingState variant="inline" label={t("Loading GitHub activity…")} />
                ) : evidence.error ? (
                    <ErrorState
                        compact
                        headingLevel="h3"
                        title={t("Could not load repository activity")}
                        message={t("Check your connection and try again.")}
                        onRetry={onRefresh}
                    />
                ) : activityPage.items.length === 0 ? (
                    <p className={styles.empty}>
                        {tab === "ci" ? <Workflow size={19} aria-hidden="true" /> : <GitCommit size={19} aria-hidden="true" />}
                        {t(search || status
                            ? "No activity matches these filters."
                            : "No activity recorded for this view yet.")}
                    </p>
                ) : (
                    <div className={styles.activityWorkspace}>
                        <div className={styles.activityColumn}>
                            <ul className={styles.list}>
                                {activityPage.items.map((item) => {
                                    const href = evidenceUrl(currentRepo, item);
                                    const shortSha = (item.prHeadSha || item.commitSha || "").slice(0, 7);
                                    const isSelected = selectedActivity?.id === item.id;
                                    const isPr = isPullRequestActivity(item);
                                    const RowIcon = item.kind === "CI_RUN" ? Workflow : isPr ? GitPullRequest : GitCommit;
                                    const taskKey = item.task?.itemKey || item.task?.key;
                                    return (
                                        <li key={`${item.kind}:${item.id}`} data-selected={isSelected ? "true" : "false"}>
                                            <div className={styles.activity}>
                                                <div>
                                                    <button
                                                        type="button"
                                                        className={styles.activitySelectButton}
                                                        aria-pressed={isSelected}
                                                        onClick={() => setSelectedId(item.id)}
                                                    >
                                                        <RowIcon size={15} aria-hidden="true" />
                                                        <span>
                                                            {isPr && item.prNumber ? `#${item.prNumber} · ` : ""}
                                                            {item.title}
                                                        </span>
                                                    </button>
                                                    <span className={styles.meta}>
                                                        {t(item.label)} · {displayDate(item.happenedAt, locale)}
                                                        {shortSha && <> · <code>{shortSha}</code></>}
                                                    </span>
                                                </div>
                                                <div className={styles.rowActions}>
                                                    {item.displayStatus && (
                                                        <span className={styles.badge} data-status={statusBadgeKey(item.displayStatus)}>
                                                            {t(enumLabel(item.displayStatus))}
                                                        </span>
                                                    )}
                                                    {href && (
                                                        <a
                                                            className={styles.externalIconLink}
                                                            href={href}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            aria-label={t("Open {title} on GitHub", { title: item.title })}
                                                        >
                                                            <ArrowUpRight size={14} aria-hidden="true" />
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                            {item.workItemId && slug && (
                                                <Link
                                                    className={styles.task}
                                                    href={projectHref(slug, "backlog", {
                                                        task: item.workItemId,
                                                        ...(projectId ? { project: projectId } : {}),
                                                    })}
                                                >
                                                    {taskKey ? `${taskKey} · ${item.task.title}` : t("Open linked work item")}
                                                </Link>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>

                            {activityPage.total > 0 && (
                                <nav className={styles.pagination} aria-label={t("Activity pagination")}>
                                    <span>
                                        {t("Page {current} of {pages} · {total} results", {
                                            current: activityPage.current,
                                            pages: activityPage.pages,
                                            total: activityPage.total,
                                        })}
                                    </span>
                                    <button
                                        type="button"
                                        className="devsphere-button"
                                        disabled={activityPage.current <= 1}
                                        onClick={() => setPage(activityPage.current - 1)}
                                    >
                                        {t("Previous")}
                                    </button>
                                    <button
                                        type="button"
                                        className="devsphere-button"
                                        disabled={activityPage.current >= activityPage.pages}
                                        onClick={() => setPage(activityPage.current + 1)}
                                    >
                                        {t("Next")}
                                    </button>
                                </nav>
                            )}
                        </div>

                        {selectedActivity && (
                            <GitHubDetails
                                key={selectedActivity.id}
                                scope={scope}
                                slug={slug}
                                projectId={projectId}
                                repository={currentRepo}
                                activity={selectedActivity}
                                ciRuns={evidence.ciRuns}
                                codeReviews={evidence.codeReviews}
                                canReview={canUseAi}
                                canContribute={canContribute}
                                live={live}
                                onCiRecorded={live ? () => onRefresh?.() : onDemoCiRecorded}
                                onReviewSaved={live ? () => onRefresh?.() : onDemoReviewSaved}
                            />
                        )}
                    </div>
                )}
            </section>
        </>
    );
}
