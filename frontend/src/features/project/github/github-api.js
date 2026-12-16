export async function requestGitHub(slug, { resource, taskId, repository, number, activityId, artifactId, attempt, tab, search, status, page,
    body, signal, method = body ? "PUT" : "GET" } = {}) {
    const query = new URLSearchParams({ view: "github" });
    for (const [key, value] of Object.entries({ resource, taskId, repository, number, activityId, artifactId, attempt, tab, search, status, page })) {
        if (value !== undefined) query.set(key, value);
    }
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}?${query}`, {
        signal, cache: "no-store", method,
        ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
        throw new Error(data?.detail || data?.message || (response.status === 403
            ? "You do not have access to this GitHub project." : "GitHub integration is unavailable. Try again."));
    }
    return data;
}

export function activityUrl(repository, activity) {
    const base = `https://github.com/${repository.name.split("/").map(encodeURIComponent).join("/")}`;
    switch (activity.kind) {
        case "pr": return `${base}/pull/${activity.number}`;
        case "commit": return `${base}/commit/${activity.sha}`;
        case "branch": return `${base}/tree/${activity.branch.split("/").map(encodeURIComponent).join("/")}`;
        case "workflow": case "job": return `${base}/actions/runs/${activity.number}`;
        default: return `${base}/commit/${activity.sha}/checks`;
    }
}

export function activityStatus(activity) {
    return (activity.conclusion || activity.status || "unknown").replaceAll("_", " ");
}
