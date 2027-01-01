import test from 'node:test';
import assert from 'node:assert/strict';
import { clearCsrfCache, clearAccessToken } from '../src/lib/api-client.js';
import {
    accountErrorMessage, avatarFileProblem, deleteAvatar, disconnectGitHub, getNotifications, getProfile, getSessions,
    markAllNotificationsRead, markNotificationRead, notificationPageSize,
    profileUpdatePayload, revokeSession, safeNotificationLink, updateProfile, uploadAvatar,
} from '../src/features/account/account-api.js';

test('profile updates use the loaded version and trim only the supported display-name field', () => {
    assert.deepEqual(profileUpdatePayload('  Nguyễn An  ', 4), { displayName: 'Nguyễn An', expectedVersion: 4 });
    for (const name of ['', '   ', 'a'.repeat(121), '😀'.repeat(61)]) assert.throws(() => profileUpdatePayload(name, 0), /1 to 120/);
    for (const version of [undefined, null, -1, 1.2]) assert.throws(() => profileUpdatePayload('Name', version), /Reload/);
});

test('notification deep links reject external, protocol-relative, control-character and API URLs', () => {
    for (const value of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\nevil.example', '/api/v1/users/me', 'javascript:alert(1)']) assert.equal(safeNotificationLink(value), null);
    assert.equal(safeNotificationLink('/w/delivery/projects?section=board#task'), '/w/delivery/projects?section=board#task');
    assert.equal(safeNotificationLink('/w/delivery/./projects?section=board#task'), '/w/delivery/projects?section=board#task');
    assert.equal(safeNotificationLink('/api?type=notification'), null);
});

test('account failures give distinct permission, conflict and throttling states', () => {
    assert.match(accountErrorMessage({ status: 403 }), /does not have access/);
    assert.match(accountErrorMessage({ status: 409 }), /Reload the latest/);
    assert.match(accountErrorMessage({ status: 429, retryAfterSeconds: 20 }), /20 seconds/);
    assert.match(accountErrorMessage({ status: 429 }), /Wait a moment/);
    assert.match(accountErrorMessage({ status: 401 }), /Sign in again/);
    assert.equal(accountErrorMessage(new Error('Offline')), 'Offline');
});

test('account adapter uses self-service endpoints, CSRF and actual response lists without mock fallback', async () => {
    const originalFetch = global.fetch;
    const requests = [];
    clearCsrfCache(); clearAccessToken();
    global.fetch = async (url, options) => {
        const path = new URL(url, 'http://localhost').pathname;
        if (path.endsWith('/auth/csrf')) return Response.json({ token: 'test-csrf', headerName: 'X-CSRF-TOKEN' });
        requests.push({ url, ...options });
        if (options.method === 'DELETE') return new Response(null, { status: 204 });
        return Response.json(options.method === 'GET' && !path.endsWith('/me') ? [] : { version: 5 });
    };
    try {
        await getProfile();
        await updateProfile('  New name ', 4);
        assert.deepEqual(JSON.parse(requests.at(-1).body), { displayName: 'New name', expectedVersion: 4 });
        assert.equal(requests.at(-1).headers.get('X-CSRF-TOKEN'), 'test-csrf');
        assert.deepEqual(await getSessions(), []);
        await revokeSession('family/one');
        assert.match(requests.at(-1).url, /\/users\/me\/sessions\/family%2Fone$/);
        await disconnectGitHub();
        assert.match(requests.at(-1).url, /\/users\/me\/github$/);
        assert.deepEqual(await getNotifications({ unreadOnly: true, page: 2 }), []);
        assert.match(requests.at(-1).url, new RegExp(`unreadOnly=true&page=2&size=${notificationPageSize}&sort=createdAt,desc$`));
        await markNotificationRead('notice');
        assert.equal(requests.at(-1).method, 'PATCH');
        assert.match(requests.at(-1).url, /\/notifications\/notice\/read$/);
        await markAllNotificationsRead();
        assert.equal(requests.at(-1).method, 'POST');
        assert.match(requests.at(-1).url, /\/notifications\/read-all$/);
    } finally { global.fetch = originalFetch; clearCsrfCache(); clearAccessToken(); }
});

test('account adapter exposes denied responses and never substitutes preview state', async () => {
    const originalFetch = global.fetch;
    global.fetch = async () => Response.json({ detail: 'Denied', code: 'ACCESS_DENIED' }, { status: 403 });
    try { await assert.rejects(getProfile(), error => error.status === 403 && error.code === 'ACCESS_DENIED'); }
    finally { global.fetch = originalFetch; }
});

test('avatar validation and upload/delete endpoints enforce image types and 5 MB limit', async () => {
    assert.equal(avatarFileProblem(new File(['img'], 'avatar.png', { type: 'image/png' })), null);
    assert.equal(avatarFileProblem(new File(['img'], 'avatar.webp', { type: 'image/webp' })), null);
    assert.match(avatarFileProblem(new File(['<svg/>'], 'avatar.svg', { type: 'image/svg+xml' })), /PNG, JPEG, WebP, or GIF/);
    assert.match(avatarFileProblem({ name: 'big.png', type: 'image/png', size: 5 * 1024 * 1024 + 1 }), /5 MB/);

    const originalFetch = global.fetch;
    const calls = [];
    clearCsrfCache(); clearAccessToken();
    global.fetch = async (url, options) => {
        const path = new URL(url, 'http://localhost').pathname;
        if (path.endsWith('/auth/csrf')) return Response.json({ token: 'csrf-avt', headerName: 'X-CSRF-TOKEN' });
        calls.push({ path, method: options.method, isFormData: options.body instanceof FormData });
        return Response.json({ userId: 'u1', displayName: 'Test', avatarKey: options.method === 'POST' ? 'avatars/u1/abc.png' : null });
    };
    try {
        const uploaded = await uploadAvatar(new File(['png'], 'me.png', { type: 'image/png' }));
        assert.equal(uploaded.avatarKey, 'avatars/u1/abc.png');
        assert.deepEqual(calls[0], { path: '/api/v1/users/me/avatar', method: 'POST', isFormData: true });

        const removed = await deleteAvatar();
        assert.equal(removed.avatarKey, null);
        assert.equal(calls[1].path, '/api/v1/users/me/avatar');
        assert.equal(calls[1].method, 'DELETE');
    } finally {
        global.fetch = originalFetch;
        clearCsrfCache();
        clearAccessToken();
    }
});
