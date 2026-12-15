"use client";

import { Client, Versions } from '@stomp/stompjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../auth/components/AuthProvider';
import { getAccessToken, getTokenExpiresAt } from '../../../lib/api-client.js';
import { toolsRead } from './tools-api.js';
import { chatRealtimeTarget, createChatRealtime } from './chat-realtime.js';

export default function useChatRealtime({ scope, channelId, userId, enabled, onInvalidate, onDenied }) {
    const { session } = useAuth();
    const [status, setStatus] = useState('connecting');
    const callbacks = useRef({ onInvalidate, onDenied });
    const connection = useRef(null);
    const actorId = session?.user?.id || session?.user?.userId;
    useEffect(() => { callbacks.current = { onInvalidate, onDenied }; }, [onInvalidate, onDenied]);
    useEffect(() => {
        if (!enabled || !session?.isReal || actorId !== userId) return;
        const target = chatRealtimeTarget(scope, channelId, window.location.origin);
        if (!target || !window.WebSocket) { setStatus('offline'); return; }
        const realtime = createChatRealtime({
            target,
            createClient: options => new Client({ ...options, stompVersions: new Versions(['1.2']) }),
            authorize: signal => toolsRead(scope, `/chat/channels/${channelId}/messages?page=0&size=1&sort=sentAt,desc`, signal),
            getToken: getAccessToken, getExpiry: getTokenExpiresAt,
            onInvalidate: () => callbacks.current.onInvalidate(),
            onDenied: error => callbacks.current.onDenied(error),
            onStatus: setStatus,
        });
        connection.current = realtime;
        return () => { connection.current = null; realtime.stop(); };
    }, [scope, channelId, userId, enabled, actorId, session?.isReal, session?.accessToken]);
    const reconnect = useCallback(() => connection.current?.retry(), []);
    return { status: enabled ? status : null, reconnect };
}
