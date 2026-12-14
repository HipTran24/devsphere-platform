import { localClientMilestoneEndpoint, localGanttConnection } from "../../../../lib/local-gantt-connection";

async function upstreamRequest(request, project, suffix = "", client = false) {
    const configured = project === process.env.NEXT_PUBLIC_GANTT_BACKEND_PROJECT;
    const local = !configured && !client ? await localGanttConnection(project, request.headers, request.cookies) : null;
    const endpoint = configured ? process.env.GANTT_BACKEND_URL
        : client ? await localClientMilestoneEndpoint(project, request.headers) : local?.endpoint;
    if (!endpoint) return null;
    const path = `/api/projects/${encodeURIComponent(project)}/gantt`;
    const headers = new Headers({ Accept: "application/json" });
    const authorization = local?.authorization ?? request.headers.get("Authorization");
    if (authorization) headers.set("Authorization", authorization);
    return { url: new URL(path + suffix, endpoint), headers, client };
}

async function forward(request, target, body) {
    target = await target;
    if (!target) return Response.json({ message: "Backend scheduling is disabled for this project." }, { status: 404 });
    try {
        if (body) target.headers.set("Content-Type", "application/json");
        const result = await fetch(target.url, {
            method: request.method, headers: target.headers, body, cache: "no-store",
            redirect: "error", signal: AbortSignal.timeout(10000),
        });
        const headers = new Headers({ "Cache-Control": "no-store" });
        for (const name of ["Content-Type", "WWW-Authenticate"]) {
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
    if (view === "client-milestones") return forward(request, upstreamRequest(request, project, "/client-milestones", true));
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
    const { action, expectedRevision, itemIds, proposed, changes, draftToken } = await request.json().catch(() => ({})) ?? {};
    if (action === "preview-proposal") {
        return forward(request, upstreamRequest(request, (await params).project, "/schedule-proposal/preview"),
            JSON.stringify({ expectedRevision, itemIds, changes, draftToken }));
    }
    return forward(request, upstreamRequest(request, (await params).project, "/critical-path"),
        JSON.stringify({ expectedRevision, itemIds, proposed }));
}

export async function PATCH(request, { params }) {
    if (!originAllowed(request)) return new Response(null, { status: 403 });
    const body = await request.json().catch(() => null);
    const { action, taskId, expectedRevision, plannedStart, plannedEnd, frozen, version } = body ?? {};
    const project = (await params).project;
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
            JSON.stringify({ expectedRevision, items: body.items, deletedIds: body.deletedIds }));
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
