import { ApiClientError } from '../../lib/api-client.js';
import { createRealtimeSubscription } from '../../lib/realtime-subscription.js';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export const NOTIFICATION_SUBSCRIPTION = 'account-notifications';
export const NOTIFICATION_DESTINATION = '/user/queue/notifications';

export function notificationRealtimeTarget(userId, origin) {
    if (!UUID.test(userId)) return null;
    const url = new URL('/ws', origin);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return { url: url.href, userId, destination: NOTIFICATION_DESTINATION };
}

// The backend intentionally omits recipient identity from NotificationResponse.
// The authenticated user destination and REST identity check establish the owner;
// CreationTimestamp may be absent in the pre-flush event snapshot. The id is
// sufficient to invalidate; timestamps are read only from the HTTP result.
// Socket content is never inserted into the inbox or used as a redirect.
export function notificationEventKey(frame, target) {
    if (frame.headers?.destination !== target.destination || frame.headers?.subscription !== NOTIFICATION_SUBSCRIPTION
        || typeof frame.body !== 'string' || frame.body.length > 131072) return null;
    try {
        const event = JSON.parse(frame.body), notification = event.payload;
        if (event.eventType !== 'NOTIFICATION_CREATED' || !UUID.test(notification?.id)
            || typeof notification.eventKey !== 'string' || !notification.eventKey.trim()
            || notification.eventKey.length > 512
            || (notification.createdAt != null && (typeof notification.createdAt !== 'string' || !Number.isFinite(Date.parse(notification.createdAt))))) return null;
        for (const key of ['workspaceId', 'projectId']) {
            if ((event[key] ?? null) !== (notification[key] ?? null)
                || (notification[key] != null && !UUID.test(notification[key]))) return null;
        }
        if (notification.userId != null && notification.userId !== target.userId) return null;
        return notification.id;
    } catch { return null; }
}

export async function authorizeNotificationSession({ userId, getToken, readNotifications, readIdentity, signal }) {
    await readNotifications(signal);
    signal.throwIfAborted();
    // A refresh during GET may replace the access token. Bind the identity check
    // to the token used for CONNECT, with one bounded recheck for that rotation.
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const before = getToken();
        const identity = await readIdentity(signal);
        signal.throwIfAborted();
        if (identity?.userId !== userId) throw new ApiClientError('Account identity changed.', { status: 403, code: 'ACCOUNT_CHANGED' });
        if (before === getToken()) return;
    }
    throw new ApiClientError('Session changed while checking access.', { status: 401, code: 'SESSION_CHANGED' });
}

export function createNotificationRealtime(options) {
    return createRealtimeSubscription({ ...options, eventKey: notificationEventKey, subscriptionId: NOTIFICATION_SUBSCRIPTION });
}
