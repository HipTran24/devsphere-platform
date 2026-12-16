"use client";

import { useLocale } from "../appearance/LocaleProvider";
import { formatLocaleDate } from "../appearance/locale";
import EmptyState from "../../components/ui/EmptyState";
import ErrorState from "../../components/ui/ErrorState";
import LoadingState from "../../components/ui/LoadingState";

export function ResourceState({ resource, empty = false, emptyTitle = "Nothing to show yet", emptyMessage, children }) {
    const { t } = useLocale();
    if (resource.error) {
        const denied = [401, 403].includes(resource.error.status);
        return <ErrorState title={t(denied ? "Access denied" : "Could not load this view")}
            message={denied ? t("Your current account cannot access this resource.") : resource.error.message}
            onRetry={denied ? undefined : resource.reload} />;
    }
    if (resource.pending || resource.data === undefined) return <LoadingState label={t("Loading…")} />;
    if (empty) return <EmptyState title={t(emptyTitle)} description={t(emptyMessage)} />;
    return children;
}

export function displayStatus(value) {
    return typeof value === "string" && value ? value.toLowerCase().replaceAll("_", " ").replace(/^./, (char) => char.toUpperCase()) : "Not set";
}

export function displayDate(value, locale = "en") {
    return formatLocaleDate(locale, value, undefined, "Not set");
}

export function ActionResult({ action, className, errorClassName }) {
    const { t, translateError } = useLocale();
    return <>
        {action.error && <p className={errorClassName} role="alert">{translateError(action.error)}</p>}
        {action.notice && <p className={className} role="status">{t(action.notice)}</p>}
    </>;
}

export function projectPath(workspaceId, projectId) {
    return "/api/v1/workspaces/" + encodeURIComponent(workspaceId) + "/projects/" + encodeURIComponent(projectId);
}
