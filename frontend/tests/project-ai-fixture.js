// Use the real project screens with deterministic browser-side API responses.
export const workspaceId = "11111111-1111-1111-1111-111111111111";
export const projectId = "22222222-2222-2222-2222-222222222222";
export const userId = "33333333-3333-3333-3333-333333333333";
const workspace = { id: workspaceId, slug: "ai-studio", name: "AI Studio", ownerId: userId, status: "ACTIVE" };
const project = { id: projectId, projectKey: "AIP", name: "AI Project", status: "ACTIVE", version: 0, timezone: "UTC" };
const ws = "/api/v1/workspaces/" + workspaceId;
export const scope = ws + "/projects/" + projectId;
export const current = "/w/" + workspace.slug + "/projects";

export async function projectFixture(page, role = "PM") {
    const roles = Array.isArray(role) ? role : [role];
    const api = new Map([
        ["/api/v1/auth/csrf", { token: "fixture-csrf", headerName: "X-CSRF-TOKEN" }],
        ["/api/v1/auth/refresh", { accessToken: "fixture", expiresAt: new Date(Date.now() + 3600000).toISOString() }],
        ["/api/v1/auth/me", { userId, systemRole: "USER", email: "member@example.test", displayName: "Project Tester" }],
        ["/api/v1/notifications", []],
        ["/api/v1/workspaces", { items: [workspace], totalPages: 1 }],
        [ws, workspace],
        [ws + "/projects", [project]],
        [ws + "/members", [{ userId, displayName: "Project Tester", status: "ACTIVE" }]],
        [scope + "/members", [{ userId, status: "ACTIVE", roles }]],
        [scope, project],
        [scope + "/board-workflow", { doneLocked: false, aiGranted: false, automatic: false, version: 0, owner: true, manager: roles.includes("PM"), fullAccess: true }],
        [scope + "/work-items", []],
        [scope + "/requirements", []],
        [scope + "/sprints", []],
        [scope + "/ai/jobs", []],
    ]);
    await page.route("**/api/v1/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (!api.has(path)) return route.fulfill({ status: 404, json: { detail: "No record in fixture" } });
        const handler = api.get(path);
        return route.fulfill({ json: typeof handler === "function" ? await handler(request) : handler });
    });
    return api;
}
