import path from "node:path";
import { expect, test } from "@playwright/test";

const slug = "reports-e2e";
const owner = "reports-pm@example.com";
const viewer = "reports-viewer@example.com";
const url = `/w/${slug}/projects?section=reports`;

async function prepare(page, email = owner, role = "Developer", workspaceSlug = slug) {
    await page.addInitScript(({ slug, email, owner, role, viewer }) => {
        if (localStorage.getItem("reports-fixture-ready")) return;
        localStorage.setItem("reports-fixture-ready", "true");
        const now = Date.now();
        localStorage.setItem("devsphere.demo.session", JSON.stringify({
            mode: "demo", user: { id: email, email, displayName: email === owner ? "Release PM" : "Team member" },
            issuedAt: now, expiresAt: now + 86400000, remember: true,
        }));
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Release Operations", role: "Owner", ownerEmail: owner, status: "ACTIVE" },
            project: { name: "Release Operations", projectKey: "RO", status: "PLANNING", timezone: "Asia/Ho_Chi_Minh",
                committedDeadline: "2026-12-22", pmAssignment: { email: owner, displayName: "Release PM", status: "ACCEPTED" } },
            members: [
                { email: owner, id: owner, displayName: "Release PM", role: "Owner", status: "ACTIVE" },
                { email: viewer, id: viewer, displayName: "Team member", role: "Member", projectRole: role, status: "ACTIVE" },
            ],
        }]));
        const approve = (at) => [{ action: "approve", at, actor: "Release PM" }];
        localStorage.setItem(`devsphere.demo.backlog:${owner}:${slug}`, JSON.stringify({
            items: [
                { id: "api", sequence: 1, type: "Task", title: "Release API checks", status: "Done", sprint: "Release Readiness",
                    reviewHistory: approve("2026-12-14T18:30:00Z"), points: 5 },
                { id: "login", sequence: 2, type: "Bug", title: "Fix sign-in fallback", status: "Done", sprint: "Release Readiness",
                    reviewHistory: approve("2026-12-16T04:05:00Z"), points: 3 },
                { id: "sub", sequence: 3, type: "Subtask", title: "Capture release logs", status: "Done", parentId: "api",
                    sprint: "Release Readiness", reviewHistory: approve("2026-12-15T04:00:00Z"), points: 5 },
                { id: "blocked", sequence: 4, type: "Task", title: "Run production rehearsal", status: "To do",
                    blockedReason: "Waiting for vendor access", dueDate: "2020-12-14" },
                { id: "legacy", sequence: 5, type: "Task", title: "Legacy completed task", status: "Done", sprint: "Release Readiness" },
            ],
            sprints: [{ id: "release-sprint", name: "Release Readiness", status: "COMPLETED",
                start: "2026-12-14T09:00", end: "2026-12-18T18:00", completedAt: "2026-12-18T11:00:00Z",
                summary: { done: [{ id: "api" }, { id: "login" }], unfinished: [], points: 8, committedPoints: 8 } }],
            scheduleHistory: { baselineVersion: 1, versions: [
                { number: 1, savedAt: "2026-12-14T00:30:00Z", entries: [], forecast: { plannedFinish: "2026-12-21", forecastFinish: "2026-12-21" } },
                { number: 2, savedAt: "2026-12-16T05:00:00Z", entries: [], forecast: { plannedFinish: "2026-12-21", forecastFinish: "2026-12-23", partial: true } },
            ] },
        }));
    }, { slug: workspaceSlug, email, owner, role, viewer });
}

async function capture(page, info, step) {
    if (!process.env.REPORTS_SCREENSHOTS) return;
    await page.screenshot({ path: path.join(process.env.REPORTS_SCREENSHOTS, `${info.project.name}-${step}.png`),
        animations: "disabled", style: "nextjs-portal { visibility: hidden !important; }" });
}

async function chooseReportDate(page, date, weekly = false) {
    await page.getByRole("button", { name: weekly ? /^Date in week:/ : /^Report date:/ }).click();
    const calendar = page.getByRole("dialog", { name: weekly ? "Choose a reporting week" : "Choose a report date" });
    await calendar.getByLabel("Enter date").fill(date);
    await calendar.getByRole("button", { name: "Go", exact: true }).click();
    await expect(calendar).toBeHidden();
}

test("PM can open sample data by URL and save sample drafts separately", async ({ page }) => {
    await prepare(page);
    await page.goto(`${url}&sample=1`);
    await expect(page.getByRole("button", { name: "Report date: 16 Dec 2026" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Approved tasks" })).toContainText("3 tasks and bugs approved");
    await page.getByRole("button", { name: "Weekly", exact: true }).click();
    await expect(page.getByRole("region", { name: "Approved tasks" })).toContainText("16 tasks and bugs approved");
    await expect(page.getByRole("region", { name: "Saved drafts" })).toContainText("3 total");
    const draft = page.getByRole("listitem").filter({ hasText: "Weekly PM report · 14 Dec 2026" });
    await page.getByRole("button", { name: "Daily", exact: true }).click();
    await draft.getByRole("button", { name: "Edit draft" }).click();
    await expect(page.getByRole("button", { name: "Weekly", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Summary", { exact: true })).toBeFocused();
    await expect(page.getByLabel("Summary", { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel("Summary", { exact: true })).toHaveValue(/PM accepted 16 work items/);
    await expect(draft).toHaveAttribute("aria-current", "true");
    await page.getByLabel("Summary", { exact: true }).fill("Edited only in sample mode.");
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    const savedNotice = page.getByRole("status").filter({ hasText: "Draft saved in this browser." });
    await expect(savedNotice).toBeVisible();
    await expect(page.getByRole("button", { name: "Dismiss notification", exact: true })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Report drafts" }).getByText(/^Updated /)).toHaveCount(0);
    const saved = page.getByRole("region", { name: "Saved drafts" });
    await expect(saved).toContainText("3 total");
    await expect(saved.getByRole("list", { name: "Saved report items" })).toHaveCSS("scrollbar-width", "none");
    for (const type of ["Daily", "Weekly", "Sprint"]) {
        const card = saved.getByRole("listitem").filter({ hasText: `${type} PM report` });
        const details = await card.locator("time").boundingBox();
        const buttons = await card.getByRole("button", { name: "Edit draft" }).boundingBox();
        const title = await card.locator("strong").boundingBox();
        expect(buttons.y).toBeGreaterThanOrEqual(details.y + details.height);
        expect(buttons.x).toBe(title.x);
    }
    await expect(savedNotice).toHaveCount(0, { timeout: 5000 });
    await page.getByRole("link", { name: "Back to project reports" }).click();
    await expect(page).toHaveURL(/&sample=0$/);
    await expect(page.getByRole("region", { name: "Saved drafts" })).toContainText("0 total");
    await expect(page.getByRole("link", { name: "View sample data" })).toHaveCount(0);
    await page.goto(`${url}&sample=1`);
    await page.getByRole("listitem").filter({ hasText: "Weekly PM report · 14 Dec 2026" })
        .getByRole("button", { name: "Edit draft" }).click();
    await expect(page.getByLabel("Summary", { exact: true })).toHaveValue("Edited only in sample mode.");
});

test("DevSphere Reports opens directly on the example day", async ({ page }, info) => {
    await prepare(page, owner, "Developer", "devsphere");
    await page.goto("/w/devsphere/projects?section=reports");
    await expect(page.getByRole("button", { name: "Daily", exact: true })).toHaveAttribute("aria-pressed", "true");
    const dailyDate = page.getByRole("button", { name: "Report date: 16 Dec 2026" });
    await dailyDate.click();
    const dailyCalendar = page.getByRole("dialog", { name: "Choose a report date" });
    await expect(dailyCalendar.getByRole("button", { name: "16 Dec 2026", exact: true })).toHaveAttribute("aria-pressed", "true");
    await dailyCalendar.getByRole("button", { name: "Previous month" }).click();
    await expect(dailyCalendar.getByRole("group", { name: "November 2026" })).toBeVisible();
    await dailyCalendar.getByRole("button", { name: "Next month" }).click();
    await capture(page, info, "daily-calendar");
    await page.keyboard.press("Escape");
    await expect(dailyCalendar).toBeHidden();
    await expect(page.getByRole("region", { name: "Approved tasks" })).toContainText("3 tasks and bugs approved");
    const dailyWork = page.getByRole("list", { name: "Approved work by item" });
    await expect(dailyWork.getByRole("listitem")).toHaveCount(3);
    await expect(dailyWork.getByText("Prepare access checks", { exact: true })).toBeVisible();
    await expect(dailyWork.getByText("Document onboarding", { exact: true })).toBeVisible();
    await expect(dailyWork.getByText("Fix invitation expiry", { exact: true })).toBeVisible();
    await expect(dailyWork.getByRole("listitem").filter({ hasText: "Fix invitation expiry" })).toContainText("Bug");
    await expect(dailyWork.locator("time").first()).toHaveText("15:00");
    const periodFacts = page.getByRole("region", { name: "Period facts", exact: true });
    await expect(periodFacts.getByText("Sprint 3 · Core delivery", { exact: true })).toBeVisible();
    await expect(periodFacts.getByText(/18 points completed \/ 21 committed/)).toBeVisible();
    await expect(periodFacts.getByText("1 unfinished", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Weekly", exact: true }).click();
    await page.getByRole("button", { name: /^Date in week:/ }).click();
    const weeklyCalendar = page.getByRole("dialog", { name: "Choose a reporting week" });
    await expect(weeklyCalendar.getByRole("button", { name: "14 Dec 2026", exact: true })).toHaveAttribute("data-in-week", "true");
    await capture(page, info, "weekly-calendar");
    await weeklyCalendar.getByRole("button", { name: "7 Dec 2026", exact: true }).click();
    await expect(page.getByRole("button", { name: "Date in week: 7 Dec 2026 – 13 Dec 2026" })).toBeFocused();
    await page.getByRole("button", { name: "Sprint", exact: true }).click();
    const sprintPicker = page.getByLabel("Sprint", { exact: true });
    await expect(sprintPicker).toHaveValue("sprint-3");
    await expect(periodFacts.getByText(/18 points completed \/ 21 committed/)).toBeVisible();
    if (await page.evaluate(() => CSS.supports("appearance: base-select") && CSS.supports("selector(::picker(select))"))) {
        await sprintPicker.click();
        expect(await sprintPicker.evaluate((select) => select.matches(":open"))).toBe(true);
        expect(await sprintPicker.evaluate((select) => getComputedStyle(select, "::picker(select)").backgroundColor))
            .toBe(await sprintPicker.evaluate((select) => getComputedStyle(select.parentElement).backgroundColor));
        await capture(page, info, "sprint-dropdown");
        await page.keyboard.press("Escape");
        expect(await sprintPicker.evaluate((select) => select.matches(":open"))).toBe(false);
    }
    await sprintPicker.selectOption("sprint-4");
    await expect(periodFacts.getByText("No saved Sprint results for this period.", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Back to project reports" }).click();
    await expect(page.getByRole("link", { name: "View sample data" })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("link", { name: "View sample data" })).toHaveCount(0);
});

test("Report details lists scroll independently with hidden scrollbars", async ({ page }, info) => {
    await prepare(page);
    await page.goto(url);
    await page.evaluate(({ owner, slug }) => {
        const key = `devsphere.demo.backlog:${owner}:${slug}`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items = Array.from({ length: 12 }, (_, index) => ({
            id: `approval-${index}`, sequence: index + 1, title: `Approved work ${index + 1}`, type: "Task", status: "Done",
            reviewHistory: [{ action: "approve", at: "2026-12-16T08:00:00Z", actor: "Release PM" }],
        }));
        backlog.items.push(...Array.from({ length: 12 }, (_, index) => ({
            id: `blocked-${index}`, sequence: index + 13, title: `Blocked task ${index + 1}`, type: "Task",
            status: "In progress", blockedReason: "Waiting for staging access",
        })));
        backlog.sprints = Array.from({ length: 12 }, (_, index) => ({
            id: `closed-${index}`, name: `Completed sprint ${index + 1}`, status: "COMPLETED",
            completedAt: "2026-12-16T10:00:00Z", summary: { points: 18, committedPoints: 21, unfinished: [] },
        }));
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { owner, slug });
    await page.reload();
    await chooseReportDate(page, "2026-12-16");
    const dailyWork = page.getByRole("list", { name: "Approved work by item" });
    await expect(dailyWork.getByRole("listitem")).toHaveCount(12);
    await expect(dailyWork).toHaveCSS("scrollbar-width", "none");
    expect(await dailyWork.evaluate((list) => list.scrollHeight)).toBeGreaterThan(await dailyWork.evaluate((list) => list.clientHeight));
    await dailyWork.press("End");
    await expect.poll(() => dailyWork.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);

    const facts = page.getByRole("region", { name: "Period facts", exact: true });
    await facts.getByText("View approved work", { exact: true }).click();
    const approved = facts.getByRole("list", { name: "Approved work in period" });
    const sprints = facts.getByRole("list", { name: "Sprint results", exact: true });
    for (const list of [approved, sprints]) {
        await expect(list.getByRole("listitem")).toHaveCount(12);
        await expect(list).toHaveCSS("scrollbar-width", "none");
        expect(await list.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    }
    await approved.press("End");
    await expect.poll(() => approved.evaluate((list) => list.scrollHeight - list.clientHeight - list.scrollTop)).toBeLessThan(1);
    expect(await sprints.evaluate((list) => list.scrollTop)).toBe(0);
    const approvalPosition = await approved.evaluate((list) => list.scrollTop);
    await sprints.press("End");
    await expect.poll(() => sprints.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
    expect(await approved.evaluate((list) => list.scrollTop)).toBe(approvalPosition);
    await expect(facts.locator("dl > div")).toHaveCount(4);

    const status = page.getByRole("region", { name: "Current project status", exact: true });
    await status.getByText("View affected work", { exact: true }).click();
    const affected = status.getByRole("list", { name: "Affected work", exact: true });
    await expect(affected.getByRole("listitem")).toHaveCount(12);
    await expect(affected).toHaveCSS("scrollbar-width", "none");
    await affected.press("End");
    await expect.poll(() => affected.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
    if (info.project.name === "desktop") {
        for (const name of ["Control Tower", "Gantt"]) {
            const link = status.getByRole("link", { name, exact: true });
            const defaultColor = await link.evaluate((element) => getComputedStyle(element).color);
            await link.hover();
            await expect(link).not.toHaveCSS("color", defaultColor);
        }
    }
});

test("PM selects reporting periods, saves a draft and previews its saved facts", async ({ page }, info) => {
    test.setTimeout(70_000);
    if (info.project.name === "desktop") await page.setViewportSize({ width: 1280, height: 900 });
    await page.clock.setFixedTime(new Date("2026-12-18T09:00:00Z"));
    await prepare(page);
    await page.goto(`/w/${slug}/projects`);
    if (info.project.name === "mobile") await page.getByRole("button", { name: "Project navigation", exact: true }).click();
    await page.getByRole("link", { name: "Reports", exact: true }).click();
    const reports = page.getByRole("main", { name: "Reports", exact: true });
    const controls = reports.getByRole("group", { name: "Report controls", exact: true });
    await expect(controls).toBeVisible();
    await expect(reports.getByRole("heading", { name: "Reports", exact: true })).toHaveCount(0);
    await expect(reports.getByText("Review PM-approved delivery", { exact: false })).toHaveCount(0);
    await expect(reports.getByRole("link", { name: "View sample data" })).toHaveCount(0);

    const facts = page.getByRole("region", { name: "Period facts" });
    await chooseReportDate(page, "2026-12-15");
    await expect(controls.getByText("15 Dec 2026", { exact: true })).toBeVisible();
    const periodTabs = await controls.getByRole("group", { name: "Report type" }).boundingBox();
    const picker = await controls.getByRole("button", { name: /^Report date:/ }).boundingBox();
    const compare = await controls.getByRole("link", { name: "Compare schedules" }).boundingBox();
    const newDraft = await controls.getByRole("button", { name: "New draft", exact: true }).boundingBox();
    expect(Math.abs(compare.y - newDraft.y)).toBeLessThanOrEqual(1);
    if (info.project.name === "mobile") {
        expect(picker.y).toBeGreaterThan(periodTabs.y + periodTabs.height);
        expect(compare.y).toBeGreaterThan(picker.y + picker.height);
    } else {
        expect(Math.abs(picker.y - periodTabs.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(compare.y - picker.y)).toBeLessThanOrEqual(1);
        expect(picker.x).toBeGreaterThan(periodTabs.x + periodTabs.width);
        expect(compare.x).toBeGreaterThan(picker.x + picker.width);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await capture(page, info, "00-toolbar-daily");
    await facts.getByText("View approved work").click();
    await expect(facts.getByText("Release API checks")).toBeVisible();
    await expect(facts.getByText(/Fix sign-in|Capture release logs|Legacy completed/)).toHaveCount(0);
    await chooseReportDate(page, "2026-11-01");
    for (const message of [
        facts.getByText("No task approvals recorded in this period."),
        facts.getByText("No saved Sprint results for this period."),
        page.getByRole("region", { name: "Saved drafts" }).getByText("No drafts saved for this project."),
    ]) {
        await expect(message).toBeVisible();
        await expect(message).toHaveCSS("text-align", "center");
    }
    await page.getByRole("button", { name: "Weekly", exact: true }).click();
    await chooseReportDate(page, "2026-11-01", true);
    const emptyApprovals = page.getByRole("region", { name: "Approved tasks", exact: true });
    await expect(emptyApprovals.getByText("No approvals recorded in this period.")).toHaveCSS("text-align", "center");
    await expect(emptyApprovals.getByRole("button")).toHaveCount(0);
    await page.getByRole("button", { name: "Sprint", exact: true }).click();
    await expect(page.getByLabel("Sprint", { exact: true })).toHaveValue("release-sprint");
    await expect(facts.getByText("8 points completed / 8 committed")).toBeVisible();
    await page.getByRole("button", { name: "Weekly", exact: true }).click();
    await chooseReportDate(page, "2026-12-16", true);
    await expect(controls.getByText("14 Dec 2026 – 20 Dec 2026", { exact: true })).toBeVisible();
    const weekly = controls.getByRole("button", { name: "Weekly", exact: true });
    await weekly.hover();
    await expect(weekly).toHaveCSS("color", "rgb(12, 12, 16)");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await capture(page, info, "00-toolbar-weekly");
    await expect(facts).toContainText("14 Dec 2026 – 20 Dec 2026");
    const current = page.getByRole("region", { name: "Current project status" });
    await expect(current.getByText("Unavailable", { exact: true })).toBeVisible();
    await expect(current.getByText("22 Dec 2026", { exact: true })).toBeVisible();
    await current.getByText("View affected work", { exact: true }).click();
    await expect(current.getByText(/Run production rehearsal/).first()).toBeVisible();
    const historyToggle = page.getByText("Forecast history", { exact: true });
    const centering = await historyToggle.evaluate((summary) => {
        const row = summary.getBoundingClientRect();
        const panel = summary.closest("details").getBoundingClientRect();
        const icon = summary.querySelector("svg").getBoundingClientRect();
        return {
            row: Math.abs(row.top + row.height / 2 - (panel.top + panel.height / 2)),
            icon: Math.abs(icon.top + icon.height / 2 - (row.top + row.height / 2)),
        };
    });
    expect(centering.row).toBeLessThan(1);
    expect(centering.icon).toBeLessThan(1);
    await historyToggle.click();
    await expect(page.getByRole("region", { name: "Forecast history" }).getByText("2d later than Baseline")).toBeVisible();
    await capture(page, info, "01-period");

    const summary = page.getByLabel("Summary", { exact: true });
    const idleBorder = await summary.evaluate((element) => getComputedStyle(element).borderColor);
    await summary.click();
    await expect(summary).toHaveCSS("outline-style", "none");
    await expect(summary).not.toHaveCSS("border-color", idleBorder);
    await summary.fill("Release API checks and sign-in recovery were approved this week.");
    await page.getByLabel("Risks", { exact: true }).fill("The rehearsal is waiting for vendor access.");
    await page.getByLabel("Follow-up", { exact: true }).fill("Confirm credentials with the vendor before the rehearsal.");
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Draft saved in this browser." })).toBeVisible();
    await capture(page, info, "02-saved");
    await page.getByRole("button", { name: "Preview report", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "Report preview" });
    await expect(preview.getByText(/Browser draft saved/)).toBeVisible();
    await expect(preview.getByText("Confirm credentials with the vendor before the rehearsal.")).toBeVisible();
    await preview.getByRole("button", { name: "Close preview" }).click();

    // The saved snapshot survives reload and later changes to the source data.
    await page.evaluate(({ owner, slug }) => {
        const key = `devsphere.demo.backlog:${owner}:${slug}`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items = [];
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { owner, slug });
    await page.reload();
    await page.getByRole("region", { name: "Saved drafts" }).getByRole("button", { name: "View draft" }).click();
    await expect(preview.getByText(/Browser draft saved/)).toBeVisible();
    const savedFacts = preview.getByRole("region", { name: "Period facts" });
    const notes = await preview.getByRole("region", { name: "Report notes" }).boundingBox();
    const factsPosition = await savedFacts.boundingBox();
    if (info.project.name === "mobile") {
        expect(factsPosition.x).toBe(notes.x);
        expect(factsPosition.y).toBeGreaterThanOrEqual(notes.y + notes.height);
    } else {
        expect(factsPosition.y).toBe(notes.y);
        expect(factsPosition.x).toBeGreaterThan(notes.x + notes.width);
    }
    await expect(preview.getByText("The rehearsal is waiting for vendor access.")).toBeVisible();
    await capture(page, info, "03-preview");

    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, height: 650 });
    await preview.getByText("View approved work", { exact: true }).click();
    await expect(preview.getByRole("list", { name: "Approved work in period" }).getByText("Fix sign-in fallback")).toBeVisible();
    await preview.getByText("Current project status", { exact: true }).click();
    await preview.getByText("Forecast history", { exact: true }).click();
    const previewContent = preview.getByRole("region", { name: "Report preview content", exact: true });
    const footer = preview.getByRole("button", { name: "Close", exact: true });
    const footerBefore = await footer.boundingBox();
    await previewContent.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    expect(await previewContent.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect((await footer.boundingBox()).y).toBe(footerBefore.y);
    await expect(footer).toBeInViewport({ ratio: 1 });
    await capture(page, info, "08-preview-scrolled");
    await page.setViewportSize(viewport);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(info.project.name === "mobile" ? 390 : 1280);
    await preview.getByRole("button", { name: "Close preview" }).click();
    await page.getByRole("button", { name: "Edit draft", exact: true }).click();
    await page.getByLabel("Summary", { exact: true }).fill("Keep this unsaved edit.");
    await page.evaluate(() => {
        const key = Object.keys(localStorage).find((entry) => entry.startsWith("devsphere.reports:"));
        const stored = JSON.parse(localStorage.getItem(key));
        localStorage.setItem(key, JSON.stringify({ ...stored, revision: crypto.randomUUID() }));
    });
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    const conflictNotice = page.getByRole("alert").filter({ hasText: "This draft changed in another tab." });
    await expect(conflictNotice).toBeVisible();
    await expect(page.getByLabel("Summary", { exact: true })).toHaveValue("Keep this unsaved edit.");
    await expect(conflictNotice).toHaveCount(0, { timeout: 7000 });
});

for (const role of ["Developer", "Client"]) {
    test(`${role} cannot open PM Reports directly`, async ({ page }) => {
        await prepare(page, viewer, role);
        await page.goto(url);
        await expect(page.getByRole("main", { name: "Reports", exact: true })).toHaveCount(0);
        await expect(page.getByRole("link", { name: "Reports", exact: true })).toHaveCount(0);
        if (role === "Client") await expect(page.getByRole("heading", { name: "Client access" })).toBeVisible();
        else await expect(page.getByRole("main")).toContainText("Release Operations");
    });
}

test("PM compares saved schedules without counting assignment events twice", async ({ page }, info) => {
    test.setTimeout(70_000);
    if (info.project.name === "desktop") await page.setViewportSize({ width: 1280, height: 900 });
    await prepare(page);
    await page.goto(url);
    await expect(page.getByRole("main", { name: "Reports", exact: true })).toBeVisible();
    await page.evaluate(({ owner, slug }) => {
        const key = `devsphere.demo.backlog:${owner}:${slug}`;
        const backlog = JSON.parse(localStorage.getItem(key));
        const entry = (id, code, title, start, end) => ({
            id, key: code, title, start: Date.parse(start) / 86400000, end: Date.parse(end) / 86400000,
        });
        const version = (number, finish, entries, workItemChanges) => ({
            number, savedAt: `2026-12-${13 + number}T03:00:00Z`, entries, workItemChanges,
            forecast: finish ? { forecastFinish: finish, partial: number === 2 } : null,
        });
        const apiBefore = entry("api", "RO-1", "Release API checks", "2026-12-16", "2026-12-17");
        const apiAfter = entry("api", "RO-1", "Release API checks", "2026-12-17", "2026-12-20");
        const login = entry("login", "RO-2", "Fix sign-in fallback", "2026-12-18", "2026-12-19");
        const removed = entry("removed", "RO-3", "Legacy delivery step", "2026-12-19", "2026-12-19");
        const added = entry("added", "RO-4", "Publish rollout notes", "2026-12-29", "2027-01-03");
        const unchanged = entry("stable", "RO-5", "Confirm stakeholder list", "2026-12-20", "2026-12-20");
        const reassign = (id, taskKey, oldAssignee, newAssignee) => ({
            id, taskKey, oldAssignee, newAssignee, action: "ASSIGNMENT",
        });
        backlog.scheduleHistory = { baselineVersion: 1, versions: [
            version(1, "2026-12-21", [apiBefore, login, removed, unchanged], []),
            version(2, "2026-12-23", [apiAfter, login, unchanged], [
                reassign("api", "RO-1", "Linh", "Minh"), reassign("login", "RO-2", "Minh", "An"),
            ]),
            version(3, "2026-12-24", [apiAfter, login, added, unchanged], [
                reassign("api", "RO-1", "Minh", "Linh"), reassign("unscheduled", "RO-6", null, "An"),
            ]),
            version(4, null, [apiAfter, login, added, unchanged]),
        ] };
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { owner, slug });
    await page.reload();
    await page.getByRole("link", { name: "Compare schedules", exact: true }).click();
    const comparison = page.getByRole("region", { name: "Compare schedule versions" });
    const metric = (label) => comparison.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd");
    const table = comparison.getByRole("table", { name: "Task dates by schedule version" });
    const beforeVersion = comparison.getByLabel("Before version", { exact: true });
    await expect(beforeVersion).toHaveValue("1");
    if (await page.evaluate(() => CSS.supports("appearance: base-select") && CSS.supports("selector(::picker(select))"))) {
        await beforeVersion.click();
        expect(await beforeVersion.evaluate((select) => select.matches(":open"))).toBe(true);
        expect(await beforeVersion.evaluate((select) => getComputedStyle(select, "::picker(select)").backgroundColor))
            .toBe(await beforeVersion.evaluate((select) => getComputedStyle(select).backgroundColor));
        await page.keyboard.press("Escape");
    }
    await expect(metric("Forecast difference")).toHaveText("Unavailable");
    await expect(metric("Tasks reassigned")).toHaveText("At least 3");
    await comparison.getByLabel("After version", { exact: true }).selectOption("3");
    await expect(metric("Tasks reassigned")).toHaveText("3");
    await expect(metric("Tasks with date changes")).toHaveText("3");
    await expect(metric("Forecast difference")).toHaveText("3 days later");
    await expect(table.getByRole("row", { name: /Release API checks/ })).toContainText(/16\s*–\s*17 Dec 2026/);
    await expect(table.getByRole("row", { name: /Release API checks/ })).toContainText(/17\s*–\s*20 Dec 2026/);
    await expect(table.getByRole("row", { name: /Release API checks/ })).toContainText("+3d");
    await expect(table.getByRole("row", { name: /Release API checks/ })).toContainText("2 changes");
    await expect(table.getByRole("row", { name: /Release API checks/ }).getByRole("cell", { name: /Returned to Linh/ })).toBeVisible();
    await expect(table.getByRole("row", { name: /Legacy delivery step/ })).toContainText("Not scheduled");
    await expect(table.getByRole("row", { name: /Publish rollout notes/ })).toContainText("Not scheduled");
    await expect(table.getByRole("row", { name: /RO-6/ }).getByRole("cell", { name: /Unassigned → An/ })).toBeVisible();
    const reassigned = table.getByRole("cell", { name: "Minh → An", exact: true });
    await expect(reassigned.locator('span[aria-hidden="true"][style]')).toHaveText(["M", "A"]);
    const dates = [
        table.getByTitle("16 Dec 2026 – 17 Dec 2026"),
        table.getByTitle("17 Dec 2026 – 20 Dec 2026"),
        table.getByTitle("29 Dec 2026 – 3 Jan 2027"),
    ];
    for (const date of dates) {
        await expect(date).toBeVisible();
        expect(await date.evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const fragments = range.getClientRects();
            const cell = element.closest("td").getBoundingClientRect();
            return fragments.length === 1 && fragments[0].right <= cell.right;
        })).toBe(true);
    }
    await expect(table.getByRole("row", { name: /Confirm stakeholder list/ })).toHaveCount(0);
    await comparison.evaluate((element) => element.scrollIntoView({ block: "start", behavior: "instant" }));
    await capture(page, info, "04-schedule-comparison");
    if (info.project.name === "mobile") {
        await table.getByRole("row", { name: /Release API checks/ }).evaluate((element) => {
            element.scrollIntoView({ block: "start", behavior: "instant" });
            window.scrollBy({ top: -75, behavior: "instant" });
        });
        await capture(page, info, "05-task-dates");
    }
    await comparison.getByRole("checkbox", { name: "Show unchanged tasks" }).check();
    await expect(table.getByRole("row", { name: /Confirm stakeholder list/ })).toBeVisible();
    await comparison.getByLabel("Before version", { exact: true }).selectOption("2");
    await expect(metric("Tasks reassigned")).toHaveText("2");
    await expect(metric("Forecast difference")).toHaveText("1 day later");
    await expect(metric("Forecast finish")).toContainText("Partial");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(info.project.name === "mobile" ? 390 : 1280);
});

test("PM reads approval and Forecast charts at the supported widths", async ({ page }, info) => {
    test.setTimeout(70_000);
    const mobile = info.project.name === "mobile";
    if (!mobile) await page.setViewportSize({ width: 1366, height: 900 });
    await page.clock.setFixedTime(new Date("2026-12-18T09:00:00Z"));
    await prepare(page);
    await page.goto(url);
    const approvals = page.getByRole("region", { name: "Approved tasks", exact: true });
    const forecast = page.getByRole("region", { name: "Forecast trend", exact: true });
    await expect(approvals).toBeVisible();
    await page.evaluate(({ owner, slug }) => {
        const key = `devsphere.demo.backlog:${owner}:${slug}`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items[0].reviewHistory.unshift({ action: "approve", at: "2026-12-14T06:30:00Z", actor: "Release PM" });
        [14, 16, 16, 17, 18, 18, 18, 20].forEach((day, index) => {
            backlog.items.push({ id: `review-${index}`, sequence: 6 + index, title: `Delivery review ${index}`,
                type: "Task", status: "Done", sprint: "Release Readiness",
                reviewHistory: [{ action: "approve", at: `2026-12-${day}T08:00:00Z`, actor: "Release PM" }] });
        });
        [null, "2026-12-24", "2026-12-22", "2026-12-25"].forEach((finish, index) => {
            backlog.scheduleHistory.versions.push({ number: index + 3, entries: [],
                savedAt: `2026-12-${17 + index}T05:00:00Z`, forecast: finish && { forecastFinish: finish } });
        });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { owner, slug });
    await page.reload();
    await page.getByRole("button", { name: "Weekly", exact: true }).click();
    await chooseReportDate(page, "2026-12-16", true);
    await expect(approvals).toContainText("10 tasks and bugs approved");
    await expect(approvals.getByRole("button", { name: "15 Dec 2026: 1 approved", exact: true })).toBeVisible();
    await expect(approvals.getByRole("button", { name: "16 Dec 2026: 3 approved", exact: true })).toBeVisible();
    await expect(approvals.getByRole("button", { name: "19 Dec 2026: 0 approved", exact: true })).toBeVisible();
    await approvals.getByRole("button", { name: "16 Dec 2026: 3 approved", exact: true }).click();
    await expect(approvals.getByText("16 Dec 2026 · 3 approved", { exact: true })).toBeVisible();
    await expect(forecast.getByRole("button", { name: /^v3:/ })).toHaveCount(0);
    await expect(forecast).toContainText("1 version has no saved Forecast date.");
    const line = await forecast.locator("svg path[vector-effect]").getAttribute("d");
    expect(line.match(/M/g)).toHaveLength(2);
    expect(line.match(/L/g)).toHaveLength(3);
    await expect(forecast.locator("svg polyline")).toHaveCount(1);
    await forecast.getByRole("button", { name: "v2: 23 Dec 2026, partial Forecast", exact: true }).click();
    await expect(forecast.getByText("v2 · Partial Forecast", { exact: true })).toBeVisible();
    await forecast.getByRole("button", { name: "v6: 25 Dec 2026", exact: true }).click();

    const approvalBox = await approvals.boundingBox();
    const forecastBox = await forecast.boundingBox();
    if (mobile) {
        expect(forecastBox.y).toBeGreaterThanOrEqual(approvalBox.y + approvalBox.height);
        expect(forecastBox.x).toBe(approvalBox.x);
        await approvals.evaluate((element) => {
            element.scrollIntoView({ block: "start", behavior: "instant" });
            window.scrollBy({ top: -80, behavior: "instant" });
        });
    } else {
        expect(forecastBox.x).toBeGreaterThanOrEqual(approvalBox.x + approvalBox.width);
        expect(forecastBox.y).toBe(approvalBox.y);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(mobile ? 390 : 1366);
    await capture(page, info, "06-report-charts");

    const periodFacts = page.getByRole("region", { name: "Period facts", exact: true });
    const factsBox = await periodFacts.boundingBox();
    const statusBox = await page.getByRole("region", { name: "Current project status", exact: true }).boundingBox();
    const draftBox = await page.locator("form").filter({ has: page.getByRole("heading", { name: "Report draft", exact: true }) }).boundingBox();
    const savedBox = await page.getByRole("region", { name: "Saved drafts", exact: true }).boundingBox();
    const scheduleBox = await page.getByRole("group", { name: "Schedule details", exact: true }).boundingBox();
    expect(draftBox.y).toBeGreaterThanOrEqual(statusBox.y + statusBox.height);
    expect(scheduleBox.y).toBeGreaterThanOrEqual(Math.max(draftBox.y + draftBox.height, savedBox.y + savedBox.height));
    if (mobile) {
        expect(statusBox.y).toBeGreaterThanOrEqual(factsBox.y + factsBox.height);
        expect(savedBox.y).toBeGreaterThanOrEqual(draftBox.y + draftBox.height);
        expect(savedBox.x).toBe(draftBox.x);
        expect(savedBox.width).toBe(draftBox.width);
    } else {
        expect(statusBox.y).toBe(factsBox.y);
        expect(statusBox.x).toBeGreaterThanOrEqual(factsBox.x + factsBox.width);
        expect(savedBox.y).toBe(draftBox.y);
        expect(draftBox.x).toBe(factsBox.x);
        expect(draftBox.width).toBe(factsBox.width);
        expect(savedBox.x).toBe(statusBox.x);
        expect(savedBox.width).toBe(statusBox.width);
        expect(savedBox.height).toBe(draftBox.height);
    }
    await periodFacts.evaluate((element) => {
        element.scrollIntoView({ block: "start", behavior: "instant" });
        window.scrollBy({ top: -75, behavior: "instant" });
    });
    await capture(page, info, "07-reports-layout");

    await page.getByRole("button", { name: "Sprint", exact: true }).click();
    await expect(approvals).toContainText("9 tasks and bugs approved");
    await expect(approvals.getByRole("button", { name: /^20 Dec/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Daily", exact: true }).click();
    await chooseReportDate(page, "2026-12-15");
    await expect(approvals).toContainText("1 task or bug approved");
    await expect(approvals.getByRole("button")).toHaveCount(0);
    await chooseReportDate(page, "2026-12-19");
    await expect(approvals.getByText("No approvals recorded in this period.")).toBeVisible();

    await page.evaluate(({ owner, slug }) => {
        const key = `devsphere.demo.backlog:${owner}:${slug}`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.scheduleHistory.versions.forEach((version) => { version.forecast = null; });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { owner, slug });
    await page.reload();
    await expect(forecast.getByRole("status")).toHaveText("No saved Forecast dates in these versions.");
});
