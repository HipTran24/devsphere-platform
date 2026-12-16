import { upstreamRequest } from "../../../../lib/gantt-upstream";

async function forward(request, target, body) {
    target = await target;
    if (!target) return Response.json({ message: "Backend scheduling is disabled for this project." }, { status: 404 });
    try {
        if (body) target.headers.set("Content-Type", "application/json");
        const result = await fetch(target.url, {
            method: request.method, headers: target.headers, body, cache: "no-store",
            redirect: "error", signal: AbortSignal.timeout(target.timeout ?? 10000),
        });
        const headers = new Headers({ "Cache-Control": "no-store" });
        for (const name of ["Content-Type", "Content-Disposition", "WWW-Authenticate", "X-Content-Type-Options"]) {
            if (target.client && name === "WWW-Authenticate") continue;
            const value = result.headers.get(name);
            if (value) headers.set(name, value);
        }
        return new Response(result.body, { status: result.status, headers });
    } catch {
        return Response.json({ message: "The schedule server is unavailable. Try again." }, { status: 502 });
    }
}

export async function GET(request, { params }) {
    const project = (await params).project;
    const { searchParams } = request.nextUrl;
    const view = searchParams.get("view");
    if (view === "github") {
        const resource = searchParams.get("resource") ?? "overview";
        const paths = { overview: "/github", repositories: "/github/repositories", readiness: "/github/readiness",
            health: "/github/health", details: "/github/details", run: "/github/run", account: "/github/account", reviews: "/github/reviews",
            gate: "/github/gate", handoff: "/github/handoff", operations: "/github/operations", "ai-review": "/github/ai-review",
            criteria: "/github/criteria", reviewers: "/github/reviewers", "review-context": "/github/review-context" };
        if (!Object.hasOwn(paths, resource)) return new Response(null, { status: 404 });
        const query = new URLSearchParams();
        for (const name of ["taskId", "repository", "number", "activityId", "artifactId", "attempt", "tab", "search", "status", "page"]) {
            if (searchParams.has(name)) query.set(name, searchParams.get(name));
        }
        const target = await upstreamRequest(request, project, `${paths[resource]}?${query}`);
        if (!target && resource === "overview") return Response.json({ configured: false, repository: null, items: [], tasks: [] });
        if (target && resource === "reviews") target.timeout = 15000;
        if (target && resource === "gate") target.timeout = 45000;
        return forward(request, target);
    }
    if (["reports", "client-reports"].includes(view) && searchParams.has("format")) {
        const format = searchParams.get("format");
        const id = searchParams.get("reportId");
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id ?? "") || !["pdf", "xlsx"].includes(format)) {
            return Response.json({ message: "Choose a report and export format." }, { status: 400 });
        }
        const target = await upstreamRequest(request, project, `/${view}/${id}/exports/${format}`, view === "client-reports");
        target?.headers.set("Accept", "*/*");
        return forward(request, target);
    }
    if (view === "control-tower-alerts") return forward(request, upstreamRequest(request, project, "/control-tower/alerts"));
    if (view === "client-milestones") return forward(request, upstreamRequest(request, project, "/client-milestones", true));
    if (view === "client-reports") return forward(request, upstreamRequest(request, project, "/client-reports", true));
    if (view === "reports") return forward(request, upstreamRequest(request, project, "/reports"));
    if (view === "milestone-review") {
        const id = searchParams.get("milestoneId");
        if (!validMilestoneId(id)) return Response.json({ message: "Choose a milestone." }, { status: 400 });
        return forward(request, upstreamRequest(request, project, `/milestones/${encodeURIComponent(id)}/review`));
    }
    return forward(request, upstreamRequest(request, project, view === "schedule-proposal" ? "/schedule-proposal" : ""));
}

function validMilestoneId(id) {
    return typeof id === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(id);
}

function originAllowed(request) {
    const origin = request.headers.get("Origin");
    return !origin || (URL.canParse(origin) && new URL(origin).host === request.headers.get("Host"));
}

export async function POST(request, { params }) {
    if (!originAllowed(request)) return new Response(null, { status: 403 });
    if (request.nextUrl.searchParams.get("view") === "github") {
        const resource = request.nextUrl.searchParams.get("resource");
        const project = (await params).project;
        if (resource === "sync") return forward(request, upstreamRequest(request, project, "/github/sync"));
        if (["gate", "handoff", "ai-review", "ai-resolution", "criteria", "delivery-retry", "reviewers", "review-context"].includes(resource)) {
            const body = await request.json().catch(() => null);
            if (!body) return new Response(null, { status: 400 });
            const target = await upstreamRequest(request, project, `/github/${resource}`);
            if (target) target.timeout = resource === "ai-review" ? 75000 : 60000;
            return forward(request, target, JSON.stringify(body));
        }
        if (resource === "account") {
            const body = await request.json().catch(() => null);
            if (!["start", "unlink"].includes(body?.action)) return new Response(null, { status: 400 });
            return forward(request, upstreamRequest(request, project, "/github/account"), JSON.stringify({ action: body.action }));
        }
        return new Response(null, { status: 404 });
    }
    if (request.nextUrl.searchParams.get("view") === "reports") {
        const { reportId, action } = Object.fromEntries(request.nextUrl.searchParams);
        if (!validMilestoneId(reportId) || !["approve", "publish"].includes(action)) {
            return Response.json({ message: "Choose a report and action." }, { status: 400 });
        }
        const body = await request.json().catch(() => null);
        if (!body) return new Response(null, { status: 400 });
        return forward(request, upstreamRequest(request, (await params).project, `/reports/${reportId}/${action}`), JSON.stringify(body));
    }
    const { action, expectedRevision, itemIds, proposed, changes, draftToken, taskId, asOf, work } =
        await request.json().catch(() => ({})) ?? {};
    if (action === "refresh-control-tower-alerts") {
        return forward(request, upstreamRequest(request, (await params).project, "/control-tower/alerts/refresh"));
    }
    if (action === "optimize-proposal") {
        return forward(request, upstreamRequest(request, (await params).project, "/schedule-proposal/optimize"),
            JSON.stringify({ expectedRevision, taskId, asOf, work }));
    }
    if (action === "preview-proposal") {
        return forward(request, upstreamRequest(request, (await params).project, "/schedule-proposal/preview"),
            JSON.stringify({ expectedRevision, itemIds, changes, draftToken }));
    }
    return forward(request, upstreamRequest(request, (await params).project, "/critical-path"),
        JSON.stringify({ expectedRevision, itemIds, proposed }));
}

export async function PUT(request, { params }) {
    if (!originAllowed(request)) return new Response(null, { status: 403 });
    if (request.nextUrl.searchParams.get("view") === "github") {
        const resource = request.nextUrl.searchParams.get("resource");
        if (!["repository", "link", "gate", "ai-review"].includes(resource)) return new Response(null, { status: 404 });
        const body = await request.json().catch(() => null);
        if (!body) return new Response(null, { status: 400 });
        return forward(request, upstreamRequest(request, (await params).project, `/github/${resource}`), JSON.stringify(body));
    }
    if (request.nextUrl.searchParams.get("view") !== "reports") return new Response(null, { status: 404 });
    const body = await request.json().catch(() => null);
    if (!body) return new Response(null, { status: 400 });
    return forward(request, upstreamRequest(request, (await params).project, "/reports"), JSON.stringify(body));
}

export async function PATCH(request, { params }) {
    if (!originAllowed(request)) return new Response(null, { status: 403 });
    const body = await request.json().catch(() => null);
    const { action, taskId, expectedRevision, plannedStart, plannedEnd, frozen, version } = body ?? {};
    const project = (await params).project;
    if (action === "transition-control-tower-alert") {
        const { alertId, status, owner, note } = body;
        if (typeof alertId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(alertId)) {
            return Response.json({ message: "Choose a valid alert." }, { status: 400 });
        }
        return forward(request, upstreamRequest(request, project, `/control-tower/alerts/${alertId}/status`),
            JSON.stringify({ expectedRevision, status, owner, note }));
    }
    if (action === "submit-milestone" || action === "review-milestone") {
        const { milestoneId, expectedEvent, decision, comment, publishedTaskIds, deliveryLinks } = body;
        if (!validMilestoneId(milestoneId)) return Response.json({ message: "Choose a milestone." }, { status: 400 });
        const client = action === "review-milestone";
        const resource = client ? "client-milestones" : "milestones";
        const target = await upstreamRequest(request, project, `/${resource}/${encodeURIComponent(milestoneId)}/review`, client);
        const key = request.headers.get("Idempotency-Key");
        if (client && target && key) target.headers.set("Idempotency-Key", key);
        return forward(request, target, JSON.stringify({ expectedEvent, decision, comment, publishedTaskIds, deliveryLinks }));
    }
    if (action === "apply-proposal") {
        const target = await upstreamRequest(request, project, "/schedule-proposal/apply");
        const key = request.headers.get("Idempotency-Key");
        if (target && key) target.headers.set("Idempotency-Key", key);
        return forward(request, target,
            JSON.stringify({ expectedRevision, draftToken: body.draftToken, confirmed: body.confirmed }));
    }
    if (action === "save-proposal" || action === "discard-proposal") {
        const suffix = action === "discard-proposal" ? "/schedule-proposal/discard" : "/schedule-proposal";
        return forward(request, upstreamRequest(request, project, suffix),
            JSON.stringify({ expectedRevision, itemIds: body.itemIds, changes: body.changes, draftToken: body.draftToken }));
    }
    if (action === "work-items") {
        return forward(request, upstreamRequest(request, project, "/work-items"),
            JSON.stringify({ expectedRevision, items: body.items, deletedIds: body.deletedIds, alertTimezone: body.alertTimezone }));
    }
    if (action === "baseline") {
        return forward(request, upstreamRequest(request, project, "/baseline"), JSON.stringify({ expectedRevision, version }));
    }
    if (action === "milestone") {
        const { milestoneId, name, description, dueDate, taskIds, confirmTransfers } = body;
        return forward(request, upstreamRequest(request, project, "/milestones"),
            JSON.stringify({ expectedRevision, milestoneId, name, description, dueDate, taskIds, confirmTransfers }));
    }
    if ((action !== undefined && action !== "freeze") || typeof taskId !== "string" || !taskId || taskId.length > 120) {
        return Response.json({ message: "Choose a valid task to schedule." }, { status: 400 });
    }
    const path = `/tasks/${encodeURIComponent(taskId)}`;
    if (action === "freeze") {
        return forward(request, upstreamRequest(request, project, path + "/freeze"), JSON.stringify({ expectedRevision, frozen }));
    }
    return forward(request, upstreamRequest(request, project, path + "/schedule"),
        JSON.stringify({ expectedRevision, plannedStart, plannedEnd }));
}
