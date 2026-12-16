import path from "node:path";
import { expect, test } from "@playwright/test";

const slug = "github-e2e";
const owner = "github-pm@example.com";
const developer = "github-developer@example.com";
const task = { id: "release", key: "DS-42", title: "Prepare release" };
const repository = { id: 21, name: "devsphere/release-platform", workflowId: 8, workflowName: "CI" };
const sha = "a".repeat(40);
const pr = { activity: { id: "pr:18", kind: "pr", title: "Prepare release checks", branch: "feature/DS-42", sha,
    status: "merged", number: 18 }, task, linkType: "automatic" };
const unlinked = { activity: { id: "pr:19", kind: "pr", title: "Update setup notes", branch: "docs/onboarding", sha: "b".repeat(40),
    status: "open", number: 19 }, task: null };
const run = { activity: { id: "workflow:60", kind: "workflow", title: "CI", branch: "feature/DS-42", sha,
    status: "completed", conclusion: "success", number: 60 }, task, linkType: "automatic" };
const job = { activity: { id: "job:71", kind: "job", title: "Integration tests", branch: "feature/DS-42", sha,
    status: "completed", conclusion: "success", number: 60 }, task, linkType: "automatic" };

async function signIn(page, email) {
    await page.addInitScript(({ slug, email, owner, developer, task }) => {
        if (localStorage.getItem("github-fixture-ready")) return;
        localStorage.setItem("github-fixture-ready", "1");
        const user = { id: email, email, displayName: email === owner ? "Release PM" : "Release Developer" };
        localStorage.setItem("devsphere.demo.session", JSON.stringify({ mode: "demo", user, issuedAt: Date.now(), expiresAt: Date.now() + 86400000 }));
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Release Operations", role: email === owner ? "Owner" : "Member", ownerEmail: owner, status: "ACTIVE" },
            project: { name: "Release Operations", projectKey: "DS", status: "PLANNING", timezone: "UTC",
                pmAssignment: { email: owner, displayName: "Release PM", status: "ACCEPTED" } },
            members: [{ id: owner, email: owner, displayName: "Release PM", role: "Owner", status: "ACTIVE" },
                { id: developer, email: developer, displayName: "Release Developer", role: "Member", projectRole: "Developer", status: "ACTIVE" }],
        }]));
        localStorage.setItem(`devsphere.demo.backlog:${owner}:${slug}`, JSON.stringify({ items: [{ id: task.id, sequence: 42,
            title: task.title, type: "Task", status: "In progress", assignee: "Release Developer", definitionOfDone: "code" }], sprints: [] }));
    }, { slug, email, owner, developer, task });
}

async function capture(page, info, name) {
    const output = process.env.GITHUB_SCREENSHOTS;
    if (output) await page.screenshot({ path: path.join(output, `${info.project.name}-${name}.png`), animations: "disabled",
        style: "nextjs-portal { visibility: hidden !important; }" });
}

test("PM connects a repository, links an unmatched PR, and a developer reads Actions results", async ({ page, browser }, info) => {
    test.setTimeout(65_000);
    if (info.project.name === "desktop") await page.setViewportSize({ width: 1280, height: 900 });
    let connected = false;
    let linked = false;
    async function fixture(route, manager) {
        const url = new URL(route.request().url());
        const resource = url.searchParams.get("resource");
        if (url.searchParams.get("view") !== "github") return route.fulfill({ status: 404, json: {} });
        if (resource === "repositories") return route.fulfill({ json: url.searchParams.has("repository")
            ? [{ id: repository.workflowId, name: repository.workflowName }] : [{ id: repository.id, name: repository.name }] });
        if (resource === "repository") {
            expect(manager).toBe(true);
            expect(route.request().postDataJSON()).toEqual({ repository: repository.name, workflowId: repository.workflowId });
            connected = true;
        }
        if (resource === "link") {
            expect(manager).toBe(true);
            expect(route.request().postDataJSON()).toEqual({ activityId: "pr:19", taskId: task.id });
            linked = true;
        }
        return route.fulfill({ json: { configured: true, repository: connected ? repository : null,
            items: connected ? [pr, linked ? { ...unlinked, task, linkType: "manual" } : unlinked, run, job] : [],
            tasks: manager ? [task] : [] } });
    }
    await page.route("**/api/gantt/**", (route) => fixture(route, true));
    await signIn(page, owner);
    await page.goto(`/w/${slug}/projects`);
    if (info.project.name === "mobile") await page.getByRole("button", { name: "Project navigation", exact: true }).click();
    await page.getByRole("link", { name: "GitHub", exact: true }).click();
    await expect(page.getByRole("heading", { name: "GitHub & CI", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Find repositories" }).click();
    await page.getByRole("combobox", { name: "Repository", exact: true }).selectOption(repository.name);
    await page.getByRole("combobox", { name: "Required workflow", exact: true }).selectOption(String(repository.workflowId));
    await capture(page, info, "01-connect");
    await page.getByRole("button", { name: "Connect repository" }).click();
    await expect(page.getByRole("link", { name: repository.name })).toBeVisible();
    await page.getByRole("button", { name: /Unlinked activity/ }).click();
    const taskPicker = page.getByRole("combobox", { name: "Task for Update setup notes" });
    await taskPicker.selectOption(task.id);
    await capture(page, info, "02-link-task");
    await page.getByRole("button", { name: "Link task", exact: true }).click();
    await expect(page.getByText("No unlinked activity received yet.")).toBeVisible();
    await page.getByRole("button", { name: /Pull requests/ }).click();
    await expect(page.getByText("Auto-linked")).toBeVisible();
    await expect(page.getByText("Manually linked")).toBeVisible();

    const second = await browser.newContext({ viewport: info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
    try {
        const developerPage = await second.newPage();
        await signIn(developerPage, developer);
        await developerPage.route("**/api/gantt/**", (route) => fixture(route, false));
        await developerPage.goto(new URL(`/w/${slug}/projects?section=github`, page.url()).href);
        await expect(developerPage.getByRole("link", { name: repository.name })).toBeVisible();
        await expect(developerPage.getByRole("button", { name: "Change required workflow" })).toHaveCount(0);
        await developerPage.getByRole("button", { name: /CI runs/ }).click();
        await expect(developerPage.getByRole("link", { name: "Integration tests" })).toHaveAttribute("href", /\/actions\/runs\/60$/);
        await expect(developerPage.getByText("success", { exact: true })).toHaveCount(2);
        expect(await developerPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(info.project.name === "mobile" ? 390 : 1280);
        await capture(developerPage, info, "03-verified-ci");
    } finally { await second.close(); }
});

test("Developer handoff reads the linked PR and waits for verified CI", async ({ page }, info) => {
    test.skip(process.env.NEXT_PUBLIC_GANTT_BACKEND_PROJECT !== slug, "Requires the GitHub fixture project on the connected-backend route.");
    test.setTimeout(65_000);
    let passed = false;
    let checks = 0;
    await signIn(page, developer);
    await page.route("**/api/gantt/**", (route) => {
        const query = new URL(route.request().url()).searchParams;
        if (query.get("view") !== "github") return route.fulfill({ status: 404, json: {} });
        if (query.get("resource") === "readiness") {
            checks++;
            expect(query.get("taskId")).toBe(task.id);
            expect(query.get("number")).toBe("18");
            return route.fulfill({ json: { repository: repository.name, pullRequest: pr, workflow: run,
                issue: passed ? null : "The required workflow has not passed." } });
        }
        return route.fulfill({ json: { configured: true, repository, items: [pr, run, job], tasks: [] } });
    });
    await page.goto(`/w/${slug}/projects?section=backlog&task=${task.id}&focus=details`);
    const details = page.getByRole("dialog");
    await details.getByText("GitHub & CI", { exact: true }).click();
    await expect(details.getByRole("link", { name: "Integration tests" })).toBeVisible();
    await capture(page, info, "04-task-ci");
    await details.getByRole("button", { name: "Send for review", exact: true }).click();
    const form = details.locator("form").filter({ has: page.getByRole("button", { name: "Send for review", exact: true }) });
    await form.getByRole("textbox", { name: "Pull request URL" }).fill(`https://github.com/${repository.name}/pull/18`);
    await expect(form.getByRole("checkbox", { name: "Required checks passed" })).toHaveCount(0);
    await form.getByRole("button", { name: "Send for review", exact: true }).click();
    await expect(details.getByText("The required workflow has not passed.")).toBeVisible();
    passed = true;
    await form.getByRole("button", { name: "Send for review", exact: true }).click();
    await expect(details.getByText("GitHub verified CI on aaaaaaa.")).toBeVisible();
    expect(checks).toBe(2);
});
