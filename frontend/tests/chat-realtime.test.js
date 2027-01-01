import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { CHAT_RECONNECT_DELAYS, chatEventKey, chatRealtimeTarget, createChatRealtime } from '../src/features/project/tools/chat-realtime.js';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const channelId = '33333333-3333-4333-8333-333333333333';
const messageId = '44444444-4444-4444-8444-444444444444';
const scope = `/api/v1/workspaces/${workspaceId}/projects/${projectId}`;
const target = chatRealtimeTarget(scope, channelId, 'https://devsphere.test');
const event = { eventType: 'CHAT_MESSAGE_CREATED', workspaceId, projectId, payload: {
    id: messageId, workspaceId, projectId, channelId, version: 0, body: 'Xin chào',
} };
const frame = (body = event) => ({ headers: { destination: target.destination }, body: JSON.stringify(body) });
const settle = async () => { for (let step = 0; step < 5; step += 1) await Promise.resolve(); };

function clock() {
    let id = 0;
    const jobs = new Map();
    return {
        jobs,
        setTimeout(fn, delay) { jobs.set(++id, { fn, delay }); return id; },
        clearTimeout(key) { jobs.delete(key); },
        async run(delay) {
            const found = [...jobs].find(([, job]) => job.delay === delay);
            assert.ok(found, `Expected scheduled delay ${delay}`);
            jobs.delete(found[0]); await found[1].fn(); await settle();
        },
    };
}
function harness(overrides = {}) {
    const timers = clock(), clients = [], statuses = [], denied = [];
    let invalidations = 0, checks = 0, token = 'initial-token';
    const control = createChatRealtime({
        target, timers,
        createClient(options) {
            const client = { options, activate() {}, deactivate() { this.closed = true; return Promise.resolve(); },
                subscribe(destination, callback, headers) { this.subscription = { destination, callback, headers }; } };
            clients.push(client); return client;
        },
        async authorize(signal) { assert.equal(signal.aborted, false); checks += 1; },
        getToken: () => token, getExpiry: () => null,
        onInvalidate: () => { invalidations += 1; }, onDenied: error => denied.push(error), onStatus: value => statuses.push(value),
        ...overrides,
    });
    return { control, timers, clients, statuses, denied, get checks() { return checks; },
        get invalidations() { return invalidations; }, set token(value) { token = value; } };
}

test('realtime destinations require full UUID scope and keep bearer data out of the URL', () => {
    assert.equal(target.url, 'wss://devsphere.test/ws');
    assert.equal(target.destination, `/topic/workspaces/${workspaceId}/projects/${projectId}/chat/${channelId}`);
    assert.equal(chatRealtimeTarget(scope, channelId, 'http://localhost:3200').url, 'ws://localhost:3200/ws');
    assert.equal(chatRealtimeTarget('/api/v1/workspaces/slug/projects/key', channelId, 'https://devsphere.test'), null);
    assert.equal(chatRealtimeTarget(scope, '../channel', 'https://devsphere.test'), null);
});

test('events require the exact topic, project, channel and supported message version', () => {
    assert.equal(chatEventKey(frame(), target), `${messageId}:0`);
    assert.equal(
        chatEventKey(frame({ ...event, eventType: 'CHAT_MESSAGE_DELETED', payload: { ...event.payload, version: 1 } }), target),
        `del:${messageId}:1`,
    );
    assert.equal(
        chatEventKey(frame({
            eventType: 'CHAT_CHANNEL_UPDATED',
            workspaceId,
            projectId,
            occurredAt: '2026-12-30T10:00:00Z',
            payload: { channelId, attachmentId: 'att-1' },
        }), target),
        `channel:${channelId}:2026-12-30T10:00:00Z:att-1`,
    );
    for (const body of [{ ...event, projectId: workspaceId }, { ...event, eventType: 'OTHER' },
        { ...event, payload: { ...event.payload, channelId: projectId } }, { ...event, payload: { ...event.payload, version: null } }]) {
        assert.equal(chatEventKey(frame(body), target), null);
    }
    assert.equal(chatEventKey({ ...frame(), headers: { destination: '/topic/other' } }, target), null);
    assert.equal(chatEventKey({ ...frame(), body: '{' }, target), null);
    assert.equal(chatEventKey({ ...frame(), body: 'a'.repeat(131073) }, target), null);
});

test('REST authorization precedes CONNECT; exact subscription, duplicate events and REST invalidation are bounded', async () => {
    const h = harness();
    assert.equal(h.clients.length, 0);
    await settle();
    const client = h.clients[0];
    assert.equal(client.options.brokerURL, target.url);
    assert.deepEqual(client.options.connectHeaders, { Authorization: 'Bearer initial-token' });
    assert.equal(client.options.reconnectDelay, 0);
    assert.equal(client.options.connectionTimeout, 8000);
    client.options.onConnect();
    assert.equal(client.subscription.destination, target.destination);
    assert.deepEqual(client.subscription.headers, { id: 'selected-chat', ack: 'auto' });
    client.subscription.callback(frame()); client.subscription.callback(frame());
    assert.equal(h.timers.jobs.size, 1);
    await h.timers.run(150);
    assert.equal(h.checks, 2); assert.equal(h.invalidations, 2);
    h.control.stop();
    client.subscription.callback(frame({ ...event, payload: { ...event.payload, version: 1 } }));
    assert.equal(h.timers.jobs.size, 0); assert.equal(h.invalidations, 2);
});

test('socket closure rechecks access and reads a refreshed bearer before reconnecting', async () => {
    const h = harness(); await settle();
    h.clients[0].options.onConnect(); h.clients[0].options.onWebSocketClose();
    h.token = 'refreshed-token';
    await h.timers.run(CHAT_RECONNECT_DELAYS[0]);
    assert.equal(h.checks, 2);
    assert.equal(h.clients[1].options.connectHeaders.Authorization, 'Bearer refreshed-token');
    h.clients[1].options.onConnect(); h.token = 'event-refresh-token';
    h.clients[1].subscription.callback(frame()); await h.timers.run(150);
    assert.equal(h.clients[1].closed, true);
    assert.equal(h.clients[2].options.connectHeaders.Authorization, 'Bearer event-refresh-token');
    h.control.stop();
});

test('four transport attempts exhaust automatic retries even after successful connections', async () => {
    const h = harness(); await settle();
    for (let index = 0; index < 4; index += 1) {
        h.clients[index].options.onConnect(); h.clients[index].options.onWebSocketClose();
        if (index < 3) await h.timers.run(CHAT_RECONNECT_DELAYS[index]);
    }
    assert.equal(h.clients.length, 4); assert.equal(h.statuses.at(-1), 'offline');
    assert.equal(h.timers.jobs.size, 0); h.control.stop();
});

test('denied REST or subscription access freezes the channel and cannot automatically retry', async () => {
    for (const status of [401, 403, 404]) {
        const h = harness({ authorize: async () => { throw { status }; } }); await settle();
        assert.equal(h.clients.length, 0); assert.equal(h.denied[0].status, status);
        h.control.retry(); await settle(); assert.equal(h.timers.jobs.size, 0); h.control.stop();
    }
    const h = harness(); await settle(); h.clients[0].options.onConnect();
    h.clients[0].options.onStompError(); h.clients[0].options.onWebSocketClose();
    assert.equal(h.denied[0].status, 403); assert.equal(h.clients[0].closed, true);
    assert.equal(h.timers.jobs.size, 0); h.control.stop();
});

test('cleanup cancels pending authorization and token expiry renews through REST rather than using a stale header', async () => {
    let finish;
    const pending = harness({ authorize: () => new Promise(resolve => { finish = resolve; }) });
    pending.control.stop(); finish(); await settle(); assert.equal(pending.clients.length, 0);
    const h = harness({ getExpiry: () => 15000, now: () => 10000 }); await settle();
    h.clients[0].options.onConnect(); h.token = 'renewed-token'; await h.timers.run(5250);
    assert.equal(h.checks, 2); assert.equal(h.clients[0].closed, true);
    assert.equal(h.clients[1].options.connectHeaders.Authorization, 'Bearer renewed-token'); h.control.stop();
});

test('maintained STOMP client emits CONNECT/SUBSCRIBE only and parses fragmented Unicode server messages', async () => {
    const modulePath = process.env.STOMP_TEST_PACKAGE
        ? pathToFileURL(`${process.env.STOMP_TEST_PACKAGE}/esm6/index.js`).href : '@stomp/stompjs';
    const { Client, Versions } = await import(modulePath);
    const timers = clock(), sent = [], sockets = [];
    let invalidations = 0;
    class Socket {
        constructor(url) { this.url = url; this.readyState = 0; sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); }); }
        send(data) {
            const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
            sent.push(text);
            if (text.startsWith('CONNECT')) queueMicrotask(() => this.onmessage({ data: 'CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0' }));
        }
        close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
    }
    const control = createChatRealtime({ target, timers,
        createClient: options => new Client({ ...options, stompVersions: new Versions(['1.2']), webSocketFactory: () => new Socket(target.url) }),
        authorize: async () => [], getToken: () => 'protocol-token', getExpiry: () => null,
        onInvalidate: () => { invalidations += 1; }, onDenied: () => assert.fail('Unexpected protocol denial'), onStatus: () => {},
    });
    await settle(); await settle();
    assert.ok(sent[0].startsWith('CONNECT\n')); assert.match(sent[0], /Authorization:Bearer protocol-token/);
    assert.match(sent[1], /^SUBSCRIBE\n/); assert.ok(sent[1].includes(`destination:${target.destination}`));
    assert.equal(new URL(sockets[0].url).search, '');
    const body = JSON.stringify(event);
    const headers = `MESSAGE\nsubscription:selected-chat\nmessage-id:fixture\ndestination:${target.destination}\ncontent-length:${new TextEncoder().encode(body).length}\n\n`;
    sockets[0].onmessage({ data: headers.slice(0, 35) });
    sockets[0].onmessage({ data: headers.slice(35) + body + '\0' });
    await timers.run(150); assert.equal(invalidations, 2);
    assert.equal(sent.some(text => text.startsWith('SEND\n')), false);
    control.stop();
});
