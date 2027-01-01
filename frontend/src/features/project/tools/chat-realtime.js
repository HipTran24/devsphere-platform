import { createRealtimeSubscription, REALTIME_RECONNECT_DELAYS } from '../../../lib/realtime-subscription.js';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const SCOPE = /^\/api\/v1\/workspaces\/([a-f0-9-]+)\/projects\/([a-f0-9-]+)$/i;
export const CHAT_RECONNECT_DELAYS = REALTIME_RECONNECT_DELAYS;

export function chatRealtimeTarget(scope, channelId, origin) {
    const match = SCOPE.exec(scope);
    if (!match || !UUID.test(match[1]) || !UUID.test(match[2]) || !UUID.test(channelId)) return null;
    const url = new URL('/ws', origin);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return {
        url: url.href,
        workspaceId: match[1], projectId: match[2], channelId,
        destination: `/topic/workspaces/${match[1]}/projects/${match[2]}/chat/${channelId}`,
    };
}

export function chatEventKey(frame, target) {
    if (frame.headers?.destination !== target.destination || typeof frame.body !== 'string' || frame.body.length > 131072) return null;
    try {
        const event = JSON.parse(frame.body);
        const message = event.payload;
        if (event.workspaceId !== target.workspaceId || event.projectId !== target.projectId) return null;
        if (event.eventType === 'CHAT_CHANNEL_UPDATED') {
            if (message?.channelId !== target.channelId) return null;
            return `channel:${target.channelId}:${event.occurredAt || ''}:${message.attachmentId || message.removedUserId || ''}`;
        }
        if ((event.eventType !== 'CHAT_MESSAGE_CREATED' && event.eventType !== 'CHAT_MESSAGE_DELETED')
            || message?.workspaceId !== target.workspaceId
            || message?.projectId !== target.projectId || message?.channelId !== target.channelId
            || !UUID.test(message?.id) || !Number.isSafeInteger(message.version) || message.version < 0) return null;
        return `${event.eventType === 'CHAT_MESSAGE_DELETED' ? 'del:' : ''}${message.id}:${message.version}`;
    } catch { return null; }
}

export function createChatRealtime(options) {
    return createRealtimeSubscription({ ...options, eventKey: chatEventKey, subscriptionId: 'selected-chat' });
}
