const requiredChecks = ["Build", "Unit tests", "Integration tests"];

const githubDemoCheckDelay = 2000;

const githubDemoStates = {
    running: { pullRequestStatus: "Open", checks: ["Passed", "Running", "Pending"] },
    failed: { pullRequestStatus: "Open", checks: ["Passed", "Passed", "Failed"] },
    open: { pullRequestStatus: "Open", checks: ["Passed", "Passed", "Passed"] },
    ready: { pullRequestStatus: "Merged", checks: ["Passed", "Passed", "Passed"] },
};

export function normalizePullRequestUrl(value) {
    try {
        const url = new URL(value?.trim());
        if (url.protocol === "https:" && url.host === "github.com" && !url.username && !url.password
            && /^\/[^/]+\/[^/]+\/pull\/\d+\/?$/.test(url.pathname)) return url.href;
    } catch {
        return null;
    }
    return null;
}

export function usesGitHubDemo(item) {
    return item.type === "Task" || item.type === "Bug";
}

export function readTaskGitHub(item) {
    const submitted = (item.status === "In review" || item.status === "Done") && item.reviewEvidence?.kind === "code";
    const record = submitted ? item.reviewEvidence.githubDemo : item.githubDemo;
    const pullRequest = normalizePullRequestUrl(submitted ? item.reviewEvidence.pullRequest : record?.pullRequest);
    if (!pullRequest) return null;
    const matchesPullRequest = normalizePullRequestUrl(record?.pullRequest) === pullRequest;
    const state = matchesPullRequest && Object.hasOwn(githubDemoStates, record?.state) ? record.state : null;
    const demo = state && githubDemoStates[state];
    const submittedChecks = submitted && Array.isArray(record?.checks) ? record.checks : null;
    const [, owner, repository, , number] = new URL(pullRequest).pathname.split("/");
    return {
        pullRequest, label: `${owner}/${repository} #${number}`, state, submitted,
        pullRequestStatus: demo ? (submitted ? record.pullRequestStatus ?? demo.pullRequestStatus : demo.pullRequestStatus) : undefined,
        checks: demo ? submittedChecks ?? requiredChecks.map((name, index) => ({ name, status: demo.checks[index] })) : [],
    };
}

export function githubHandoffIssue(item) {
    const github = readTaskGitHub(item);
    if (!github) return "Link a pull request before sending for review.";
    if (github.state === "ready") return "";
    if (github.state === "failed") return "Required checks failed. Review the failed check before sending.";
    if (github.state === "running") return "Wait for the required checks to finish.";
    if (github.state === "open") return "The pull request must be merged before sending.";
    return "Required checks have not been verified.";
}

export function canEditTaskGitHub(item, permissions) {
    return usesGitHubDemo(item) && permissions.isAssignedDeveloper && item.status === "In progress"
        && item.definitionOfDone !== "manual";
}

export function remainingGitHubDemoDelay(readyAt) {
    return Number.isFinite(readyAt) ? Math.max(0, readyAt - Date.now()) : githubDemoCheckDelay;
}

export function applyTaskGitHubChange(item, permissions, action, value) {
    if (!canEditTaskGitHub(item, permissions)) return { error: "Only the assigned Developer can update GitHub evidence before review." };
    const current = item.githubDemo;
    if (action === "link") {
        const pullRequest = normalizePullRequestUrl(value);
        if (!pullRequest) return { error: "Enter a valid GitHub pull request URL." };
        if (current?.pullRequest === pullRequest && ["running", "ready"].includes(current.state)) return { item };
        return { item: { ...item, githubDemo: { pullRequest, state: "running", readyAt: Date.now() + githubDemoCheckDelay } } };
    }
    if (action === "completeChecks") {
        if (current?.state !== "running" || current.pullRequest !== value || current.readyAt > Date.now()) return { item };
        return { item: { ...item, githubDemo: { pullRequest: current.pullRequest, state: "ready" } } };
    }
    return { error: "Link a pull request to view its checks." };
}
