import { apiFetch, tabHeaders } from "../../lib/api-client.js";
import { safeSignInDestination } from "./sign-in-destination.js";
import { forgetSignOut } from "../../lib/sign-out-marker.js";

const providers = {
    google: { origin: "https://accounts.google.com", path: "/o/oauth2/v2/auth", next: "/workspace-home" },
    github: { origin: "https://github.com", path: "/login/oauth/authorize", next: "/account/github" },
};
const loopbackHosts = new Set(["localhost", "127.0.0.1"]);
const marker = (provider) => "devsphere.oauth.state." + provider;

export function providerConfig(provider) {
    return Object.hasOwn(providers, provider) ? providers[provider] : null;
}

export function loopbackRedirectOrigin(provider, start, browserOrigin) {
    const config = providerConfig(provider);
    if (!config || start?.provider !== provider.toUpperCase() || typeof start.state !== "string" || !start.state
        || !Number.isSafeInteger(start.expiresInSeconds) || start.expiresInSeconds < 1) {
        return null;
    }
    try {
        const target = new URL(start.authorizationUrl);
        if (target.origin !== config.origin || target.pathname !== config.path || target.username || target.password || target.hash
            || target.searchParams.getAll("state").length !== 1 || target.searchParams.get("state") !== start.state) {
            return null;
        }
        const rawRedirect = target.searchParams.get("redirect_uri");
        if (!rawRedirect) return null;
        const redirectUrl = new URL(rawRedirect);
        const currentUrl = new URL(browserOrigin);
        const expectedPath = "/oauth/" + provider + "/callback";
        if (currentUrl.protocol !== "http:" || redirectUrl.protocol !== "http:"
            || !loopbackHosts.has(currentUrl.hostname) || !loopbackHosts.has(redirectUrl.hostname)
            || currentUrl.hostname === redirectUrl.hostname || currentUrl.port !== redirectUrl.port
            || redirectUrl.pathname !== expectedPath || redirectUrl.search || redirectUrl.hash
            || redirectUrl.username || redirectUrl.password) {
            return null;
        }
        return redirectUrl.origin;
    } catch {
        return null;
    }
}

export function validateProviderStart(provider, start, browserOrigin) {
    const config = providerConfig(provider);
    if (!config || start?.provider !== provider.toUpperCase() || typeof start.state !== "string" || !start.state
        || !Number.isSafeInteger(start.expiresInSeconds) || start.expiresInSeconds < 1) {
        throw new Error("The sign-in provider did not return a valid request.");
    }
    const target = new URL(start.authorizationUrl);
    if (target.origin !== config.origin || target.pathname !== config.path || target.username || target.password || target.hash
        || target.searchParams.getAll("state").length !== 1 || target.searchParams.get("state") !== start.state
        || target.searchParams.get("redirect_uri") !== browserOrigin + "/oauth/" + provider + "/callback") {
        throw new Error("This sign-in provider is not configured for this DevSphere address.");
    }
    return target;
}

export async function redirectToProvider(provider, returnTo, rememberMe = false) {
    if (!providerConfig(provider)) throw new Error("Unsupported sign-in provider.");
    const start = await apiFetch("/api/v1/auth/" + provider + "/start", { cache: "no-store" });
    if (provider === "google") {
        const loopbackOrigin = loopbackRedirectOrigin(provider, start, window.location.origin);
        if (loopbackOrigin) {
            const handoff = new URL(window.location.pathname + window.location.search, loopbackOrigin);
            handoff.searchParams.set("oauth", "google");
            if (rememberMe) handoff.searchParams.set("remember", "1");
            else handoff.searchParams.delete("remember");
            const safeDest = safeSignInDestination(returnTo);
            if (safeDest && !handoff.searchParams.has("returnTo") && !handoff.searchParams.has("invitation")) {
                handoff.searchParams.set("returnTo", safeDest);
            }
            window.location.replace(handoff.href);
            return;
        }
    }
    const target = validateProviderStart(provider, start, window.location.origin);
    sessionStorage.setItem(marker(provider), JSON.stringify({
        state: start.state,
        expires: Date.now() + Math.min(900, start.expiresInSeconds) * 1000,
        ...(provider === "google" && { returnTo: safeSignInDestination(returnTo), rememberMe }),
    }));
    window.location.assign(target.href);
}

export function matchCallback(params, saved, now) {
    if (params.has("error")) throw new Error("Sign-in was cancelled or declined by the provider.");
    const code = params.get("code");
    const state = params.get("state");
    if (!saved || typeof saved.state !== "string" || !Number.isSafeInteger(saved.expires) || now >= saved.expires
        || params.getAll("code").length !== 1 || params.getAll("state").length !== 1 || !code || code.length > 2048
        || !state || state !== saved.state) {
        throw new Error("This sign-in request expired or was not started in this browser tab.");
    }
    return new URLSearchParams({ code, state });
}

function readSavedRequest(raw) {
    try {
        return raw ? JSON.parse(raw) : null;
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }
}

export function callbackErrorMessage(problem) {
    const code = typeof problem?.code === "string" ? problem.code : "";
    switch (code) {
        case "OAUTH_STATE_INVALID":
            return "This sign-in request expired or was not started in this browser tab.";
        case "OAUTH_ACCOUNT_CONFLICT":
            return "This external account is already linked to another DevSphere account.";
        case "ACCOUNT_LOCKED":
            return "Account locked. Contact your administrator.";
        case "EMAIL_UNVERIFIED":
            return "Your Google email address must be verified before signing in.";
        case "OAUTH_NOT_CONFIGURED":
            return "This sign-in provider is not configured on the server.";
        case "OAUTH_PROVIDER_ERROR":
            return "The identity provider rejected the sign-in handshake. Check the server OAuth configuration and try again.";
        default:
            return "The provider could not finish this request. Start again from DevSphere.";
    }
}

export async function finishProviderCallback(provider) {
    const config = providerConfig(provider);
    if (!config) throw new Error("Unsupported sign-in provider.");
    const params = new URLSearchParams(window.location.search);
    window.history.replaceState(null, "", window.location.pathname);
    const saved = readSavedRequest(sessionStorage.getItem(marker(provider)));
    sessionStorage.removeItem(marker(provider));
    const query = matchCallback(params, saved, Date.now());
    const response = await fetch("/api/v1/auth/" + provider + "/callback?" + query, {
        credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
        headers: {
            Accept: "application/json",
            ...(provider === "google" && { ...tabHeaders(), "X-DevSphere-Remember": String(saved.rememberMe === true) }),
        },
    });
    if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new Error(callbackErrorMessage(problem));
    }
    if (provider === "google") forgetSignOut();
    return (provider === "google" && safeSignInDestination(saved?.returnTo)) || config.next;
}
