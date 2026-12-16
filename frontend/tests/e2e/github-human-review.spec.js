import path from "node:path";
import { expect, test } from "@playwright/test";

const slug = "github-e2e";
const owner = "human-review-pm@example.com";
const author = "author@example.com";
const reviewer = "reviewer@example.com";
const people = [owner, author, reviewer];
const sha1 = "123abc".repeat(7).slice(0, 40);
const sha2 = "456def".repeat(7).slice(0, 40);
const repository = { id: 21, name: "devsphere/release-platform", workflowId: 8, workflowName: "CI" };
const task = { id: "release", key: "DS-42", title: "Prepare release" };
const projectUrl = `/w/${slug}/projects?section=github`;

async function setup(page, email) {
    await page.addInitScript(({ slug, owner, people, email, task }) => {
        if (localStorage.getItem("human-review-fixture")) return;
        localStorage.setItem("human-review-fixture", "1");
        const member = (id) => ({ id, email: id, displayName: id.split("@")[0], role: id === owner ? "Owner" : "Member",
            projectRole: id === owner ? undefined : "Developer", status: "ACTIVE" });
        localStorage.setItem("devsphere.demo.session", JSON.stringify({ mode: "demo", user: member(email), issuedAt: Date.now(), expiresAt: Date.now() + 86400000 }));
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Release Operations", role: "Member", ownerEmail: owner, status: "ACTIVE" },
            project: { name: "Release Operations", projectKey: "DS", status: "PLANNING", timezone: "UTC",
                pmAssignment: { email: owner, displayName: "Release PM", status: "ACCEPTED" } },
            members: people.map(member),
        }]));
        localStorage.setItem(`devsphere.demo.backlog:${owner}:${slug}`, JSON.stringify({ items: [{ id: task.id,
            sequence: 42, title: task.title, type: "Task", status: "In progress", definitionOfDone: "code" }], sprints: [] }));
    }, { slug, owner, people, email, task });
}

async function capture(page, info, name) {
    const output = process.env.GITHUB_REVIEW_SCREENSHOTS;
    if (output) await page.screenshot({ path: path.join(output, `${info.project.name}-${name}.png`), animations: "disabled",
        style: "nextjs-portal { visibility: hidden !important; }" });
}

test("two Developers see approval expire after the PR head changes and approve the new SHA", async ({ page, browser }, info) => {
    test.setTimeout(65_000);
    if (info.project.name === "desktop") await page.setViewportSize({ width: 1280, height: 900 });
    const second = await browser.newContext({ viewport: page.viewportSize() });
    const reviewerPage = await second.newPage();
    let head = sha1;
    const approvals = [];
    const linked = new Set([author]);

    async function fixtures(session, email) {
        await setup(session, email);
        await session.route("https://github.com/login/oauth/authorize?**", (route) => {
            linked.add(email);
            return route.fulfill({ status: 303, headers: { location: new URL(`${projectUrl}&account=linked`, session.url()).href } });
        });
        await session.route("**/api/gantt/**", (route) => {
            const query = new URL(route.request().url()).searchParams;
            if (query.get("view") !== "github") return route.fulfill({ status: 404, json: {} });
            const pull = { activity: { id: "pr:42", kind: "pr", title: "Prepare release checks", branch: "feature/DS-42",
                sha: head, status: "open", number: 42, updatedAt: "2026-12-16T09:30:00Z" }, task, linkType: "automatic" };
            const resource = query.get("resource");
            if (resource === "account") return route.fulfill({ json: route.request().method() === "POST"
                ? { url: "https://github.com/login/oauth/authorize?state=fixture" }
                : { configured: true, login: linked.has(email) ? email.split("@")[0] : null } });
            if (resource === "details") return route.fulfill({ json: { repository, item: pull, currentRuns: [], olderRuns: [], jobs: [] } });
            if (resource === "gate") return route.fulfill({ json: { canManage: false, policy: null, result: { sha: head, status: "not_configured", conditions: [] } } });
            if (resource === "ai-review") return route.fulfill({ json: { available: false, enabled: false, canManage: false, result: null } });
            if (resource === "handoff") return route.fulfill({ json: { enabled: true, events: [] } });
            if (resource === "reviews") {
                const reviews = approvals.toReversed().map((entry) => ({ ...entry, decision: "APPROVED", submittedAt: "2026-12-16T09:45:00Z",
                    outdated: entry.sha !== head, counted: entry.sha === head, eligibility: entry.sha === head ? "eligible" : "outdated" }));
                const count = reviews.filter(({ counted }) => counted).length;
                return route.fulfill({ json: { headSha: head, status: count ? "approved" : "needs_review", approvals: count, changesRequested: 0, reviews } });
            }
            return route.fulfill({ json: { configured: true, repository, items: [pull], tasks: [],
                page: { current: 1, pages: 1, total: 1, counts: { activity: 1, pulls: 1, ci: 0, unlinked: 0 } } } });
        });
    }

    async function openReview(session) {
        await session.getByRole("button", { name: "View details for Prepare release checks" }).click();
        return session.getByRole("region", { name: "Human Review", exact: true });
    }

    try {
        await fixtures(page, author);
        await fixtures(reviewerPage, reviewer);
        await page.goto(projectUrl);
        await reviewerPage.goto(new URL(projectUrl, page.url()).href);
        await expect(page.getByText("Linked as @author")).toBeVisible();
        await reviewerPage.getByRole("button", { name: "Link GitHub account", exact: true }).click();
        await expect(reviewerPage.getByText("Linked as @reviewer")).toBeVisible();
        const authorReview = await openReview(page);
        const reviewerReview = await openReview(reviewerPage);
        await expect(authorReview.getByText("Needs review", { exact: true })).toBeVisible();

        approvals.push({ id: 51, login: "reviewer", sha: sha1, dismissed: false, note: "Reviewed the first commit." });
        await reviewerReview.getByRole("button", { name: "Refresh reviews" }).click();
        await authorReview.getByRole("button", { name: "Refresh reviews" }).click();
        await expect(reviewerReview.getByText("1 approval")).toBeVisible();
        await expect(authorReview.getByText("1 approval")).toBeVisible();
        await capture(page, info, "01-approved-sha-one");

        head = sha2;
        await authorReview.getByRole("button", { name: "Refresh reviews" }).click();
        await expect(authorReview.getByText("Needs review", { exact: true })).toBeVisible();
        await expect(authorReview.getByText(sha2.slice(0, 12), { exact: true })).toBeVisible();
        await expect(page.getByRole("dialog").getByText(sha2, { exact: true })).toBeVisible();
        await expect(authorReview.getByRole("list", { name: "Review history" }).getByText("Earlier commit")).toBeVisible();
        await capture(page, info, "02-sha-two-needs-review");

        approvals.push({ id: 52, login: "reviewer", sha: sha2, dismissed: false, note: "Reviewed the new commit." });
        await reviewerReview.getByRole("button", { name: "Refresh reviews" }).click();
        await authorReview.getByRole("button", { name: "Refresh reviews" }).click();
        await expect(authorReview.getByRole("list", { name: "Reviews on the current SHA" }).getByText("Reviewed the new commit.")).toBeVisible();
        await expect(reviewerReview.getByText("1 approval")).toBeVisible();
        await capture(reviewerPage, info, "03-approved-sha-two");

        if (process.env.NEXT_PUBLIC_GANTT_BACKEND_PROJECT === slug) {
            await page.goto(`/w/${slug}/projects?section=backlog&task=${task.id}&focus=details`);
            const details = page.getByRole("dialog");
            await details.getByText("GitHub & CI", { exact: true }).click();
            await expect(details.getByText("Human Review · PR #42")).toBeVisible();
            await details.getByRole("button", { name: "Open PR details" }).click();
            await expect(page.getByRole("region", { name: "Human Review", exact: true }).getByText("1 approval")).toBeVisible();
        }
    } finally { await second.close(); }
});
