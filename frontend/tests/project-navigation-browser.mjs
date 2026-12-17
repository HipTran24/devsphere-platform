// Run against a DevSphere server built with NEXT_PUBLIC_AUTH_MOCK=false.
// The browser fulfills authenticated APIs with deterministic, scoped fixtures.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const base = process.env.PROJECT_TEST_ORIGIN || "http://127.0.0.1:3000";
const workspaceId = "11111111-1111-1111-1111-111111111111";
const projectId = "22222222-2222-2222-2222-222222222222";
const userId = "33333333-3333-3333-3333-333333333333";
const taskId = "44444444-4444-4444-4444-444444444444";
const channelId = "55555555-5555-5555-5555-555555555555";
const firstChannel = "66666666-6666-6666-6666-666666666666";
const missing = "77777777-7777-7777-7777-777777777777";
const current = "/w/navigation-core/projects";
const ws = "/api/v1/workspaces/" + workspaceId;
const scope = ws + "/projects/" + projectId;
const task = { id: taskId, title: "Validate production release", itemKey: "NAV-1", type: "TASK", status: "TO_DO",
    priority: "MEDIUM", workKind: "NON_CODE", version: 0 };
const project = { id: projectId, projectKey: "NAV", name: "Navigation Project", status: "ACTIVE", version: 0, timezone: "UTC" };
const workspace = { id: workspaceId, slug: "navigation-core", name: "Navigation Core", ownerId: userId, status: "ACTIVE" };
const channels = [
    { id: firstChannel, type: "TEAM", name: "First channel" },
    { id: channelId, type: "CLIENT_PM", name: "Release channel" },
];
const notices = [
    { title: "Chat mention", deeplink: `/workspaces/${workspaceId}/projects/${projectId}/chat/${channelId}` },
    { title: "Work item overdue", deeplink: `/projects/${projectId}/work-items/${taskId}` },
].map((row, index) => ({ ...row, id: String(index), body: "Review the latest project update.", createdAt: "2026-12-15T10:00:00Z" }));

function fixtureApi(role) {
    return new Map([
        ["/api/v1/auth/csrf", { token: "fixture-csrf", headerName: "X-CSRF-TOKEN" }],
        ["/api/v1/auth/refresh", { accessToken: "fixture", expiresAt: new Date(Date.now() + 3600000).toISOString() }],
        ["/api/v1/auth/me", { userId, email: "navigation@example.test", displayName: "Navigation Tester" }],
        ["/api/v1/notifications", notices],
        ["/api/v1/workspaces", { items: [workspace], totalPages: 1 }],
        [ws + "/projects", [project]],
        [ws + "/members", [{ userId, displayName: "Navigation Tester" }]],
        [scope + "/members", [{ userId, status: "ACTIVE", roles: [role] }]],
        [scope, project],
        [scope + "/work-items", [task]],
        [scope + "/work-items/" + taskId + "/criteria", []],
        [scope + "/requirements", []],
        [scope + "/sprints", []],
        [scope + "/schedule", { scheduleVersion: { id: missing, number: 1 }, timeZone: "UTC",
            entries: [{ workItemId: taskId, itemKey: task.itemKey, title: task.title, status: task.status, frozen: true,
                startAt: "2026-12-15T09:00:00Z", finishAt: "2026-12-15T11:00:00Z" }] }],
        [scope + "/chat/channels", channels],
        [scope + "/chat/channels/" + channelId + "/messages", []],
        [scope + "/chat/channels/" + firstChannel + "/messages", []],
        ["/api/v1/client-portal/workspaces/" + workspaceId + "/projects/" + projectId + "/overview",
            { projectName: "Navigation Project", milestones: [], reports: [], publishedMilestonesCount: 0, acceptedMilestonesCount: 0 }],
    ]);
}

async function configure(page, api, mutate = () => false) {
    await page.route("**/api/v1/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (route.request().method() === "POST" && mutate(path, route.request())) return route.fulfill({ json: {} });
        if (api.has(path)) return route.fulfill({ json: api.get(path) });
        return route.fulfill({ status: 404, json: { detail: "No record in fixture" } });
    });
}

const browser = await chromium.launch({ channel: "chrome" });
try {
    const page = await browser.newPage({ viewport: { width: 1420, height: 900 }, reducedMotion: "reduce" });
    await configure(page, fixtureApi("PM"));
    await page.goto(base + "/workspace-home");
    await page.getByRole("button", { name: "Light appearance" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("table", { name: "My Workspaces" }).getByRole("link", { name: "Navigation Core", exact: true }).click();
    await expect(page.getByRole("heading", { name: /NAV.*Navigation Project/ })).toBeVisible();

    const nav = page.getByRole("navigation", { name: "Project sections" });
    await nav.getByRole("link", { name: "Gantt", exact: true }).click();
    await page.getByRole("link", { name: task.title }).click();
    await expect(page.getByRole("region", { name: "Work item details" }).getByRole("heading", { name: task.title })).toBeVisible();
    await expect(page).toHaveURL(new RegExp("section=backlog&task=" + taskId + "$"));
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Gantt", exact: true })).toBeVisible();

    await nav.getByRole("link", { name: "Board", exact: true }).click();
    await page.getByRole("link", { name: "Open Sprints" }).click();
    await expect(page.getByRole("heading", { name: "Sprints", exact: true })).toBeVisible();
    await nav.getByRole("link", { name: "Client portal" }).click();
    await expect(page.getByRole("heading", { name: "Published roadmap" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Client portal" })).toHaveAttribute("aria-current", "page");
    await page.getByRole("link", { name: "Project overview" }).click();
    await expect(page.getByRole("heading", { name: /NAV.*Navigation Project/ })).toBeVisible();

    await page.goto(base + "/workspace-home");
    await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Notifications" }).click();
    await page.getByRole("article").filter({ hasText: "Chat mention" }).getByRole("link", { name: "View update" }).click();
    await expect(page.getByRole("heading", { name: "Release channel" })).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("channel"), channelId);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Release channel" })).toBeVisible();
    await page.goto(base + "/notifications");
    await page.getByRole("article").filter({ hasText: "Work item overdue" }).getByRole("link", { name: "View update" }).click();
    await expect(page.getByRole("region", { name: "Work item details" }).getByRole("heading", { name: task.title })).toBeVisible();

    await page.goto(base + "/p/NAV/backlog");
    await expect(page).toHaveURL(new RegExp(current + "\\?section=backlog"));
    await expect(page.getByRole("button", { name: /Validate production release/ })).toBeVisible();

    const client = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await configure(client, fixtureApi("CLIENT"));
    await client.goto(base + current + "?section=chat&channel=" + firstChannel);
    await expect(client.getByRole("heading", { name: "Channel unavailable" })).toBeVisible();
    await expect(client.getByRole("heading", { name: "Release channel" })).toHaveCount(0);
    await client.getByRole("link", { name: "Client portal" }).click();
    await expect(client.getByRole("heading", { name: "Published roadmap" })).toBeVisible();
    await client.goto(base + "/w/navigation-core/milestones");
    await expect(client).toHaveURL(base + current + "?section=client");
    await expect(client.getByRole("heading", { name: "Published roadmap" })).toBeVisible();
    await client.getByRole("button", { name: "Light appearance" }).click();
    assert.equal(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    const desktopClient = await browser.newPage({ viewport: { width: 1420, height: 900 }, reducedMotion: "reduce" });
    const clientPortfolioApi = fixtureApi("CLIENT");
    clientPortfolioApi.set("/api/v1/client-portal/portfolio", {
        clientOnlyAccount: true,
        contracts: [{
            workspaceId: workspace.id,
            workspaceSlug: workspace.slug,
            workspaceName: workspace.name,
            projectId: project.id,
            projectKey: project.projectKey,
            projectName: project.name,
            status: "ACTIVE",
            publishedMilestonesCount: 1,
            acceptedMilestonesCount: 0,
            pendingReviewCount: 1,
            publishedReportsCount: 1,
            contractCompletionPercent: 0,
        }],
    });
    await configure(desktopClient, clientPortfolioApi);
    await desktopClient.goto(base + "/workspace-home");
    await expect(desktopClient).toHaveURL(base + current + "?section=client");
    await expect(desktopClient.getByRole("complementary", { name: "Client portal sidebar" })).toBeVisible();
    await expect(desktopClient.getByRole("heading", { name: "Deliverable execution progress" })).toBeVisible();
    await expect(desktopClient.getByRole("heading", { name: "Contract milestone gates" })).toBeVisible();

    const candidatePage = await browser.newPage({ viewport: { width: 1420, height: 900 } });
    const candidate = fixtureApi("PM");
    candidate.set("/api/v1/workspaces", { items: [{ ...workspace, ownerId: missing }], totalPages: 1 });
    candidate.set(scope + "/members", []);
    const nomination = scope + "/pm-assignments/current";
    candidate.set(nomination, { id: missing, candidateUserId: userId, status: "PENDING" });
    await configure(candidatePage, candidate, (path, request) => {
        if (path !== scope + "/pm-assignments/" + missing + "/accept") return false;
        assert.equal(request.postDataJSON().expectedVersion, project.version);
        candidate.set(nomination, { id: missing, candidateUserId: userId, status: "ACCEPTED" });
        candidate.set(scope + "/members", [{ userId, status: "ACTIVE", roles: ["PM"] }]);
        return true;
    });
    await candidatePage.goto(base + current);
    await candidatePage.getByRole("link", { name: "Open project settings", exact: true }).click();
    await candidatePage.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(candidatePage.getByRole("link", { name: "AI Planning", exact: true })).toBeVisible();
    console.log("PASS workspace navigation, exact legacy notifications, linked Gantt tasks, Sprint, Portal and mobile channel isolation. Pending PM nominee can open Settings and see newly granted navigation after acceptance.");

    const live = await browser.newPage();
    const liveApi = fixtureApi("PM");
    await live.clock.install();
    await configure(live, liveApi);
    let workspaceReads = 0;
    let workspaceStatus = 200;
    await live.route("**/api/v1/workspaces?**", (route) => {
        workspaceReads++;
        return route.fulfill({ status: workspaceStatus, json: liveApi.get("/api/v1/workspaces") });
    });
    await live.goto(base + "/workspace-home");
    const workspaces = live.getByRole("table", { name: "My Workspaces" });
    await expect(workspaces.getByRole("link", { name: "Navigation Core", exact: true })).toBeVisible();
    liveApi.set("/api/v1/workspaces", { items: [{ ...workspace, name: "Navigation Updated" }], totalPages: 1 });
    workspaceStatus = 503;
    await live.clock.fastForward(31_000);
    await expect.poll(() => workspaceReads).toBeGreaterThan(1);
    await expect(workspaces.getByRole("link", { name: "Navigation Core", exact: true })).toBeVisible();
    workspaceStatus = 200;
    await live.clock.fastForward(31_000);
    await expect(workspaces.getByRole("link", { name: "Navigation Updated", exact: true })).toBeVisible();
    await workspaces.getByRole("link", { name: "Navigation Updated", exact: true }).click();
    await live.getByRole("link", { name: "Backlog", exact: true }).click();
    const filter = live.getByRole("searchbox", { name: "Search backlog" });
    await filter.fill("Validate");
    await expect(live.getByRole("button", { name: /Validate production release/ })).toBeVisible();
    await live.getByRole("button", { name: "New work item" }).click();
    const draft = live.getByRole("textbox", { name: "Title", exact: true });
    await draft.fill("Keep my draft");
    liveApi.set(scope + "/work-items", [{ ...task, title: "Validate updated work", version: 1 }]);
    await live.clock.fastForward(31_000);
    await expect(live.getByRole("button", { name: /Validate updated work/ })).toBeVisible();
    await expect(filter).toHaveValue("Validate");
    await expect(draft).toHaveValue("Keep my draft");
    liveApi.set(scope + "/work-items", [{ ...task, title: "Validate after reconnect", version: 2 }]);
    await live.clock.fastForward(1500);
    await live.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(live.getByRole("button", { name: /Validate after reconnect/ })).toBeVisible();
    await live.route("**" + scope + "/work-items", (route) => route.fulfill({ status: 403, json: { detail: "Access removed" } }));
    await live.clock.fastForward(31_000);
    await expect(live.getByRole("button", { name: /Validate after reconnect/ })).toHaveCount(0);
    await expect(filter).toHaveValue("Validate");
    console.log("PASS foreground polling and reconnect update live workspace and Backlog data without reloading, preserve the draft and search, recover from 503, and remove stale data after 403.");
} finally {
    await browser.close();
}
