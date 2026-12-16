import "server-only";
import { localClientMilestoneEndpoint, localGanttConnection } from "./local-gantt-connection";

export async function upstreamRequest(request, project, suffix = "", client = false) {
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
