"use client";

import { Client, Versions } from '@stomp/stompjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/components/AuthProvider';
import { apiFetch, getAccessToken, getTokenExpiresAt } from '../../lib/api-client.js';
import { getNotifications } from './account-api';
import { authorizeNotificationSession, createNotificationRealtime, notificationRealtimeTarget } from './notification-realtime.js';

// One opt-in subscription for the mounted account inbox, independent of paging
// and unread filters. AccountShell keys the ledger by its authenticated user.
export default function useNotificationRealtime({ userId, enabled, onInvalidate, onDenied }) {
    const { session } = useAuth();
    const [status, setStatus] = useState('connecting');
    const callbacks = useRef({ onInvalidate, onDenied });
    const connection = useRef(null);
    const actorId = session?.user?.id || session?.user?.userId;
    useEffect(() => { callbacks.current = { onInvalidate, onDenied }; }, [onInvalidate, onDenied]);
    useEffect(() => {
        if (!enabled || !session?.isReal || userId !== actorId) return;
        const target = notificationRealtimeTarget(userId, window.location.origin);
        if (!target || !window.WebSocket) { setStatus('offline'); return; }
        const realtime = createNotificationRealtime({
            target,
            createClient: options => new Client({ ...options, stompVersions: new Versions(['1.2']) }),
            authorize: signal => authorizeNotificationSession({ userId, getToken: getAccessToken, signal,
                readNotifications: signal => getNotifications({ page: 0, signal }),
                readIdentity: signal => apiFetch('/api/v1/auth/me', { signal, cache: 'no-store', redirect: 'error' }),
            }),
            getToken: getAccessToken, getExpiry: getTokenExpiresAt,
            onInvalidate: () => callbacks.current.onInvalidate(), onDenied: error => callbacks.current.onDenied(error),
            onStatus: setStatus,
        });
        connection.current = realtime;
        return () => { connection.current = null; realtime.stop(); };
    }, [userId, actorId, enabled, session?.isReal, session?.accessToken]);
    const reconnect = useCallback(() => connection.current?.retry(), []);
    return { status: enabled ? status : null, reconnect };
}
