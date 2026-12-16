import EmptyState from "../../components/ui/EmptyState";
import ErrorState from "../../components/ui/ErrorState";
import LoadingState from "../../components/ui/LoadingState";

export function ResourceState({ resource, empty = false, emptyTitle = "Nothing to show yet", emptyMessage, children }) {
    if (resource.error) {
        const denied = [401, 403].includes(resource.error.status);
        return <ErrorState title={denied ? "Access denied" : "Could not load this view"}
            message={denied ? "Your current account cannot access this resource." : resource.error.message}
            onRetry={denied ? undefined : resource.reload} />;
    }
    if (resource.pending || resource.data === undefined) return <LoadingState label="Loading…" />;
    if (empty) return <EmptyState title={emptyTitle} description={emptyMessage} />;
    return children;
}

export function displayStatus(value) {
    return typeof value === "string" && value ? value.toLowerCase().replaceAll("_", " ").replace(/^./, (char) => char.toUpperCase()) : "Not set";
}

export function displayDate(value, locale = "en-GB") {
    const time = Date.parse(value);
    return Number.isFinite(time)
        ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(time) : "Not set";
}

export function ActionResult({ action, className, errorClassName }) {
    return <>
        {action.error && <p className={errorClassName} role="alert">{action.error}</p>}
        {action.notice && <p className={className} role="status">{action.notice}</p>}
    </>;
}

export function projectPath(workspaceId, projectId) {
    return "/api/v1/workspaces/" + encodeURIComponent(workspaceId) + "/projects/" + encodeURIComponent(projectId);
}
