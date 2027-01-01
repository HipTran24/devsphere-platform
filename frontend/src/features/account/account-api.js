import { apiFetch } from '../../lib/api-client.js';

const profilePath = '/api/v1/users/me';
const notificationsPath = '/api/v1/notifications';
export const notificationPageSize = 30;

export function profileUpdatePayload(displayName, expectedVersion) {
    const name = displayName.trim();
    if (!name || name.length > 120) throw new Error('Display name must contain 1 to 120 characters.');
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new Error('Reload your profile before saving.');
    return { displayName: name, expectedVersion };
}

export function accountErrorMessage(error) {
    if (error.status === 403) return 'Your account does not have access to this action.';
    if (error.status === 409) return 'This information changed. Reload the latest version before trying again.';
    if (error.status === 429) return error.retryAfterSeconds > 0
        ? `Too many requests. Try again in ${error.retryAfterSeconds} seconds.`
        : 'Too many requests. Wait a moment before trying again.';
    if (error.status === 401) return 'Your session expired. Sign in again.';
    return error.message || 'Unable to reach the service. Try again.';
}

// Only permit local application paths; never trust a notification as a redirect URL.
export function safeNotificationLink(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u0020\u007f]/u.test(value)) return null;
    try {
        const url = new URL(value, 'https://devsphere.invalid');
        const { pathname, search, hash } = url;
        if (url.origin !== 'https://devsphere.invalid' || !pathname.startsWith('/') || pathname.startsWith('//')
            || pathname === '/api' || pathname.startsWith('/api/')) return null;
        return `${pathname}${search}${hash}`;
    } catch { return null; }
}

export const getProfile = (options = {}) => apiFetch(profilePath, options);
export const updateProfile = (displayName, version, options = {}) => apiFetch(profilePath, {
    ...options, method: 'PATCH', body: profileUpdatePayload(displayName, version),
});
export const AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export function avatarFileProblem(file) {
    if (!file) return 'Choose an image file to upload.';
    if (file.size <= 0) return 'Choose an image file to upload.';
    if (file.size > MAX_AVATAR_BYTES) return 'Avatar image must be 5 MB or smaller.';
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes((file.type || '').toLowerCase())) {
        return 'Choose a PNG, JPEG, WebP, or GIF image.';
    }
    return null;
}
export function uploadAvatar(file, options = {}) {
    const problem = avatarFileProblem(file);
    if (problem) return Promise.reject(new Error(problem));
    const form = new FormData();
    form.append('file', file);
    return apiFetch(`${profilePath}/avatar`, { ...options, method: 'POST', body: form });
}
export const deleteAvatar = (options = {}) => apiFetch(`${profilePath}/avatar`, { ...options, method: 'DELETE' });
export const getSessions = (options = {}) => apiFetch(`${profilePath}/sessions`, options);
export const revokeSession = (familyId, options = {}) => apiFetch(`${profilePath}/sessions/${encodeURIComponent(familyId)}`, { ...options, method: 'DELETE' });
export const disconnectGitHub = (options = {}) => apiFetch(`${profilePath}/github`, { ...options, method: 'DELETE' });
export const getNotifications = ({ unreadOnly = false, page = 0, ...options } = {}) => apiFetch(
    `${notificationsPath}?unreadOnly=${Boolean(unreadOnly)}&page=${Math.max(0, page)}&size=${notificationPageSize}&sort=createdAt,desc`, options,
);
export const markNotificationRead = (id, options = {}) => apiFetch(`${notificationsPath}/${encodeURIComponent(id)}/read`, { ...options, method: 'PATCH' });
export const markAllNotificationsRead = (options = {}) => apiFetch(`${notificationsPath}/read-all`, { ...options, method: 'POST' });
