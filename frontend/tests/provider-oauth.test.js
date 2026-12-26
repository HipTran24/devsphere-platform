import assert from "node:assert/strict";
import { test } from "node:test";
import { callbackErrorMessage, loopbackRedirectOrigin, matchCallback, validateProviderStart } from "../src/features/auth/provider-oauth.js";
import { safeSignInDestination } from "../src/features/auth/sign-in-destination.js";

const origin = "https://devsphere.example.test";
function google(target = "https://accounts.google.com/o/oauth2/v2/auth", redirectOrigin = origin) {
    const url = new URL(target);
    url.searchParams.set("state", "fixture-state");
    url.searchParams.set("redirect_uri", redirectOrigin + "/oauth/google/callback");
    return { provider: "GOOGLE", state: "fixture-state", expiresInSeconds: 180, authorizationUrl: url.href };
}

test("provider handoff limits authorization to the exact provider and local callback", () => {
    assert.equal(validateProviderStart("google", google(), origin).origin, "https://accounts.google.com");
    assert.throws(() => validateProviderStart("google", google("https://accounts.google.com.example.test/o/oauth2/v2/auth"), origin));
    assert.throws(() => validateProviderStart("google", google(), "https://another.example.test"));
    assert.throws(() => validateProviderStart("google", google("https://accounts.google.com/another-path"), origin));
});

test("loopbackRedirectOrigin bridges localhost and 127.0.0.1 only on the exact same HTTP port", () => {
    assert.equal(
        loopbackRedirectOrigin("google", google("https://accounts.google.com/o/oauth2/v2/auth", "http://127.0.0.1:3000"), "http://localhost:3000"),
        "http://127.0.0.1:3000",
    );
    assert.equal(
        loopbackRedirectOrigin("google", google("https://accounts.google.com/o/oauth2/v2/auth", "http://localhost:3000"), "http://127.0.0.1:3000"),
        "http://localhost:3000",
    );
    assert.equal(
        loopbackRedirectOrigin("google", google("https://accounts.google.com/o/oauth2/v2/auth", "http://127.0.0.1:3000"), "http://127.0.0.1:3000"),
        null,
    );
    assert.equal(
        loopbackRedirectOrigin("google", google("https://accounts.google.com/o/oauth2/v2/auth", "http://127.0.0.1:3001"), "http://localhost:3000"),
        null,
    );
    assert.equal(
        loopbackRedirectOrigin("google", google("https://accounts.google.com/o/oauth2/v2/auth", "https://devsphere.example.test"), "http://localhost:3000"),
        null,
    );
});

test("provider return rejects duplicate parameters, wrong tab and expired or mismatched state", () => {
    const state = { state: "fixture-state", expires: 100 };
    const correct = new URLSearchParams("code=fixture-code&state=fixture-state");
    assert.equal(matchCallback(correct, state, 1).get("code"), "fixture-code");
    assert.throws(() => matchCallback(correct, state, 100));
    assert.throws(() => matchCallback(correct, null, 1));
    assert.throws(() => matchCallback(correct, { ...state, state: "another-tab" }, 1));
    assert.throws(() => matchCallback(new URLSearchParams(correct + "&state=other"), state, 1));
    assert.throws(() => matchCallback(new URLSearchParams(correct + "&error=access_denied"), state, 1));
});

test("sign-in only restores allowlisted invitation and deadline review routes", () => {
    const id = "00000000-0000-0000-0000-000000000123";
    const review = `/w/devsphere-core/deadline-review/${id}`;
    assert.equal(safeSignInDestination(review), review);
    assert.equal(safeSignInDestination(`/project-invitations/${id}`), `/project-invitations/${id}`);
    for (const unsafe of [
        "https://example.test", "//example.test", "/admin",
        review + "\n", review + "?next=//example.test", `/w/../deadline-review/${id}`,
        `/w/%2f%2fexample.test/deadline-review/${id}`,
    ]) assert.equal(safeSignInDestination(unsafe), undefined);
});

test("callbackErrorMessage maps backend OAuth error codes to actionable messages", () => {
    assert.equal(callbackErrorMessage({ code: "OAUTH_STATE_INVALID" }), "This sign-in request expired or was not started in this browser tab.");
    assert.equal(callbackErrorMessage({ code: "OAUTH_ACCOUNT_CONFLICT" }), "This external account is already linked to another DevSphere account.");
    assert.equal(callbackErrorMessage({ code: "ACCOUNT_LOCKED" }), "Account locked. Contact your administrator.");
    assert.equal(callbackErrorMessage({ code: "EMAIL_UNVERIFIED" }), "Your Google email address must be verified before signing in.");
    assert.equal(callbackErrorMessage({ code: "OAUTH_NOT_CONFIGURED" }), "This sign-in provider is not configured on the server.");
    assert.equal(callbackErrorMessage({ code: "OAUTH_PROVIDER_ERROR" }), "The identity provider rejected the sign-in handshake. Check the server OAuth configuration and try again.");
    assert.equal(callbackErrorMessage(null), "The provider could not finish this request. Start again from DevSphere.");
});
