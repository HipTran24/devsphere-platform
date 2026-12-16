import { upstreamRequest } from "../../../../../lib/gantt-upstream";

export async function GET(request) {
    const { searchParams } = request.nextUrl;
    const state = searchParams.get("state");
    const match = state?.match(/^([A-Za-z0-9_-]{1,120})\.[A-Za-z0-9_-]{43}$/);
    const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
    if (!match) return new Response("This GitHub account link is invalid or expired.", { status: 400, headers });
    const project = match[1];
    const returnTo = (status) => new Response(null, { status: 303, headers: {
        ...headers, Location: `/w/${encodeURIComponent(project)}/projects?section=github&account=${status}`,
    } });
    const code = searchParams.get("code");
    if (searchParams.get("error") === "access_denied") return returnTo("cancelled");
    if (!code || !/^[A-Za-z0-9_-]{1,256}$/.test(code)) return returnTo("failed");
    try {
        const target = await upstreamRequest(request, project, "/github/account");
        if (!target) return returnTo("session");
        target.headers.set("Content-Type", "application/json");
        const response = await fetch(target.url, {
            method: "POST", headers: target.headers, body: JSON.stringify({ action: "complete", state, code }),
            redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
        });
        await response.body?.cancel();
        if (response.ok) return returnTo("linked");
        if ([401, 403].includes(response.status)) return returnTo("session");
        return returnTo(response.status === 409 ? "conflict" : "failed");
    } catch {
        return returnTo("failed");
    }
}
