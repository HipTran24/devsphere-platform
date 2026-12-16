const MAX_SEEN_EVENTS = 200;
export const REALTIME_RECONNECT_DELAYS = [1000, 2000, 4000];

// STOMP owns framing, escaping and protocol parsing. This controller owns only a
// single authorized subscription, bounded recovery and authoritative REST invalidation.
export function createRealtimeSubscription({
    target, createClient, authorize, getToken, getExpiry, onInvalidate, onDenied,
    onStatus, eventKey, subscriptionId, timers = globalThis, now = Date.now,
}) {
    let stopped = false, denied = false, failures = 0, generation = 0;
    let client = null, connectedToken = null, retryTimer = null, expiryTimer = null, eventTimer = null;
    const requests = new Set();
    const seen = new Set();

    function clearTimer(id) { if (id != null) timers.clearTimeout(id); }
    function resetConnection() {
        generation += 1;
        clearTimer(retryTimer); clearTimer(expiryTimer); clearTimer(eventTimer);
        retryTimer = expiryTimer = eventTimer = null;
        requests.forEach(controller => controller.abort()); requests.clear();
        const previous = client; client = null; connectedToken = null;
        if (previous) {
            previous.connectHeaders = {};
            // Force close rather than waiting indefinitely for a DISCONNECT receipt.
            void previous.deactivate({ force: true });
        }
    }
    function deny(error) {
        if (stopped || denied) return;
        denied = true; resetConnection(); seen.clear();
        onStatus('denied'); onDenied(error);
    }
    function recover() {
        if (stopped || denied) return;
        resetConnection();
        const delay = REALTIME_RECONNECT_DELAYS[failures++];
        if (delay == null) { onStatus('offline'); return; }
        onStatus('reconnecting'); retryTimer = timers.setTimeout(connect, delay);
    }
    async function checkAccess(ticket) {
        const controller = new AbortController(); requests.add(controller);
        const timeout = timers.setTimeout(() => controller.abort(), 10000);
        try {
            await authorize(controller.signal);
            return !stopped && !denied && ticket === generation;
        } catch (error) {
            if (!stopped && ticket === generation) {
                if ([401, 403, 404].includes(error.status)) deny(error); else recover();
            }
            return false;
        } finally { clearTimer(timeout); requests.delete(controller); }
    }
    function invalidateSoon() {
        if (eventTimer != null) return;
        eventTimer = timers.setTimeout(async () => {
            eventTimer = null;
            const ticket = generation;
            // Re-check live REST permissions before invalidating displayed data.
            if (!await checkAccess(ticket)) return;
            onInvalidate();
            if (getToken() !== connectedToken) void connect();
        }, 150);
    }
    async function connect() {
        if (stopped || denied) return;
        resetConnection();
        const ticket = generation;
        onStatus('connecting');
        if (!await checkAccess(ticket)) return;
        const token = getToken();
        if (!token || /[\r\n\u0000]/u.test(token)) { deny({ status: 401 }); return; }
        connectedToken = token;
        let subscribed = false;
        const active = () => !stopped && !denied && ticket === generation && client === next;
        const next = createClient({
            brokerURL: target.url,
            connectHeaders: { Authorization: `Bearer ${token}` },
            reconnectDelay: 0,
            connectionTimeout: 8000,
            // The current Spring simple broker does not negotiate heartbeats.
            heartbeatIncoming: 0, heartbeatOutgoing: 0,
            discardWebsocketOnCommFailure: true,
            debug: () => {}, // Never log CONNECT headers or message bodies.
            onConnect: () => {
                if (!active()) return;
                subscribed = true;
                next.subscribe(target.destination, frame => {
                    if (!active()) return;
                    const key = eventKey(frame, target);
                    if (!key || seen.has(key)) return;
                    seen.add(key);
                    if (seen.size > MAX_SEEN_EVENTS) seen.delete(seen.values().next().value);
                    invalidateSoon();
                }, { id: subscriptionId, ack: 'auto' });
                onStatus('connected');
                // Catch events between the authorization GET and subscription.
                onInvalidate();
                const expiry = getExpiry();
                if (Number.isFinite(expiry) && expiry > now()) {
                    expiryTimer = timers.setTimeout(connect, Math.min(expiry - now() + 250, 2147483647));
                }
            },
            onStompError: () => {
                if (!active()) return;
                // A post-CONNECT ERROR rejects this subscription. Freeze the resource.
                if (subscribed) deny({ status: 403 }); else recover();
            },
            onWebSocketClose: () => { if (active()) recover(); },
        });
        client = next;
        next.activate();
    }
    void connect();
    return {
        stop() { stopped = true; resetConnection(); seen.clear(); },
        retry() { if (!stopped && !denied) { failures = 0; void connect(); } },
    };
}
