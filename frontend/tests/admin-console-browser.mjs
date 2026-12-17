// Run against a production-mode frontend with NEXT_PUBLIC_AUTH_MOCK=false.
// Fixtures never mutate real resources.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const origin = process.env.ADMIN_TEST_ORIGIN || "http://127.0.0.1:3000";
const now = "2026-12-16T08:00:00Z";
const jobs = "/api/v1/admin/operations/jobs";
const hooks = "/api/v1/admin/webhooks";
const backups = "/api/v1/admin/operations/backups";
const counts = ["workspaces", "projects", "requirements", "workItems", "sprints", "milestones",
    "reports", "files", "repositories", "channels", "aiJobs", "backgroundJobs"];
const id = "11111111-1111-1111-1111-111111111111";
const accountId = "22222222-2222-2222-2222-222222222222";
const calls = [];
let jobStatus = "FAILED";
let eventStatus = "FAILED";
let accountStatus = "ACTIVE";
let firstRetry = true;

function fixture(page, systemRole) {
    return page.route("**/api/v1/**", (route) => {
        const request = route.request();
        const { pathname, searchParams } = new URL(request.url());
        const pageIndex = Number(searchParams.get("page"));
        const filtered = searchParams.get("status") === "FAILED";
        const json = (response) => route.fulfill({ json: response });
        const list = (items, totalPages = 1) => json({ items, totalPages });
        if (pathname === "/api/v1/auth/csrf") return json({ token: "fixture", headerName: "X-CSRF-TOKEN" });
        if (pathname === "/api/v1/auth/refresh") return json({ accessToken: "fixture", expiresAt: new Date(Date.now() + 3_600_000) });
        if (pathname === "/api/v1/auth/me") return json({ userId: id, systemRole, displayName: "Fixture Admin" });
        if (systemRole !== "ADMIN") {
            calls.push(pathname);
            return route.fulfill({ status: 403, json: { detail: "Role denied" } });
        }
        switch (pathname) {
            case "/api/v1/admin/overview":
                return json({ totalUsers: 6, activeWorkspaces: 2, totalProjects: 1, activeAuthSessions: 3,
                    usersByStatus: { ACTIVE: 4, PENDING: 1, LOCKED: 1 }, deadLetteredJobs: 1, generatedAt: now });
            case "/api/v1/admin/audit-logs/summary": {
                const from = searchParams.get("from");
                const to = searchParams.get("to");
                const count = Math.floor((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
                const daily = Array.from({ length: count }, (_, index) => ({
                    date: new Date(Date.parse(from) + 86400000 * index).toISOString().slice(0, 10), count: 1,
                }));
                return json({ daily, totalEvents: count, from, to, actions: [{ action: "USER_LOGIN", count }] });
            }
            case "/api/v1/admin/resources":
                return json({ counts: counts.map((key, index) => ({ key, count: index + 1 })), totalWorkspaces: 21,
                    workspaces: [{ id: "workspace-" + pageIndex, name: pageIndex ? "Second Workspace" : "First Workspace",
                        status: "ACTIVE", projectKey: "DS", projectStatus: "ACTIVE", activeMembers: 2, updatedAt: now }] });
            case "/api/v1/admin/users":
                return list(searchParams.get("q") === "Fixture Member" ? [{ id: accountId, displayName: "Fixture Member",
                    email: "member@example.test", status: accountStatus, systemRole: "USER", version: 0 }] : []);
            case `/api/v1/admin/users/${accountId}/status`:
                assert.equal(request.method(), "PATCH");
                assert.deepEqual(request.postDataJSON(), { status: "LOCKED", expectedVersion: 0 });
                accountStatus = "LOCKED";
                return json({ status: accountStatus });
            case "/api/v1/admin/audit-logs":
                return list(searchParams.get("action") === "NONE" ? [] :
                    [{ id: "audit", action: "USER_LOGIN", entityType: "USER", occurredAt: now }]);
            case "/api/v1/admin/operations/health":
                return json({ status: "UP", databaseUp: true, schedulerStarted: true, schedulerInStandby: false,
                    scheduledJobs: 2, queuedJobs: 0, runningJobs: 0, failedJobs: 1, deadLetteredJobs: 1, expiredLeases: 0, checkedAt: now });
            case jobs: {
                const oldJob = { id: "old-job", jobKind: "WEBHOOK_RETRY", status: jobStatus, createdAt: now };
                const recent = { id: "new-job", jobKind: "BACKUP_CHECK", status: "SUCCESS", createdAt: now };
                return list(filtered ? (jobStatus === "FAILED" ? [oldJob] : []) : [pageIndex ? oldJob : recent], filtered ? 1 : 2);
            }
            case jobs + "/old-job/requeue":
                assert.equal(request.method(), "POST");
                calls.push(pathname);
                if (firstRetry) {
                    firstRetry = false;
                    return route.fulfill({ status: 409, json: { detail: "Job changed state concurrently." } });
                }
                jobStatus = "QUEUED";
                return json({ status: jobStatus });
            case backups:
            case backups + "/verify":
                if (pathname.endsWith("/verify")) assert.equal(request.method(), "POST");
                return json({ status: "MISSING", tableCount: 29 });
            case hooks + "/stats":
                return json({ totalEvents: 21, failedEvents: 1, activeRepositories: 1, staleRepositories: 0, generatedAt: now });
            case hooks:
                return list([{ id: "delivery", eventType: "PUSH", processStatus: eventStatus,
                    repositoryFullName: "example/" + "longrepository".repeat(16), receivedAt: now }]);
            case hooks + "/delivery/retry":
                assert.equal(request.method(), "POST");
                eventStatus = "RECEIVED";
                return json({ processStatus: eventStatus });
            case "/api/v1/admin/ai/usage":
                return json({ totalJobs: 1, totalTokensIn: 7, totalTokensOut: 9, enabledConnectionsCount: 1,
                    countsByValidationStatus: { ACCEPTED: 1 } });
            default:
                return route.fulfill({ status: 404, json: { detail: "No fixture for this resource" } });
        }
    });
}

const browser = await chromium.launch({ channel: "chrome" });
try {
    const page = await browser.newPage({ viewport: { width: 320, height: 900 }, timezoneId: "UTC" });
    const errors = [];
    page.on("pageerror", ({ message }) => errors.push(message));
    await page.addInitScript(() => localStorage.setItem("devsphere.theme", "light"));
    await fixture(page, "ADMIN");
    await page.goto(origin + "/admin");
    const nav = page.getByRole("navigation", { name: "Administration views" });
    const open = (name) => nav.getByRole("button", { name, exact: true }).click();
    const confirm = (name) => page.getByRole("dialog", { name }).getByRole("button", { name: "Confirm", exact: true }).click();

    const chart = page.getByRole("region", { name: "Audit activity by day" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    assert.equal(await chart.evaluate((element) => getComputedStyle(element).colorScheme), "light");
    await chart.getByText("View daily counts").press("Enter");
    await expect(chart.getByRole("row")).toHaveCount(8);
    await chart.getByRole("combobox", { name: "Audit period" }).selectOption("30");
    await chart.getByText("View daily counts").click();
    await expect(chart.getByRole("row")).toHaveCount(31);
    await expect(page.getByRole("heading", { name: "Accounts by status" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Audit events by action" })).toBeVisible();

    await open("Resources");
    await expect(page.getByRole("heading", { name: "Resources" })).toBeFocused();
    await expect(page.getByRole("figure").locator("strong")).toHaveText(counts.map((_, index) => String(index + 1)));
    await expect(page.getByRole("rowheader", { name: "First Workspace" })).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("rowheader", { name: "Second Workspace" })).toBeVisible();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await open("Users");
    await page.getByRole("searchbox", { name: "Name or email" }).fill("Fixture Member");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    const member = page.getByRole("row", { name: /Fixture Member/ });
    await member.getByRole("button", { name: "Lock", exact: true }).click();
    await confirm("Lock account");
    await expect(member.getByText("Locked", { exact: true })).toBeVisible();

    await open("Audit");
    await expect(page.getByRole("table", { name: "Audit log" })).toContainText("User login");
    await page.getByRole("searchbox", { name: "Action" }).fill("NONE");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByText("No audit events found")).toBeVisible();

    await open("Operations");
    const queue = page.getByRole("region", { name: "Recent background jobs" });
    await expect(queue.getByText("Backup check", { exact: true })).toBeVisible();
    await queue.getByRole("button", { name: "Next" }).click();
    await expect(queue.getByRole("heading")).toBeFocused();
    await expect(queue.getByText("Webhook retry", { exact: true })).toBeVisible();
    await queue.getByRole("combobox", { name: "Filter by status" }).selectOption("FAILED");
    const retry = queue.getByRole("button", { name: "Retry", exact: true });
    await retry.click();
    const jobDialog = page.getByRole("dialog", { name: "Retry job" });
    await jobDialog.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(jobDialog).toBeHidden();
    await expect(retry).toBeFocused();
    assert.equal(calls.length, 0);
    await retry.click();
    await confirm("Retry job");
    await expect(jobDialog.getByRole("alert")).toHaveText("Job changed state concurrently.");
    await confirm("Retry job");
    await expect(queue.getByText("Retry requested.", { exact: true })).toBeVisible();
    await expect(queue.getByText("No jobs found")).toBeVisible();

    await page.getByRole("button", { name: "Verify backup", exact: true }).click();
    await confirm("Verify backup");
    await expect(queue.getByText("Backup check requested.", { exact: true })).toBeVisible();
    await expect(page.getByText("Missing", { exact: true })).toBeVisible();

    await open("Webhooks");
    const deliveries = page.getByRole("region", { name: "Recent webhook deliveries" });
    await expect(deliveries.getByText(/example\/longrepository/)).toBeVisible();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await deliveries.getByRole("button", { name: "Retry", exact: true }).click();
    await confirm("Retry delivery");
    await expect(deliveries.getByText("Received", { exact: true })).toBeVisible();

    await open("AI usage");
    await expect(page.getByRole("heading", { name: "Validation outcomes" })).toBeVisible();

    const themeBox = await page.getByRole("button", { name: "Light appearance" }).boundingBox();
    const avatarBox = await page.getByRole("link", { name: /Account settings/ }).boundingBox();
    const signOutBox = await page.getByRole("button", { name: "Sign out" }).boundingBox();
    const boxesOverlap = (a, b) =>
        Boolean(a && b) && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    assert.equal(boxesOverlap(themeBox, avatarBox), false, "Theme toggle must not overlap Admin avatar");
    assert.equal(boxesOverlap(themeBox, signOutBox), false, "Theme toggle must not overlap Sign out button");
    assert.deepEqual(errors, []);

    const denied = await browser.newPage();
    await fixture(denied, "USER");
    await denied.goto(origin + "/admin");
    await expect(denied.getByRole("heading", { name: "Access denied" })).toBeVisible();
    assert.deepEqual(calls, [jobs + "/old-job/requeue", jobs + "/old-job/requeue"]);
    console.log("Admin components passed: navigation, charts, inventory, account, audit, operations, webhooks, AI, and denied access.");
} finally {
    await browser.close();
}
