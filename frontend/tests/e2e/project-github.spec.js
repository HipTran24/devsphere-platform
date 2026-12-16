import path from "node:path";
import { expect, test } from "@playwright/test";

const slug = "github-e2e";
const owner = "github-pm@example.com";
const developer = "github-developer@example.com";
const reviewer = "github-reviewer@example.com";
const task = { id: "release", key: "DS-42", title: "Prepare release" };
const repository = { id: 21, name: "devsphere/release-platform", workflowId: 8, workflowName: "CI" };
const sha = "a".repeat(40);
const pr = { activity: { id: "pr:18", kind: "pr", title: "Prepare release checks", branch: "feature/DS-42", sha,
    status: "merged", number: 18 }, task, linkType: "automatic" };
const unlinked = { activity: { id: "pr:19", kind: "pr", title: "Update setup notes", branch: "docs/onboarding", sha: "b".repeat(40),
    status: "open", number: 19 }, task: null, linkIssue: "No task key found" };
const run = { activity: { id: "workflow:60", kind: "workflow", title: "CI", branch: "feature/DS-42", sha,
    status: "completed", conclusion: "success", number: 60, attempt: 2, updatedAt: "2026-12-16T08:00:00Z" }, task, linkType: "automatic" };
const job = { activity: { id: "job:71", kind: "job", title: "Integration tests", branch: "feature/DS-42", sha,
    status: "completed", conclusion: "success", number: 60 }, task, linkType: "automatic" };

async function signIn(page, email) {
    await page.addInitScript(({ slug, email, owner, developer, reviewer, task }) => {
        if (localStorage.getItem("github-fixture-ready")) return;
        localStorage.setItem("github-fixture-ready", "1");
        const user = { id: email, email, displayName: email === owner ? "Release PM" : "Release Developer" };
        localStorage.setItem("devsphere.demo.session", JSON.stringify({ mode: "demo", user, issuedAt: Date.now(), expiresAt: Date.now() + 86400000 }));
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Release Operations", role: email === owner ? "Owner" : "Member", ownerEmail: owner, status: "ACTIVE" },
            project: { name: "Release Operations", projectKey: "DS", status: "PLANNING", timezone: "UTC",
                pmAssignment: { email: owner, displayName: "Release PM", status: "ACCEPTED" } },
            members: [{ id: owner, email: owner, displayName: "Release PM", role: "Owner", status: "ACTIVE" },
                { id: developer, email: developer, displayName: "Release Developer", role: "Member", projectRole: "Developer", status: "ACTIVE" },
                { id: reviewer, email: reviewer, displayName: "Review Developer", role: "Member", projectRole: "Developer", status: "ACTIVE" }],
        }]));
        localStorage.setItem(`devsphere.demo.backlog:${owner}:${slug}`, JSON.stringify({ items: [{ id: task.id, sequence: 42,
            title: task.title, type: "Task", status: "In progress", assignee: "Release Developer", definitionOfDone: "code" }], sprints: [] }));
    }, { slug, email, owner, developer, reviewer, task });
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
    let synced = false;
    let syncRequested = false;
    let policy = { approvals: 1, requiredJobs: ["Integration tests"], minimumCoverage: 80, requireAi: true };
    let aiEnabled = true;
    let published = false;
    const missed = { ...pr, activity: { ...pr.activity, id: "pr:25", title: "Restore docs activity", number: 25 } };
    const olderRun = { ...run, activity: { ...run.activity, id: "workflow:59", number: 59, sha: "c".repeat(40) } };
    const health = () => ({ lastWebhookAt: "2026-12-16T08:00:00Z", webhookConfigured: true,
        sync: !syncRequested ? null : { status: synced ? "success" : "running", pullRequests: 3, workflowRuns: 1 } });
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
        if (resource === "sync") {
            expect(manager).toBe(true);
            expect(route.request().method()).toBe("POST");
            syncRequested = true;
            return route.fulfill({ status: 202, json: health() });
        }
        if (resource === "health") {
            synced = true;
            return route.fulfill({ json: health() });
        }
        if (resource === "operations") return route.fulfill({ json: {
            installationUrl: "https://github.com/apps/devsphere-fixture/installations/new",
            installation: { status: "active", id: 17, permissions: { contents: "read", actions: "read", pull_requests: "write", checks: "write" } },
            history: [{ id: "push", kind: "push", status: "processed", at: "2026-12-16T08:00:00Z" }],
        } });
        if (resource === "reviewers") return route.fulfill({ json: { candidates: ["release-reviewer"], requested: ["release-reviewer"] } });
        if (resource === "review-context") return route.fulfill({ json: { canManage: manager, context: {
            revision: 1, requirement: "The release page must handle an empty response.", standards: "Cover the empty response with an integration test.",
        } } });
        if (resource === "reviews") return route.fulfill({ json: {
            headSha: sha, status: "approved", approvals: 1, changesRequested: 0,
            reviews: [{ id: 51, login: "release-reviewer", sha, decision: "APPROVED", note: "Reviewed release checks.",
                counted: true, eligibility: "eligible", submittedAt: "2026-12-16T08:24:00Z" }],
        } });
        if (resource === "ai-review") {
            if (route.request().method() === "PUT") aiEnabled = route.request().postDataJSON().enabled;
            const finding = { file: "src/app.js", line: 24, severity: "suggestion", message: "Add a test for an empty response.", evidence: "return response.data;" };
            return route.fulfill({ json: { available: true, enabled: aiEnabled, canManage: manager,
                result: { sha, mode: "deep", limited: false, findings: [finding] } } });
        }
        if (resource === "gate") {
            if (route.request().method() === "PUT") {
                expect(manager).toBe(true);
                policy = route.request().postDataJSON();
            }
            const result = { sha, status: "passed", conditions: [
                { name: "CI", status: "passed", detail: "success" },
                { name: "Line coverage", status: "passed", detail: `82.0% · minimum ${policy.minimumCoverage}%` },
                ...(policy.requireAi ? [{ name: "AI Review", status: "passed", detail: "No unresolved blockers." }] : []),
                { name: "Human review", status: "passed", detail: "1/1 approvals · 0 changes requested" },
            ] };
            if (route.request().method() === "POST") {
                expect(manager).toBe(true);
                expect(route.request().postDataJSON()).toEqual({ number: 18, sha });
                published = true;
                return route.fulfill({ json: result });
            }
            return route.fulfill({ json: { canManage: manager, policy, result } });
        }
        if (resource === "details") {
            const isPull = url.searchParams.get("activityId") === pr.activity.id;
            return route.fulfill({ json: { repository, item: isPull ? pr : run,
                currentRuns: isPull ? [run] : [], olderRuns: isPull ? [olderRun] : [], jobs: [job] } });
        }
        if (resource === "run") {
            return route.fulfill({ json: url.searchParams.has("artifactId")
                ? { tests: 18, failures: 1, errors: 0, skipped: 2, linesCovered: 82, linesMissed: 18,
                    checkstyleFindings: 2, spotbugsFindings: 0, semgrepFindings: 0 }
                : { jobs: [{ id: 71, name: "Integration tests", status: "completed", conclusion: "success" }],
                    artifacts: [{ id: 33, name: "test-and-coverage", size: 3200, expired: false }] } });
        }
        const pulls = [pr, linked ? { ...unlinked, task, linkType: "manual" } : unlinked, ...(synced ? [missed] : [])];
        const groups = { activity: pulls, pulls, ci: [run, job], unlinked: linked ? [] : [unlinked] };
        const tab = url.searchParams.get("tab") ?? "activity";
        const find = url.searchParams.get("search")?.toLowerCase() || "";
        const status = url.searchParams.get("status");
        const filtered = groups[tab].filter(({ activity, task }) => (!status || status === (activity.conclusion || activity.status))
            && `${activity.title} #${activity.number} ${activity.sha} ${task?.key ?? ""}`.toLowerCase().includes(find));
        const current = Number(url.searchParams.get("page") ?? 1);
        return route.fulfill({ json: { configured: true, repository: connected ? repository : null,
            items: connected ? filtered.slice((current - 1) * 2, current * 2) : [], health: health(),
            page: { current, pages: Math.ceil(filtered.length / 2), total: filtered.length,
                counts: Object.fromEntries(Object.entries(groups).map(([key, items]) => [key, items.length])) },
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
    await page.getByText("Installation and activity history").click();
    await expect(page.getByRole("link", { name: "Install or manage GitHub App" })).toBeVisible();
    await expect(page.getByText("pull requests · write")).toBeVisible();
    await capture(page, info, "12-installation-health");
    await page.getByText("Installation and activity history").click();
    await page.getByRole("button", { name: /Unlinked activity/ }).click();
    const taskPicker = page.getByRole("combobox", { name: "Task for Update setup notes" });
    await expect(page.getByText("No task key found", { exact: true })).toBeVisible();
    await taskPicker.selectOption(task.id);
    await capture(page, info, "02-link-task");
    await page.getByRole("button", { name: "Link task", exact: true }).click();
    await expect(page.getByText("No unlinked activity received yet.")).toBeVisible();
    await page.getByRole("button", { name: /Pull requests/ }).click();
    await expect(page.getByText("Auto-linked")).toBeVisible();
    await expect(page.getByText("Manually linked")).toBeVisible();
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(page.getByText("3 pull requests · 1 workflow run")).toBeVisible();
    await expect(page.getByText("Page 1 of 2 · 3 results")).toBeVisible();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("link", { name: /Restore docs activity/ })).toBeVisible();
    await page.getByRole("searchbox", { name: "Search GitHub activity" }).fill("#18");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("Page 1 of 1 · 1 results")).toBeVisible();
    await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("open");
    await expect(page.getByText("No activity matches these filters.")).toBeVisible();
    await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("merged");
    await expect(page.getByRole("button", { name: "View details for Prepare release checks" })).toBeVisible();
    await capture(page, info, "05-sync-filter");
    await page.getByRole("button", { name: "View details for Prepare release checks" }).click();
    const details = page.getByRole("dialog");
    const currentChecks = details.getByRole("region", { name: "Checks on the current SHA" });
    const olderChecks = details.getByRole("region", { name: "Checks on older SHAs" });
    await expect(currentChecks.getByRole("button", { name: "CI · Run #60" })).toBeVisible();
    await expect(olderChecks.getByRole("button", { name: "CI · Run #59" })).toBeVisible();
    await capture(page, info, "06-pr-current-and-older-sha");
    await details.getByText("Review requests", { exact: true }).click();
    await expect(details.getByText("@release-reviewer", { exact: true })).toHaveCount(2);
    await capture(page, info, "13-review-requests");
    const ai = details.getByRole("region", { name: "AI Review" });
    await expect(ai.getByText("Add a test for an empty response.")).toBeVisible();
    await ai.scrollIntoViewIfNeeded();
    await capture(page, info, "08-ai-review");
    await ai.getByText("Requirement and coding standards", { exact: true }).click();
    await expect(ai.getByRole("textbox", { name: "Requirement", exact: true })).toHaveValue("The release page must handle an empty response.");
    await capture(page, info, "14-review-context");
    await ai.getByText("Requirement and coding standards", { exact: true }).click();
    const gate = details.getByRole("region", { name: "Quality Gate" });
    await gate.getByText("Configure project policy").click();
    await gate.getByLabel("Minimum line coverage %, 0 to skip").fill("81");
    await gate.getByRole("button", { name: "Save policy" }).click();
    await expect(gate.getByText("81%", { exact: false })).toBeVisible();
    await gate.getByText("Configure project policy").click();
    await gate.getByRole("button", { name: "Publish check to GitHub" }).click();
    await expect(gate.getByText("Check published to GitHub.")).toBeVisible();
    expect(published).toBe(true);
    await gate.getByRole("heading").scrollIntoViewIfNeeded();
    await capture(page, info, "09-quality-gate");
    await currentChecks.getByRole("button", { name: "CI · Run #60" }).click();
    await expect(details.getByRole("link", { name: "Open logs on GitHub" })).toHaveAttribute("href", /\/runs\/60\/job\/71$/);
    await details.getByRole("button", { name: "Read test, coverage or lint summary" }).click();
    await expect(details.getByText("18 tests · 1 failed · 0 errors · 2 skipped")).toBeVisible();
    await expect(details.getByText("82 covered lines · 18 missed")).toBeVisible();
    await expect(details.getByText("Semgrep · 0 findings")).toBeVisible();
    await capture(page, info, "07-run-jobs-artifacts");
    await details.getByRole("button", { name: "Close GitHub details" }).click();

    const second = await browser.newContext({ viewport: info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
    try {
        const developerPage = await second.newPage();
        await signIn(developerPage, developer);
        await developerPage.route("**/api/gantt/**", (route) => fixture(route, false));
        await developerPage.goto(new URL(`/w/${slug}/projects?section=github`, page.url()).href);
        await expect(developerPage.getByRole("link", { name: repository.name })).toBeVisible();
        await expect(developerPage.getByRole("button", { name: "Change required workflow" })).toHaveCount(0);
        await expect(developerPage.getByRole("button", { name: "Sync now" })).toHaveCount(0);
        await developerPage.getByRole("button", { name: /CI runs/ }).click();
        await expect(developerPage.getByRole("link", { name: "Integration tests" })).toHaveAttribute("href", /\/actions\/runs\/60$/);
        const activityList = developerPage.getByRole("region", { name: "Repository activity" }).getByRole("list");
        await expect(activityList.getByText("success", { exact: true })).toHaveCount(2);
        expect(await developerPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(info.project.name === "mobile" ? 390 : 1280);
        await capture(developerPage, info, "03-verified-ci");
    } finally { await second.close(); }
});

test("Developer handoff waits for CI and the PM accepts the same evidence across three sessions", async ({ page, browser }, info) => {
    test.skip(process.env.NEXT_PUBLIC_GANTT_BACKEND_PROJECT !== slug, "Requires the GitHub fixture project on the connected-backend route.");
    test.setTimeout(65_000);
    let passed = false;
    let checks = 0;
    const events = [];
    await signIn(page, developer);
    async function fixture(route, actor) {
        const query = new URL(route.request().url()).searchParams;
        if (query.get("view") !== "github") return route.fulfill({ status: 404, json: {} });
        if (query.get("resource") === "readiness") {
            checks++;
            expect(query.get("taskId")).toBe(task.id);
            expect(query.get("number")).toBe("18");
            return route.fulfill({ json: { repository: repository.name, pullRequest: pr, workflow: run,
                issue: passed ? null : "The required workflow has not passed." } });
        }
        if (query.get("resource") === "handoff") {
            if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true, events: events.slice(0, 1) } });
            const { action, revision, pullNumber } = route.request().postDataJSON();
            expect(revision).toBe(events.length);
            const event = { taskId: task.id, action, actor, revision: revision + 1, at: new Date().toISOString(),
                status: action === "submit" ? "In review" : "Done",
                evidence: { kind: "code", repository: repository.name, pullNumber: 18, sha, run: 60, workflow: "CI" } };
            if (action === "submit") { expect(actor).toBe(developer); expect(pullNumber).toBe(18); }
            if (action === "approve") expect(actor).toBe(owner);
            events.unshift(event);
            return route.fulfill({ json: event });
        }
        return route.fulfill({ json: { configured: true, repository, items: [pr, run, job], tasks: [] } });
    }
    await page.route("**/api/gantt/**", (route) => fixture(route, developer));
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
    await capture(page, info, "10-developer-submitted");

    const pm = await browser.newContext({ viewport: page.viewportSize() });
    const secondDeveloper = await browser.newContext({ viewport: page.viewportSize() });
    try {
        const pmPage = await pm.newPage();
        const reviewerPage = await secondDeveloper.newPage();
        for (const [session, email] of [[pmPage, owner], [reviewerPage, reviewer]]) {
            await signIn(session, email);
            await session.route("**/api/gantt/**", (route) => fixture(route, email));
            await session.goto(page.url());
            await expect(session.getByRole("dialog").getByText("GitHub verified CI on aaaaaaa.")).toBeVisible();
        }
        await expect(reviewerPage.getByRole("button", { name: "Approve task", exact: true })).toHaveCount(0);
        await pmPage.getByRole("button", { name: "Approve task", exact: true }).click();
        const approveForm = pmPage.getByRole("dialog").locator("form").filter({
            has: pmPage.getByRole("button", { name: "Approve task", exact: true }),
        });
        if (await approveForm.count()) await approveForm.getByRole("button", { name: "Approve task", exact: true }).click();
        await expect.poll(() => events[0]?.status).toBe("Done");
        await capture(pmPage, info, "11-pm-accepted");
    } finally { await Promise.all([pm.close(), secondDeveloper.close()]); }
});
