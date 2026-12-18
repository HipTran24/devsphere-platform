// UI + maintained STOMP integration with intercepted HTTP/WS fixtures only.
// Run against a NEXT_PUBLIC_AUTH_MOCK=false dev server. No credentials or providers.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const origin = process.env.NOTIFICATION_TEST_ORIGIN || 'http://localhost:3000';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage(); page.setDefaultTimeout(15000);
const userA = '11111111-1111-4111-8111-111111111111', userB = '22222222-2222-4222-8222-222222222222';
let actor = userA, connectionCount = 0, notificationGets = 0, wire;
const frames = [], urls = [];
const makeNotice = (index, title) => ({ id: '70000000-0000-4000-8000-' + String(index).padStart(12, '0'), workspaceId: null, projectId: null,
    eventKey: `notice:${index}`, title, body: 'Authoritative HTTP notification body', createdAt: '2026-12-15T12:00:00Z', readAt: null, deeplink: '/account/profile' });
let notifications = Array.from({ length: 31 }, (_, index) => makeNotice(index, 'Existing notification ' + index));
await page.route('**/api/v1/**', route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    if (path.endsWith('/auth/csrf')) return json({ token: 'fixture-csrf', headerName: 'X-CSRF-TOKEN' });
    if (path.endsWith('/auth/refresh')) return json({ accessToken: `fixture-token-${actor}`, expiresAt: new Date(Date.now() + 3600000).toISOString() });
    if (path.endsWith('/auth/me')) return json({ userId: actor, systemRole: 'USER', email: 'fixture@example.test', displayName: 'Fixture account' });
    if (path === '/api/v1/notifications') {
        notificationGets += 1;
        const pageNumber = Number(url.searchParams.get('page') || 0), size = Number(url.searchParams.get('size') || 30);
        const filtered = notifications.filter(item => url.searchParams.get('unreadOnly') !== 'true' || !item.readAt);
        return json(filtered.slice(pageNumber * size, (pageNumber + 1) * size));
    }
    if (path.endsWith('/read-all')) { notifications.forEach(item => { item.readAt = '2026-12-15T13:00:00Z'; }); return route.fulfill({ status: 200 }); }
    if (path.endsWith('/read')) {
        const notice = notifications.find(item => item.id === path.split('/').at(-2));
        notice.readAt = '2026-12-15T13:00:00Z'; return json(notice);
    }
    return route.fulfill({ status: 404 });
});
await page.routeWebSocket('**/ws', socket => {
    connectionCount += 1; wire = socket; urls.push(socket.url());
    socket.onMessage(data => {
        const text = String(data); frames.push(text);
        if (text.startsWith('CONNECT')) socket.send('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
    });
});
const emit = (notification, patch = {}) => {
    const body = JSON.stringify({ eventType: 'NOTIFICATION_CREATED', workspaceId: null, projectId: null, payload: notification, ...patch });
    wire.send(`MESSAGE\nsubscription:account-notifications\nmessage-id:fixture\ndestination:/user/queue/notifications\ncontent-length:${new TextEncoder().encode(body).length}\n\n${body}\0`);
};
try {
    await page.goto(origin + '/notifications');
    await expect(page.getByText('Live updates connected', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Existing notification 0', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Unread', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Existing notification 0', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'All notifications', exact: true }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Existing notification 30', exact: true })).toBeVisible();
    assert.equal(connectionCount, 1);
    const created = makeNotice(99, 'New notification from HTTP'); notifications.unshift(created);
    const baseline = notificationGets;
    emit({ ...created, createdAt: null, title: 'Untrusted socket title' }); emit({ ...created, createdAt: null, title: 'Untrusted socket title' });
    await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Existing notification 29', exact: true })).toBeVisible();
    assert.equal(await page.getByRole('heading', { name: created.title, exact: true }).count(), 0);
    await expect.poll(() => notificationGets).toBeGreaterThanOrEqual(baseline + 2);
    assert.ok(notificationGets <= baseline + 3);
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: created.title, exact: true })).toHaveCount(1);
    assert.equal(await page.getByText('Untrusted socket title', { exact: true }).count(), 0);
    const beforeSpoof = notificationGets;
    emit({ ...created, id: makeNotice(100, '').id, userId: userB });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => document.documentElement.dataset.theme = 'light');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (process.env.NOTIFICATION_SCREENSHOT_DIR) await page.screenshot({ path: process.env.NOTIFICATION_SCREENSHOT_DIR + '/notifications-realtime-light-mobile.png', fullPage: true });
    assert.equal(notificationGets, beforeSpoof);
    actor = userB; emit(makeNotice(101, 'Identity-change event'));
    await expect(page.getByRole('heading', { name: 'Notification access unavailable', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: created.title, exact: true })).toHaveCount(0);
    assert.equal(await page.getByRole('button', { name: 'Mark all as read', exact: true }).count(), 0);
    notifications = [makeNotice(200, 'Replacement account notification')];
    await page.goto(origin + '/notifications');
    await expect(page.getByRole('heading', { name: 'Replacement account notification', exact: true })).toBeVisible();
    await expect(page.getByText('Live updates connected', { exact: true })).toBeVisible();
    assert.equal(await page.getByRole('heading', { name: created.title, exact: true }).count(), 0);
    assert.equal(connectionCount, 2);
    assert.ok(frames.some(text => text.startsWith('SUBSCRIBE') && text.includes('destination:/user/queue/notifications')));
    assert.equal(frames.some(text => text.startsWith('SEND\n')), false);
    assert.equal(urls.some(url => new URL(url).search), false);
    console.log('PASS notification browser HTTP/WS fixtures: one subscription across filter/page changes, refetch of the current page, duplicate/spoof rejection, HTTP-only content, account-denial cleanup and replacement-session isolation, light mobile layout. No live delivery or credential claim.');
} finally { await browser.close(); }
