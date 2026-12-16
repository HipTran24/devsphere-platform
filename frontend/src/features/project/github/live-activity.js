export const activityTabs = {
    activity: "Activity",
    pulls: "Pull requests",
    ci: "CI runs",
    unlinked: "Unlinked activity",
};

const ACTIVITY_LABELS = {
    BRANCH: "Branch",
    COMMIT: "Commit",
    PULL_REQUEST: "Pull request",
    HUMAN_REVIEW: "Human review",
    QUALITY_GATE: "Quality gate",
};
const PAGE_SIZE = 10;

export function repositoryUrl(fullName) {
    if (typeof fullName !== "string") return null;
    const parts = fullName.split("/");
    if (parts.length !== 2 || parts.some((part) => !/^[a-z0-9_.-]+$/i.test(part) || part === "." || part === "..")) {
        return null;
    }
    return `https://github.com/${parts.map(encodeURIComponent).join("/")}`;
}

function naturalId(value) {
    return /^[1-9][0-9]*$/.test(String(value ?? ""));
}

export function evidenceUrl(repository, row) {
    const base = repositoryUrl(repository.fullName);
    if (!base) return null;
    if (row.kind === "CI_RUN" && naturalId(row.githubRunId)) return `${base}/actions/runs/${row.githubRunId}`;
    if (row.kind === "PULL_REQUEST" && naturalId(row.prNumber)) return `${base}/pull/${row.prNumber}`;
    if (row.kind === "COMMIT" && /^[a-f0-9]{40}$/i.test(row.commitSha || "")) return `${base}/commit/${row.commitSha}`;
    return null;
}

export function buildActivityPage(repositoryId, { activities, ciRuns, workItems }, { tab, search, status, page }) {
    const tasks = new Map(workItems.map((item) => [item.id, item]));
    const projectActivities = activities.filter((activity) => activity.repositoryId === repositoryId).map((activity) => {
        const label = ACTIVITY_LABELS[activity.kind] || "Repository event";
        return { ...activity, label, title: activity.title || (activity.prNumber ? `Pull request #${activity.prNumber}` : label),
            displayStatus: activity.state || "", task: tasks.get(activity.workItemId) };
    });
    const projectRuns = ciRuns.filter((run) => run.repositoryId === repositoryId).map((run) => ({
        ...run, kind: "CI_RUN", label: "CI run", title: run.githubRunId ? `Workflow run #${run.githubRunId}` : "Workflow run",
        displayStatus: run.conclusion || run.status, happenedAt: run.completedAt || run.startedAt || run.createdAt,
        commitSha: run.headSha, task: tasks.get(run.workItemId),
    }));
    const all = {
        activity: projectActivities,
        pulls: projectActivities.filter((item) => item.kind === "PULL_REQUEST"),
        ci: projectRuns,
        unlinked: [...projectActivities, ...projectRuns].filter((item) => !item.workItemId),
    };
    const items = all[tab] || all.activity;
    const statuses = [...new Set(items.map((item) => item.displayStatus).filter(Boolean))].sort();
    const normalized = search.trim().toLowerCase();
    const matched = items.filter((item) => (!status || item.displayStatus === status)
        && (!normalized || [item.title, item.label, item.task?.key, item.task?.title, item.prHeadSha,
            item.commitSha, item.actorLogin, item.githubRunId, item.prNumber]
            .some((value) => String(value ?? "").toLowerCase().includes(normalized))))
        .toSorted((first, second) => (Date.parse(second.happenedAt) || 0) - (Date.parse(first.happenedAt) || 0));
    const pages = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
    const current = Math.min(page, pages);
    return {
        counts: Object.fromEntries(Object.entries(all).map(([id, rows]) => [id, rows.length])),
        statuses,
        items: matched.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
        total: matched.length,
        current,
        pages,
    };
}
