import { apiFetch } from "./api-client.js";

const blobUrlCache = new Map();
const inflightRequests = new Map();
const listeners = new Set();

function cacheKey(userId, avatarKey) {
    return `${userId}:${avatarKey}`;
}

export function getCachedAvatarUrl(userId, avatarKey) {
    if (!userId || !avatarKey) return null;
    const entry = blobUrlCache.get(cacheKey(userId, avatarKey));
    return entry?.url ?? null;
}

export function primeAvatarCache(userId, avatarKey, fileOrBlob) {
    if (!userId || !avatarKey || !fileOrBlob || typeof URL === "undefined") return null;
    clearUserAvatarCache(userId);
    const url = URL.createObjectURL(fileOrBlob);
    blobUrlCache.set(cacheKey(userId, avatarKey), { url, failed: false });
    notifyListeners();
    return url;
}

export function clearUserAvatarCache(userId) {
    if (!userId) return;
    const prefix = `${userId}:`;
    for (const [key, entry] of blobUrlCache.entries()) {
        if (key.startsWith(prefix)) {
            if (entry?.url && typeof URL !== "undefined") {
                try { URL.revokeObjectURL(entry.url); } catch { /* ignore */ }
            }
            blobUrlCache.delete(key);
        }
    }
    notifyListeners();
}

export function subscribeAvatarCache(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function notifyListeners() {
    for (const listener of listeners) {
        try { listener(); } catch { /* ignore */ }
    }
}

export async function loadUserAvatarUrl(userId, avatarKey) {
    if (!userId || !avatarKey) return null;
    const key = cacheKey(userId, avatarKey);
    const cached = blobUrlCache.get(key);
    if (cached) {
        return cached.failed ? null : cached.url;
    }
    if (inflightRequests.has(key)) {
        return inflightRequests.get(key);
    }

    const request = (async () => {
        try {
            const response = await apiFetch(
                `/api/v1/users/${encodeURIComponent(userId)}/avatar?v=${encodeURIComponent(avatarKey)}`,
                {
                    responseType: "response",
                    headers: { Accept: "image/*" },
                    cache: "no-store",
                    redirect: "error",
                },
            );
            const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() || "";
            if (!contentType.startsWith("image/") || contentType === "image/svg+xml") {
                blobUrlCache.set(key, { url: null, failed: true });
                return null;
            }
            const blob = await response.blob();
            if (!blob || blob.size === 0) {
                blobUrlCache.set(key, { url: null, failed: true });
                return null;
            }
            const url = URL.createObjectURL(blob);
            blobUrlCache.set(key, { url, failed: false });
            notifyListeners();
            return url;
        } catch {
            blobUrlCache.set(key, { url: null, failed: true });
            return null;
        } finally {
            inflightRequests.delete(key);
        }
    })();

    inflightRequests.set(key, request);
    return request;
}
