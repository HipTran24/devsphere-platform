import { apiFetch, ApiClientError } from "../../../lib/api-client.js";

const INTERNAL_ROLES = ["PM", "DEVELOPER", "VIEWER", "PO", "QA", "BA", "SCRUM_MASTER"];
const MIME_TYPES = {
    PDF: "application/pdf",
    XLSX: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export const CHANNEL_PAGE_SIZE = 50;
export const REPORT_TYPES = ["DAILY", "WEEKLY", "SPRINT", "RISK", "CODE_QUALITY", "CLIENT_ROADMAP"];

export function projectToolsAccess(roles, workspaceId, projectId, userId) {
    const assigned = new Set(Array.isArray(roles) ? roles : []);
    const ready = Boolean(workspaceId && projectId && userId);
    const manager = ready && assigned.has("PM");
    return {
        read: ready && INTERNAL_ROLES.some((role) => assigned.has(role)),
        manage: manager,
        contribute: manager || (ready && assigned.has("DEVELOPER")),
        key: JSON.stringify([workspaceId, projectId, userId, [...assigned].sort()]),
    };
}

export function projectToolsPath(workspaceId, projectId) {
    return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
}

export function gitReviewType(activity, canReview) {
    if (!canReview || !activity?.id) return null;
    const pr = activity.kind === "PULL_REQUEST";
    const sha = pr ? activity.prHeadSha : activity.commitSha;
    if (!/^[a-f0-9]{40}$/.test(sha) || sha === "0".repeat(40)) return null;
    if (pr) return activity.prNumber > 0 ? "PR_REVIEW" : null;
    return activity.kind === "COMMIT" || activity.kind === "BRANCH" ? "PUSH_REVIEW" : null;
}

export function toolsRead(scope, path, signal) {
    return apiFetch(`${scope}${path}`, { signal, cache: "no-store", redirect: "error" });
}

export function toolsPost(scope, path, body, signal) {
    return apiFetch(`${scope}${path}`, { method: "POST", body, signal, cache: "no-store", redirect: "error" });
}

export function toolsPatch(scope, path, body, signal) {
    return apiFetch(`${scope}${path}`, { method: "PATCH", body, signal, cache: "no-store", redirect: "error" });
}

export function toolsDelete(scope, path, signal) {
    return apiFetch(`${scope}${path}`, { method: "DELETE", signal, cache: "no-store", redirect: "error" });
}

export async function downloadReport(scope, reportId, format, signal, { clientView = false } = {}) {
    const mime = Object.hasOwn(MIME_TYPES, format) ? MIME_TYPES[format] : null;
    if (!mime || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(reportId)) {
        throw new ApiClientError("Invalid report download request", { status: 400 });
    }
    const query = new URLSearchParams({ format });
    if (clientView) query.set("clientView", "true");
    const response = await apiFetch(`${scope}/reports/${reportId}/export?${query}`, {
        responseType: "response",
        headers: { Accept: mime },
        cache: "no-store",
        redirect: "error",
        signal,
    });

    if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== mime) {
        throw new ApiClientError("Unexpected report download format", { status: 502 });
    }
    return {
        blob: await response.blob(),
        filename: `report-${reportId.toLowerCase()}.${format.toLowerCase()}`,
    };
}

export function saveReportDownload({ blob, filename }) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    try {
        link.click();
    } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

export function selectHeadEvidence(activity, entries, { includeUnlinked = false } = {}) {
    const head = (activity.prHeadSha || activity.commitSha)?.toLowerCase();
    const comparable = entries.filter((entry) => entry.repositoryId === activity.repositoryId
        && (activity.prNumber == null || entry.prNumber === activity.prNumber || (includeUnlinked && entry.prNumber == null))
        && (activity.workItemId == null || entry.workItemId == null || entry.workItemId === activity.workItemId));
    return {
        matches: head ? comparable.filter((entry) => entry.headSha?.toLowerCase() === head) : [],
        mismatched: Boolean(head && activity.prNumber != null && comparable.some((entry) => entry.prNumber === activity.prNumber && entry.headSha && entry.headSha.toLowerCase() !== head)),
    };
}

export function mergeMessages(...messageGroups) {
    const indexed = new Map();
    for (const messages of messageGroups) {
        for (const message of messages) indexed.set(message.id, message);
    }
    return Array.from(indexed.values()).sort((a, b) => (
        new Date(a.sentAt) - new Date(b.sentAt) || a.id.localeCompare(b.id)
    ));
}

export function reportTitle(report) {
    const title = report.content?.title;
    return typeof title === "string" && title.trim() ? title.trim() : `${enumLabel(report.type)} report`;
}

const toolsDateFormatters = new Map();

function getToolsDateFormatter(locale, withTime) {
    const langTag = locale === "vi" ? "vi-VN" : undefined;
    const key = `${langTag ?? "default"}:${withTime ? "dt" : "d"}`;
    let formatter = toolsDateFormatters.get(key);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat(langTag, withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" });
        toolsDateFormatters.set(key, formatter);
    }
    return formatter;
}

export function enumLabel(value) {
    if (!value) return "Unknown";
    if (value === "CODE_QUALITY") return "Code quality";
    const words = value.toLowerCase().replaceAll("_", " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
}

export function displayDate(value, locale = "en") {
    if (!value) return "Unknown";
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const parsed = new Date(isDate ? `${value}T00:00:00` : value);
    if (Number.isNaN(parsed.getTime())) return "Unknown";
    return getToolsDateFormatter(locale, !isDate).format(parsed);
}
