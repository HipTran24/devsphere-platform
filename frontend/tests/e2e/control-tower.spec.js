import { expect, test } from "@playwright/test";

const slug = "control-tower-e2e";
const pm = "tower-pm@example.com";
const developer = "tower-dev@example.com";
const projectUrl = `/w/${slug}/projects`;
const storageKey = `devsphere.demo.backlog:${pm}:${slug}`;

async function signIn(page, email) {
    await page.goto("/login");
    await page.locator('input[name="email"]:visible').fill(email);
    await page.locator('input[name="password"]:visible').fill("demo-password-123");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace-home$/);
}

test("PM filters and handles alerts, highlights downstream impact and opens schedule proposals", async ({ page }) => {
    test.setTimeout(60_000);
    const alertSlug = "control-tower-workflow-e2e";
    const alertKey = `devsphere.demo.backlog:${pm}:${alertSlug}`;
    await page.clock.setFixedTime(new Date("2026-12-14T09:00:00Z"));
    await signIn(page, pm);
    const before = await page.evaluate(({ alertSlug, alertKey, pm, developer }) => {
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug: alertSlug, name: "Control Tower Workflow QA", ownerEmail: pm, status: "ACTIVE" },
            project: { name: "Control Tower Workflow QA", projectKey: "AQ", status: "PLANNING", timezone: "Asia/Ho_Chi_Minh",
                pmAssignment: { email: pm, displayName: "PM", status: "ACCEPTED" } },
            members: [
                { id: pm, email: pm, displayName: "PM", role: "Owner", status: "ACTIVE" },
                { id: developer, email: developer, displayName: "QA Developer", role: "Member", projectRole: "Developer", status: "ACTIVE" },
            ],
        }]));
        const saved = JSON.stringify({
            items: [
                { id: "epic", sequence: 11, type: "Epic", title: "Release" },
                { id: "story", sequence: 12, type: "Story", title: "Handoff", parentId: "epic" },
                { id: "a", sequence: 1, type: "Task", title: "Prepare release", status: "In progress", parentId: "story",
                    sprint: "Workflow Sprint", dueDate: "2026-12-12", assigneeId: developer, plannedStart: "2026-12-14", plannedEnd: "2026-12-15",
                    progress: { reportedProgressPct: 60, remainingHours: 0 },
                    acceptanceCriteria: [
                        { id: "m", description: "Manual handoff confirmed", kind: "MANUAL", decision: "Verified",
                            evidence: [{ kind: "MANUAL", value: "Handoff confirmed by QA." }] },
                        { id: "c", description: "CI report attached", kind: "CI_TEST", evidence: [] },
                    ],
                    assignmentHistory: [{ action: "changeAssignee", actor: "QA PM", at: "2026-12-12T09:00:00Z",
                        toAssignee: { id: developer, displayName: "QA Developer" } }],
                    reviewHistory: [{ action: "reject", actor: "QA PM", at: "2026-12-13T09:00:00Z", reason: "Attach the CI report." }] },
                { id: "b", sequence: 2, type: "Task", title: "Verify release", dependencyIds: ["a"], status: "To do", sprint: "Workflow Sprint",
                    dueDate: "2026-12-18", acceptanceCriteria: [
                        { id: "pr", description: "Review release changes", kind: "PR", weight: 3, decision: "Verified",
                            evidence: [{ kind: "PR", value: "https://github.com/example/release/pull/12" }] },
                        { id: "ci", description: "Validate release checks", kind: "CI_TEST", weight: 1, decision: "Not met",
                            evidence: [{ kind: "CI_TEST", value: "https://ci.example.com/runs/24" }] },
                    ] },
                { id: "c", sequence: 3, type: "Task", title: "Publish release", dependencyIds: ["b"], status: "To do", sprint: "Workflow Sprint" },
                { id: "both", sequence: 4, type: "Bug", title: "QA permissions", dependencyIds: ["a"], status: "To do", dueDate: "2026-12-11" },
                { id: "unrelated", sequence: 5, type: "Task", title: "Update notes", status: "To do" },
            ],
            sprints: [{ name: "Workflow Sprint", status: "ACTIVE" }],
            milestones: [{ id: "m1", name: "QA handoff", dueDate: "2026-12-20" }],
            scheduleHistory: { baselineVersion: 1, versions: [] },
        });
        localStorage.setItem(alertKey, saved);
        return saved;
    }, { alertSlug, alertKey, pm, developer });

    const tower = `/w/${alertSlug}/projects?section=control-tower`;
    await page.goto(tower);
    const graph = page.getByRole("region", { name: "Dependency Graph" });
    await page.getByRole("button", { name: /^Filters/ }).click();
    const graphFilters = page.getByRole("group", { name: "Dependency Graph filters" });
    for (const [field, option] of [["Assignee", "QA Developer"], ["Epic", /AQ-11/], ["Story", /AQ-12/],
        ["Status", "In progress"], ["Due date", "12 Dec 2026"]]) {
        await graphFilters.getByRole("button", { name: field, exact: true }).click();
        await graphFilters.getByRole("radio", { name: option, exact: typeof option === "string" }).check();
    }
    await expect(graph.getByRole("button", { name: /Prepare release/ })).toHaveCount(1);
    await expect(graph.getByRole("button", { name: /Verify release/ })).toHaveCount(0);
    await expect(graph.getByRole("button", { name: /Update notes/ })).toHaveCount(0);
    await graphFilters.getByRole("button", { name: "Clear all" }).click();
    await page.keyboard.press("Escape");
    await expect(graph.getByRole("button", { name: /Verify release/ })).toHaveCount(1);
    await page.getByRole("button", { name: /^Filters/ }).click();
    await graphFilters.getByRole("button", { name: "Alert", exact: true }).click();
    await graphFilters.getByRole("radio", { name: "Overdue", exact: true }).check();
    await graphFilters.getByRole("button", { name: "Alert severity" }).click();
    await graphFilters.getByRole("radio", { name: "High", exact: true }).check();
    await expect(graph.locator("[data-work-item]")).toHaveCount(0);
    await graphFilters.getByRole("button", { name: "Clear all" }).click();
    await graphFilters.getByRole("button", { name: "Due date range" }).click();
    await graphFilters.getByLabel("Due from", { exact: true }).fill("2026-12-12");
    await graphFilters.getByLabel("Due to", { exact: true }).fill("2026-12-12");
    await graphFilters.getByRole("button", { name: "Alert severity" }).click();
    await graphFilters.getByRole("radio", { name: "Medium" }).check();
    await page.keyboard.press("Escape");
    await expect(graph.getByRole("button", { name: /Prepare release/ })).toBeVisible();
    await expect(graph.getByRole("button", { name: /Verify release/ })).toHaveCount(0);

    const search = page.getByRole("searchbox", { name: "Find task by key or title" });
    await search.fill("verify release");
    await expect(page.getByRole("list", { name: "Matching tasks" })).toContainText("AQ-2");
    await search.fill("AQ-2");
    await search.press("Enter");
    const taskDetails = page.getByRole("dialog", { name: "Task details" });
    await taskDetails.getByText("Progress & Evidence", { exact: true }).click();
    await expect(taskDetails.getByText("75% weighted")).toBeVisible();
    await expect(taskDetails.getByRole("link", { name: "Pull request · github.com" })).toHaveAttribute("href", "https://github.com/example/release/pull/12");
    await expect(taskDetails.getByRole("link", { name: "Test report · ci.example.com" })).toBeVisible();
    await expect(graph.locator('[data-work-item="b"]')).toHaveAttribute("aria-pressed", "true");
    await taskDetails.getByRole("button", { name: "Close task details" }).click();
    await expect(graph.getByRole("button", { name: /Verify release/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Filters/ })).toContainText("2");

    await graph.getByRole("button", { name: /Prepare release/ }).click();
    await taskDetails.getByText("Progress & Evidence", { exact: true }).click();
    await expect(taskDetails.getByText("60%", { exact: true })).toBeVisible();
    await expect(taskDetails.getByText("0 h", { exact: true })).toBeVisible();
    await expect(taskDetails.getByText("1 of 2 criteria passed")).toBeVisible();
    await expect(taskDetails.getByText("Insufficient evidence")).toBeVisible();
    await expect(taskDetails.getByText("Missing weights on 2 criteria.")).toBeVisible();
    await expect(taskDetails.getByText("Missing evidence on 1 criterion.")).toBeVisible();
    await expect(taskDetails.getByText("Needs evidence · Test report")).toBeVisible();
    await taskDetails.getByText(/^Task history/).click();
    await expect(taskDetails.getByText("Attach the CI report.")).toBeVisible();
    await expect(taskDetails.getByText("QA Developer", { exact: true }).last()).toBeVisible();
    await taskDetails.getByRole("button", { name: "Close task details" }).click();
    await page.getByRole("button", { name: /^Alerts/ }).click();
    const list = page.getByRole("complementary", { name: "Alerts" });
    await expect(list.getByRole("button", { name: /QA permissions/ })).toHaveCount(2);
    await list.getByText("Filters", { exact: true }).click();
    await list.getByRole("combobox", { name: "Alert type", exact: true }).selectOption("blocked");
    await expect(list.getByRole("button", { name: /Verify release/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /Prepare release/ })).toHaveCount(0);
    await list.getByRole("combobox", { name: "Alert type", exact: true }).selectOption("overdue");
    await list.getByRole("combobox", { name: "Epic", exact: true }).selectOption("epic");
    await list.getByRole("combobox", { name: "Story", exact: true }).selectOption("story");
    await list.getByRole("combobox", { name: "Assignee", exact: true }).selectOption(developer);
    await list.getByLabel("Due from", { exact: true }).fill("2026-12-12");
    await expect(list.getByRole("button", { name: /QA permissions/ })).toHaveCount(0);
    await list.getByRole("button", { name: /Prepare release/ }).click();

    const detail = page.getByRole("complementary", { name: "Alert details" });
    await expect(detail.getByRole("region", { name: "Evidence" })).toContainText("Overdue by 2 days");
    const owner = detail.getByRole("button", { name: "Alert owner: Current PM" });
    const ownerMenu = detail.getByRole("group", { name: "Choose alert owner" });
    await owner.click();
    await expect(ownerMenu.getByRole("button", { name: "Current PM" })).toHaveAttribute("aria-pressed", "true");
    await ownerMenu.getByRole("searchbox", { name: "Search people" }).press("Escape");
    await expect(ownerMenu).toBeHidden();
    await expect(detail).toBeVisible();
    await owner.click();
    await ownerMenu.getByRole("button", { name: "QA Developer", exact: true }).click();
    await expect(detail.getByRole("button", { name: "Alert owner: QA Developer" })).toBeVisible();
    await detail.getByLabel("Note", { exact: true }).fill("Checked the handoff");
    await detail.getByRole("button", { name: "Acknowledge", exact: true }).click();
    await detail.getByRole("button", { name: "Start work", exact: true }).click();
    await detail.getByLabel("Note", { exact: true }).fill("Follow-up assigned");
    await detail.getByRole("button", { name: "Resolve alert", exact: true }).click();
    await expect(detail.getByRole("region", { name: "Alert history" })).toContainText("Checked the handoff");
    await expect(detail.getByRole("region", { name: "Alert history" })).toContainText("Resolved · QA Developer");
    await detail.getByRole("button", { name: "View impact", exact: true }).click();
    const impact = detail.getByRole("region", { name: "Impact" });
    await expect(impact).toContainText("AQ-1 →");
    await expect(impact).toContainText("AQ-2 →");
    await expect(impact.getByRole("button", { name: /AQ-3 · Publish release/ })).toBeVisible();
    await expect(page.locator('[data-work-item="c"]')).toHaveAttribute("data-related", "true");
    await expect(page.locator('[data-work-item="unrelated"]')).toHaveAttribute("data-dimmed", "true");
    await expect(impact).toContainText("Schedule analysis unavailable");
    await expect(impact.getByRole("term", { name: "Slack", exact: true })).toHaveCount(0);
    await impact.getByRole("link", { name: "Schedule proposals", exact: true }).click();
    await expect(page).toHaveURL(/section=gantt&focus=proposals/);
    const history = page.getByRole("dialog", { name: "Schedule history" });
    const historyButton = page.getByRole("button", { name: "Schedule history" });
    await expect(history).toContainText("Schedule proposals are unavailable for this project.");
    const [panelBox, buttonBox] = await Promise.all([history.boundingBox(), historyButton.boundingBox()]);
    const gap = Math.min(Math.abs(panelBox.y - buttonBox.y - buttonBox.height),
        Math.abs(buttonBox.y - panelBox.y - panelBox.height));
    expect(gap).toBeLessThan(20);
    expect(panelBox.x).toBeLessThan(buttonBox.x + buttonBox.width);
    expect(panelBox.x + panelBox.width).toBeGreaterThan(buttonBox.x);
    expect(await page.evaluate((key) => localStorage.getItem(key), alertKey)).toBe(before);

    await page.goto(tower);
    await page.getByRole("button", { name: /^Alerts/ }).click();
    await page.getByRole("complementary", { name: "Alerts" }).getByRole("button", { name: /Prepare release.*Resolved/ }).click();
    await expect(detail.getByRole("region", { name: "Alert history" })).toContainText("Checked the handoff");
});

test("PM inspects dependencies and saves task details without changing the Gantt schedule", async ({ page, context }, testInfo) => {
    test.setTimeout(60_000);
    await signIn(page, pm);
    const before = await page.evaluate(({ slug, pm, developer, storageKey }) => {
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Graph test", ownerEmail: pm, status: "ACTIVE" },
            project: { name: "Graph test", projectKey: "CT", status: "PLANNING",
                pmAssignment: { email: pm, displayName: "PM", status: "ACCEPTED" } },
            members: [
                { id: pm, email: pm, displayName: "PM", role: "Owner", status: "ACTIVE" },
                { id: developer, email: developer, displayName: "Minh", role: "Member", projectRole: "Developer", status: "ACTIVE" },
            ],
        }]));
        const backlog = JSON.stringify({
            items: [
                { id: "a", sequence: 1, type: "Task", title: "Prepare A", status: "Done", sprint: "Sprint 1" },
                { id: "b", sequence: 2, type: "Task", title: "Verify B", status: "In progress", sprint: "Sprint 2",
                    dependencyIds: ["a"], assigneeId: developer, dueDate: "2026-12-18", plannedStart: "2026-12-16", plannedEnd: "2026-12-17" },
                { id: "c", sequence: 3, type: "Task", title: "Publish C", status: "To do", sprint: "Sprint 3", dependencyIds: ["b"] },
                { id: "d", sequence: 4, type: "Task", title: "Unrelated", status: "To do", sprint: "Sprint 3",
                    blockedReason: "Waiting for review" },
            ],
            sprints: [{ name: "Sprint 1" }, { name: "Sprint 2" }, { name: "Sprint 3" }],
            scheduleHistory: { baselineVersion: 1, versions: [] },
        });
        localStorage.setItem(storageKey, backlog);
        return backlog;
    }, { slug, pm, developer, storageKey });

    if (testInfo.project.name === "desktop") {
        await page.goto(projectUrl);
        await page.getByRole("link", { name: "Control Tower", exact: true }).click();
    } else {
        await page.goto(`${projectUrl}?section=control-tower`);
    }
    const graph = page.getByRole("region", { name: "Dependency Graph" });
    await expect(page.getByRole("heading", { name: "Dependency Graph", exact: true })).toBeVisible();
    await expect(page.getByRole("main", { name: "Dependency Graph" }).locator(":scope > div"))
        .toHaveCSS("background-image", /radial-gradient.*linear-gradient.*linear-gradient/);
    await expect(page.getByRole("main", { name: "Dependency Graph" }).locator(":scope > div"))
        .toHaveCSS("background-size", /44px 44px/);
    const screen = page.viewportSize();
    const initialGraph = await graph.boundingBox();
    expect(initialGraph.x + initialGraph.width).toBeCloseTo(screen.width, 0);
    expect(initialGraph.y + initialGraph.height).toBeCloseTo(screen.height, 0);
    const blocked = graph.getByRole("button", { name: /Unrelated.*Blocked/ });
    await expect(blocked).toHaveCSS("border-top-style", "dashed");
    await expect(blocked).toHaveCSS("background-image", /repeating-linear-gradient/);
    await graph.getByRole("button", { name: /Prepare A/ }).hover();
    await expect(graph.getByRole("button", { name: /Publish C/ })).toHaveCSS("border-top-color", "rgb(255, 255, 255)");
    await expect(blocked).toHaveCSS("opacity", "0.32");
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const filters = page.getByRole("group", { name: "Dependency Graph filters" });
    await filters.getByRole("searchbox", { name: "Search sprint" }).fill("Sprint 2");
    await filters.getByRole("radio", { name: "Sprint 2", exact: true }).check();
    await page.keyboard.press("Escape");
    await expect(filters).toBeHidden();
    const a = graph.getByRole("button", { name: /CT-1.*Prepare A/ });
    const b = graph.getByRole("button", { name: /CT-2.*Verify B/ });
    const c = graph.getByRole("button", { name: /CT-3.*Publish C/ });
    await expect(a).toHaveAttribute("data-outside", "true");
    await expect(b).toHaveAttribute("data-outside", "false");
    await expect(b.locator("[data-side]")).toHaveCount(2);
    await expect(b).toHaveCSS("animation-duration", "0.24s");
    await expect(c).toHaveAttribute("data-outside", "true");
    await expect(graph.getByRole("button", { name: /Unrelated/ })).toHaveCount(0);
    await expect(page.getByText("3 items · 2 links")).toBeVisible();
    const reveal = graph.locator("mask:first-of-type path").first();
    await expect(reveal).toHaveCSS("animation-duration", "0.52s");
    await expect(reveal).toHaveCSS("animation-delay", "0.1s");
    await expect(page.getByRole("button", { name: "Chạy lại mạch" })).toHaveCount(0);
    const draw = await reveal.evaluate((path) => {
        const [animation] = path.getAnimations();
        animation.pause();
        const offsets = [0, 200, 620].map((time) => {
            animation.currentTime = time;
            return Number.parseFloat(getComputedStyle(path).strokeDashoffset);
        });
        animation.finish();
        return offsets;
    });
    expect(draw[0]).toBe(1);
    expect(draw[1]).toBeGreaterThan(0);
    expect(draw[1]).toBeLessThan(1);
    expect(draw[2]).toBe(0);
    await page.getByRole("heading", { name: "Dependency Graph", exact: true }).hover();
    await expect(graph.locator("path[data-active=false]").first()).toHaveCSS("stroke", "rgb(82, 82, 91)");
    const photon = graph.locator("path[data-active] + path").first();
    await expect(photon).toHaveCSS("animation-duration", "2.3s");
    await expect(photon).toHaveCSS("animation-iteration-count", "infinite");
    await b.hover();
    await expect(graph.locator("path[data-hovered=true]")).toHaveCount(2);
    await expect(photon).toHaveCSS("stroke-dasharray", "14px, 140px");
    await expect(photon).toHaveCSS("animation-duration", "1.1s");
    await expect(graph.locator("path[data-hovered=true]").first()).toHaveCSS("stroke", "rgb(255, 255, 255)");
    await expect(b).toHaveCSS("border-top-color", "rgb(255, 255, 255)");
    const zoom = graph.getByRole("group", { name: "Graph zoom" });
    const zoomLevel = zoom.getByText(/\d+%/);
    await expect(zoomLevel).toBeVisible();
    const fittedZoom = await zoomLevel.textContent();
    await zoom.getByRole("button", { name: "Zoom in" }).click();
    await expect(zoomLevel).not.toHaveText(fittedZoom);
    await zoom.getByRole("button", { name: "Fit view" }).click();
    await expect(zoomLevel).toHaveText(fittedZoom);
    await b.click();
    await expect(b).toHaveAttribute("aria-pressed", "true");
    await expect(graph.locator("path[data-highlight=true]")).toHaveCount(2);
    const details = page.getByRole("dialog", { name: "Task details" });
    await expect(details.getByRole("heading", { name: "Verify B" })).toBeVisible();
    const drawer = await details.boundingBox();
    expect(drawer.y).toBeGreaterThanOrEqual(0);
    expect(drawer.y + drawer.height).toBeLessThanOrEqual(screen.height);
    await expect(details.getByRole("button", { name: "Assignee: Minh" })).toBeVisible();
    await expect(details.getByText("18 Dec 2026")).toBeVisible();
    await expect(details.getByRole("region", { name: "Depends on" }).getByRole("button", { name: /CT-1.*Prepare A/ })).toBeVisible();
    await details.getByRole("region", { name: "Blocks" }).getByRole("button", { name: /Publish C/ }).click();
    await expect(c).toHaveAttribute("aria-pressed", "true");
    await expect(details.getByRole("heading", { name: "Publish C" })).toBeVisible();
    await expect(details.getByLabel("Due date", { exact: true })).toHaveValue("");
    await expect(details.getByText("Not set", { exact: true })).toHaveCount(0);
    await details.getByRole("button", { name: "Close task details" }).click();
    await expect(details).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(before);

    await b.click();
    await expect(details.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await details.getByLabel("Task title").fill("Verify revised handoff");
    await details.getByLabel("Due date", { exact: true }).fill("2026-12-19");
    const assignee = details.getByRole("button", { name: "Assignee: Minh" });
    await assignee.click();
    await expect(assignee).toHaveCSS("outline-style", "none");
    const assigneeMenu = details.getByRole("group", { name: "Choose assignee" });
    await expect(assigneeMenu).toHaveCSS("width", "224px");
    await expect(assigneeMenu.getByRole("button", { name: "Minh", exact: true }).locator('[aria-hidden="true"]').first()).toHaveText("M");
    await assigneeMenu.getByRole("button", { name: "Unassigned" }).click();
    await details.getByRole("button", { name: "Sprint: Sprint 2" }).click();
    const sprintMenu = details.getByRole("group", { name: "Choose sprint" });
    await expect(sprintMenu).toHaveCSS("width", "174px");
    await sprintMenu.getByRole("button", { name: "Sprint 1", exact: true }).click();
    await details.getByRole("button", { name: "Save changes" }).click();
    await expect(details.getByText("Saved", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await expect(graph.getByRole("button", { name: /Verify revised handoff/ })).toBeVisible();
    const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey);
    expect(after.items.find(({ id }) => id === "b")).toMatchObject({
        dueDate: "2026-12-19", assigneeId: null, sprint: "Sprint 1", status: "In progress",
        plannedStart: "2026-12-16", plannedEnd: "2026-12-17",
    });
    expect(after.scheduleHistory).toEqual(JSON.parse(before).scheduleHistory);

    const devPage = await context.newPage();
    await signIn(devPage, developer);
    await devPage.goto(`${projectUrl}?section=control-tower`);
    await expect(devPage.getByRole("heading", { name: "Dependency Graph", exact: true })).toHaveCount(0);
    await expect(devPage.getByRole("link", { name: "Control Tower", exact: true })).toHaveCount(0);
});

test("Control Tower shows overdue, dependency blocks and both alerts from the saved work items", async ({ page, context }) => {
    test.setTimeout(60_000);
    const alertSlug = "control-tower-alerts-e2e";
    const alertKey = `devsphere.demo.backlog:${pm}:${alertSlug}`;
    await page.clock.setFixedTime(new Date("2026-12-14T17:15:00Z"));
    await signIn(page, pm);
    const before = await page.evaluate(({ alertSlug, alertKey, pm }) => {
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug: alertSlug, name: "Alert test", ownerEmail: pm, status: "ACTIVE" },
            project: { name: "Alert test", projectKey: "AL", status: "PLANNING", timezone: "Asia/Ho_Chi_Minh",
                pmAssignment: { email: pm, displayName: "PM", status: "ACCEPTED" } },
            members: [{ id: pm, email: pm, displayName: "PM", role: "Owner", status: "ACTIVE" }],
        }]));
        const data = {
            items: [
                { id: "late", sequence: 1, type: "Task", title: "Send documents", status: "In review",
                    sprint: "Sprint 3", dueDate: "2026-12-12", plannedStart: "2026-12-16", plannedEnd: "2026-12-17" },
                { id: "dependency", sequence: 2, type: "Subtask", title: "Review checklist", status: "To do",
                    sprint: "Sprint 3", dependencyIds: ["source"] },
                { id: "both", sequence: 3, type: "Bug", title: "Fix sample error", status: "In progress",
                    sprint: "Sprint 3", dueDate: "2026-12-13", dependencyIds: ["source"], blockedReason: "Waiting for access" },
                { id: "source", sequence: 4, type: "Task", title: "Prepare checklist", status: "In progress",
                    sprint: "Sprint 2", dueDate: "2026-12-15" },
                { id: "done", sequence: 5, type: "Task", title: "Closed task", status: "Done",
                    sprint: "Sprint 3", dueDate: "2026-12-01", blockedReason: "Old reason" },
            ],
            sprints: [{ name: "Sprint 2" }, { name: "Sprint 3" }],
            scheduleHistory: { baselineVersion: 1, versions: [] },
        };
        const saved = JSON.stringify(data);
        localStorage.setItem(alertKey, saved);
        return saved;
    }, { alertSlug, alertKey, pm });

    await page.goto(`/w/${alertSlug}/projects?section=control-tower`);
    const graph = page.getByRole("region", { name: "Dependency Graph" });
    const overdue = graph.getByRole("button", { name: /Send documents/ });
    const blocked = graph.getByRole("button", { name: /Review checklist/ });
    const both = graph.getByRole("button", { name: /Fix sample error/ });
    const source = graph.getByRole("button", { name: /Prepare checklist/ });
    const details = page.getByRole("dialog", { name: "Task details" });
    const alerts = details.getByRole("region", { name: "Alerts" });
    const close = () => details.getByRole("button", { name: "Close task details" }).click();

    await expect(overdue.getByText("Overdue 3d")).toBeVisible();
    await expect(overdue.getByText("Blocked")).toHaveCount(0);
    await expect(source.locator("[data-alert]")).toHaveCount(0);
    await expect(graph.getByRole("button", { name: /Closed task/ }).locator("[data-alert]")).toHaveCount(0);
    await overdue.click();
    await expect(alerts.getByText("Overdue · 3 days")).toBeVisible();
    await expect(alerts.getByText("Due date 12 Dec 2026")).toBeVisible();
    await close();
    await expect(details).toHaveCount(0);

    await blocked.click();
    await expect(alerts.getByText("Waiting on AL-4 · Prepare checklist")).toBeVisible();
    await expect(blocked.getByText("Overdue", { exact: false })).toHaveCount(0);
    await close();
    await expect(details).toHaveCount(0);

    await expect(both).toHaveCount(1);
    await expect(both.locator("[data-alert]")).toHaveCount(2);
    await both.click();
    await expect(alerts.getByText("Overdue · 2 days")).toBeVisible();
    await expect(alerts.getByText("Waiting for access")).toBeVisible();
    await expect(alerts.getByText("Waiting on AL-4 · Prepare checklist")).toBeVisible();
    await close();
    await expect(details).toHaveCount(0);

    const trigger = page.getByRole("button", { name: /^Filters/ });
    await trigger.click();
    const filters = page.getByRole("group", { name: "Dependency Graph filters" });
    await filters.getByRole("button", { name: "Alert", exact: true }).click();
    await filters.getByRole("radio", { name: "Overdue", exact: true }).check();
    await expect(overdue).toHaveCount(1);
    await expect(both).toHaveCount(1);
    await expect(blocked).toHaveCount(0);
    await filters.getByRole("radio", { name: "Blocked", exact: true }).check();
    await expect(overdue).toHaveCount(0);
    await expect(both).toHaveCount(1);
    await expect(blocked).toHaveCount(1);
    await filters.getByRole("button", { name: "Clear all" }).click();
    await page.keyboard.press("Escape");
    expect(await page.evaluate((key) => localStorage.getItem(key), alertKey)).toBe(before);

    const otherTab = await context.newPage();
    await otherTab.goto("/login");
    const updated = JSON.parse(before);
    updated.items.find(({ id }) => id === "source").status = "Done";
    await otherTab.evaluate(({ alertKey, updated }) => localStorage.setItem(alertKey, JSON.stringify(updated)), { alertKey, updated });
    await expect(blocked.locator("[data-alert]")).toHaveCount(0);
    await expect(both.locator("[data-alert]")).toHaveCount(2);
    await both.click();
    await expect(alerts.getByText("Waiting on", { exact: false })).toHaveCount(0);
    await expect(alerts.getByText("Waiting for access")).toBeVisible();
});
