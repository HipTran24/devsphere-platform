import "server-only";
import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";

async function localGanttConfig(project, requestHeaders) {
    const path = process.env.DEVSPHERE_LOCAL_GANTT_CONFIG;
    if (process.env.NODE_ENV !== "development" || !path) return null;
    try {
        const config = JSON.parse(await readFile(path, "utf8"));
        const endpoint = new URL(config.endpoint);
        const host = requestHeaders.get("host");
        if (project !== config.project || host !== config.host || host !== "localhost:3000"
            || endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1") return null;

        return { ...config, endpoint };
    } catch {
        return null;
    }
}

export async function localClientMilestoneEndpoint(project, requestHeaders) {
    return (await localGanttConfig(project, requestHeaders))?.endpoint ?? null;
}

export async function localGanttConnection(project, requestHeaders, requestCookies) {
    const config = await localGanttConfig(project, requestHeaders);
    if (!config) return null;
    try {
        const received = Buffer.from(requestCookies.get("devsphere-local-gantt")?.value ?? "");
        const expected = Buffer.from(config.token);
        if (expected.length < 32 || received.length !== expected.length || !timingSafeEqual(received, expected)) return null;

        return {
            endpoint: config.endpoint,
            subject: config.subject,
            authorization: "Basic " + Buffer.from(`${config.subject}:${config.password}`).toString("base64"),
        };
    } catch {
        return null;
    }
}
