import test from "node:test";
import assert from "node:assert/strict";
import { registrationErrorMessage, resolveSignInEmail, validateEmail, validateLogin, validateNewPassword, validateRegistration } from "../src/features/auth/validation.js";

test("registration summary prioritizes missing inputs before invalid values and terms", () => {
    const values = { displayName: "", email: "", password: "short", confirmPassword: "other" };
    assert.equal(registrationErrorMessage(validateRegistration(values)), "Complete all required fields.");
    values.email = "invalid";
    assert.equal(registrationErrorMessage(validateRegistration(values)), "Enter your full name.");
    values.displayName = "Demo";
    assert.equal(registrationErrorMessage(validateRegistration(values)), "Enter a valid email.");
    values.email = "demo@example.com";
    assert.equal(registrationErrorMessage(validateRegistration(values)), "Use at least 12 characters.");
    values.password = "demo-password-123";
    assert.equal(registrationErrorMessage(validateRegistration(values)), "Passwords don’t match.");
    values.confirmPassword = values.password;
    assert.equal(registrationErrorMessage(validateRegistration(values)), "Accept the terms to continue.");
    values.terms = "on";
    assert.equal(registrationErrorMessage(validateRegistration(values)), "");
});

test("registration rejects whitespace name, bad email, short/mismatched passwords and missing acknowledgement", () => {
    const errors = validateRegistration({ displayName: "   ", email: "bad", password: "short", confirmPassword: "other" });
    assert.deepEqual(Object.keys(errors), ["fullName", "email", "password", "confirmPassword", "terms"]);
    assert.deepEqual(validateRegistration({ displayName: " Demo ", email: " demo@example.com ", password: " 1234567890 ", confirmPassword: " 1234567890 ", terms: "on" }), {});
});

test("login does not apply registration password length rules", () => {
    assert.deepEqual(validateLogin({ email: "demo@example.com", password: "short" }), {});
    assert.ok(validateLogin({ email: "", password: "" }).password);
    assert.ok(validateEmail("bad@example.com extra"));
});

test("the local admin username resolves only when an account email is configured", () => {
    const localEmail = "operator@example.test";
    assert.equal(resolveSignInEmail(" ADMIN ", localEmail), localEmail);
    assert.equal(resolveSignInEmail("person@example.test", localEmail), "person@example.test");
    assert.equal(resolveSignInEmail("admin", undefined), "admin");
    assert.ok(validateLogin({ email: "admin", password: "placeholder" }).email);
    assert.deepEqual(validateLogin({ email: "admin", password: "placeholder" }, localEmail), {});
    assert.ok(validateLogin({ email: "admin", password: "" }, localEmail).password);
});

test("mock adapter handles errors, OTP expiry/replay, reset purpose and production gating", async t => {
    const originalEnvironment = process.env.NODE_ENV;
    const originalMockFlag = process.env.NEXT_PUBLIC_AUTH_MOCK;
    const realNow = Date.now;
    process.env.NODE_ENV = "development";
    process.env.NEXT_PUBLIC_AUTH_MOCK = "true";
    const api = await import("../src/features/auth/api.js?test=development");
    const rejectsCode = (promise, code) => assert.rejects(promise, error => error.code === code);
    try {
        await t.test("email duplicate and login scenarios", async () => {
            await rejectsCode(api.registerAccount({ email: "existing@example.com" }), "EMAIL_EXISTS");
            for (const [email, code] of [["invalid", "AUTH_INVALID"], ["locked", "ACCOUNT_LOCKED"], ["limited", "RATE_LIMITED"], ["network", "NETWORK_ERROR"], ["server", "SERVER_ERROR"]]) {
                await rejectsCode(api.loginAccount({ email: `${email}@example.com`, password: "fictional" }), code);
            }
            const result = await api.loginAccount({ email: "demo@example.com", password: "fictional" });
            assert.equal(result.mock, true);
            assert.equal(result.user.email, 'demo@example.com');
            assert.equal(result.accessToken, undefined);
            assert.equal((await api.loginAccount({ email: "unverified@example.com" })).verificationRequired, true);
        });
        await t.test("wrong code, resend cooldown and one-time verification", async () => {
            const challenge = await api.registerAccount({ email: "demo@example.com" });
            await rejectsCode(api.verifyEmail({ flow: challenge, code: "000000" }), "OTP_INVALID");
            await rejectsCode(api.resendCode(challenge), "RATE_LIMITED");
            await api.verifyEmail({ flow: challenge, code: api.MOCK_OTP });
            await rejectsCode(api.verifyEmail({ flow: challenge, code: api.MOCK_OTP }), "OTP_EXPIRED");
        });
        await t.test("expired code can be renewed after cooldown", async () => {
            const challenge = await api.registerAccount({ email: "demo@example.com" });
            Date.now = () => challenge.expiresAt + 1;
            await rejectsCode(api.verifyEmail({ flow: challenge, code: api.MOCK_OTP }), "OTP_EXPIRED");
            const renewed = await api.resendCode(challenge);
            assert.ok(renewed.expiresAt > Date.now());
            await api.verifyEmail({ flow: challenge, code: api.MOCK_OTP });
            Date.now = realNow;
        });
        await t.test("verified accounts retain their assigned avatar color across sign-ins", async () => {
            const email = "avatar@example.com";
            const challenge = await api.registerAccount({ email, displayName: "An Nguyen" });
            await api.verifyEmail({ flow: challenge, code: api.MOCK_OTP });
            const first = (await api.loginAccount({ email })).user;
            const second = (await api.loginAccount({ email: email.toUpperCase() })).user;
            assert.ok(["amber", "navy", "sky", "wine"].includes(first.avatarColor));
            assert.equal(first.displayName, "An Nguyen");
            assert.equal(second.id, first.id);
            assert.equal(second.avatarColor, first.avatarColor);
        });
        await t.test("reset code cannot activate an account", async () => {
            const challenge = await api.requestPasswordReset({ email: "demo@example.com" });
            await rejectsCode(api.verifyEmail({ flow: challenge, code: api.MOCK_OTP }), "OTP_EXPIRED");
            const grant = await api.verifyResetCode({ flow: challenge, code: api.MOCK_OTP });
            await api.resetPassword({ resetGrantId: grant.id, password: "fictional password" });
            await rejectsCode(api.resetPassword({ resetGrantId: grant.id }), "RESET_EXPIRED");
        });
        await t.test("production never grants mock success", async () => {
            process.env.NODE_ENV = "production";
            const production = await import("../src/features/auth/api.js?test=production");
            assert.equal(production.isAuthMock, false);
        });
    } finally {
        Date.now = realNow;
        if (originalEnvironment === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnvironment;
        if (originalMockFlag === undefined) delete process.env.NEXT_PUBLIC_AUTH_MOCK;
        else process.env.NEXT_PUBLIC_AUTH_MOCK = originalMockFlag;
    }
});

test("real mail adapter uses anonymous JSON and backend receipts", async t => {
    const originalEnvironment = process.env.NODE_ENV;
    const originalMockFlag = process.env.NEXT_PUBLIC_AUTH_MOCK;
    process.env.NODE_ENV = "development";
    delete process.env.NEXT_PUBLIC_AUTH_MOCK;
    t.after(() => {
        if (originalEnvironment === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnvironment;
        if (originalMockFlag === undefined) delete process.env.NEXT_PUBLIC_AUTH_MOCK;
        else process.env.NEXT_PUBLIC_AUTH_MOCK = originalMockFlag;
    });
    const api = await import("../src/features/auth/api.js?test=real-mail");
    const { setAccessToken, clearAccessToken, isMockAuthEnabled } = await import("../src/lib/api-client.js");
    setAccessToken("test-bearer", "2030-01-01T00:00:00Z");
    t.after(clearAccessToken);
    assert.equal(api.isAuthMock, false);
    assert.equal(isMockAuthEnabled(), false);
    const email = "demo@example.test";
    const password = "fictional test password";
    const expiresAt = "2030-01-01T00:00:00Z";
    const responses = [
        ["register", { displayName: "Demo", email, password }, 201, { challengeId: "first", expiresAt }],
        ["verification/resend", { challengeId: "first" }, 202, { challengeId: "second", expiresAt }],
        ["verify-email", { challengeId: "second", code: "000000" }, 400, { code: "OTP_INVALID" }],
        ["verify-email", { challengeId: "second", code: "654321" }, 200, { status: "ACTIVE" }],
        ["forgot-password", { email }, 202, { status: "ACCEPTED" }],
        ["forgot-password", { email }, 429, { code: "RATE_LIMITED" }, { "Retry-After": "57" }],
        ["forgot-password", { email }, 202, { status: "ACCEPTED" }],
        ["forgot-password/verify", { email, code: "654321" }, 200, { resetGrant: "synthetic-grant", expiresAt }],
        ["reset-password", { resetGrant: "synthetic-grant", newPassword: password }, 200, { revokedSessions: 1 }],
        ["forgot-password", { email }, 503, { code: "AUTH_NOT_CONFIGURED" }],
    ];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        const [path, body, status, result, headers] = responses.shift();
        assert.equal(new URL(url).pathname, `/api/v1/auth/${path}`);
        assert.equal(options.method, "POST");
        assert.equal(options.credentials, "omit");
        assert.equal(options.cache, "no-store");
        assert.deepEqual(options.headers, { Accept: "application/json", "Content-Type": "application/json" });
        assert.deepEqual(JSON.parse(options.body), body);
        return Response.json(result, { status, headers });
    });
    const first = await api.registerAccount({ displayName: "Demo", email, password });
    assert.equal(first.mode, "real");
    assert.equal(first.expiresAt, Date.parse(expiresAt));
    await assert.rejects(api.resendCode({ ...first, mode: "demo" }), { code: "FLOW_MISSING" });
    const verification = await api.resendCode(first);
    assert.equal(verification.id, "second");
    await assert.rejects(api.verifyEmail({ flow: verification, code: "000000" }), { code: "OTP_INVALID" });
    assert.deepEqual(await api.verifyEmail({ flow: verification, code: "654321" }), { status: "ACTIVE" });
    const recovery = await api.requestPasswordReset({ email });
    assert.equal(recovery.id, undefined);
    assert.ok(recovery.resendAt > Date.now() + 59_000);
    await assert.rejects(api.resendCode(recovery), { code: "RATE_LIMITED", retryAfterSeconds: 57 });
    const renewed = await api.resendCode(recovery);
    const grant = await api.verifyResetCode({ flow: renewed, code: "654321" });
    assert.deepEqual(grant, { id: "synthetic-grant", expiresAt: Date.parse(expiresAt) });
    assert.deepEqual(await api.resetPassword({ resetGrantId: grant.id, password }), { revokedSessions: 1 });
    await assert.rejects(api.requestPasswordReset({ email }), { code: "AUTH_NOT_CONFIGURED" });
    assert.equal(responses.length, 0);
});

test("password login continues only with a real email verification receipt", async t => {
    const originalEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const api = await import("../src/features/auth/api.js?test=real-pending-login");
    const { clearCsrfCache } = await import("../src/lib/api-client.js");
    clearCsrfCache();
    t.after(() => {
        clearCsrfCache();
        if (originalEnvironment === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnvironment;
    });
    const verification = { challengeId: "backend-challenge", expiresAt: "2030-01-01T00:00:00Z" };
    const responses = [
        ["csrf", 200, { token: "synthetic-csrf" }],
        ["login", 403, { code: "CSRF_INVALID", verification }],
        ["csrf", 200, { token: "synthetic-csrf" }],
        ["login", 403, { code: "EMAIL_UNVERIFIED", detail: "Contact support for a new verification code." }],
        ["csrf", 200, { token: "synthetic-csrf" }],
        ["login", 403, { code: "EMAIL_UNVERIFIED", verification }],
    ];
    t.mock.method(globalThis, "fetch", async url => {
        const [path, status, body] = responses.shift();
        assert.equal(new URL(url).pathname, `/api/v1/auth/${path}`);
        return Response.json(body, { status });
    });
    const credentials = { email: "demo@example.test", password: "synthetic password" };
    await assert.rejects(api.loginAccount(credentials), { code: "CSRF_INVALID" });
    await assert.rejects(api.loginAccount(credentials), { code: "EMAIL_UNVERIFIED", message: "Contact support for a new verification code." });
    const result = await api.loginAccount(credentials);
    assert.equal(result.verificationRequired, true);
    assert.equal(result.challenge.mode, "real");
    assert.equal(result.challenge.id, verification.challengeId);
    assert.equal(result.challenge.expiresAt, Date.parse(verification.expiresAt));
    assert.equal(responses.length, 0);
});

test("mail flow storage accepts only matching mode and keeps reset grants in memory", async t => {
    const { saveAuthFlow, getAuthFlow, clearAuthFlow } = await import("../src/features/auth/demo-store.js");
    const storage = new Map();
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
        getItem: key => storage.get(key),
        setItem: (key, value) => storage.set(key, value),
        removeItem: key => storage.delete(key),
    } });
    t.after(() => {
        clearAuthFlow();
        delete globalThis.sessionStorage;
    });
    storage.set("devsphere.auth.flow", JSON.stringify({ id: "legacy-grant", stage: "password" }));
    storage.set("devsphere.demo.reset-grants", JSON.stringify({ "legacy-grant": {} }));
    assert.equal(getAuthFlow("real"), null);
    assert.equal(storage.has("devsphere.auth.flow"), false);
    assert.equal(storage.has("devsphere.demo.reset-grants"), false);
    saveAuthFlow({ mode: "demo", stage: "code", purpose: "VERIFY_EMAIL", id: "demo-id" });
    assert.equal(getAuthFlow("real"), null);
    assert.equal(getAuthFlow("demo").id, "demo-id");
    saveAuthFlow({ mode: "real", stage: "code", purpose: "RESET_PASSWORD", email: "demo@example.test", code: "secret", password: "secret" });
    assert.equal(getAuthFlow("real").email, "demo@example.test");
    assert.ok([...storage.values()].every(value => !value.includes("secret")));
    saveAuthFlow({ mode: "real", stage: "password", resetGrantId: "synthetic-grant", expiresAt: Date.now() + 1000 });
    assert.equal(getAuthFlow("real").resetGrantId, "synthetic-grant");
    assert.ok([...storage.values()].every(value => !value.includes("synthetic-grant")));
    saveAuthFlow({ mode: "real", stage: "password", resetGrantId: "expired", expiresAt: Date.now() - 1 });
    assert.equal(getAuthFlow("real"), null);
});

test("new passwords count Unicode code points across registration and recovery", () => {
    for (const size of [11, 12, 128, 129]) {
        const password = "🪐".repeat(size);
        const values = { email: "person@example.test", displayName: "Test", terms: "on", password, confirmPassword: password };
        const expected = size < 12 ? "Use at least 12 characters." : size > 128 ? "Use no more than 128 characters." : undefined;
        assert.equal(validateRegistration(values).password, expected);
        assert.equal(validateNewPassword(values).password, expected);
        assert.equal(Boolean(validateLogin(values).password), size > 128);
    }
});

test("a failed or incomplete profile after sign-in discards the provisional session", async t => {
    const originalEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const api = await import("../src/features/auth/api.js?test=unconfirmed-login");
    const client = await import("../src/lib/api-client.js");
    const marker = await import("../src/lib/sign-out-marker.js");
    t.after(() => {
        marker.forgetSignOut();
        client.clearAccessToken();
        client.clearCsrfCache();
        if (originalEnvironment === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnvironment;
    });
    const replies = [Response.json({}, { status: 503 }), Response.json({ userId: "no-role" }), Response.json({ systemRole: "ADMIN" })];
    let logoutCount = 0;
    const rememberChoices = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url.endsWith("/csrf")) return Response.json({ headerName: "X-CSRF-TOKEN", token: crypto.randomUUID() });
        if (url.endsWith("/login")) {
            rememberChoices.push(JSON.parse(options.body).rememberMe);
            return Response.json({ accessToken: crypto.randomUUID(), expiresAt: new Date(Date.now() + 60000) });
        }
        if (url.endsWith("/me")) return replies.shift();
        if (url.endsWith("/logout")) {
            logoutCount++;
            return new Response(null, { status: logoutCount === 1 ? 503 : 204 });
        }
        throw new Error("Unexpected authentication request");
    });
    for (const rememberMe of [false, true, false]) {
        marker.forgetSignOut();
        await assert.rejects(api.loginAccount({ email: "user@example.test", password: crypto.randomUUID(), rememberMe }),
            { code: "PROFILE_UNAVAILABLE" });
        assert.equal(client.getAccessToken(), null);
        assert.equal(marker.hasSignedOut(), true);
    }
    assert.deepEqual(rememberChoices, [false, true, false]);
    assert.equal(logoutCount, 3);
    assert.equal(replies.length, 0);
});

test("a successful /me retry keeps the rotated session instead of restoring the old token", async t => {
    const originalEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const api = await import("../src/features/auth/api.js?test=rotated-profile");
    const client = await import("../src/lib/api-client.js");
    const marker = await import("../src/lib/sign-out-marker.js");
    marker.forgetSignOut();
    t.after(() => {
        client.clearAccessToken();
        client.clearCsrfCache();
        if (originalEnvironment === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnvironment;
    });
    const rotated = crypto.randomUUID();
    let attempts = 0;
    t.mock.method(globalThis, "fetch", async url => {
        if (url.endsWith("/csrf")) return Response.json({ headerName: "X-CSRF-TOKEN", token: crypto.randomUUID() });
        if (url.endsWith("/login")) return Response.json({ accessToken: crypto.randomUUID(), expiresAt: new Date(Date.now() + 60000) });
        if (url.endsWith("/refresh")) return Response.json({ accessToken: rotated, expiresAt: new Date(Date.now() + 60000) });
        if (url.endsWith("/me")) return ++attempts === 1 ? Response.json({}, { status: 401 })
            : Response.json({ userId: "user", displayName: "Test", systemRole: "ADMIN" });
        throw new Error("Unexpected authentication request");
    });
    const confirmed = await api.loginAccount({ email: "user@example.test", password: crypto.randomUUID() });
    assert.equal(attempts, 2);
    assert.equal(confirmed.user.systemRole, "ADMIN");
    assert.equal(confirmed.accessToken, rotated);
});
