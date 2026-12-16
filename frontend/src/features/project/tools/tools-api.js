import { apiFetch, ApiClientError } from "../../../lib/api-client.js";

const INTERNAL_ROLES = ["PM", "DEVELOPER", "VIEWER"];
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

export function toolsRead(scope, path, signal) {
    return apiFetch(`${scope}${path}`, { signal, cache: "no-store", redirect: "error" });
}

export function toolsPost(scope, path, body, signal) {
    return apiFetch(`${scope}${path}`, { method: "POST", body, signal, cache: "no-store", redirect: "error" });
}

export async function downloadReport(scope, reportId, format, signal, { clientView = false } = {}) {
    const mime = Object.hasOwn(MIME_TYPES, format) ? MIME_TYPES[format] : null;
    if (!mime || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(reportId)) {
        throw new ApiClientError("Invalid report download request", { status: 400 });
    }
    const response = await apiFetch(`${scope}/reports/${reportId}/export?format=${format}${clientView ? "&clientView=true" : ""}`, {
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

export function mergeMessages(stored, received) {
    const indexed = new Map(stored.map((message) => [message.id, message]));
    received.forEach((message) => indexed.set(message.id, message));
    return Array.from(indexed.values()).sort((a, b) => (
        new Date(a.sentAt) - new Date(b.sentAt) || a.id.localeCompare(b.id)
    ));
}

export function reportTitle(report) {
    const title = report.content?.title;
    return typeof title === "string" && title.trim() ? title.trim() : `${enumLabel(report.type)} report`;
}

export function enumLabel(value) {
    if (!value) return "Unknown";
    if (value === "CODE_QUALITY") return "Code quality";
    const words = value.toLowerCase().replaceAll("_", " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
}

export function displayDate(value) {
    if (!value) return "Unknown";
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const parsed = new Date(isDate ? `${value}T00:00:00` : value);
    if (Number.isNaN(parsed.getTime())) return "Unknown";
    return new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        ...(isDate ? {} : { timeStyle: "short" }),
    }).format(parsed);
}
