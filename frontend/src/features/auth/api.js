import { readDemoValue, writeDemoValue } from './demo-store.js';
import { rememberSignOut } from '../../lib/sign-out-marker.js';
import { randomAvatarColor } from '../../lib/avatar.js';
import {
  login as realLogin,
  fetchCurrentUser,
  getAccessToken,
  getTokenExpiresAt,
  logout as realLogout,
  postAnonymousAuth,
  isMockAuthEnabled,
} from '../../lib/api-client.js';

// This adapter supports both development mock mode and real backend integration.
export const isAuthMock = isMockAuthEnabled();
export const MOCK_OTP = '123456';
const CHALLENGES_KEY = 'devsphere.demo.challenges';
let demoGrant;

export class AuthError extends Error {
    constructor(code, message, field) { super(message); this.code = code; this.field = field; }
}

async function simulate(email = '') {
    if (!isAuthMock) throw new AuthError('AUTH_NOT_CONFIGURED', 'Authentication is not connected yet.');
    await new Promise(resolve => setTimeout(resolve, 500));
    const scenario = email.toLowerCase().split('@')[0];
    if (scenario === 'network') throw new AuthError('NETWORK_ERROR', 'Connection interrupted. Please try again.');
    if (scenario === 'server') throw new AuthError('SERVER_ERROR', 'Service unavailable. Please try again.');
    return scenario;
}

function records(key) { return readDemoValue(key) || {}; }
function createChallenge(email, purpose, displayName) {
    const challenge = { mode: 'demo', id: crypto.randomUUID(), email, purpose, displayName, expiresAt: Date.now() + 600000, resendAt: Date.now() + 30000, attempts: 0 };
    const all = records(CHALLENGES_KEY);
    for (const [id, item] of Object.entries(all)) if (item.expiresAt < Date.now() - 600000) delete all[id];
    all[challenge.id] = challenge;
    writeDemoValue(CHALLENGES_KEY, all);
    return challenge;
}

function requireChallenge(id, purpose) {
    const challenge = records(CHALLENGES_KEY)[id];
    if (!challenge || (purpose && challenge.purpose !== purpose)) throw new AuthError('OTP_EXPIRED', 'Request a new code.');
    return challenge;
}

function checkCode(id, code, purpose) {
    const challenge = requireChallenge(id, purpose);
    if (Date.now() >= challenge.expiresAt) throw new AuthError('OTP_EXPIRED', 'Code expired. Resend a new code.');
    if (challenge.attempts >= 5) throw new AuthError('OTP_LIMITED', 'Too many attempts. Resend a new code.');
    const all = records(CHALLENGES_KEY);
    challenge.attempts += 1;
    all[id] = challenge;
    writeDemoValue(CHALLENGES_KEY, all);
    if (code !== MOCK_OTP) throw new AuthError('OTP_INVALID', 'Incorrect code. Try again.', 'otp');
    delete all[id];
    writeDemoValue(CHALLENGES_KEY, all);
    return challenge;
}

async function submitMailRequest(endpoint, body) {
    try {
        return await postAnonymousAuth(endpoint, body);
    } catch (error) {
        if (error.status === 429) {
            const limited = new AuthError('RATE_LIMITED', 'Too many requests. Wait before trying again.');
            limited.retryAfterSeconds = error.retryAfterSeconds;
            throw limited;
        }
        if (error.status === 503) {
            throw new AuthError('AUTH_NOT_CONFIGURED', 'Email service is unavailable. Please try again later.');
        }
        if (error.code === 'EMAIL_EXISTS' || error.code === 'EMAIL_ALREADY_EXISTS') {
            throw new AuthError('EMAIL_EXISTS', 'Email already registered.', 'email');
        }
        if (error.code === 'RESET_GRANT_INVALID') {
            throw new AuthError(error.code, 'Password reset expired. Request a new code.');
        }
        if (error.code === 'OTP_INVALID' || error.code === 'RESET_CODE_INVALID') {
            throw new AuthError(error.code, 'Code is incorrect or expired. Try again or request a new code.');
        }
        throw error;
    }
}

function verificationFlow(receipt, resendAt = Date.now() + 30_000) {
    const expiresAt = Date.parse(receipt?.expiresAt);
    if (!receipt?.challengeId || !Number.isFinite(expiresAt)) {
        throw new AuthError('INVALID_RECEIPT', 'Could not confirm the verification request. Please try again.');
    }
    return { mode: 'real', purpose: 'VERIFY_EMAIL', id: receipt.challengeId, expiresAt, resendAt };
}

export async function registerAccount({ displayName, email, password }) {
    if (isAuthMock) {
        if (await simulate(email) === 'existing') throw new AuthError('EMAIL_EXISTS', 'Email already registered.', 'email');
        return createChallenge(email, 'VERIFY_EMAIL', displayName);
    }
    return verificationFlow(await submitMailRequest('register', { displayName, email, password }));
}

function profileKey(email) { return `devsphere.demo.profile:${email.trim().toLowerCase()}`; }

export async function loadConfirmedSession() {
    const me = await fetchCurrentUser();
    // A retry on /me can rotate the token. Keep only the one that confirmed this profile.
    const accessToken = getAccessToken();
    if (!accessToken || !me || typeof me.userId !== 'string' || !me.userId.trim() || !['ADMIN', 'USER'].includes(me.systemRole)) {
        throw new AuthError('INVALID_PROFILE', 'Could not load your account. Please sign in again.');
    }
    return { accessToken, expiresAt: getTokenExpiresAt(), user: me };
}

export async function discardUnconfirmedSession() {
    // Block automatic rehydration even if the server cannot confirm sign-out.
    rememberSignOut();
    await realLogout().catch(() => {});
}

export async function loginAccount({ email, password, rememberMe = false }) {
    if (isAuthMock) {
        const scenario = await simulate(email);
        if (scenario === 'invalid') throw new AuthError('AUTH_INVALID', 'Email or password is incorrect.');
        if (scenario === 'locked') throw new AuthError('ACCOUNT_LOCKED', 'Account locked. Contact your administrator.');
        if (scenario === 'limited') throw new AuthError('RATE_LIMITED', 'Too many attempts. Please try later.');
        if (scenario === 'unverified') return { verificationRequired: true, challenge: createChallenge(email, 'VERIFY_EMAIL') };
        const profile = readDemoValue(profileKey(email), true);
        return { mock: true, user: { id: 'demo-user', displayName: email.split('@')[0], ...profile, email, provider: 'email' } };
    }

    try {
        const authData = await realLogin({ email, password, rememberMe });
        let confirmed;
        try {
            if (!authData?.accessToken) throw new AuthError('INVALID_SESSION');
            confirmed = await loadConfirmedSession();
        } catch (error) {
            if (error.code !== 'SESSION_CHANGED') await discardUnconfirmedSession();
            throw new AuthError('PROFILE_UNAVAILABLE', 'Could not load your account. Please sign in again.');
        }
        const userPrincipal = confirmed.user;
        return {
            mock: false,
            accessToken: confirmed.accessToken,
            expiresAt: confirmed.expiresAt,
            user: {
                id: userPrincipal.userId,
                displayName: userPrincipal.displayName || email.split('@')[0],
                email: userPrincipal.email || email,
                systemRole: userPrincipal.systemRole,
                avatarKey: userPrincipal.avatarKey ?? null,
                provider: 'backend',
            },
        };
    } catch (err) {
        if (err.status === 401 || err.code === 'AUTH_INVALID' || err.code === 'INVALID_CREDENTIALS') {
            throw new AuthError('AUTH_INVALID', 'Email or password is incorrect.');
        }
        if (err.status === 423 || err.code === 'ACCOUNT_LOCKED') {
            throw new AuthError('ACCOUNT_LOCKED', 'Account locked. Contact your administrator.');
        }
        if (err.status === 429 || err.code === 'LOGIN_RATE_LIMITED' || err.code === 'RATE_LIMITED') {
            throw new AuthError('RATE_LIMITED', 'Too many attempts. Please try later.');
        }
        if (err.status === 403 && err.code === 'EMAIL_UNVERIFIED') {
            if (err.verification) {
                return { verificationRequired: true, challenge: verificationFlow(err.verification, Date.now()) };
            }
            throw new AuthError('EMAIL_UNVERIFIED', err.message || 'Verify your email using the code from registration.');
        }
        if (err.status === 0 || err.code === 'NETWORK_ERROR' || err.message?.includes('fetch failed')) {
            throw new AuthError('AUTH_NOT_CONFIGURED', 'Authentication is not connected yet.');
        }
        throw new AuthError(err.code || 'SERVER_ERROR', err.message || 'Service unavailable. Please try again.');
    }
}

export async function loginWithGoogle() {
    await simulate();
    return { mock: true, user: { id: 'demo-google', displayName: 'Google Demo', email: 'google-demo@example.com', provider: 'google-demo' } };
}

export async function requestPasswordReset({ email }) {
    if (isAuthMock) {
        await simulate(email);
        return createChallenge(email, 'RESET_PASSWORD');
    }
    const receipt = await submitMailRequest('forgot-password', { email });
    if (receipt?.status !== 'ACCEPTED') {
        throw new AuthError('INVALID_RECEIPT', 'Could not confirm the recovery request. Please try again.');
    }
    return { mode: 'real', purpose: 'RESET_PASSWORD', email, resendAt: Date.now() + 60_000 };
}

export async function resendCode(flow) {
    assertFlowMode(flow);
    const { id, email, purpose } = flow;
    if (!isAuthMock) {
        if (purpose === 'RESET_PASSWORD') return requestPasswordReset({ email });
        return verificationFlow(await submitMailRequest('verification/resend', { challengeId: id }));
    }
    await simulate();
    const challenge = requireChallenge(id);
    if (Date.now() < challenge.resendAt) throw new AuthError('RATE_LIMITED', 'Please wait before resending.');
    Object.assign(challenge, { expiresAt: Date.now() + 600000, resendAt: Date.now() + 30000, attempts: 0 });
    writeDemoValue(CHALLENGES_KEY, { ...records(CHALLENGES_KEY), [id]: challenge });
    return challenge;
}
function assertFlowMode(flow) {
    if (flow?.mode !== (isAuthMock ? 'demo' : 'real')) {
        throw new AuthError('FLOW_MISSING', 'Request a new code.');
    }
}

export async function verifyEmail({ flow, code }) {
    assertFlowMode(flow);
    const challengeId = flow.id;
    if (!isAuthMock) return submitMailRequest('verify-email', { challengeId, code });
    await simulate();
    const { email, displayName } = checkCode(challengeId, code, 'VERIFY_EMAIL');
    const key = profileKey(email);
    if (!readDemoValue(key, true)) {
        writeDemoValue(key, {
            id: crypto.randomUUID(),
            displayName: displayName || email.split('@')[0],
            avatarColor: randomAvatarColor(),
        }, true);
    }
    return { mock: true };
}
export async function verifyResetCode({ flow, code }) {
    assertFlowMode(flow);
    if (!isAuthMock) {
        const receipt = await submitMailRequest('forgot-password/verify', { email: flow.email, code });
        const expiresAt = Date.parse(receipt?.expiresAt);
        if (!receipt?.resetGrant || !Number.isFinite(expiresAt)) {
            throw new AuthError('INVALID_RECEIPT', 'Could not confirm the recovery code. Please try again.');
        }
        return { id: receipt.resetGrant, expiresAt };
    }
    await simulate();
    checkCode(flow.id, code, 'RESET_PASSWORD');
    demoGrant = { id: crypto.randomUUID(), expiresAt: Date.now() + 600000 };
    return demoGrant;
}

export async function resetPassword({ resetGrantId, password }) {
    if (!isAuthMock) {
        return submitMailRequest('reset-password', { resetGrant: resetGrantId, newPassword: password });
    }
    await simulate();
    if (!demoGrant || demoGrant.id !== resetGrantId || Date.now() >= demoGrant.expiresAt) {
        throw new AuthError('RESET_EXPIRED', 'Reset expired. Request a new code.');
    }
    demoGrant = null;
    return { mock: true };
}

export async function logoutAccount() {
    if (!isAuthMock) await realLogout();
}
