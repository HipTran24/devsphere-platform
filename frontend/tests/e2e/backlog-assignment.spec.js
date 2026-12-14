import { expect, test } from "@playwright/test";

const projectRoute = "/w/backlog-demo/projects?section=backlog";
const pmEmail = "pm@example.com";
const developerEmail = "an@example.com";
const parentItems = [
    { id: "epic", type: "Epic", title: "Account security" },
    {
        id: "story", type: "Story", title: "Verify email", parentId: "epic", criteria: "Keep existing confirmation notes",
        acceptanceCriteria: [{ id: "old-criterion", description: "Show the confirmation screen", kind: "MANUAL",
            evidence: [{ id: "old-proof", kind: "MANUAL", value: "Confirmation screen was shown.", actor: "an" }],
            decision: "Verified", reviewedBy: "pm" }],
    },
    { id: "task", type: "Task", title: "Test email verification", parentId: "story" },
];

async function signIn(page, email) {
    await page.goto("/login");
    await page.locator('input[name="email"]:visible').fill(email);
    await page.locator('input[name="password"]:visible').fill("demo-password-123");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace-home$/);
}

test("PM creates Bugs in Product Backlog and Sprint and reorders the flat Backlog", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(60000);
    const bugTitle = "Expired invitation still opens";
    const tasks = ["Account security", "Verify email", "Test email verification"];
    await signIn(pm, pmEmail);
    await pm.evaluate(({ pmEmail, developerEmail, parentItems }) => {
        const slug = "backlog-demo";
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Backlog Demo", ownerEmail: pmEmail, status: "ACTIVE" },
            project: { name: "Backlog Demo", projectKey: "BD", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "pm", status: "ACCEPTED" } },
            members: [
                { id: pmEmail, email: pmEmail, displayName: "pm", role: "Owner", status: "ACTIVE" },
                { id: developerEmail, email: developerEmail, displayName: "an", role: "Member", projectRole: "Developer", status: "ACTIVE" },
            ],
        }]));
        const items = parentItems.map((item, index) => ({ ...item, sequence: index + 1, status: "To do" }));
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify({ items, sprints: [] }));
    }, { pmEmail, developerEmail, parentItems });

    const product = (page) => page.getByRole("region", { name: "Product Backlog" });
    const rows = (page) => product(page).locator("tbody tr");
    const rowOrder = (...titles) => titles.map((title) => new RegExp(title));
    async function openBacklog(page) {
        const toggle = product(page).getByRole("button", { name: "Backlog", exact: true });
        if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    }
    async function openBugMoveMenu() {
        await product(pm).getByRole("button", { name: "Actions for BD-4" }).click();
        await pm.getByRole("button", { name: "Move work item", exact: true }).click();
        return pm.getByRole("group", { name: "Move work item", exact: true });
    }
    async function filterBugs(page) {
        await page.getByText("Filters", { exact: true }).click();
        await page.getByRole("button", { name: "Work type", exact: true }).click();
        const checkbox = page.getByRole("group", { name: "Work type options" }).getByRole("checkbox", { name: "Bug", exact: true });
        await checkbox.check();
        await checkbox.press("Escape");
    }

    await pm.goto(projectRoute);
    await openBacklog(pm);
    await product(pm).getByRole("button", { name: "Create", exact: true }).click();
    await product(pm).getByRole("button", { name: "Work type: Epic" }).click();
    await product(pm).getByRole("group", { name: "Choose work type" }).getByRole("button", { name: "Bug", exact: true }).click();
    const title = product(pm).getByRole("textbox", { name: "Title" });
    await title.fill(bugTitle);
    await title.press("Enter");
    await expect(rows(pm)).toHaveText(rowOrder(...tasks, bugTitle));
    const bugRow = rows(pm).filter({ hasText: bugTitle });
    await expect(bugRow.getByText("Bug", { exact: true })).toBeVisible();
    await expect(bugRow.getByText("To do", { exact: true })).toBeVisible();
    await bugRow.getByRole("button", { name: new RegExp(bugTitle) }).click();
    const details = pm.getByRole("dialog");
    await details.getByRole("button", { name: "Priority: No priority" }).click();
    await details.getByRole("button", { name: "High", exact: true }).click();
    await details.getByRole("button", { name: "Close work item" }).click();

    let moveMenu = await openBugMoveMenu();
    await expect(moveMenu.getByRole("button", { name: "To bottom of backlog" })).toBeDisabled();
    await moveMenu.getByRole("button", { name: "To top of backlog" }).click();
    await expect(rows(pm)).toHaveText(rowOrder(bugTitle, ...tasks));
    await (await openBugMoveMenu()).getByRole("button", { name: "Down", exact: true }).click();
    await expect(rows(pm)).toHaveText(rowOrder(tasks[0], bugTitle, ...tasks.slice(1)));

    if (testInfo.project.name === "desktop") {
        const lastTask = rows(pm).filter({ hasText: tasks[2] });
        await bugRow.dragTo(lastTask, { sourcePosition: { x: 6, y: 8 }, targetPosition: { x: 80, y: 3 } });
        await expect(rows(pm)).toHaveText(rowOrder(...tasks.slice(0, 2), bugTitle, tasks[2]));
    }
    await (await openBugMoveMenu()).getByRole("button", { name: "To top of backlog" }).click();
    await expect(rows(pm)).toHaveText(rowOrder(bugTitle, ...tasks));

    await pm.reload();
    await openBacklog(pm);
    await expect(rows(pm)).toHaveText(rowOrder(bugTitle, ...tasks));
    await filterBugs(pm);
    await expect(rows(pm)).toHaveText(rowOrder(bugTitle));
    moveMenu = await openBugMoveMenu();
    await expect(moveMenu.getByText("Clear filters to reorder")).toBeVisible();
    await expect(moveMenu.getByRole("button", { name: "Down", exact: true })).toBeDisabled();

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(projectRoute);
    await openBacklog(developer);
    await expect(rows(developer)).toHaveText(rowOrder(bugTitle, ...tasks));
    await expect(product(developer).getByRole("button", { name: /Actions for BD-/ })).toHaveCount(0);
    await expect(product(developer).getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
    await filterBugs(developer);
    await expect(rows(developer)).toHaveText(rowOrder(bugTitle));

    const items = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:backlog-demo`)).items, pmEmail);
    expect(items[0]).toMatchObject({ title: bugTitle, sequence: 4, type: "Bug", status: "To do", sprint: "", priority: "High" });
    expect(items.find(({ id }) => id === "task")).toMatchObject({ sequence: 3, parentId: "story" });

    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:backlog-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.sprints = [
            { name: "Sprint 1", status: "PLANNED" },
            { name: "Sprint 2", status: "ACTIVE" },
            { name: "Sprint 3", status: "COMPLETED" },
        ];
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.reload();
    await openBacklog(pm);
    await filterBugs(pm);
    await (await openBugMoveMenu()).getByRole("button", { name: "Sprint 1", exact: true }).click();
    const sprint = pm.getByRole("region", { name: "Sprint 1", exact: true });
    const sprintBug = sprint.getByRole("row", { name: new RegExp(bugTitle) });
    await expect(sprintBug).toBeVisible();
    await expect(rows(pm)).toHaveText(rowOrder(...tasks));
    await sprintBug.getByRole("button", { name: "Actions for BD-4" }).click();
    await sprintBug.getByRole("button", { name: "Move to backlog", exact: true }).click();
    const developerBug = product(developer).getByRole("row", { name: new RegExp(bugTitle) });
    await expect(developerBug).toBeVisible();

    const bugActions = bugRow.getByRole("button", { name: "Actions for BD-4" });
    const deleteBug = bugRow.getByRole("button", { name: "Delete", exact: true });
    await bugActions.click();
    await deleteBug.click();
    await expect(details.getByRole("heading", { name: "Delete Bug BD-4", exact: true })).toBeVisible();
    await details.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(bugRow).toBeVisible();

    await bugActions.click();
    await deleteBug.click();
    await details.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(rows(pm)).toHaveText(rowOrder(...tasks));
    await expect(developerBug).toHaveCount(0);

    const sprintBugs = [
        { name: "Sprint 1", title: "Planned sprint invitation bug" },
        { name: "Sprint 2", title: "Active sprint invitation bug" },
    ];
    for (const { name, title } of sprintBugs) {
        const group = pm.getByRole("region", { name, exact: true });
        const create = group.getByRole("button", { name: "Create", exact: true });
        const defaultType = group.getByRole("button", { name: "Work type: Task", exact: true });
        await create.click();
        await defaultType.click();
        await group.getByRole("group", { name: "Choose work type" }).getByRole("button", { name: "Bug", exact: true }).click();
        const sprintTitle = group.getByRole("textbox", { name: "Title", exact: true });
        await sprintTitle.fill(title);
        await sprintTitle.press("Enter");
        const row = group.getByRole("row", { name: new RegExp(title) });
        await expect(row.getByText("Bug", { exact: true })).toBeVisible();
        await expect(row.getByText("To do", { exact: true })).toBeVisible();
        await expect(product(pm).getByRole("row", { name: new RegExp(title) })).toHaveCount(0);
        const developerSprint = developer.getByRole("region", { name, exact: true });
        await expect(developerSprint.getByRole("row", { name: new RegExp(title) })).toBeVisible();
        await expect(developerSprint.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
        await create.click();
        await expect(defaultType).toBeVisible();
        await group.getByRole("button", { name: "Cancel creating work item" }).click();
    }
    const completed = pm.getByRole("region", { name: "Sprint 3", exact: true });
    await completed.getByRole("button", { name: /^Sprint 3 Completed/ }).click();
    await expect(completed.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
    const saved = await pm.evaluate((email) =>
        JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:backlog-demo`)).items, pmEmail);
    for (const { name, title } of sprintBugs) {
        expect(saved.find((item) => item.title === title)).toMatchObject({ type: "Bug", sprint: name, status: "To do" });
    }
});

test("PM assigns by member ID when Developers share a name", async ({ page: pm, context }) => {
    test.setTimeout(65000);
    const otherDeveloper = "other-dev@example.com";
    await signIn(pm, pmEmail);
    await pm.evaluate(({ pmEmail, developerEmail, otherDeveloper }) => {
        const slug = "backlog-demo";
        const member = (id, email, displayName, projectRole, status = "ACTIVE") =>
            ({ id, email, displayName, role: "Member", projectRole, status });
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Backlog Demo", ownerEmail: pmEmail, status: "ACTIVE" },
            project: { name: "Backlog Demo", projectKey: "BD", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "Project lead", status: "ACCEPTED" } },
            members: [
                { ...member("lead", pmEmail, "Project lead", "PM"), role: "Owner" },
                { ...member("dev-a", developerEmail, "Alex Nguyen", "Developer"), avatarColor: "amber" },
                { ...member("dev-b", otherDeveloper, "Alex Nguyen", "Developer"), avatarColor: "sky" },
                member("dev-c", "sam@example.com", "Sam", "Developer"),
                member("inactive-dev", "inactive@example.com", "Inactive Dev", "Developer", "INACTIVE"),
                member("client", "client@example.com", "Client contact", "Client"),
            ],
        }]));
        const items = [
            { id: "chosen", title: "New assignment", sprint: "Sprint 1" },
            { id: "other", title: "Other assignment", assignee: "Alex Nguyen", assigneeId: "dev-b" },
            { id: "ambiguous", title: "Ambiguous legacy assignment", assignee: "Alex Nguyen" },
            { id: "legacy", title: "Unique legacy assignment", assignee: "Sam",
                progressHistory: [{ actor: "Sam", at: "2026-12-01T09:00:00.000Z",
                    changes: [{ key: "timeSpentHours", previous: null, value: 2 }] }] },
        ].map((item, index) => ({ ...item, sequence: index + 1, type: "Task", status: "To do" }));
        items.push({ id: "history-subtask", title: "Assignment history subtask", sequence: 5, type: "Subtask", parentId: "chosen",
            sprint: "Sprint 1", status: "To do" });
        const sprints = [{ name: "Sprint 1", status: "PLANNED" }];
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify({ items, sprints }));
    }, { pmEmail, developerEmail, otherDeveloper });

    const chosen = (page) => page.getByRole("button", { name: "BD-1 New assignment", exact: true });
    const close = (page) => page.getByRole("button", { name: "Close work item" }).click();
    const savedItems = () => pm.evaluate((email) => JSON.parse(
        localStorage.getItem(`devsphere.demo.backlog:${email}:backlog-demo`),
    ).items, pmEmail);
    await pm.goto(projectRoute);
    await chosen(pm).click();
    const details = pm.getByRole("dialog");
    const menu = details.getByRole("group", { name: "Choose assignee" });
    const activity = details.locator("summary").filter({ hasText: "Activity" });
    const activityPanel = activity.locator("..");
    const changes = activityPanel.getByRole("listitem").filter({ hasText: "Assignee changed" });
    await activity.click();
    await expect(activityPanel.getByText("No activity yet.", { exact: true })).toBeVisible();
    await expect(activityPanel.getByText("Progress updates", { exact: true })).toHaveCount(0);
    await details.getByRole("button", { name: "Assignee: Unassigned", exact: true }).click();
    await expect(menu.getByRole("button", { name: /Project lead|Inactive Dev|Client contact/ })).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "Sam", exact: true })).toBeVisible();
    await expect(menu.getByRole("button", { name: `Alex Nguyen ${otherDeveloper}` })).toBeVisible();
    await menu.getByRole("button", { name: `Alex Nguyen ${developerEmail}` }).click();
    await expect(details.getByRole("button", { name: "Assignee: Alex Nguyen", exact: true })).toBeVisible();
    await expect.poll(savedItems).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "chosen", assigneeId: "dev-a" }),
        expect.objectContaining({ id: "legacy", assigneeId: "dev-c" }),
    ]));
    await expect(changes).toHaveCount(1);
    await expect(changes.first().getByText("Unassigned", { exact: true })).toBeVisible();
    await expect(changes.first().getByText(`Alex Nguyen (${developerEmail})`, { exact: true })).toBeVisible();
    await expect(changes.first().getByText("AN", { exact: true })).toHaveCSS("background-color", "rgb(251, 191, 36)");
    await expect(changes.first()).toContainText("Changed by Project lead");
    await expect(changes.first().locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T.*Z$/);
    await expect(activityPanel.getByText("No activity yet.", { exact: true })).toHaveCount(0);
    await expect(activityPanel.getByText("Progress updates", { exact: true })).toHaveCount(0);
    await close(pm);
    await pm.getByText("Filters", { exact: true }).click();
    await pm.getByRole("checkbox", { name: `Alex Nguyen ${developerEmail}` }).check();
    await expect(chosen(pm)).toBeVisible();
    await expect(pm.getByRole("button", { name: "BD-2 Other assignment", exact: true })).toHaveCount(0);
    await expect(pm.getByRole("button", { name: "BD-3 Ambiguous legacy assignment", exact: true })).toHaveCount(0);

    const developer = await context.newPage();
    await signIn(developer, otherDeveloper);
    await developer.goto(projectRoute);
    await chosen(developer).click();
    await expect(developer.getByRole("button", { name: /^Assignee:/ })).toHaveCount(0);
    await expect(developer.getByRole("button", { name: "Start", exact: true })).toHaveCount(0);
    await close(developer);
    await developer.getByRole("button", { name: "Assigned to me" }).click();
    await expect(developer.getByRole("button", { name: "BD-2 Other assignment", exact: true })).toBeVisible();
    await expect(chosen(developer)).toHaveCount(0);
    await expect(developer.getByRole("button", { name: "BD-3 Ambiguous legacy assignment", exact: true })).toHaveCount(0);
    const assignee = await context.newPage();
    await signIn(assignee, developerEmail);
    await assignee.goto(projectRoute);
    await assignee.getByRole("button", { name: "Assigned to me" }).click();
    await chosen(assignee).click();
    await expect(assignee.getByRole("button", { name: "Start", exact: true })).toBeEnabled();

    await pm.reload();
    const assignmentRow = pm.getByRole("row").filter({ has: chosen(pm) });
    const rowPicker = assignmentRow.getByRole("button", { name: "Change assignee for BD-1: Alex Nguyen", exact: true });
    const rowOptions = assignmentRow.getByRole("group", { name: "Choose assignee" });
    await rowPicker.click();
    await rowOptions.getByRole("button", { name: `Alex Nguyen ${otherDeveloper}`, exact: true }).click();
    await expect.poll(async () => (await savedItems()).find(({ id }) => id === "chosen").assigneeId).toBe("dev-b");
    await rowPicker.click();
    await rowOptions.getByRole("button", { name: `Alex Nguyen ${otherDeveloper}`, exact: true }).click();
    await expect(rowOptions).toBeHidden();
    await chosen(pm).click();
    await details.getByRole("button", { name: "Assignee: Alex Nguyen", exact: true }).click();
    await menu.getByRole("button", { name: "Unassigned", exact: true }).click();
    await expect(details.getByRole("button", { name: "Assignee: Unassigned", exact: true })).toBeVisible();
    await close(pm);
    await pm.reload();
    await chosen(pm).click();
    await activity.click();
    await expect(changes).toHaveCount(3);
    await expect(changes.nth(0).getByText(`Alex Nguyen (${otherDeveloper})`, { exact: true })).toBeVisible();
    await expect(changes.nth(0).getByText("Unassigned", { exact: true })).toBeVisible();
    const reassignment = changes.nth(1);
    await expect(reassignment.getByText(`Alex Nguyen (${developerEmail})`, { exact: true })).toBeVisible();
    await expect(reassignment.getByText(`Alex Nguyen (${otherDeveloper})`, { exact: true })).toBeVisible();
    const avatars = reassignment.getByText("AN", { exact: true });
    await expect(avatars).toHaveCount(2);
    await expect(avatars.nth(0)).toHaveCSS("background-color", "rgb(251, 191, 36)");
    await expect(avatars.nth(1)).toHaveCSS("background-color", "rgb(125, 211, 252)");
    await expect(changes.nth(2).getByText("Unassigned", { exact: true })).toBeVisible();
    await expect(changes.nth(2).getByText(`Alex Nguyen (${developerEmail})`, { exact: true })).toBeVisible();
    const assignmentHistory = (await savedItems()).find(({ id }) => id === "chosen").assignmentHistory;
    expect(assignmentHistory.map(({ actorId, fromAssignee, toAssignee }) =>
        [actorId, fromAssignee?.id ?? null, toAssignee?.id ?? null])).toEqual([
        ["lead", null, "dev-a"], ["lead", "dev-a", "dev-b"], ["lead", "dev-b", null],
    ]);

    await details.getByRole("button", { name: "Change assignee for BD-5: Unassigned", exact: true }).click();
    await menu.getByRole("button", { name: "Sam", exact: true }).click();
    await details.getByRole("button", { name: "Assignment history subtask", exact: true }).click();
    await activity.click();
    await expect(changes).toHaveCount(1);
    await expect(changes.first().getByText("Unassigned", { exact: true })).toBeVisible();
    await expect(changes.first().getByText("Sam", { exact: true })).toBeVisible();
    await close(pm);

    await pm.getByRole("button", { name: "BD-4 Unique legacy assignment", exact: true }).click();
    await activity.click();
    await expect(activityPanel.getByText("Progress updates", { exact: true })).toBeVisible();
    await expect(activityPanel.getByText("Sam updated progress", { exact: true })).toBeVisible();
    await expect(activityPanel.getByText("No activity yet.", { exact: true })).toHaveCount(0);
});

test("demo Developer can find a sample Subtask without workspace setup", async ({ page }) => {
    await signIn(page, "minh.dev@example.com");
    await expect(page.getByRole("link", { name: "Open project for DevSphere Developer Demo" })).toBeVisible();
    await page.goto("/w/devsphere-dev-demo/projects?section=backlog");
    const filter = page.getByRole("button", { name: "Assigned to me" });
    const exampleTask = page.getByRole("button", { name: /SCRUM-3 Build invitation card/ });
    const otherTask = page.getByRole("button", { name: /SCRUM-7 Verify email addresses/ });
    const search = page.getByRole("searchbox", { name: "Search work items" });
    const subtaskTitle = "Add Accept and Decline actions";

    await expect(page.getByRole("button", { name: "Create sprint" })).toHaveCount(0);
    await expect(otherTask).toBeVisible();
    await expect(exampleTask).toBeVisible();
    const parentRow = page.getByRole("row").filter({ has: exampleTask });
    const originalRow = await parentRow.boundingBox();

    await search.fill(subtaskTitle);
    await expect(exampleTask).toBeVisible();
    await expect(otherTask).toHaveCount(0);
    await expect(page.getByRole("row").filter({ hasText: subtaskTitle })).toHaveCount(0);
    expect((await parentRow.boundingBox()).width).toBe(originalRow.width);

    await search.fill("SCRUM-4");
    await expect(exampleTask).toBeVisible();
    const filters = page.locator("summary").filter({ hasText: "Filters" });
    await filters.click();
    const filterFields = page.getByRole("group", { name: "Filter fields" });
    await filterFields.getByRole("button", { name: "Work type", exact: true }).click();
    await page.getByRole("checkbox", { name: "Subtask", exact: true }).check();
    await filterFields.getByRole("button", { name: "Status", exact: true }).click();
    await page.getByRole("checkbox", { name: "To do", exact: true }).check();
    await expect(exampleTask).toBeVisible();
    await page.getByRole("checkbox", { name: "To do", exact: true }).uncheck();
    await page.getByRole("checkbox", { name: "In progress", exact: true }).check();
    await expect(exampleTask).toHaveCount(0);
    await page.getByRole("button", { name: "Clear all", exact: true }).click();
    await filters.press("Escape");
    await search.clear();

    await filter.click();
    await expect(otherTask).toHaveCount(0);
    await expect(exampleTask).toBeVisible();
    await exampleTask.click();
    const details = page.getByRole("dialog");
    await details.getByRole("button", { name: subtaskTitle, exact: true }).click();
    const start = details.getByRole("button", { name: "Start", exact: true });
    const reportBlocker = details.getByRole("button", { name: "Report blocker", exact: true });
    await page.mouse.move(0, 0);
    await expect(start.locator("svg")).toHaveCSS("width", "14px");
    await expect(reportBlocker.locator("svg")).toHaveCSS("width", "14px");
    const actionsBox = await start.locator("..").boundingBox();
    const startBox = await start.boundingBox();
    const blockerBox = await reportBlocker.boundingBox();
    expect(blockerBox.x + blockerBox.width).toBeCloseTo(actionsBox.x + actionsBox.width, 0);
    expect(startBox.y).toBe(blockerBox.y);
    expect(startBox.height).toBe(blockerBox.height);
    await expect(start).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(start).toHaveCSS("border-radius", "8px");
    await expect(reportBlocker).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(reportBlocker).toHaveCSS("border-radius", "8px");
    await reportBlocker.hover();
    await expect(reportBlocker).toHaveCSS("background-color", "rgb(54, 54, 55)");
    await reportBlocker.click();
    const reason = details.getByRole("textbox", { name: "Reason", exact: true });
    const sendReport = details.getByRole("button", { name: "Send report", exact: true });
    await expect(reason).toBeFocused();
    await expect(start).toHaveCount(0);
    await expect(reportBlocker).toHaveCount(0);
    await expect(sendReport).toBeDisabled();
    await reason.fill("  ");
    await expect(sendReport).toBeDisabled();
    await reason.fill("Waiting for a test mailbox");
    await expect(sendReport).toBeEnabled();
    await expect(sendReport).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await details.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(reportBlocker).toBeFocused();
    await reportBlocker.click();
    await expect(reason).toHaveValue("");
    await details.getByRole("button", { name: "Related work item: Select a work item", exact: true }).click();
    const options = details.getByRole("group", { name: "Choose related work item" });
    await expect(options.getByRole("button", { name: /SCRUM-1 ·/ }).locator("svg")).toHaveCSS("color", "rgb(242, 127, 153)");
    const story = options.getByRole("button", { name: /SCRUM-2 ·/ });
    await expect(story.locator("svg")).toHaveCSS("color", "rgb(155, 212, 83)");
    await expect(options.getByRole("button", { name: /SCRUM-3 ·/ }).locator("svg")).toHaveCSS("color", "rgb(45, 212, 191)");
    await story.click();
    const selected = details.getByRole("button", { name: /Related work item: SCRUM-2 ·/ });
    await expect(selected.locator("svg").first()).toHaveCSS("color", "rgb(155, 212, 83)");
    await details.getByRole("button", { name: "Close work item" }).click();

    await filter.click();
    const productBacklog = page.getByRole("region", { name: "Product Backlog" });
    const epic = productBacklog.getByRole("button", { name: "SCRUM-1 Workspace collaboration", exact: true });
    const storyRow = productBacklog.getByRole("button", { name: "SCRUM-2 Manage workspace invitations", exact: true });
    const task = productBacklog.getByRole("button", { name: "SCRUM-5 Handle expired invitations", exact: true });
    await expect(task).toBeVisible();
    expect((await storyRow.boundingBox()).x).toBe((await epic.boundingBox()).x);
    expect((await task.boundingBox()).x).toBe((await epic.boundingBox()).x);
    await epic.click();
    await details.getByRole("button", { name: "SCRUM-2 Manage workspace invitations", exact: true }).click();
    await expect(details.getByRole("heading", { name: /SCRUM-2.*Story/ })).toBeVisible();
    await details.getByRole("button", { name: "SCRUM-5 Handle expired invitations", exact: true }).click();
    await expect(details.getByRole("heading", { name: /SCRUM-5.*Task/ })).toBeVisible();
    await details.getByRole("button", { name: "Back to Story SCRUM-2", exact: true }).click();
    await details.getByRole("button", { name: "Back to Epic SCRUM-1", exact: true }).click();
    await expect(details.getByRole("heading", { name: /SCRUM-1.*Epic/ })).toBeVisible();
});

test("Developer demo prepares SCRUM-5 for PR reuse in a saved Backlog", async ({ page }) => {
    await signIn(page, "minh.dev@example.com");
    await page.evaluate(() => {
        sessionStorage.setItem("devsphere.demo.backlog:minh.dev@example.com:devsphere-dev-demo", JSON.stringify({
            items: [
                { id: "5", sequence: 5, type: "Task", title: "Handle expired invitations", status: "To do" },
                { id: "empty-bug", sequence: 41, type: "Bug", title: "Empty checklist", status: "To do" },
                { id: "code-bug", sequence: 42, type: "Bug", title: "Code handoff only", status: "To do", definitionOfDone: "code" },
            ],
            sprints: [],
        }));
    });
    await page.goto("/w/devsphere-dev-demo/projects?section=backlog");
    const details = page.getByRole("dialog");
    const search = page.getByRole("searchbox", { name: "Search work items" });
    await search.fill("SCRUM-41");
    await page.getByRole("button", { name: "SCRUM-41 Empty checklist", exact: true }).click();
    await expect(details.getByText("No criteria yet.", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await search.fill("SCRUM-42");
    await page.getByRole("button", { name: "SCRUM-42 Code handoff only", exact: true }).click();
    await expect(details.getByRole("group", { name: "What to submit", exact: true })).toContainText("Code");
    await expect(details.getByText("No criteria yet.", { exact: true })).toHaveCount(0);
    await expect(details.getByRole("group", { name: "What to submit", exact: true })
        .getByText("A merged pull request and passing required checks are needed before review.", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await search.fill("SCRUM-5");
    const sampleTask = page.getByRole("button", { name: "SCRUM-5 Handle expired invitations", exact: true });
    await sampleTask.click();
    const requirements = details.getByRole("group", { name: "What to submit", exact: true });
    const kind = requirements.getByText("Code", { exact: true });
    await expect(kind).toBeVisible();
    const alignment = await kind.evaluate((badge) => {
        const captionBox = badge.previousElementSibling.getBoundingClientRect();
        const badgeBox = badge.getBoundingClientRect();
        return {
            gap: badgeBox.left - captionBox.right,
            centerOffset: badgeBox.y + badgeBox.height / 2 - (captionBox.y + captionBox.height / 2),
        };
    });
    expect(alignment.gap).toBeCloseTo(8, 0);
    expect(alignment.centerOffset).toBeCloseTo(0, 0);
    const criterion = details.locator("summary").filter({ hasText: "Expired invitation links are rejected" });
    await expect(criterion).toContainText("Waiting for review");
    await expect(criterion.getByText("01", { exact: true })).toHaveCount(0);
    await expect(criterion).not.toContainText("Pull request · 1");
    await criterion.click();
    const evidence = criterion.locator("..");
    await expect(evidence.getByRole("link", { name: "devsphere/demo #42", exact: true }))
        .toHaveAttribute("href", "https://github.com/devsphere/demo/pull/42");
    await expect(evidence.getByText("Minh Tran", { exact: true })).toBeVisible();
    await evidence.getByRole("button", { name: "Add evidence", exact: true }).click();
    await expect(evidence.getByRole("textbox", { name: "Pull request URL" })).toBeVisible();
    const cancelEvidence = evidence.getByRole("button", { name: "Cancel", exact: true });
    const saveEvidence = evidence.getByRole("button", { name: "Save", exact: true });
    await expect(cancelEvidence).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(saveEvidence).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await cancelEvidence.click();
    const review = details.getByRole("button", { name: "Send for review", exact: true });
    const blocker = details.getByRole("button", { name: "Report blocker", exact: true });
    const github = details.getByRole("region", { name: "GitHub & CI" });
    const githubHeading = details.locator("summary").filter({ hasText: /^GitHub & CI/ });
    await expect(githubHeading).toBeVisible();
    await expect(github).toBeHidden();
    await expect(details.getByRole("button", { name: "View GitHub & CI", exact: true })).toHaveCount(0);
    await githubHeading.click();
    await expect(githubHeading.getByText("Demo", { exact: true })).toHaveCount(0);
    await expect(review).toBeDisabled();
    await github.getByRole("button", { name: "Link PR", exact: true }).click();
    await github.getByRole("button", { name: "Attached PR: Select a pull request", exact: true }).click();
    await github.getByRole("group", { name: "Choose attached pr" }).getByRole("button", { name: "devsphere/demo #42", exact: true }).click();
    await expect(github.getByRole("textbox", { name: "Pull request URL" })).toHaveValue("https://github.com/devsphere/demo/pull/42");
    await github.getByRole("button", { name: "Save", exact: true }).click();
    await expect(github.getByText("1/3 checks passed", { exact: true })).toBeVisible();
    await expect(review).toBeDisabled();
    await expect(github.getByText("3/3 checks passed", { exact: true })).toBeVisible();
    await expect(review).toBeEnabled();
    await page.mouse.move(0, 0);
    await expect(review).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(review).toHaveCSS("border-radius", "8px");
    await expect(review.locator("svg")).toHaveCSS("width", "14px");
    expect((await review.boundingBox()).height).toBe((await blocker.boundingBox()).height);
    await review.click();
    const submission = details.getByRole("region", { name: "Task review" }).locator("form");
    await expect(submission.getByRole("link", { name: "devsphere/demo #42", exact: true }))
        .toHaveAttribute("href", "https://github.com/devsphere/demo/pull/42");
    await submission.getByRole("button", { name: "Send to PM", exact: true }).click();
    await expect(details.getByText("In review", { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole("searchbox", { name: "Search work items" }).fill("SCRUM-5");
    await sampleTask.click();
    await expect(details.getByText("In review", { exact: true })).toBeVisible();
    await expect(details.getByText("Demo · Required checks passed at submission.", { exact: true })).toHaveCount(0);
    await githubHeading.click();
    await github.getByText("3/3 checks passed", { exact: true }).click();
    await expect(github.getByText("Technical checks passed", { exact: true })).toBeVisible();
});

test("DevSphere shares a ready-to-review dependency sample with the demo Developer", async ({ page: pm, context }) => {
    const backlog = "/w/devsphere/projects?section=backlog";
    await signIn(pm, pmEmail);
    await pm.evaluate((email) => {
        sessionStorage.setItem(`devsphere.demo.backlog:${email}:devsphere`, JSON.stringify({
            items: [{ id: "5", sequence: 5, type: "Task", title: "Handle expired invitations", status: "To do", assignee: "Linh Pham" }],
            sprints: [],
        }));
    }, pmEmail);
    await pm.goto(backlog);
    const prerequisite = (page) => page.getByRole("button", { name: /^SCRUM-\d+ Prepare invitation API$/ });
    await pm.getByRole("searchbox", { name: "Search work items" }).fill("Prepare invitation API");
    await expect(prerequisite(pm)).toBeVisible();

    const developer = await context.newPage();
    await signIn(developer, "minh.dev@example.com");
    await developer.goto(`${backlog}&task=5`);
    const details = developer.getByRole("dialog");
    const start = details.getByRole("button", { name: "Start", exact: true });
    await expect(start).toBeDisabled();
    await expect(details.getByText("Waiting on 1", { exact: true })).toBeVisible();
    await expect(details.getByRole("button", { name: /Prepare invitation API In review/ })).toBeVisible();

    await pm.goto(`${backlog}&task=devsphere-dependency-sample-invitation-api`);
    const pmDetails = pm.getByRole("dialog");
    await expect(pmDetails.getByText("In review", { exact: true })).toBeVisible();
    const approve = pmDetails.getByRole("button", { name: "Approve task", exact: true });
    const sendBack = pmDetails.getByRole("button", { name: "Send back", exact: true });
    await pm.mouse.move(0, 0);
    await expect(approve).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(approve).toHaveCSS("border-radius", "8px");
    await expect(sendBack).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(sendBack).toHaveCSS("border-radius", "8px");
    await expect(approve.locator("svg")).toHaveCSS("width", "14px");
    await expect(sendBack.locator("svg")).toHaveCSS("width", "14px");
    await approve.click();
    await expect(details.getByRole("button", { name: /Prepare invitation API Done/ })).toBeVisible();
    await expect(start).toBeEnabled();
    await start.click();
    await expect(details.getByText("In progress", { exact: true })).toBeVisible();
    await pm.reload();
    await expect(pmDetails.getByText("Done", { exact: true })).toBeVisible();
});

test("PM creates the allowed child type in details while Backlog rows stay flat", async ({ page: pm, context }) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await pm.evaluate(({ pmEmail, developerEmail, parentItems }) => {
        const slug = "backlog-demo";
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Backlog Demo", ownerEmail: pmEmail, createdBy: "pm", status: "ACTIVE" },
            project: { name: "Backlog Demo", projectKey: "BD", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "pm", status: "ACCEPTED" } },
            members: [
                { id: pmEmail, email: pmEmail, displayName: "pm", role: "Owner", status: "ACTIVE" },
                { id: developerEmail, email: developerEmail, displayName: "an", role: "Member", projectRole: "Developer", status: "ACTIVE" },
            ],
        }]));
        const inSprint = [...parentItems, { id: "unrelated", type: "Task", title: "Unrelated sprint task" }]
            .map((item, index) => ({ ...item, sequence: index + 1, sprint: "Sprint 2", status: "To do", assignee: "pm" }));
        const proof = [{ id: "checked", kind: "MANUAL", value: "End-to-end check result", actor: "an" }];
        const items = [...inSprint, {
            id: "assigned", sequence: 5, type: "Task", title: "My backlog task", status: "To do", assignee: "an",
        }, {
            id: "story-checks", sequence: 6, type: "Subtask", title: "Check the email flow",
            parentId: "story", status: "In review", sprint: "Sprint 2", assignee: "an",
            acceptanceCriteria: [
                { id: "verified", description: "Check delivery", kind: "MANUAL", evidence: proof, decision: "Verified" },
                { id: "missing", description: "Check retries", kind: "CI_TEST", evidence: [] },
                { id: "waiting", description: "Check links", kind: "MANUAL", evidence: proof },
                { id: "failed", description: "Check expiry", kind: "MANUAL", evidence: proof, decision: "Not met" },
            ],
        }, {
            id: "epic-checks", sequence: 7, type: "Subtask", title: "Legacy Epic Subtask",
            parentId: "epic", status: "To do", sprint: "Sprint 2",
            acceptanceCriteria: [{ id: "legacy", description: "Check account access", kind: "MANUAL", evidence: [] }],
        }, {
            id: "other-sprint-task", sequence: 8, type: "Task", title: "Work from another developer",
            status: "To do", sprint: "Sprint 1", assignee: "pm",
        }];
        const sprints = [{ name: "Sprint 1", status: "PLANNED" }, { name: "Sprint 2", status: "ACTIVE" }, { name: "Sprint 3", status: "PLANNED" }];
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify({ items, sprints }));
    }, { pmEmail, developerEmail, parentItems });

    await pm.goto(projectRoute);
    await expect(pm.getByRole("button", { name: "Create sprint" })).toBeVisible();
    await expect(pm.getByRole("button", { name: "Assigned to me" })).toHaveCount(0);
    const storyRow = pm.getByRole("row", { name: /BD-2 Verify email/ });
    await expect(storyRow.getByText("To do", { exact: true })).toBeVisible();
    await expect(storyRow.getByRole("button", { name: /^Status for BD-2:/ })).toHaveCount(0);
    const epic = pm.getByRole("button", { name: "BD-1 Account security", exact: true });
    const story = pm.getByRole("button", { name: "BD-2 Verify email", exact: true });
    const task = pm.getByRole("button", { name: "BD-3 Test email verification", exact: true });
    await expect(epic).toBeVisible();
    await expect(task).toBeVisible();
    expect((await story.boundingBox()).x).toBe((await epic.boundingBox()).x);
    expect((await task.boundingBox()).x).toBe((await epic.boundingBox()).x);
    await expect(pm.getByRole("button", { name: /Collapse Account security|Expand Account security/ })).toHaveCount(0);

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(projectRoute);
    const assignedFilter = developer.getByRole("button", { name: "Assigned to me" });
    await expect(assignedFilter).toHaveAttribute("aria-pressed", "false");
    const unrelatedItem = developer.getByRole("button", { name: /Unrelated sprint task/ });
    await expect(unrelatedItem).toBeVisible();
    const otherSprint = developer.getByRole("region", { name: "Sprint 1", exact: true });
    const ownSprint = developer.getByRole("region", { name: "Sprint 2", exact: true });
    const emptySprint = developer.getByRole("region", { name: "Sprint 3", exact: true });
    await otherSprint.getByRole("button", { name: /^Sprint 1 Planned/ }).click();
    await expect(emptySprint).toBeVisible();
    const columns = await ownSprint.getByRole("columnheader").allTextContents();
    await assignedFilter.click();
    await expect(assignedFilter).toHaveAttribute("aria-pressed", "true");
    await expect(otherSprint).toBeHidden();
    await expect(emptySprint).toBeHidden();
    await expect(developer.getByRole("button", { name: /My backlog task/ })).toBeVisible();
    await expect(developer.getByRole("button", { name: /Account security/ })).toHaveCount(0);
    await expect(ownSprint.getByRole("columnheader")).toHaveText(columns);
    await expect(ownSprint.getByRole("group", { name: "Work items by status" })).toContainText("In review: 1");
    await expect(ownSprint.getByRole("button", { name: "BD-2 Verify email", exact: true })).toBeVisible();
    await expect(ownSprint.getByRole("row", { name: /Check the email flow/ })).toHaveCount(0);
    const search = developer.getByRole("searchbox", { name: "Search work items" });
    await search.fill("Check the email flow");
    await expect(ownSprint.getByRole("button", { name: "BD-2 Verify email", exact: true })).toBeVisible();
    await search.fill("does not match a sprint item");
    await expect(ownSprint).toBeHidden();
    await search.clear();

    const filters = developer.locator("summary").filter({ hasText: "Filters" });
    await filters.click();
    await developer.getByRole("button", { name: "Sprint", exact: true }).click();
    const sprintOptions = developer.getByRole("group", { name: "Sprint options" });
    await expect(sprintOptions.getByRole("checkbox")).toHaveCount(1);
    await expect(sprintOptions.getByRole("checkbox", { name: "Sprint 2", exact: true })).toBeVisible();
    await filters.click();
    await assignedFilter.click();
    await expect(emptySprint).toBeVisible();
    await expect(otherSprint.getByRole("button", { name: /^Sprint 1 Planned/ })).toHaveAttribute("aria-expanded", "false");
    await expect(unrelatedItem).toBeVisible();

    const pmDetails = pm.getByRole("dialog");
    const developerDetails = developer.getByRole("dialog");
    const acceptance = (details) => details.locator("summary").filter({ hasText: "Review checklist" });
    const summaries = (details) => acceptance(details).locator("..").getByRole("listitem");
    const draft = pmDetails.getByRole("group", { name: "New acceptance criterion" }).getByPlaceholder("Describe what must be true");
    const criterionText = "Verify Task behavior";
    const childTypes = { Epic: "Story", Story: "Task", Task: "Subtask" };
    const addChildButton = (details) => details.getByRole("button", { name: /^Add (Story|Task|Subtask)$/ });
    for (const item of parentItems) {
        const childType = childTypes[item.type];
        const childTitle = `New ${childType} for ${item.title}`;
        const addLabel = `Add ${childType}`;
        await pm.getByRole("button", { name: new RegExp(`BD-\\d+ ${item.title}$`) }).click();
        if (item.type === "Story") {
            await expect(pmDetails.getByText("To do", { exact: true })).toBeVisible();
            await expect(pmDetails.getByRole("button", { name: /^Status:/ })).toHaveCount(0);
            const summary = summaries(pmDetails);
            await expect(summary).toHaveCount(1);
            for (const text of ["BD-6 · Check the email flow", "1 of 4 passed", "1 Needs evidence", "1 Waiting for review", "1 Failed"]) {
                await expect(summary).toContainText(text);
            }
            await expect(pmDetails.getByText("Show the confirmation screen", { exact: true })).toHaveCount(0);
            await expect(pmDetails.getByText("End-to-end check result", { exact: true })).toHaveCount(0);
        }
        if (item.type === "Task") {
            await expect(draft).toHaveValue("");
            await draft.fill(criterionText);
            await pmDetails.getByRole("button", { name: "Evidence type: Manual check" }).click();
            await pmDetails.getByRole("button", { name: "Test report", exact: true }).click();
            const criterionRow = pmDetails.locator("summary").filter({ hasText: criterionText });
            await expect(criterionRow).toContainText("Needs evidence");
            await criterionRow.getByRole("button", { name: criterionText, exact: true }).click();
            await expect(criterionRow.locator("..").getByRole("button", { name: "Evidence type: Test report" })).toBeVisible();
            await expect(draft).toHaveValue("");
        } else {
            await expect(draft).toHaveCount(0);
        }
        const linkedSections = pmDetails.locator("summary").filter({ hasText: /^(Tasks|Stories)/ });
        await expect(linkedSections).toHaveCount(item.type === "Task" ? 0 : 1);
        if (item.type === "Epic") {
            await expect(pmDetails.getByRole("button", { name: /^Parent / })).toHaveCount(0);
        } else {
            await expect(pmDetails.getByRole("button", { name: item.type === "Story" ? /^Parent Epic:/ : /^Parent Story:/ })).toBeVisible();
        }
        await expect(addChildButton(pmDetails)).toHaveText(addLabel);
        await addChildButton(pmDetails).click();
        await expect(pmDetails.getByRole("button", { name: /^Work type:/ })).toHaveCount(0);
        const childInput = pmDetails.getByRole("textbox", { name: `${childType} title` });
        await childInput.fill(childTitle);
        await childInput.press("Enter");
        const childButton = (details) => details.getByRole("button", { name: childType === "Subtask" ? childTitle : new RegExp(childTitle) });
        await childButton(pmDetails).click();
        await expect(pmDetails.getByRole("heading", { name: /BD-\d+/ })).toContainText(childType);
        if (childType === "Subtask") await expect(addChildButton(pmDetails)).toHaveCount(0);
        await pmDetails.getByRole("button", { name: new RegExp(`Back to ${item.type}`) }).click();
        await pmDetails.getByRole("button", { name: "Close work item" }).click();
        const childRow = pm.getByRole("row", { name: new RegExp(childTitle) });
        if (childType === "Subtask") {
            await expect(childRow).toHaveCount(0);
        } else {
            const childRowButton = childRow.getByRole("button", { name: new RegExp(childTitle) });
            await expect(childRowButton).toBeVisible();
            const parentRowButton = pm.getByRole("row", { name: new RegExp(`BD-\\d+ ${item.title}`) }).getByRole("button", { name: new RegExp(`BD-\\d+ ${item.title}$`) });
            expect((await childRowButton.boundingBox()).x).toBe((await parentRowButton.boundingBox()).x);
        }

        const parentButton = developer.getByRole("button", { name: new RegExp(`BD-\\d+ ${item.title}$`) });
        const parentRow = developer.getByRole("row").filter({ has: parentButton });
        await expect(parentRow.getByRole("img", { name: "pm", exact: true })).toBeVisible();
        await parentButton.click();
        await expect(addChildButton(developerDetails)).toHaveCount(0);
        if (item.type === "Task") {
            await expect(developerDetails.locator("summary").filter({ hasText: criterionText })).toContainText("Needs evidence");
        } else {
            await expect(summaries(developerDetails)).toHaveCount(1);
            await expect(summaries(developerDetails)).toContainText(item.type === "Story" ? "1 of 4 passed" : "0 of 1 passed");
        }
        await expect(developerDetails.getByPlaceholder("Describe what must be true")).toHaveCount(0);
        await childButton(developerDetails).click();
        await expect(developerDetails.getByRole("button", { name: `Back to ${item.type} BD-${parentItems.indexOf(item) + 1}` })).toBeVisible();
        await developerDetails.getByRole("button", { name: "Close work item" }).click();
    }

    const productBacklog = pm.getByRole("button", { name: "Backlog", exact: true });
    if (await productBacklog.getAttribute("aria-expanded") === "false") await productBacklog.click();
    await pm.getByRole("button", { name: /My backlog task/ }).click();
    await pmDetails.getByRole("button", { name: "Add Subtask", exact: true }).click();
    const backlogSubtask = pmDetails.getByRole("textbox", { name: "Subtask title" });
    await backlogSubtask.fill("Verify backlog delivery");
    await backlogSubtask.press("Enter");
    await expect(pmDetails.getByRole("button", { name: "Verify backlog delivery", exact: true })).toBeVisible();
    await pmDetails.getByRole("button", { name: "Close work item" }).click();
    await expect(pm.getByRole("row", { name: /Verify backlog delivery/ })).toHaveCount(0);
    await assignedFilter.click();
    await expect(unrelatedItem).toHaveCount(0);
    await developer.reload();
    await expect(assignedFilter).toHaveAttribute("aria-pressed", "false");
    await expect(unrelatedItem).toBeVisible();

    await pm.goto(projectRoute.replace("section=backlog", "section=board"));
    await pm.getByRole("button", { name: /^Account security/ }).click();
    await expect(summaries(pmDetails)).toHaveCount(1);
    await expect(summaries(pmDetails)).toContainText("Legacy Epic Subtask");
    await expect(summaries(pmDetails)).toContainText("1 Needs evidence");
    await pmDetails.getByRole("button", { name: "Close work item" }).click();
    await pm.getByRole("button", { name: /^Verify email/ }).click();
    await expect(summaries(pmDetails)).toHaveCount(1);
    await expect(summaries(pmDetails)).toContainText("BD-6 · Check the email flow");
    await expect(summaries(pmDetails)).toContainText("1 of 4 passed");
    await expect(draft).toHaveCount(0);
    await pmDetails.getByRole("button", { name: "Check the email flow", exact: true }).click();
    await pmDetails.locator("summary").filter({ hasText: "Check delivery" }).click();
    await expect(pmDetails.getByText("End-to-end check result", { exact: true }).first()).toBeVisible();
    const savedItems = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:backlog-demo`)).items, pmEmail);
    const savedStory = savedItems.find(({ id }) => id === "story");
    expect(savedStory.criteria).toBe(parentItems[1].criteria);
    expect(savedStory.acceptanceCriteria).toEqual(parentItems[1].acceptanceCriteria);
    for (const { id, type, title } of parentItems) {
        const childType = childTypes[type];
        expect(savedItems.find((item) => item.title === `New ${childType} for ${title}`)).toMatchObject({
            parentId: id, type: childType, sprint: "Sprint 2",
        });
    }
    expect(savedItems.find(({ title }) => title === "Verify backlog delivery")).toMatchObject({ parentId: "assigned", type: "Subtask", sprint: "" });
});

test("PM links and changes work item parents without nesting Backlog rows", async ({ page: pm, context }) => {
    test.setTimeout(90000);
    await signIn(pm, pmEmail);
    await pm.evaluate(({ pmEmail, developerEmail, parentItems }) => {
        const slug = "backlog-demo";
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Backlog Demo", ownerEmail: pmEmail, status: "ACTIVE" },
            project: { name: "Backlog Demo", projectKey: "BD", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "pm", status: "ACCEPTED" } },
            members: [
                { id: pmEmail, email: pmEmail, displayName: "pm", role: "Owner", status: "ACTIVE" },
                { id: developerEmail, email: developerEmail, displayName: "an", role: "Member", projectRole: "Developer", status: "ACTIVE" },
            ],
        }]));
        const items = [...parentItems,
            { id: "epic-2", type: "Epic", title: "Delivery improvements" },
            { id: "story-2", type: "Story", title: "Track delivery", parentId: "epic" },
            { id: "task-2", type: "Task", title: "Send delivery notifications", sprint: "Sprint 1" },
            { id: "subtask", type: "Subtask", title: "Check notification retries", parentId: "task", assigneeId: developerEmail },
            { id: "loose-story", type: "Story", title: "Unlinked delivery story" },
            { id: "closed-task", type: "Task", title: "Closed sprint task", sprint: "Closed Sprint" },
        ].map((item, index) => ({ ...item, sequence: index + 1, status: "To do" }));
        const sprints = [{ name: "Sprint 1", status: "ACTIVE" }, { name: "Closed Sprint", status: "COMPLETED" }];
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify({ items, sprints }));
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:other-project`, JSON.stringify({ items: [
            { id: "foreign-epic", type: "Epic", title: "Foreign Epic", sequence: 1 },
        ] }));
    }, { pmEmail, developerEmail, parentItems });
    await pm.goto(projectRoute);

    const details = pm.getByRole("dialog");
    const close = details.getByRole("button", { name: "Close work item" });
    async function selectParent(type, current, target, excluded = []) {
        await details.getByRole("button", { name: `Parent ${type}: ${current}`, exact: true }).click();
        const options = details.getByRole("group", { name: `Choose parent ${type.toLowerCase()}` });
        for (const text of excluded) await expect(options.getByRole("button", { name: text })).toHaveCount(0);
        const search = options.getByRole("searchbox", { name: `Search ${type.toLowerCase()} work items` });
        await search.fill(target);
        const choice = options.getByRole("button", { name: new RegExp(target) });
        await expect(choice.locator(`svg[data-type="${type}"]`)).toBeVisible();
        await choice.click();
        const selected = details.getByRole("button", { name: new RegExp(`^Parent ${type}:.*${target}`) });
        await expect(selected).toBeVisible();
        await expect(selected.locator(`svg[data-type="${type}"]`)).toBeVisible();
    }

    await pm.getByRole("button", { name: "BD-8 Unlinked delivery story", exact: true }).click();
    await selectParent("Epic", "No parent", "Delivery improvements", [/Foreign Epic/, /Track delivery/]);
    await close.click();
    await pm.getByRole("button", { name: "BD-2 Verify email", exact: true }).click();
    await selectParent("Epic", "BD-1 · Account security", "Delivery improvements");
    await close.click();
    await pm.getByRole("button", { name: "BD-3 Test email verification", exact: true }).click();
    await selectParent("Story", "BD-2 · Verify email", "Track delivery", [/Delivery improvements/, /Send delivery notifications/]);
    await details.getByRole("button", { name: "Check notification retries", exact: true }).click();
    await selectParent("Task", "BD-3 · Test email verification", "Send delivery notifications", [/Closed sprint task/, /Track delivery/]);
    await expect(details.getByRole("button", { name: "Back to Task BD-6", exact: true })).toBeVisible();
    await close.click();
    await pm.reload();
    const pmSearch = pm.getByRole("searchbox", { name: "Search work items" });
    await pmSearch.fill("Check notification retries");
    const sprint = pm.getByRole("region", { name: "Sprint 1", exact: true });
    await expect(sprint.getByRole("row", { name: /Send delivery notifications/ })).toBeVisible();
    await expect(pm.getByRole("row", { name: /Test email verification|Check notification retries/ })).toHaveCount(0);
    await sprint.getByRole("button", { name: /Send delivery notifications/ }).click();
    await details.getByRole("button", { name: "Check notification retries", exact: true }).click();
    await expect(details.getByRole("button", { name: "Parent Task: BD-6 · Send delivery notifications", exact: true })).toBeVisible();

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(projectRoute);
    await developer.getByRole("button", { name: "Assigned to me" }).click();
    await developer.getByRole("searchbox", { name: "Search work items" }).fill("Check notification retries");
    await expect(developer.getByRole("row", { name: /Send delivery notifications/ })).toBeVisible();
    await expect(developer.getByRole("row", { name: /Check notification retries/ })).toHaveCount(0);
    await developer.getByRole("button", { name: /Send delivery notifications/ }).click();
    const devDetails = developer.getByRole("dialog");
    await devDetails.getByRole("button", { name: "Check notification retries", exact: true }).click();
    await expect(devDetails.getByRole("button", { name: /^Parent Task:/ })).toHaveCount(0);
    await expect(devDetails.getByRole("button", { name: "BD-6 · Send delivery notifications", exact: true })).toBeVisible();

    const saved = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:backlog-demo`)).items, pmEmail);
    expect(saved.find(({ id }) => id === "loose-story").parentId).toBe("epic-2");
    expect(saved.find(({ id }) => id === "story").parentId).toBe("epic-2");
    expect(saved.find(({ id }) => id === "task").parentId).toBe("story-2");
    expect(saved.find(({ id }) => id === "subtask")).toMatchObject({ parentId: "task-2", sprint: "Sprint 1" });
});

test("PM checks individual Sprint capacity and acknowledges current warnings before starting", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(65000);
    const longEmail = "developer-with-a-long-email-for-the-available-hours-check@example.org";
    await signIn(pm, pmEmail);
    await pm.evaluate(({ pmEmail, developerEmail, longEmail }) => {
        const slug = "backlog-demo";
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Backlog Demo", ownerEmail: pmEmail, status: "ACTIVE" },
            project: { name: "Backlog Demo", projectKey: "BD", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "pm", status: "ACCEPTED" } },
            members: [
                { id: pmEmail, email: pmEmail, displayName: "pm", role: "Owner", status: "ACTIVE" },
                { id: developerEmail, email: developerEmail, displayName: "An Nguyen", role: "Member", projectRole: "Developer", status: "ACTIVE" },
                { id: "linh", email: "linh@example.com", displayName: "Linh Pham", role: "Member", projectRole: "Developer", status: "ACTIVE" },
                ...[
                    { id: "dev-com", email: "dev-assign@example.com", displayName: "dev-assign" },
                    { id: "dev-net", email: "dev-assign@example.net", displayName: "dev-assign" },
                    { id: "dev-alpha", email: longEmail, displayName: "Same domain" },
                    { id: "dev-beta", email: "beta@example.org", displayName: "Same domain" },
                ].map((member) => ({ ...member, role: "Member", projectRole: "Developer", status: "ACTIVE" })),
            ],
        }]));
        const sprint = { name: "Sprint 2", start: "2026-12-01T09:00", end: "2026-12-14T17:00", capacityHours: { [developerEmail]: 10 } };
        const items = [
            { id: "bug", type: "Bug", title: "Expired link bug", status: "In progress", estimate: "9", progress: { remainingHours: 4 }, assigneeId: developerEmail },
            { id: "carry", title: "Carry-over task", estimate: "8", progress: { remainingHours: 2 }, assigneeId: developerEmail },
            { id: "parent", title: "Notification flow", estimate: "10", assigneeId: developerEmail },
            { id: "child", title: "Notification details", type: "Subtask", parentId: "parent", estimate: "3", assigneeId: developerEmail },
            { id: "unassigned", title: "Unassigned task", estimate: "2" },
            { id: "missing", title: "Unestimated task", assigneeId: "linh" },
            { id: "finished", title: "Finished task", estimate: "100", status: "Done", assigneeId: developerEmail },
        ].map((item, index) => ({ type: "Task", status: "To do", sprint: sprint.name, sequence: index + 1, ...item }));
        items.push({ id: "backlog-task", type: "Task", status: "To do", sequence: 8, title: "My Product Backlog task", estimate: "2" });
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify({ items, sprints: [
            { name: "Older Sprint", status: "COMPLETED", summary: { done: [], unfinished: [{ id: "carry" }], points: 0 } }, sprint,
        ] }));
    }, { pmEmail, developerEmail, longEmail });

    await pm.goto(projectRoute);
    const sprint = pm.getByRole("region", { name: "Sprint 2", exact: true });
    const dialog = pm.getByRole("dialog");
    const available = dialog.getByRole("spinbutton", { name: "Available hours for An Nguyen" });
    const warnings = dialog.getByRole("region", { name: "Capacity warnings" });
    const closeWork = () => dialog.getByRole("button", { name: "Close work item" }).click();
    async function openAvailableHours() {
        await sprint.getByRole("button", { name: "Actions for Sprint 2" }).click();
        await sprint.getByRole("button", { name: "Set available hours", exact: true }).click();
    }

    await expect(sprint.getByText("Team capacity", { exact: true })).toHaveCount(0);
    await openAvailableHours();
    await expect(dialog.getByRole("heading", { name: "Available hours", exact: true })).toBeVisible();
    await expect(dialog.getByText(/^Sprint 2 · /)).toBeVisible();
    const hourInputs = await dialog.getByRole("spinbutton").all();
    const placements = await Promise.all(hourInputs.map((input) => input.boundingBox()));
    const rowSpacing = placements[1].y - placements[0].y;
    for (const [index, placement] of placements.entries()) {
        expect(placement.x).toBeCloseTo(placements[0].x);
        expect(placement.y - placements[0].y).toBeCloseTo(index * rowSpacing);
    }
    await expect(dialog.getByText(developerEmail, { exact: true })).toBeVisible();
    await expect(dialog.getByText("dev-assign@example.com", { exact: true })).toBeVisible();
    await expect(dialog.getByText("dev-assign@example.net", { exact: true })).toBeVisible();
    const wrappedEmail = dialog.getByText(longEmail, { exact: true });
    await expect(wrappedEmail).toBeVisible();
    expect(await wrappedEmail.evaluate((email) => {
        const lineHeight = Number.parseFloat(getComputedStyle(email).lineHeight);
        return email.clientHeight > lineHeight && email.clientWidth === email.scrollWidth;
    })).toBe(true);
    await expect(available).toHaveValue("10");
    await available.fill("-1");
    expect(await available.evaluate((input) => input.checkValidity())).toBe(false);
    await available.fill("8");
    await dialog.getByRole("button", { name: "Save hours", exact: true }).click();
    await expect(dialog).toBeHidden();

    const taskPicker = sprint.getByRole("button", { name: /^Change assignee for BD-5/ });
    await taskPicker.click();
    const taskOptions = sprint.getByRole("group", { name: "Choose assignee" });
    await expect(taskOptions.getByRole("button", { name: "An Nguyen", exact: true })).toHaveAccessibleDescription(/6 → 8 \/ 8 h/);
    await pm.keyboard.press("Escape");

    const backlog = pm.getByRole("region", { name: "Product Backlog" });
    await backlog.getByRole("button", { name: /My Product Backlog task/ }).click();
    const currentLoad = dialog.getByRole("status", { name: "Current Sprint capacity" });
    await expect(currentLoad).toHaveCount(0);
    await dialog.getByRole("button", { name: "Assignee: Unassigned" }).click();
    await expect(dialog.getByText("Add this work item to a Sprint to see projected capacity.")).toBeVisible();
    await pm.keyboard.press("Escape");
    await closeWork();

    await sprint.getByRole("button", { name: "Start Sprint", exact: true }).click();
    await expect(warnings).toContainText("1 estimate overlap needs a choice.");
    await dialog.getByText("Review overlapping estimates", { exact: true }).click();
    await dialog.getByRole("combobox", { name: "Count estimates for BD-3" }).selectOption("subtasks");
    await expect(warnings).toContainText("An Nguyen is over capacity by 1 h.");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    await sprint.getByRole("button", { name: /Expired link bug/ }).click();
    await expect(currentLoad).toHaveText("9 / 8 h · Over by 1 h");
    await dialog.getByRole("button", { name: "Assignee: An Nguyen" }).click();
    const bugOptions = dialog.getByRole("group", { name: "Choose assignee" });
    await expect(bugOptions.getByRole("button", { name: "An Nguyen", exact: true })).toHaveAccessibleDescription("9 / 8 h · Over by 1 h");
    await expect(bugOptions.getByRole("button", { name: "Linh Pham", exact: true })).toHaveAccessibleDescription("0 → 4 h · Hours not set");
    const duplicateOptions = bugOptions.getByRole("button", { name: /^dev-assign dev-assign@example\./ });
    await expect(duplicateOptions).toHaveCount(2);
    expect(await duplicateOptions.evaluateAll((options) => {
        const list = options[0].parentElement;
        return list.scrollWidth <= list.clientWidth && options.every((option) => {
            const row = option.getBoundingClientRect();
            const details = option.querySelectorAll("small");
            const capacity = details[1]?.getBoundingClientRect();
            const email = details[0]?.getBoundingClientRect();
            const nextRow = option.nextElementSibling?.getBoundingClientRect();
            return email && capacity && email.bottom <= capacity.top && capacity.bottom <= row.bottom
                && (!nextRow || row.bottom <= nextRow.top);
        });
    })).toBe(true);
    await pm.keyboard.press("Escape");
    await closeWork();

    await sprint.getByRole("button", { name: /Notification flow/ }).click();
    await expect(currentLoad).toHaveText("9 / 8 h · Over by 1 h");
    await dialog.getByRole("button", { name: /^Change assignee for BD-4/ }).click();
    await expect(dialog.getByRole("button", { name: "Linh Pham", exact: true })).toHaveAccessibleDescription("0 → 3 h · Hours not set");
    await pm.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Notification details", exact: true }).click();
    await expect(currentLoad).toHaveText("9 / 8 h · Over by 1 h");
    await closeWork();

    await pm.reload();
    await openAvailableHours();
    await expect(available).toHaveValue("8");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(projectRoute);
    await expect(developer.getByText("Team capacity", { exact: true })).toHaveCount(0);
    await expect(developer.getByRole("button", { name: "Start Sprint", exact: true })).toHaveCount(0);

    await sprint.getByRole("button", { name: "Start Sprint", exact: true }).click();
    await expect(warnings).toContainText("An Nguyen is over capacity by 1 h.");
    await expect(warnings).toContainText("Linh Pham has no available hours set.");
    await expect(warnings).toContainText("1 unassigned work item.");
    await expect(warnings).toContainText("1 work item is missing an estimate.");
    await pm.evaluate(({ pmEmail, developerEmail }) => {
        const key = `devsphere.demo.backlog:${pmEmail}:backlog-demo`;
        const state = JSON.parse(localStorage.getItem(key));
        state.sprints.find(({ name }) => name === "Sprint 2").capacityHours[developerEmail] = 7;
        localStorage.setItem(key, JSON.stringify(state));
    }, { pmEmail, developerEmail });
    const start = dialog.getByRole("button", { name: "Start with warnings", exact: true });
    await start.click();
    await expect(dialog.getByRole("alert")).toContainText("Sprint capacity changed");
    await expect(warnings).toContainText("An Nguyen is over capacity by 2 h.");
    await start.click();
    await expect(sprint.getByText("Active", { exact: true })).toBeVisible();

    if (testInfo.project.name === "desktop") {
        await pm.goto(projectRoute.replace("section=backlog", "section=board"));
        const bug = pm.getByRole("button", { name: /Expired link bug/ });
        await bug.hover();
        await bug.locator("..").getByRole("button", { name: "Change assignee: An Nguyen" }).click();
        await expect(pm.getByRole("group", { name: "Choose assignee" }).getByRole("button", { name: "An Nguyen", exact: true }))
            .toHaveAccessibleDescription("9 / 7 h · Over by 2 h");
    }
});

test("PM starts and completes a sprint, preserving unfinished work and its review history", async ({ page: pm, context }) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await pm.evaluate(({ pmEmail, developerEmail }) => {
        const slug = "backlog-demo";
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Backlog Demo", ownerEmail: pmEmail, createdBy: "pm", status: "ACTIVE" },
            project: { name: "Backlog Demo", projectKey: "BD", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "pm", status: "ACCEPTED" } },
            members: [
                { id: pmEmail, email: pmEmail, displayName: "pm", role: "Owner", status: "ACTIVE" },
                { id: developerEmail, email: developerEmail, displayName: "an", role: "Member", projectRole: "Developer", status: "ACTIVE" },
            ],
        }]));
        localStorage.setItem(`devsphere.demo.sprints:${pmEmail}:${slug}`, JSON.stringify([
            { name: "Earlier Sprint", status: "COMPLETED", startedAt: "2026-11-16T09:00:00Z", completedAt: "2026-11-29T17:00:00Z",
                summary: { done: [], unfinished: [], points: 0, note: "Previous sprint review note." } },
            { name: "Sprint 2", goal: "Finish verification", start: "2026-11-30T09:00", end: "2026-12-14T09:00" },
            { name: "Sprint 3", goal: "Next work", start: "2026-12-14T09:00", end: "2026-12-28T09:00" },
        ]));
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify([
            { id: "done", sequence: 1, title: "Completed task", type: "Task", status: "Done", points: "5", sprint: "Sprint 2" },
            { id: "review", sequence: 2, title: "Review pending", type: "Task", status: "In review", assignee: "an", sprint: "Sprint 2", points: "5",
                reviewEvidence: { kind: "manual", note: "Verified the original flow" },
                reviewHistory: [{ action: "submit", actor: "an", at: "2026-12-02T09:00:00Z" }] },
            { id: "story", sequence: 3, title: "Story with open subtask", type: "Story", status: "To do", assignee: "pm", sprint: "Sprint 2" },
            { id: "subtask", sequence: 4, parentId: "story", title: "Blocked subtask", type: "Subtask", status: "In progress", assignee: "an",
                sprint: "Sprint 2", blockedReason: "Waiting for input" },
            { id: "done-parent", sequence: 5, title: "Done parent", type: "Task", status: "Done", assignee: "pm", points: "3", sprint: "Sprint 2" },
            { id: "child", sequence: 6, parentId: "done-parent", title: "Remaining work for expired invitations and retrying delivery after a failed verification", type: "Subtask", status: "To do", assignee: "an", sprint: "Sprint 2" },
            { id: "next", sequence: 7, title: "Next sprint task", type: "Task", status: "In progress", assignee: "an", sprint: "Sprint 3" },
        ]));
    }, { pmEmail, developerEmail });

    await pm.goto(projectRoute);
    const sprint = pm.getByRole("region", { name: "Sprint 2", exact: true });
    const nextSprint = pm.getByRole("region", { name: "Sprint 3", exact: true });
    const dialog = pm.getByRole("dialog");
    await pm.getByRole("region", { name: "Earlier Sprint", exact: true }).getByRole("button", { name: "View summary" }).click();
    await expect(dialog.getByText("0 / —", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Previous sprint review note.", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await sprint.getByRole("button", { name: "Start Sprint" }).click();
    await expect(dialog.getByText("Finish verification")).toBeVisible();
    const modal = await dialog.boundingBox();
    expect(Math.abs(modal.x + modal.width / 2 - pm.viewportSize().width / 2)).toBeLessThan(2);
    await dialog.getByRole("button", { name: "Start with warnings", exact: true }).click();
    await expect(sprint.getByText("Active", { exact: true })).toBeVisible();
    await nextSprint.getByRole("button", { name: "Start Sprint" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Complete Sprint 2 before starting this sprint.");
    await expect(dialog.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:backlog-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items.find(({ id }) => id === "review").points = "8";
        backlog.items.push(...Array.from({ length: 20 }, (_, index) => ({
            id: `carryover-${index + 1}`, sequence: index + 7, title: `Carryover task ${index + 1}`,
            type: "Task", status: "To do", sprint: "Sprint 2",
        })));
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.reload();

    await pm.getByRole("searchbox", { name: "Search work items" }).fill("Completed task");
    await sprint.getByRole("button", { name: "Complete Sprint" }).click();
    const stats = dialog.locator("dl");
    await expect(stats.getByText("Done", { exact: true })).toBeVisible();
    await expect(stats.getByText("2", { exact: true })).toBeVisible();
    await expect(stats.getByText("8 / 13", { exact: true })).toBeVisible();
    const unfinished = dialog.getByRole("region", { name: "Move to Product Backlog" });
    const moveItems = dialog.getByText("Move 23 items to Product Backlog", { exact: true });
    await expect(unfinished).toBeHidden();
    await moveItems.click();
    await expect(unfinished.getByText(/Review pending/)).toBeVisible();
    await expect(unfinished.getByText(/Blocked subtask/)).toBeVisible();
    await expect(unfinished.getByText(/Remaining work/)).toBeVisible();
    const longTitle = unfinished.getByTitle("Remaining work for expired invitations and retrying delivery after a failed verification");
    await expect(longTitle).toHaveCSS("text-overflow", "ellipsis");
    expect(await longTitle.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    const statusOffsets = await unfinished.locator("li [data-status]").evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().left));
    expect(new Set(statusOffsets).size).toBe(1);
    const lastItem = unfinished.getByText("Carryover task 20", { exact: true });
    await expect(lastItem).not.toBeInViewport();
    await unfinished.hover();
    await pm.mouse.wheel(0, 2000);
    await expect(lastItem).toBeInViewport({ ratio: 1 });
    await expect(moveItems).toBeInViewport();
    await unfinished.press("Home");
    await expect(lastItem).not.toBeInViewport();
    const reviewButton = dialog.getByRole("button", { name: "Review", exact: true });
    const retrospectiveButton = dialog.getByRole("button", { name: "Retrospective", exact: true });
    const listBounds = await unfinished.boundingBox();
    expect((await reviewButton.boundingBox()).y).toBeGreaterThan(listBounds.y + listBounds.height);
    await moveItems.click();
    await expect(unfinished).toBeHidden();
    const note = dialog.getByRole("textbox", { name: "Sprint review (optional)" });
    const retrospective = dialog.getByRole("textbox", { name: "Sprint retrospective (optional)" });
    await expect(note).toBeHidden();
    await expect(retrospective).toBeHidden();
    await reviewButton.press("Enter");
    await expect(reviewButton).toHaveAttribute("aria-expanded", "true");
    await note.fill("Keep the remaining work in the backlog.");
    await retrospectiveButton.click();
    await expect(note).toBeHidden();
    await retrospective.fill("Split retained tasks into smaller items next sprint.");
    await reviewButton.click();
    await expect(note).toHaveValue("Keep the remaining work in the backlog.");
    await reviewButton.click();
    await expect(note).toBeHidden();
    const complete = dialog.getByRole("button", { name: "Complete", exact: true });
    const cancelBounds = await dialog.getByRole("button", { name: "Cancel", exact: true }).boundingBox();
    const completeBounds = await complete.boundingBox();
    expect([completeBounds.width, completeBounds.height]).toEqual([cancelBounds.width, cancelBounds.height]);
    await complete.click();
    await expect(sprint.getByText("Completed", { exact: true })).toBeVisible();
    await expect(sprint.getByRole("button", { name: /Sprint 2 Completed/ })).toHaveAttribute("aria-expanded", "false");

    const backlog = pm.getByRole("region", { name: "Product Backlog" });
    await expect(backlog.getByRole("row", { name: /Review pending/ }).getByText("In review", { exact: true })).toBeVisible();
    await expect(backlog.getByRole("row", { name: /Done parent/ }).getByText("Done", { exact: true })).toBeVisible();
    await backlog.getByRole("button", { name: /Story with open subtask/ }).click();
    await dialog.getByRole("button", { name: "Blocked subtask" }).click();
    await expect(dialog.getByText("Waiting for input")).toBeVisible();
    await dialog.getByRole("button", { name: "Close work item" }).click();

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(projectRoute);
    await developer.getByRole("button", { name: "Assigned to me" }).click();
    const developerBacklog = developer.getByRole("region", { name: "Product Backlog" });
    await expect(developerBacklog.getByRole("button", { name: /Story with open subtask/ })).toBeVisible();
    await expect(developerBacklog.getByRole("row", { name: /Review pending/ }).getByRole("img", { name: "an" })).toBeVisible();

    await pm.reload();
    await sprint.getByRole("button", { name: "View summary" }).click();
    await expect(dialog.getByRole("region", { name: "Sprint review", exact: true })).toHaveText(/Keep the remaining work in the backlog\./);
    await expect(dialog.getByRole("region", { name: "Retrospective", exact: true })).toHaveText(/Split retained tasks into smaller items next sprint\./);
    await expect(dialog.getByText("8 / 13", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("region", { name: "Completed work" }).getByText(/Completed task/)).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await nextSprint.getByRole("button", { name: "Start Sprint" }).click();
    await expect(dialog.getByRole("button", { name: "Start with warnings", exact: true })).toBeEnabled();

    const savedReview = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:backlog-demo`))
        .items.find(({ id }) => id === "review"), pmEmail);
    expect(savedReview).toMatchObject({ sprint: "", status: "In review", assignee: "an",
        reviewEvidence: { note: "Verified the original flow" }, reviewHistory: [{ action: "submit", actor: "an" }] });

    await dialog.getByRole("button", { name: "Start with warnings", exact: true }).click();
    await expect(nextSprint.getByText("Active", { exact: true })).toBeVisible();
    const actions = nextSprint.getByRole("button", { name: "Actions for Sprint 3" });
    const sprintMenu = nextSprint.getByRole("group", { name: "Sprint actions" });
    await actions.click();
    await expect(sprintMenu.getByRole("button", { name: "Edit sprint" })).toBeVisible();
    const deleteSprint = sprintMenu.getByRole("button", { name: "Delete sprint" });
    await deleteSprint.hover();
    await expect(deleteSprint).toHaveCSS("color", "rgb(255, 140, 145)");
    await deleteSprint.click();
    await expect(dialog.getByRole("heading", { name: "Delete sprint" }).locator("svg")).toBeVisible();
    await expect(dialog.getByText("Are you sure you want to delete sprint Sprint 3?")).toBeVisible();
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(nextSprint.getByText("Active", { exact: true })).toBeVisible();
    await actions.click();
    await sprintMenu.getByRole("button", { name: "Delete sprint" }).click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(nextSprint).toHaveCount(0);
    const movedTask = backlog.getByRole("row", { name: /Next sprint task/ });
    await expect(movedTask.getByText("In progress", { exact: true })).toBeVisible();
    await expect(movedTask.getByRole("img", { name: "an" })).toBeVisible();
});
