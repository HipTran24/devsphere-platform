export const activityTabs = {
    activity: "Activity",
    pulls: "Pull requests",
    ci: "CI runs",
    unlinked: "Unlinked activity",
};

const ACTIVITY_LABELS = {
    BRANCH: "Branch",
    COMMIT: "Commit",
    PUSH: "Commit",
    PULL_REQUEST: "Pull request",
    HUMAN_REVIEW: "Human review",
    QUALITY_GATE: "Quality gate",
};

const PAGE_SIZE = 10;

export function repositoryUrl(fullName) {
    if (typeof fullName !== "string") return null;
    const parts = fullName.trim().split("/");
    if (parts.length !== 2 || parts.some((part) => !/^[a-z0-9_.-]+$/i.test(part) || part === "." || part === "..")) {
        return null;
    }
    return `https://github.com/${parts.map(encodeURIComponent).join("/")}`;
}

function naturalId(value) {
    return /^[1-9][0-9]*$/.test(String(value ?? ""));
}

export function evidenceUrl(repository, row) {
    const base = repositoryUrl(repository?.fullName);
    if (!base || !row) return null;
    if (row.kind === "CI_RUN" && naturalId(row.githubRunId)) return `${base}/actions/runs/${row.githubRunId}`;
    if ((row.kind === "PULL_REQUEST" || row.prNumber != null) && naturalId(row.prNumber)) {
        return `${base}/pull/${row.prNumber}`;
    }
    const sha = row.commitSha || row.prHeadSha;
    if (/^[a-f0-9]{40}$/i.test(sha || "")) return `${base}/commit/${sha}`;
    return null;
}

export function statusBadgeKey(value) {
    if (!value) return "unknown";
    return String(value).trim().toLowerCase();
}

export function isPullRequestActivity(activity) {
    return Boolean(activity && (activity.kind === "PULL_REQUEST" || activity.prNumber != null) && activity.kind !== "CI_RUN");
}

export function resolveAiReviewJobType(activity, canReview) {
    if (!canReview || !activity?.id || activity.kind === "CI_RUN") return null;
    const isPr = isPullRequestActivity(activity);
    const sha = isPr ? (activity.prHeadSha || activity.commitSha) : (activity.commitSha || activity.prHeadSha);
    if (!/^[a-f0-9]{40}$/i.test(sha || "") || sha === "0".repeat(40)) return null;
    if (isPr) return Number(activity.prNumber) > 0 || activity.kind === "PULL_REQUEST" ? "PR_REVIEW" : null;
    return "PUSH_REVIEW";
}

export function buildActivityPage(repositoryId, { activities = [], ciRuns = [], workItems = [] }, { tab = "activity", search = "", status = "", page = 1 }) {
    const tasks = new Map(workItems.map((item) => [item.id, item]));
    const projectActivities = activities
        .filter((activity) => activity.repositoryId === repositoryId)
        .map((activity) => {
            const isPr = activity.kind === "PULL_REQUEST" || activity.prNumber != null;
            const label = ACTIVITY_LABELS[activity.kind] || (isPr ? "Pull request" : "Repository event");
            const fallbackTitle = activity.prNumber ? `Pull request #${activity.prNumber}` : label;
            return {
                ...activity,
                label,
                title: activity.title || fallbackTitle,
                displayStatus: activity.state || "",
                task: activity.workItemId ? tasks.get(activity.workItemId) : undefined,
            };
        });

    const projectRuns = ciRuns
        .filter((run) => run.repositoryId === repositoryId)
        .map((run) => ({
            ...run,
            kind: "CI_RUN",
            label: "CI run",
            title: run.githubRunId ? `Workflow run #${run.githubRunId}` : "Workflow run",
            displayStatus: run.conclusion || run.status || "",
            happenedAt: run.completedAt || run.startedAt || run.createdAt,
            commitSha: run.headSha,
            task: run.workItemId ? tasks.get(run.workItemId) : undefined,
        }));

    const all = {
        activity: projectActivities,
        pulls: projectActivities.filter((item) => item.kind === "PULL_REQUEST" || item.prNumber != null),
        ci: projectRuns,
        unlinked: [...projectActivities, ...projectRuns].filter((item) => !item.workItemId),
    };

    const items = all[tab] || all.activity;
    const statuses = Array.from(new Set(items.map((item) => item.displayStatus).filter(Boolean))).sort();
    const normalized = search.trim().toLowerCase();
    const matched = [...items]
        .filter((item) => (!status || item.displayStatus === status)
            && (!normalized || [
                item.title,
                item.label,
                item.task?.key,
                item.task?.itemKey,
                item.task?.title,
                item.prHeadSha,
                item.commitSha,
                item.actorLogin,
                item.githubRunId,
                item.prNumber,
            ].some((value) => String(value ?? "").toLowerCase().includes(normalized))))
        .sort((first, second) => (Date.parse(second.happenedAt) || 0) - (Date.parse(first.happenedAt) || 0));

    const pages = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
    const current = Math.min(Math.max(1, page), pages);

    return {
        counts: Object.fromEntries(Object.entries(all).map(([id, rows]) => [id, rows.length])),
        statuses,
        allActivities: projectActivities,
        allMatched: matched,
        items: matched.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
        total: matched.length,
        current,
        pages,
    };
}

export function createDemoGitHubState(slug = "devsphere") {
    const repoId = "demo-repo-1";
    const prSha = "7f8e9a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f";
    const commitSha = "3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d";
    return {
        repositories: [{
            id: repoId,
            fullName: `devsphere/${slug || "platform"}`,
            defaultBranch: "main",
            githubInstallationId: 40812,
            githubRepoId: 912045,
            isPrivate: true,
            active: true,
            lastSyncedAt: "2026-12-16T09:15:00Z",
        }],
        workItems: [
            { id: "demo-task-1", itemKey: "SCRUM-14", title: "Harden GitHub webhook delivery and CI checks" },
            { id: "demo-task-2", itemKey: "SCRUM-18", title: "Add release milestone acceptance gate" },
        ],
        activities: [
            {
                id: "demo-pr-42",
                repositoryId: repoId,
                workItemId: "demo-task-1",
                kind: "PULL_REQUEST",
                prNumber: 42,
                prHeadSha: prSha,
                actorLogin: "kieutien",
                state: "OPEN",
                title: "Verify quality gate checks before sprint sign-off",
                happenedAt: "2026-12-16T09:10:00Z",
            },
            {
                id: "demo-commit-1",
                repositoryId: repoId,
                workItemId: null,
                kind: "COMMIT",
                commitSha,
                actorLogin: "minh-dev",
                state: "COMMITTED",
                title: "Normalize pagination cursor when repository list is empty",
                happenedAt: "2026-12-16T08:40:00Z",
            },
        ],
        ciRuns: [
            {
                id: "demo-ci-1",
                repositoryId: repoId,
                workItemId: "demo-task-1",
                githubRunId: 882104,
                runAttempt: 1,
                prNumber: 42,
                headSha: prSha,
                status: "COMPLETED",
                conclusion: "SUCCESS",
                checks: [{ name: "mvnw verify", status: "PASSED" }, { name: "eslint --max-warnings=0", status: "PASSED" }],
                completedAt: "2026-12-16T09:14:00Z",
            },
        ],
        codeReviews: [
            {
                id: "demo-review-1",
                repositoryId: repoId,
                workItemId: "demo-task-1",
                prNumber: 42,
                headSha: prSha,
                reviewerKind: "HUMAN",
                status: "PASS",
                summary: "Independent developer review verified webhook retry idempotency.",
                completedAt: "2026-12-16T09:16:00Z",
            },
        ],
    };
}
