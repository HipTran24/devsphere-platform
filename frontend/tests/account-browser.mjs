// HTTP fixtures for account UI behavior; requires a NEXT_PUBLIC_AUTH_MOCK=false server.
// These checks do not establish a live backend authentication or OAuth integration.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.setDefaultTimeout(15000);
page.on('pageerror', error => console.error(error.message));
const base = process.env.ACCOUNT_TEST_ORIGIN || 'http://127.0.0.1:3213';
let profile = { userId: 'account-1', email: 'account@example.test', displayName: 'Account Person', version: 2, hasPassword: true, emailVerifiedAt: '2026-12-01T10:00:00Z', oauthAccounts: [{ provider: 'GITHUB', providerLogin: 'account-person', linkedAt: '2026-12-01T10:00:00Z' }] };
let sessions = ['current', 'older'].map(familyId => ({ familyId, current: familyId === 'current', issuedAt: '2026-12-01T10:00:00Z', expiresAt: '2026-12-31T10:00:00Z' }));
const notice = { id: 'notice', title: 'Review requested', body: 'A project update needs your review.', createdAt: '2026-12-01T10:00:00Z', readAt: null, deeplink: 'javascript:alert(1)' };
let conflict = true, notificationDenied = false, signedOut = false, patched;
await page.route('**/api/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    const denied = status => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ detail: 'Fixture denied' }) });
    if (path.endsWith('/auth/csrf')) return json({ token: 'fixture-csrf', headerName: 'X-CSRF-TOKEN' });
    if (path.endsWith('/auth/refresh')) return signedOut ? denied(401) : json({ accessToken: 'fixture', expiresAt: new Date(Date.now() + 3600000).toISOString() });
    if (path.endsWith('/auth/me')) return json({ ...profile, systemRole: 'USER' });
    if (path.endsWith('/auth/logout')) { signedOut = true; return route.fulfill({ status: 204 }); }
    if (path === '/api/v1/users/me') {
        if (request.method() === 'PATCH') {
            patched = request.postDataJSON();
            if (conflict) { conflict = false; profile.version = 3; return denied(409); }
            assert.equal(patched.expectedVersion, profile.version);
            profile = { ...profile, displayName: patched.displayName, version: profile.version + 1 };
        }
        return json(profile);
    }
    if (path.endsWith('/users/me/sessions')) return json(sessions);
    if (path.includes('/users/me/sessions/')) { sessions = sessions.filter(item => item.familyId !== path.split('/').at(-1)); return route.fulfill({ status: 204 }); }
    if (path.endsWith('/users/me/github')) { profile.oauthAccounts = []; return route.fulfill({ status: 204 }); }
    if (path.endsWith('/notifications/read-all') || path.endsWith('/notifications/notice/read')) { notice.readAt = new Date().toISOString(); return json(notice); }
    if (path.endsWith('/notifications')) return notificationDenied ? denied(403) : json(url.searchParams.get('unreadOnly') === 'true' && notice.readAt ? [] : [notice]);
    return denied(404);
});
const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const visible = locator => locator.waitFor({ state: 'visible' });
try {
    await page.goto(base + '/account/profile');
    await visible(page.getByLabel('Display name'));
    await page.getByLabel('Display name').fill('Updated Account'); await button('Save changes').click();
    await visible(button('Reload profile')); assert.equal(await button('Save changes').isDisabled(), true);
    await button('Reload profile').click(); await expect(page.getByLabel('Display name')).toHaveValue('Account Person');
    await page.getByLabel('Display name').fill('Updated Account'); await button('Save changes').click();
    await visible(page.getByText('Profile saved.', { exact: true })); assert.deepEqual(patched, { displayName: 'Updated Account', expectedVersion: 3 });
    if (process.env.ACCOUNT_SCREENSHOT_DIR) await page.screenshot({ path: process.env.ACCOUNT_SCREENSHOT_DIR + '/account-profile-dark.png' });
    await button('Account').click(); await page.getByRole('menuitem', { name: 'Security', exact: true }).click();
    await button('Revoke').click(); await button('Confirm revocation').click();
    await visible(page.getByText('Session revoked.', { exact: true })); assert.equal(sessions.length, 1);
    await link('GitHub identity').click(); await visible(page.getByText('account-person', { exact: true }));
    await button('Disconnect GitHub identity').click(); await button('Confirm disconnect').click();
    await visible(page.getByRole('heading', { name: 'No GitHub identity linked' }));
    await link('Notifications').click(); await visible(page.getByRole('heading', { name: 'Review requested' }));
    assert.equal(await link('View update').count(), 0);
    await button('Unread').click(); await button('Mark as read').click();
    await visible(page.getByRole('heading', { name: 'No unread notifications' }));
    await button('All notifications').click(); await visible(page.getByRole('heading', { name: 'Review requested' }));
    await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => document.documentElement.dataset.theme = 'light');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (process.env.ACCOUNT_SCREENSHOT_DIR) await page.screenshot({ path: process.env.ACCOUNT_SCREENSHOT_DIR + '/account-notifications-light-mobile.png', fullPage: true });
    notificationDenied = true; await button('Refresh').click();
    await visible(page.getByText('Your account does not have access to this action.', { exact: true }));
    assert.equal(await page.getByRole('heading', { name: 'Review requested' }).count(), 0);
    notificationDenied = false; await button('Try again').click(); await visible(page.getByRole('heading', { name: 'Review requested' }));
    await link('Security').click(); await button('Revoke this session').click(); await button('Confirm revocation').click();
    await page.waitForURL('**/login'); assert.equal(signedOut, true);
    console.log('PASS intercepted HTTP account UI: version conflict/save, session revoke/sign-out, GitHub disconnect, unread inbox, unsafe deep links, denial/retry, light mobile overflow. No live authentication claim.');
} catch (error) { console.error(await page.locator('body').innerText()); throw error; } finally { await browser.close(); }
