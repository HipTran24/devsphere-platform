import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeNotificationSession, createNotificationRealtime, notificationEventKey, notificationRealtimeTarget, NOTIFICATION_SUBSCRIPTION } from '../src/features/account/notification-realtime.js';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const notificationId = '33333333-3333-4333-8333-333333333333';
const target = notificationRealtimeTarget(userA, 'https://devsphere.test');
const event = { eventType: 'NOTIFICATION_CREATED', workspaceId: null, projectId: null,
    payload: { id: notificationId, eventKey: 'fixture:notification', createdAt: '2026-12-15T12:00:00Z', workspaceId: null, projectId: null, title: 'Never rendered directly' } };
const frame = (value = event) => ({ headers: { destination: target.destination, subscription: NOTIFICATION_SUBSCRIPTION }, body: JSON.stringify(value) });
const settle = async () => { for (let step = 0; step < 5; step += 1) await Promise.resolve(); };
function clock() {
    let id = 0; const jobs = new Map();
    return { jobs, setTimeout(fn, delay) { jobs.set(++id, { fn, delay }); return id; }, clearTimeout(key) { jobs.delete(key); },
        async run(delay) { const job = [...jobs].find(([, item]) => item.delay === delay); assert.ok(job); jobs.delete(job[0]); await job[1].fn(); await settle(); } };
}
function harness(actor = userA, authorizer = async () => {}) {
    const timers = clock(), clients = [], denied = [];
    let invalidations = 0;
    const control = createNotificationRealtime({ target: notificationRealtimeTarget(actor, 'https://devsphere.test'), timers,
        createClient(options) { const client = { options, activate() {}, deactivate() { this.closed = true; return Promise.resolve(); },
            subscribe(destination, callback, headers) { this.subscription = { destination, callback, headers }; } }; clients.push(client); return client; },
        authorize: authorizer, getToken: () => `token-${actor}`, getExpiry: () => null,
        onInvalidate: () => { invalidations += 1; }, onDenied: error => denied.push(error), onStatus: () => {},
    });
    return { control, clients, timers, denied, get invalidations() { return invalidations; } };
}

test('notifications use a same-origin authenticated user queue and require a complete account identity', () => {
    assert.equal(target.url, 'wss://devsphere.test/ws');
    assert.equal(target.destination, '/user/queue/notifications');
    assert.equal(notificationRealtimeTarget(userA, 'http://localhost:3000').url, 'ws://localhost:3000/ws');
    assert.equal(notificationRealtimeTarget('not-a-user', 'https://devsphere.test'), null);
    assert.equal(new URL(target.url).search, '');
});

test('notification invalidations reject spoofed destination, subscription, actor, tenant and malformed events', () => {
    assert.equal(notificationEventKey(frame(), target), notificationId);
    assert.equal(notificationEventKey(frame({ ...event, payload: { ...event.payload, createdAt: null } }), target), notificationId);
    assert.equal(notificationEventKey({ ...frame(), headers: { ...frame().headers, destination: '/topic/notifications' } }, target), null);
    assert.equal(notificationEventKey({ ...frame(), headers: { ...frame().headers, subscription: 'other' } }, target), null);
    for (const value of [
        { ...event, eventType: 'CHAT_MESSAGE_CREATED' },
        { ...event, workspaceId: userA },
        { ...event, payload: { ...event.payload, projectId: userB } },
        { ...event, payload: { ...event.payload, userId: userB } },
        { ...event, payload: { ...event.payload, createdAt: 'invalid' } },
        { ...event, payload: { ...event.payload, eventKey: '' } },
    ]) assert.equal(notificationEventKey(frame(value), target), null);
    assert.equal(notificationEventKey({ ...frame(), body: 'x'.repeat(131073) }, target), null);
});

test('REST authorization binds CONNECT to the expected actor and rechecks a rotated access token', async () => {
    const signal = new AbortController().signal; let token = 'old', checks = 0;
    await authorizeNotificationSession({ userId: userA, getToken: () => token, signal, readNotifications: async () => [],
        readIdentity: async () => { checks += 1; token = 'fresh'; return { userId: userA }; } });
    assert.equal(checks, 2);
    await assert.rejects(authorizeNotificationSession({ userId: userA, getToken: () => token, signal,
        readNotifications: async () => [], readIdentity: async () => ({ userId: userB }) }), { status: 403, code: 'ACCOUNT_CHANGED' });
    await assert.rejects(authorizeNotificationSession({ userId: userA, getToken: () => token, signal,
        readNotifications: async () => [], readIdentity: async () => { token += 'x'; return { userId: userA }; } }), { status: 401, code: 'SESSION_CHANGED' });
});

test('a notification subscription deduplicates events and never invalidates a replacement account from a stale callback', async () => {
    const a = harness(); await settle(); a.clients[0].options.onConnect();
    assert.deepEqual(a.clients[0].subscription.headers, { id: NOTIFICATION_SUBSCRIPTION, ack: 'auto' });
    a.clients[0].subscription.callback(frame()); a.clients[0].subscription.callback(frame());
    await a.timers.run(150); assert.equal(a.invalidations, 2);
    a.control.stop(); const b = harness(userB); await settle(); b.clients[0].options.onConnect();
    a.clients[0].subscription.callback(frame());
    b.clients[0].subscription.callback(frame({ ...event, payload: { ...event.payload, userId: userA } }));
    assert.equal(a.invalidations, 2); assert.equal(b.invalidations, 1);
    assert.equal(a.timers.jobs.size, 0); assert.equal(b.timers.jobs.size, 0);
    assert.equal(a.clients[0].closed, true); b.control.stop();
});

test('permission loss after an event closes the socket and permanently stops automatic invalidations', async () => {
    let allowed = true;
    const h = harness(userA, async () => { if (!allowed) throw { status: 403 }; }); await settle();
    h.clients[0].options.onConnect(); allowed = false; h.clients[0].subscription.callback(frame()); await h.timers.run(150);
    assert.equal(h.denied[0].status, 403); assert.equal(h.clients[0].closed, true); assert.equal(h.invalidations, 1);
    h.control.retry(); h.clients[0].subscription.callback(frame()); await settle();
    assert.equal(h.clients.length, 1); assert.equal(h.timers.jobs.size, 0); h.control.stop();
});


test('aborted authorization cannot succeed when an HTTP adapter completes after cancellation', async () => {
    const controller = new AbortController();
    await assert.rejects(authorizeNotificationSession({ userId: userA, getToken: () => 'test', signal: controller.signal,
        readNotifications: async () => { controller.abort(); }, readIdentity: async () => ({ userId: userA }),
    }), error => error.name === 'AbortError');
});
