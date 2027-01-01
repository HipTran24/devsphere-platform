import { apiFetch } from "../../../lib/api-client.js";
import { toolsPost, toolsRead } from "./tools-api.js";

const FILE_TYPES = Object.freeze({
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "application/pdf": "pdf",
    "text/plain": "txt",
    "application/json": "json",
    "application/zip": "zip",
    "text/markdown": "md",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
});
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const S3_HOST = /^(?:(?<bucket>[a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\.)?s3(?:\.(?<region>[a-z]{2}(?:-[a-z]+)+-\d))?\.amazonaws\.com$/;
const S3_BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const STORAGE_REQUEST = { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", mode: "cors" };

export const CHAT_FILE_ACCEPT = Object.keys(FILE_TYPES).join(",");

function isSafeFile(contentType, size) {
    return Object.hasOwn(FILE_TYPES, contentType) && Number.isSafeInteger(size) && size >= 0 && size <= MAX_FILE_SIZE;
}

export function chatFileProblem(file) {
    if (!file || !file.name || file.name.length > 255) return "Choose a file with a name of 255 characters or fewer.";
    if (file.size > MAX_FILE_SIZE) return "Choose a file no larger than 20 MiB.";
    if (!isSafeFile(file.type, file.size)) return "Choose a PNG, JPEG, GIF, PDF, text, JSON, ZIP, Markdown or XLSX file.";
    return null;
}

function validStorageKey(key, workspaceId, projectId) {
    if (![workspaceId, projectId].every((id) => UUID_PATTERN.test(id))) return false;
    const prefix = `workspaces/${workspaceId}/projects/${projectId}/attachments/`;
    if (!key.startsWith(prefix)) return false;
    const segments = key.slice(prefix.length).split("/");
    return segments.length === 2 && UUID_PATTERN.test(segments[0])
        && segments[1] !== "." && segments[1] !== ".." && /^[A-Za-z0-9_.-]{1,255}$/.test(segments[1]);
}

function hasValidSignature(url, host, method) {
    const params = url.searchParams;
    const date = params.get("X-Amz-Date");
    const expires = params.get("X-Amz-Expires");
    const signedHeaders = params.get("X-Amz-SignedHeaders");
    const credential = params.get("X-Amz-Credential")?.split("/");
    const operation = params.get("x-id");
    const hasDuplicates = Array.from(params.keys()).some((key) => params.getAll(key).length !== 1);
    return !hasDuplicates
        && params.get("X-Amz-Algorithm") === "AWS4-HMAC-SHA256"
        && /^\d{8}T\d{6}Z$/.test(date)
        && /^\d{1,3}$/.test(expires) && Number(expires) > 0 && Number(expires) <= 300
        && /^[a-f0-9]{64}$/.test(params.get("X-Amz-Signature"))
        && signedHeaders === (method === "PUT" ? "content-type;host" : "host")
        && credential?.length === 5 && credential[1] === date.slice(0, 8)
        && (!host.region || credential[2] === host.region) && credential[3] === "s3" && credential[4] === "aws4_request"
        && (!operation || operation === (method === "PUT" ? "PutObject" : "GetObject"));
}

export function validateChatStorageUrl(candidate, { workspaceId, projectId, storageKey, method }) {
    const unavailable = () => new Error("File storage is unavailable for this project.");
    if (!["GET", "PUT"].includes(method) || typeof candidate !== "string" || /[\\\s]/.test(candidate)) throw unavailable();
    let url;
    try {
        url = new URL(candidate);
    } catch {
        throw unavailable();
    }
    const host = url.hostname.match(S3_HOST)?.groups;
    if (!host || host.bucket?.includes("..") || url.protocol !== "https:" || url.port || url.username || url.password || url.hash) {
        throw unavailable();
    }
    let object = url.pathname.slice(1);
    if (!host.bucket) {
        const split = object.indexOf("/");
        const bucket = object.slice(0, split);
        if (split < 0 || !S3_BUCKET.test(bucket) || bucket.includes("..")) throw unavailable();
        object = object.slice(split + 1);
    }
    if (!validStorageKey(object, workspaceId, projectId)
        || (method === "PUT" && object !== storageKey)
        || !hasValidSignature(url, host, method)) {
        throw unavailable();
    }
    return url.href;
}

export async function uploadChatFile({ scope, workspaceId, projectId, messageId, file, signal, onPhase }) {
    const problem = chatFileProblem(file);
    if (problem) throw new Error(problem);
    if (!globalThis.crypto?.subtle) throw new Error("A secure browser connection is needed to attach files.");
    onPhase("Preparing file…");
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    signal.throwIfAborted();
    const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const request = await toolsPost(scope, "/attachments/upload-request", {
        filename: file.name,
        contentType: file.type,
        fileSize: file.size,
        sha256,
        kind: "CHAT_FILE",
        parentId: messageId,
        visibility: "INTERNAL",
    }, signal);
    if (!UUID_PATTERN.test(request?.attachmentId)) throw new Error("File storage did not return an attachment.");
    const url = validateChatStorageUrl(request.uploadUrl, { workspaceId, projectId, storageKey: request.storageKey, method: "PUT" });
    onPhase("Uploading file…");
    const response = await fetch(url, {
        ...STORAGE_REQUEST,
        method: "PUT",
        signal,
        headers: { "Content-Type": file.type },
        body: file,
    }).catch((error) => {
        signal.throwIfAborted();
        throw new Error("File storage could not be reached.", { cause: error });
    });
    if (!response.ok) throw new Error("File storage did not accept the upload.");
    return request.attachmentId;
}

export function confirmChatFile(scope, id, signal) {
    return toolsPost(scope, `/attachments/${encodeURIComponent(id)}/confirm`, { visibility: "INTERNAL" }, signal);
}

function downloadName(file) {
    const stem = file.filename.split(/[\\/]/).at(-1).replace(/\.[^.]*$/, "")
        .replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100) || "attachment";
    return `${stem}.${FILE_TYPES[file.contentType]}`;
}

export async function downloadChatFile({ scope, workspaceId, projectId, file, signal }) {
    if (!UUID_PATTERN.test(file.id) || typeof file.filename !== "string" || file.scanStatus !== "CLEAN"
        || !isSafeFile(file.contentType, file.fileSize)) {
        throw new Error("This file is unavailable for download.");
    }
    const request = await toolsRead(scope, `/attachments/${encodeURIComponent(file.id)}/download`, signal);
    if (request?.attachmentId !== file.id) throw new Error("File storage did not return the selected attachment.");
    const url = validateChatStorageUrl(request.downloadUrl, { workspaceId, projectId, method: "GET" });
    const response = await fetch(url, { ...STORAGE_REQUEST, signal }).catch((error) => {
        signal.throwIfAborted();
        throw new Error("File storage could not be reached.", { cause: error });
    });
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!response.ok || type !== file.contentType || !response.body) {
        await response.body?.cancel();
        throw new Error("File storage returned an unexpected response.");
    }
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > file.fileSize) {
                await reader.cancel();
                throw new Error("Downloaded file does not match the declared size.");
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    if (bytes !== file.fileSize) throw new Error("Downloaded file does not match the declared size.");
    return { blob: new Blob(chunks, { type }), filename: downloadName(file) };
}

const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function isInlinePreviewImage(contentType) {
    return INLINE_IMAGE_TYPES.has((contentType || "").split(";")[0].trim().toLowerCase());
}

export function directChatFileProblem(file) {
    if (!file || !file.name || file.name.length > 255) return "Choose a file with a name of 255 characters or fewer.";
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE_SIZE) {
        return "Choose a file no larger than 20 MiB.";
    }
    return null;
}

export function formatFileSize(bytes, locale = "en") {
    if (!Number.isFinite(bytes) || bytes < 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    const megabytes = bytes >= 1024 * 1024;
    const digits = megabytes || bytes < 10 * 1024 ? 1 : 0;
    const size = bytes / (megabytes ? 1024 * 1024 : 1024);
    const value = size.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
    return value + (megabytes ? " MB" : " KB");
}

export function fileExtensionLabel(filename = "") {
    const clean = filename.split(/[\\/]/).at(-1) || "";
    const dot = clean.lastIndexOf(".");
    if (dot <= 0 || dot === clean.length - 1) return "FILE";
    return clean.slice(dot + 1, dot + 7).toUpperCase();
}

export async function uploadChatFileDirect({ scope, messageId, file, signal }) {
    const problem = directChatFileProblem(file);
    if (problem) throw new Error(problem);
    const form = new FormData();
    form.append("file", file, file.name);
    return apiFetch(`${scope}/attachments/chat-messages/${encodeURIComponent(messageId)}/upload`, {
        method: "POST",
        body: form,
        signal,
        cache: "no-store",
        redirect: "error",
    });
}

export async function downloadChatFileDirect({ scope, file, signal }) {
    if (!file?.id || file.scanStatus !== "CLEAN") {
        throw new Error("This file is unavailable for download.");
    }
    const response = await apiFetch(`${scope}/attachments/${encodeURIComponent(file.id)}/content`, {
        responseType: "response",
        headers: { Accept: "*/*" },
        signal,
        cache: "no-store",
        redirect: "error",
    });
    const blob = await response.blob();
    const safeName = (file.filename || "attachment").split(/[\\/]/).at(-1).replace(/[\r\n\t\x00-\x1f\x7f]/g, "") || "attachment";
    return { blob, filename: safeName };
}

export async function fetchInlineChatImageUrl({ scope, file, signal }) {
    if (!file?.id || file.scanStatus !== "CLEAN" || !isInlinePreviewImage(file.contentType)) {
        return null;
    }
    const response = await apiFetch(`${scope}/attachments/${encodeURIComponent(file.id)}/content?inline=1`, {
        responseType: "response",
        headers: { Accept: "image/*" },
        signal,
        cache: "no-store",
        redirect: "error",
    });
    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() || "";
    if (!INLINE_IMAGE_TYPES.has(contentType)) return null;
    const blob = await response.blob();
    return URL.createObjectURL(blob);
}
