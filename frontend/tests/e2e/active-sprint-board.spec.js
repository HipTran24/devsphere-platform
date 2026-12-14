import { expect, test } from "@playwright/test";

const pmEmail = "board-pm@example.com";
const developerEmail = "board-dev@example.com";
const projectUrl = "/w/board-demo/projects";
const longWorkItemTitle = "Document email delivery behavior for retry, unverified addresses, and expired confirmation links";

async function signIn(page, email) {
    await page.goto("/login");
    await page.locator('input[name="email"]:visible').fill(email);
    await page.locator('input[name="password"]:visible').fill("demo-password-123");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace-home$/);
}

const column = (page, status) => page.getByRole("region", { name: new RegExp(`^${status}\\b`) });
const taskCard = (page) => page.getByRole("button", { name: /Verify email delivery/ });
const statusPill = (details) => details.locator("[data-status]").first();

async function openBoardAction(page, drag, target, button) {
    const panel = page.getByRole("dialog");
    if (drag) {
        await taskCard(page).dragTo(column(page, target).getByRole("heading"), {
            targetPosition: { x: 12, y: 10 },
        });
    } else {
        await taskCard(page).click();
        if (button) await panel.getByRole("button", { name: button, exact: true }).click();
    }
    return panel;
}

async function seedBoard(pm, developerName = "An") {
    await pm.evaluate(({ pmEmail, developerEmail, developerName, longWorkItemTitle }) => {
        const slug = "board-demo";
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Board Demo", ownerEmail: pmEmail, createdBy: "Lead", status: "ACTIVE" },
            project: { name: "Board Demo", projectKey: "BD", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "Lead", status: "ACCEPTED" } },
            members: [
                { id: pmEmail, email: pmEmail, displayName: "Lead", role: "Owner", status: "ACTIVE" },
                { id: developerEmail, email: developerEmail, displayName: developerName, avatarColor: "sky", role: "Member", projectRole: "Developer", status: "ACTIVE" },
            ],
        }]));
        const items = [
            { id: "story", type: "Story", title: "Email verification", status: "To do", assignee: "Lead" },
            { id: "task", type: "Task", title: "Verify email delivery", status: "To do", assignee: developerName, sprint: "Sprint 1",
                dueDate: "2020-10-13", points: "3", priority: "High" },
            { id: "other", type: "Task", title: "Work for a teammate", status: "To do", assignee: "Lead", sprint: "Sprint 1",
                blockedReason: "Waiting for approval" },
            { id: "subtask", type: "Subtask", title: "Test resend limits", status: "In progress", assignee: developerName,
                sprint: "Sprint 1", parentId: "task", dueDate: "2020-10-15", blockedReason: "Waiting for test data" },
            { id: "planned", type: "Task", title: "Future sprint work", status: "To do", sprint: "Sprint 2" },
            { id: "unassigned", type: "Task", title: "Review delivery checklist", status: "To do", sprint: "Sprint 1" },
            { id: "delivery-docs", type: "Task", title: longWorkItemTitle, status: "To do" },
        ].map((item, index) => ({ ...item, sequence: index + 1 }));
        const sprints = [
            { name: "Sprint 1", status: "ACTIVE", goal: "Deliver email verification", start: "2026-11-30T09:00", end: "2026-12-14T09:00",
                startedAt: "2026-11-30T09:00:00Z" },
            { name: "Sprint 2", status: "PLANNED" },
        ];
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify({ items, sprints }));
    }, { pmEmail, developerEmail, developerName, longWorkItemTitle });
}

test("PM and Developer share the active board and use the existing review workflow", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(75000);
    const drag = testInfo.project.name === "desktop";
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.goto(`${projectUrl}?section=backlog`);
    const menu = pm.getByRole("button", { name: "Project navigation" });
    const boardLink = pm.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Board", exact: true });
    await expect(async () => {
        if (await menu.isVisible() && await menu.getAttribute("aria-expanded") === "false") await menu.click();
        await expect(boardLink).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await boardLink.click();
    const board = pm.getByRole("main", { name: "Board" });
    await expect(board.getByRole("searchbox", { name: "Search work items" })).toBeVisible();
    const sprintButton = board.getByRole("button", { name: "SCRUM Sprint 1", exact: true });
    const activeSprint = board.getByRole("dialog", { name: "Active sprint" });
    await expect(sprintButton).toBeVisible();
    await expect(board.getByRole("heading", { name: "Board", exact: true })).toHaveCount(0);
    await expect(activeSprint).toBeHidden();
    await sprintButton.click();
    await expect(activeSprint.getByRole("heading", { name: "SCRUM Sprint 1", exact: true })).toBeVisible();
    await expect(activeSprint.getByText(/30 Nov – 14 Dec/)).toBeVisible();
    await expect(activeSprint.getByText("Deliver email verification")).toBeVisible();
    const panelBox = await activeSprint.boundingBox();
    expect(panelBox.x).toBeGreaterThanOrEqual(0);
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(pm.viewportSize().width);
    await activeSprint.getByRole("button", { name: "More sprint actions" }).click();
    await activeSprint.getByRole("button", { name: "Edit sprint", exact: true }).click();
    const editSprint = pm.getByRole("dialog", { name: "Edit sprint", exact: true });
    await expect(editSprint).toBeVisible();
    await editSprint.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(sprintButton).toBeFocused();
    await sprintButton.click();
    await activeSprint.getByRole("button", { name: "Close active sprint" }).click();
    await expect(activeSprint).toBeHidden();
    await expect(pm.getByText("Future sprint work")).toHaveCount(0);
    await expect(pm.getByRole("button", { name: "Assigned to me" })).toHaveCount(0);
    await expect(taskCard(pm)).toHaveAttribute("draggable", "true");
    await expect(taskCard(pm).getByText("Oct 13, 2020")).toBeVisible();
    await expect(taskCard(pm).getByRole("img", { name: "Task", exact: true })).toBeVisible();
    const dateLine = taskCard(pm).locator("time").locator("..");
    await expect(dateLine.getByRole("img", { name: "Overdue" })).toBeVisible();
    await expect(taskCard(pm).getByRole("img", { name: "Story points: 3" })).toBeVisible();
    await expect(taskCard(pm).getByRole("img", { name: "Priority: High" })).toBeVisible();
    await expect(taskCard(pm).getByRole("img", { name: "Assigned to An" })).toBeVisible();
    const checklist = board.getByRole("button", { name: /Review delivery checklist|Review release checklist/ });
    const filterTrigger = board.locator("summary").filter({ hasText: "Filters" });
    await filterTrigger.click();
    await board.getByRole("button", { name: "Attention", exact: true }).click();
    const blockedFilter = board.getByRole("checkbox", { name: "Blocked", exact: true });
    const overdueFilter = board.getByRole("checkbox", { name: "Overdue", exact: true });
    const blockedCard = board.getByRole("button", { name: /Work for a teammate/ });
    await blockedFilter.check();
    await expect(blockedCard).toBeVisible();
    await expect(blockedCard).toHaveAttribute("data-blocked", "true");
    await expect(blockedCard.getByText("Blocked", { exact: true })).toBeVisible();
    await expect(taskCard(pm)).toHaveAttribute("data-blocked", "true");
    await expect(taskCard(pm).getByText("Blocked", { exact: true })).toHaveCount(1);
    await expect(taskCard(pm)).not.toContainText("BD-4");
    await overdueFilter.check();
    await expect(taskCard(pm)).toBeVisible();
    await expect(checklist).toHaveCount(0);
    await blockedFilter.uncheck();
    await expect(blockedCard).toHaveCount(0);
    await expect(taskCard(pm)).toBeVisible();
    await board.getByRole("button", { name: "Clear all", exact: true }).click();
    await expect(checklist).toBeVisible();
    await filterTrigger.click();

    const card = checklist.locator("..");
    await expect(card.getByRole("button", { name: "More card actions" })).toBeHidden();
    await expect(checklist.getByText("Unassigned")).toHaveCount(0);
    const height = (await checklist.boundingBox()).height;
    await checklist.hover();
    await expect(card.getByRole("button", { name: "Edit title" })).toBeVisible();
    await expect(card.getByRole("button", { name: "More card actions" })).toBeVisible();
    expect((await checklist.boundingBox()).height).toBe(height);
    await card.getByRole("button", { name: "Edit title" }).click();
    const title = card.getByRole("textbox", { name: "Work item title" });
    await title.fill("Review release checklist");
    await title.press("Enter");
    await expect(checklist.getByText("Review release checklist")).toBeVisible();
    const pointsInput = card.getByRole("spinbutton", { name: /Story points for/ });
    await expect(pointsInput).toHaveCSS("width", "24px");
    await pointsInput.click();
    await expect(pointsInput).toHaveCSS("width", "56px");
    await pointsInput.fill("5");
    await pointsInput.press("Escape");
    await checklist.hover();
    await expect(pointsInput).toHaveValue("");
    await expect(pointsInput).toHaveCSS("width", "24px");
    await pointsInput.fill("0");
    await expect(card.getByRole("dialog", { name: "Story points" })).toBeHidden();
    await pointsInput.press("Enter");
    await checklist.hover();
    await card.getByRole("button", { name: "Set priority", exact: true }).click();
    const priorityMenu = card.getByRole("group", { name: "Change priority" });
    await expect(priorityMenu.getByRole("button", { name: "No priority" })).toHaveAttribute("aria-pressed", "true");
    await priorityMenu.getByRole("button", { name: "Medium", exact: true }).click();
    await checklist.hover();
    await card.getByRole("button", { name: "Assign work item", exact: true }).click();
    const assigneeMenu = card.getByRole("group", { name: "Choose assignee" });
    await assigneeMenu.getByRole("searchbox", { name: "Search people" }).fill("Lead");
    await expect(assigneeMenu.getByRole("button", { name: "Lead" })).toHaveCount(0);
    await assigneeMenu.getByRole("searchbox", { name: "Search people" }).fill("An");
    await assigneeMenu.getByRole("button", { name: "An" }).click();
    await checklist.hover();
    await card.getByRole("button", { name: "More card actions" }).click();
    const actions = card.getByRole("group", { name: "Work item actions" });
    await expect(actions.getByRole("button", { name: "Move to backlog", exact: true })).toBeVisible();
    await actions.getByRole("button", { name: "View details", exact: true }).click();
    const dateEditor = pm.getByRole("dialog");
    await dateEditor.getByLabel("Due date", { exact: true }).fill("2020-10-14");
    await dateEditor.getByRole("button", { name: "Close work item" }).click();
    await pm.reload();
    await expect(checklist.getByText("Oct 14, 2020")).toBeVisible();
    await expect(checklist.getByRole("img", { name: "Story points: 0" })).toBeVisible();
    await expect(checklist.getByRole("img", { name: "Priority: Medium" })).toBeVisible();
    await expect(checklist.getByRole("img", { name: "Assigned to An" })).toBeVisible();

    await expect(board.getByRole("button", { name: /Test resend limits/ })).toHaveCount(0);
    await taskCard(pm).click();
    const pmDetails = pm.getByRole("dialog");
    await pmDetails.getByRole("button", { name: "Actions for BD-4" }).click();
    await pmDetails.getByRole("group", { name: "Subtask actions" }).getByRole("button", { name: "Delete", exact: true }).click();
    const deleteDialog = pm.getByRole("dialog", { name: /Delete Subtask/ });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(pmDetails.getByRole("button", { name: "Test resend limits", exact: true })).toBeVisible();
    await pmDetails.getByRole("button", { name: "Actions for BD-4" }).click();
    await pmDetails.getByRole("group", { name: "Subtask actions" }).getByRole("button", { name: "Add Bug label" }).click();
    const subtaskAlert = pmDetails.getByRole("button", { name: "View alerts for BD-4", exact: true });
    await expect(subtaskAlert.locator("svg")).toHaveClass(/lucide-triangle-alert/);
    await pmDetails.getByRole("button", { name: "Close work item" }).click();

    await checklist.hover();
    await card.getByRole("button", { name: "More card actions" }).click();
    await actions.getByRole("button", { name: "Move work item", exact: true }).click();
    const moveOptions = actions.getByRole("group", { name: "Move work item" });
    const boardBounds = await board.getByRole("region", { name: "Sprint board" }).boundingBox();
    const actionBounds = await actions.boundingBox();
    const moveBounds = await moveOptions.boundingBox();
    expect(moveBounds.x).toBeGreaterThanOrEqual(boardBounds.x);
    expect(moveBounds.x + moveBounds.width).toBeLessThanOrEqual(boardBounds.x + boardBounds.width);
    if (drag) expect(moveBounds.x).toBeGreaterThan(actionBounds.x + actionBounds.width);
    else expect(moveBounds.y).toBeGreaterThan(actionBounds.y);
    await moveOptions.getByRole("button", { name: "To top of column", exact: true }).click();
    await expect(column(pm, "To do").getByRole("button", { name: /Review release checklist|Verify email delivery/ }).first())
        .toContainText("Review release checklist");
    await checklist.hover();
    await card.getByRole("button", { name: "More card actions" }).click();
    await actions.getByRole("button", { name: "Move to backlog", exact: true }).click();
    await expect(checklist).toHaveCount(0);

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=board`);

    await pm.goto(`${projectUrl}?section=backlog`);
    await taskCard(pm).click();
    const pmComments = pm.getByRole("dialog");
    await pmComments.locator("summary").filter({ hasText: "Comments" }).click();
    const pmDraft = pmComments.getByRole("textbox", { name: "Write a comment", exact: true });
    await pmDraft.fill("   ");
    await expect(pmComments.getByRole("button", { name: "Post comment", exact: true })).toBeDisabled();
    await pmDraft.fill("Please verify retries too.");
    await pmComments.getByRole("button", { name: "Post comment", exact: true }).click();
    await expect(pmComments.getByText("Please verify retries too.", { exact: true })).toBeVisible();

    await taskCard(developer).click();
    const developerComments = developer.getByRole("dialog");
    await developerComments.locator("summary").filter({ hasText: "Comments" }).click();
    const developerThread = developerComments.getByRole("list", { name: "Task comments", exact: true });
    await expect(developerThread.getByText("Please verify retries too.", { exact: true })).toBeVisible();
    await expect(developerThread.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await developerThread.getByRole("button", { name: "Reply", exact: true }).click();
    await expect(developerComments.getByRole("textbox", { name: "Write a reply" })).toBeFocused();
    await developerComments.getByRole("textbox", { name: "Write a reply" }).fill("I’ll include the retry case.");
    await developerComments.getByRole("button", { name: "Post reply", exact: true }).click();
    const pmThread = pmComments.getByRole("list", { name: "Task comments", exact: true });
    const pmReplies = pmThread.getByRole("list", { name: "Replies" });
    await expect(pmReplies.getByText("I’ll include the retry case.", { exact: true })).toBeVisible();
    await expect(pmReplies.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    const developerReplies = developerThread.getByRole("list", { name: "Replies" });
    await developerReplies.getByRole("button", { name: "More comment actions", exact: true }).click();
    await developerReplies.getByRole("button", { name: "Edit", exact: true }).click();
    await developerComments.getByRole("textbox", { name: "Edit comment", exact: true }).fill("The retry case is ready.");
    await developerComments.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(pmReplies.getByText("The retry case is ready.", { exact: true })).toBeVisible();
    await expect(pmReplies.getByText("Edited", { exact: true })).toBeVisible();
    await pmThread.getByRole("button", { name: "More comment actions", exact: true }).click();
    await pmThread.getByRole("group", { name: "Comment actions", exact: true }).getByRole("button", { name: "Edit", exact: true }).click();
    await pmComments.getByRole("textbox", { name: "Edit comment", exact: true }).fill("Please include the retry results.");
    await pmComments.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(developerThread.getByText("Please include the retry results.", { exact: true })).toBeVisible();
    await developerComments.getByRole("button", { name: "Close work item" }).click();
    await pm.goto(`${projectUrl}?section=board`);
    await taskCard(pm).click();
    await pmComments.locator("summary").filter({ hasText: "Comments" }).click();
    await expect(pmReplies.getByText("The retry case is ready.", { exact: true })).toBeVisible();
    await pmComments.getByRole("button", { name: "Close work item" }).click();

    await expect(developer.getByRole("button", { name: "Create work item", exact: true })).toHaveCount(0);
    await developer.getByRole("button", { name: "SCRUM Sprint 1", exact: true }).click();
    const developerSprint = developer.getByRole("dialog", { name: "Active sprint" });
    await expect(developerSprint.getByText("Deliver email verification")).toBeVisible();
    await expect(developerSprint.getByRole("button", { name: "Complete", exact: true })).toHaveCount(0);
    await expect(developerSprint.getByRole("button", { name: "More sprint actions" })).toHaveCount(0);
    await developer.keyboard.press("Escape");
    await expect(developerSprint).toBeHidden();
    const teammate = developer.getByRole("button", { name: /Work for a teammate/ });
    await expect(teammate).toHaveAttribute("draggable", "false");
    await expect(teammate.locator("time")).toHaveCount(0);
    await teammate.click();
    const teammateDetails = developer.getByRole("dialog");
    const teammateBlocker = teammateDetails.getByRole("region", { name: "Blocked", exact: true });
    await expect(teammateBlocker.getByText("Waiting for approval", { exact: true })).toBeVisible();
    await expect(teammateBlocker.getByText("Related work item", { exact: true })).toHaveCount(0);
    await expect(teammateBlocker.getByRole("button", { name: "Clear blocker" })).toHaveCount(0);
    await expect(teammateDetails.getByText("Time spent", { exact: true })).toBeVisible();
    await expect(teammateDetails.getByRole("button", { name: "Save update", exact: true })).toHaveCount(0);
    await teammateDetails.getByRole("button", { name: "Close work item" }).click();
    await developer.getByRole("button", { name: "Assigned to me" }).click();
    await expect(teammate).toHaveCount(0);
    await expect(developer.getByRole("main", { name: "Board" }).getByRole("button", { name: /Test resend limits/ })).toHaveCount(0);
    const developerSearch = developer.getByRole("searchbox", { name: "Search work items" });
    await developerSearch.fill("Test resend limits");
    await expect(taskCard(developer)).toBeVisible();
    await developerSearch.clear();
    await taskCard(developer).click();
    await developer.getByRole("dialog").getByRole("button", { name: "Test resend limits", exact: true }).click();
    const subtaskDetails = developer.getByRole("dialog");
    await expect(subtaskDetails.getByRole("button", { name: "Back to Task BD-2", exact: true })).toBeVisible();
    await expect(subtaskDetails.getByText("Waiting for test data", { exact: true })).toBeVisible();
    await expect(subtaskDetails.getByRole("heading", { name: /BD-4.*Subtask.*Bug/ })).toBeVisible();
    await expect(subtaskDetails.getByRole("img", { name: "Overdue", exact: true })).toBeVisible();
    await subtaskDetails.getByRole("button", { name: "Close work item" }).click();
    if (!drag) {
        const scroller = developer.getByRole("region", { name: "Sprint board" });
        await expect.poll(() => scroller.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    }

    const developerFilters = developer.getByRole("main", { name: "Board" }).locator("summary").filter({ hasText: "Filters" });
    await developerFilters.click();
    await developer.getByRole("button", { name: "Attention", exact: true }).click();
    await developer.getByRole("checkbox", { name: "Overdue", exact: true }).check();
    await developerFilters.click();
    if (drag) {
        await taskCard(developer).dragTo(column(developer, "Done").getByRole("heading"), { targetPosition: { x: 12, y: 10 } });
        const message = developer.getByRole("main", { name: "Board" }).getByRole("alert");
        await expect(message).toContainText("Couldn’t move BD-2");
        await expect(message).toContainText("Only the PM can approve this work item.");
        await expect(developer.getByRole("dialog")).toHaveCount(0);
        await expect(column(developer, "To do").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
        await taskCard(developer).dragTo(column(developer, "In progress").getByRole("heading"));
        await expect(message).toHaveCount(0);
    } else {
        const panel = await openBoardAction(developer, false, null, "Start");
        await panel.getByRole("button", { name: "Close work item" }).click();
    }
    await expect(column(pm, "In progress").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();

    await taskCard(developer).click();
    const progressDetails = developer.getByRole("dialog");
    await progressDetails.getByRole("spinbutton", { name: "Time spent (h)", exact: true }).fill("2.5");
    await progressDetails.getByRole("spinbutton", { name: "Remaining hours (h)", exact: true }).fill("3");
    const reportedProgress = progressDetails.getByRole("spinbutton", { name: "Reported progress (%)", exact: true });
    await reportedProgress.fill("101");
    expect(await reportedProgress.evaluate((input) => input.validity.rangeOverflow)).toBe(true);
    await expect(reportedProgress).toHaveAttribute("aria-invalid", "true");
    await expect(progressDetails.getByRole("alert")).toHaveText("Enter a valid value for reported progress.");
    await reportedProgress.fill("45");
    await expect(progressDetails.getByRole("button", { name: "Save update", exact: true })).toHaveCount(0);
    await expect(progressDetails.getByText("Progress updated.", { exact: true })).toBeVisible();
    await expect.poll(() => developer.evaluate((email) => {
        const data = JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:board-demo`));
        return data.items.find(({ id }) => id === "task").progress?.reportedProgressPct;
    }, pmEmail)).toBe(45);
    await reportedProgress.fill("50");
    await reportedProgress.press("Tab");
    await progressDetails.getByRole("button", { name: "Close work item" }).click();

    await pm.reload();
    await taskCard(pm).click();
    const managerDetails = pm.getByRole("dialog");
    await expect(managerDetails.getByText("2.5 h", { exact: true })).toBeVisible();
    await expect(managerDetails.getByText("3 h", { exact: true })).toBeVisible();
    await expect(managerDetails.getByText("50%", { exact: true })).toBeVisible();
    await expect(managerDetails.getByRole("button", { name: "Save update", exact: true })).toHaveCount(0);
    await managerDetails.getByText("Activity", { exact: true }).click();
    await expect(managerDetails.getByText(/updated progress/).first()).toBeVisible();
    await expect(managerDetails.getByText("Reported progress · 45% → 50%", { exact: true })).toBeVisible();
    await managerDetails.getByRole("button", { name: "Close work item" }).click();

    await pm.goto("/workspace-home#notifications");
    const blockerAlerts = pm.getByRole("region", { name: "Blocker alerts notifications" });
    await expect(blockerAlerts).toHaveCount(0);
    await taskCard(developer).click();
    const blockedDetails = developer.getByRole("dialog");
    await blockedDetails.getByRole("button", { name: "Report blocker", exact: true }).click();
    const relatedWork = blockedDetails.getByRole("button", { name: "Related work item: Select a work item", exact: true });
    const placeholder = relatedWork.getByText("Select a work item", { exact: true });
    await expect(placeholder).toHaveCSS("color", "rgb(168, 171, 166)");
    await expect(placeholder).toHaveCSS("font-size", "12px");
    await relatedWork.click();
    const relatedOptions = blockedDetails.getByRole("group", { name: "Choose related work item" });
    await expect(relatedOptions.getByRole("button", { name: "BD-2 · Verify email delivery" })).toHaveCount(0);
    const menuBox = await relatedOptions.boundingBox();
    expect(menuBox.width).toBeGreaterThan(204);
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(developer.viewportSize().width + 1);
    const longOption = relatedOptions.getByRole("button", { name: new RegExp(longWorkItemTitle) });
    const longLabel = longOption.getByText(new RegExp(longWorkItemTitle));
    await expect(longLabel).toHaveCSS("text-overflow", "ellipsis");
    expect(await longLabel.evaluate((label) => label.scrollWidth > label.clientWidth)).toBe(true);
    await longOption.click();
    await blockedDetails.getByRole("button", { name: new RegExp(`Related work item: .* ${longWorkItemTitle}`) }).click();
    await expect(longOption).toHaveAttribute("aria-pressed", "true");
    await longOption.scrollIntoViewIfNeeded();
    expect(await longOption.evaluate((option) => option.parentElement.scrollWidth)).toBe(await longOption.evaluate((option) => option.parentElement.clientWidth));
    const check = longOption.locator("svg").last();
    await expect(check).toHaveAttribute("width", "13");
    const checkBox = await check.boundingBox();
    const labelBox = await longLabel.boundingBox();
    const optionBox = await longOption.boundingBox();
    expect(checkBox.x).toBeGreaterThanOrEqual(labelBox.x + labelBox.width);
    expect(checkBox.x + checkBox.width).toBeLessThanOrEqual(optionBox.x + optionBox.width);
    await relatedOptions.getByRole("button", { name: "BD-1 · Email verification", exact: true }).click();
    await expect(blockedDetails.getByRole("button", { name: "Related work item: BD-1 · Email verification", exact: true })).toBeVisible();
    await blockedDetails.getByRole("textbox", { name: "Reason", exact: true }).fill("Waiting for a test mailbox");
    await blockedDetails.getByRole("button", { name: "Send report", exact: true }).click();
    await expect(blockedDetails.getByRole("button", { name: "Send report", exact: true })).toHaveCount(0);
    const blocker = blockedDetails.getByRole("region", { name: "Blocked", exact: true });
    await expect(blocker.getByText("Waiting for a test mailbox", { exact: true })).toBeVisible();
    await expect(blocker.getByRole("button", { name: "BD-1 · Email verification", exact: true })).toBeVisible();
    await expect(statusPill(blockedDetails)).toHaveText("In progress");
    await expect(statusPill(blockedDetails).getByRole("img", { name: "Blocked", exact: true })).toHaveCount(0);
    await expect(blockerAlerts.getByRole("heading", { name: "BD-2 blocked · Verify email delivery" })).toBeVisible();
    await expect(blockerAlerts.getByText(/Waiting for a test mailbox/)).toBeVisible();
    await expect(blockerAlerts.getByText("Related work item · BD-1 · Email verification", { exact: true })).toBeVisible();
    await pm.goto(`${projectUrl}?section=backlog`);
    await taskCard(pm).click();
    const pmBlocker = managerDetails.getByRole("region", { name: "Reported blocker", exact: true });
    await expect(pmBlocker.getByText("Waiting for a test mailbox", { exact: true })).toBeVisible();
    await expect(pmBlocker.getByRole("button", { name: "BD-1 · Email verification", exact: true })).toBeVisible();
    await expect(pmBlocker.getByRole("button", { name: "Clear blocker" })).toHaveCount(0);
    await expect(statusPill(managerDetails)).toHaveText("In progress");
    await expect(statusPill(managerDetails).getByRole("img", { name: "Blocked", exact: true })).toHaveCount(0);
    await blocker.getByRole("button", { name: "Clear blocker", exact: true }).click();
    await expect(pmBlocker).toHaveCount(0);
    const taskReview = blockedDetails.getByRole("region", { name: "Task review" });
    await expect(taskReview.getByRole("button", { name: "Report blocker", exact: true })).toBeVisible();
    await expect(taskReview.getByText("Waiting for a test mailbox", { exact: true })).toHaveCount(0);
    await expect(taskReview.getByRole("button", { name: "BD-1 · Email verification", exact: true })).toHaveCount(0);
    await blockedDetails.getByRole("button", { name: "Close work item" }).click();
    await expect(column(developer, "In progress").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    await pm.goto("/workspace-home#notifications");
    await expect(blockerAlerts.getByRole("heading", { name: "BD-2 blocked · Verify email delivery" })).toHaveCount(1);
    await developer.goto("/workspace-home#notifications");
    await expect(developer.getByRole("group", { name: "Filter notifications" })).toBeVisible();
    await expect(developer.getByRole("region", { name: "Blocker alerts notifications" })).toHaveCount(0);
    await developer.goto(`${projectUrl}?section=board`);
    await pm.goto(`${projectUrl}?section=board`);

    const pending = await openBoardAction(developer, drag, "In review", "Send for review");
    await expect(pending.getByRole("textbox", { name: "Evidence", exact: true })).toBeVisible();
    await pending.getByRole("button", { name: "Cancel", exact: true }).click();
    await pending.getByRole("button", { name: "Close work item" }).click();
    await expect(column(developer, "In progress").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();

    async function submit(evidence) {
        const panel = await openBoardAction(developer, drag, "In review", "Send for review");
        await panel.getByRole("textbox", { name: "Evidence", exact: true }).fill(evidence);
        await panel.locator("form").getByRole("button", { name: "Send for review", exact: true }).click();
        await panel.getByRole("button", { name: "Close work item" }).click();
        await expect(column(pm, "In review").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    }

    await submit("Delivery verified");
    const changes = await openBoardAction(pm, drag, "In progress", "Send back");
    await changes.getByRole("textbox", { name: "Reason for changes" }).fill("Cover retries too");
    await changes.locator("form").getByRole("button", { name: "Send back", exact: true }).click();
    await changes.getByRole("button", { name: "Close work item" }).click();
    await expect(column(developer, "In progress").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();

    await submit("Retry scenario verified");
    const approval = await openBoardAction(pm, drag, "Done");
    await expect(approval.getByText("Retry scenario verified")).toBeVisible();
    await approval.getByRole("button", { name: "Approve task", exact: true }).click();
    await approval.getByRole("button", { name: "Close work item" }).click();
    await expect(column(developer, "Done").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    await expect(taskCard(developer).getByRole("img", { name: "Overdue" })).toBeHidden();
    await developerFilters.click();
    await developer.getByRole("button", { name: "Attention", exact: true }).click();
    await developer.getByRole("checkbox", { name: "Overdue", exact: true }).check();
    await expect(column(developer, "Done").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    await developer.getByRole("button", { name: "Work type", exact: true }).click();
    await developer.getByRole("checkbox", { name: "Task", exact: true }).check();
    await expect(taskCard(developer)).toHaveCount(0);
    await developer.getByRole("button", { name: "Clear all", exact: true }).click();
    await developerFilters.click();
    await taskCard(developer).click();
    await expect(progressDetails.getByText("50%", { exact: true })).toBeVisible();
    await expect(progressDetails.getByRole("button", { name: "Save update", exact: true })).toHaveCount(0);
    await progressDetails.getByRole("button", { name: "Close work item" }).click();

    await sprintButton.click();
    await activeSprint.getByRole("button", { name: "Complete", exact: true }).click();
    await pm.getByRole("dialog", { name: "Complete Sprint 1", exact: true })
        .getByRole("button", { name: "Complete", exact: true }).click();
    await expect(pm.getByRole("heading", { name: "No active sprint", exact: true })).toBeVisible();
    await expect(developer.getByRole("heading", { name: "No active sprint", exact: true })).toBeVisible();
    for (const page of [pm, developer]) {
        const emptyBoard = page.getByRole("main", { name: "Board" });
        await expect(emptyBoard.getByRole("searchbox", { name: "Search work items" })).toBeVisible();
        const filters = emptyBoard.locator("summary").filter({ hasText: "Filters" });
        await filters.click();
        await expect(emptyBoard.getByRole("button", { name: "Attention", exact: true })).toBeVisible();
        await filters.click();
        const empty = emptyBoard.getByRole("region", { name: "No active sprint" });
        const area = await empty.boundingBox();
        const icon = await empty.locator("span").first().boundingBox();
        const link = await empty.getByRole("link", { name: "Go to Backlog" }).boundingBox();
        expect(Math.abs((icon.y + link.y + link.height) / 2 - (area.y + area.height / 2))).toBeLessThan(2);
    }
    await developer.getByRole("link", { name: "Go to Backlog" }).click();
    await expect(developer.getByRole("region", { name: "Product Backlog" }).getByRole("button", { name: /BD-1 Email verification/ })).toBeVisible();
});

test("Board records first assignment, reassignment and unassignment in shared Activity", async ({ page: pm }) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = "devsphere.demo.shared-workspaces";
        const workspaces = JSON.parse(localStorage.getItem(key));
        workspaces[0].members.push({
            id: "bao@example.com", email: "bao@example.com", displayName: "Bao",
            role: "Member", projectRole: "Developer", status: "ACTIVE",
        });
        localStorage.setItem(key, JSON.stringify(workspaces));
        const backlogKey = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(backlogKey));
        backlog.items.find(({ id }) => id === "unassigned").type = "Story";
        localStorage.setItem(backlogKey, JSON.stringify(backlog));
    }, pmEmail);
    await pm.goto(`${projectUrl}?section=board`);
    const card = pm.getByRole("button", { name: /Review delivery checklist/ });
    await card.hover();
    const controls = card.locator("..");
    await controls.getByRole("button", { name: "Assign work item", exact: true }).click();
    const cardOptions = controls.getByRole("group", { name: "Choose assignee", exact: true });
    await cardOptions.getByRole("button", { name: /^An\b/ }).click();
    await expect(cardOptions).toBeHidden();

    const details = pm.getByRole("dialog");
    const activity = details.locator("summary").filter({ hasText: "Activity" });
    const history = activity.locator("..").getByRole("listitem").filter({ hasText: "Assignee changed" });
    const detailOptions = details.getByRole("group", { name: "Choose assignee", exact: true });

    await card.click();
    await expect(details.getByRole("heading", { name: /BD-6.*Story/ })).toBeVisible();
    await expect(details.getByRole("button", { name: "Assignee: An", exact: true })).toBeVisible();
    await activity.click();
    await expect(history).toHaveCount(1);
    await expect(history.first()).toContainText(/Unassigned.*→.*An/);
    await details.getByRole("button", { name: "Assignee: An", exact: true }).click();
    await detailOptions.getByRole("button", { name: /^Bao\b/ }).click();
    await expect(history).toHaveCount(2);
    await expect(history.first()).toContainText(/An.*→.*Bao/);
    await details.getByRole("button", { name: "Assignee: Bao", exact: true }).click();
    await detailOptions.getByRole("button", { name: /^Bao\b/ }).click();
    await expect(history).toHaveCount(2);
    await details.getByRole("button", { name: "Assignee: Bao", exact: true }).click();
    await detailOptions.getByRole("button", { name: "Unassigned", exact: true }).click();
    await expect(history).toHaveCount(3);
    await expect(history.first()).toContainText(/Bao.*→.*Unassigned/);
    for (const entry of await history.all()) {
        await expect(entry).toContainText("Changed by Lead");
        await expect(entry.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
    }
    const boardHistory = await history.allTextContents();

    await pm.goto(`${projectUrl}?section=backlog`);
    await pm.getByRole("row", { name: /Review delivery checklist/ }).getByRole("button", { name: /Review delivery checklist/ }).click();
    await activity.click();
    await expect(history).toHaveText(boardHistory);
});

test("Board explains a rejected PM drop in a dismissible toast without moving the columns", async ({ page: pm }, testInfo) => {
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.goto(`${projectUrl}?section=board`);
    const card = taskCard(pm);
    await expect(card).toHaveAttribute("draggable", "true");

    const target = column(pm, "In progress").getByRole("heading");
    async function dropCard() {
        if (testInfo.project.name === "desktop") {
            await card.dragTo(target, { targetPosition: { x: 12, y: 10 } });
        } else {
            const dataTransfer = await pm.evaluateHandle(() => new DataTransfer());
            await card.dispatchEvent("dragstart", { dataTransfer });
            await target.dispatchEvent("dragover", { dataTransfer });
            await target.dispatchEvent("drop", { dataTransfer });
            await dataTransfer.dispose();
        }
    }
    const scroller = pm.getByRole("region", { name: "Sprint board" });
    const originalTop = (await scroller.boundingBox()).y;
    const alert = pm.getByRole("main", { name: "Board" }).getByRole("alert");
    await dropCard();
    await expect(alert).toContainText("Couldn’t move BD-2");
    await expect(alert).toContainText("Only the assigned Developer can start this work.");
    await expect(pm.getByRole("dialog")).toHaveCount(0);
    expect((await scroller.boundingBox()).y).toBe(originalTop);
    const toast = alert.locator("..");
    await expect(toast).toHaveCSS("position", "fixed");
    const bounds = await toast.boundingBox();
    const viewport = pm.viewportSize();
    expect(viewport.width - bounds.x - bounds.width).toBeCloseTo(16, 0);
    expect(viewport.height - bounds.y - bounds.height).toBeCloseTo(20, 0);
    await pm.getByRole("button", { name: "Dismiss notification", exact: true }).click();
    await expect(alert).toHaveCount(0);
    await dropCard();
    await expect(alert).toBeVisible();
    await expect(alert).toHaveCount(0, { timeout: 6500 });

    await expect(column(pm, "To do").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    await card.click();
    await expect(pm.getByRole("dialog").getByRole("button", { name: "Start", exact: true })).toHaveCount(0);
});

test("PM owns criteria and assigned Developer owns evidence across Backlog and Board", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await seedBoard(pm, "An Nguyen");
    await pm.goto(`${projectUrl}?section=backlog`);
    await taskCard(pm).click();
    const pmDetails = pm.getByRole("dialog");
    const add = (panel) => panel.getByRole("button", { name: "Add evidence", exact: true });
    const verify = pmDetails.getByRole("button", { name: "Pass", exact: true });
    const criterion = (panel) => panel.locator("summary").filter({ hasText: /Check delivery|Check delivery and retries/ });
    const editor = (panel) => criterion(panel).locator("..").getByPlaceholder("Describe what must be true");
    const original = "Check delivery";
    const revised = "Check delivery and retries";
    const criterionInput = pmDetails.getByPlaceholder("Describe what must be true");
    await pmDetails.getByRole("button", { name: "What to submit: Use existing review rules", exact: true }).click();
    await pmDetails.getByRole("group", { name: "Choose what to submit" }).getByRole("button", { name: "Non-code", exact: true }).click();
    await expect(pmDetails.getByRole("button", { name: "What to submit: Non-code", exact: true })).toBeVisible();
    await criterionInput.fill("Check delivery draft");
    await pmDetails.getByRole("heading", { name: /BD-2/ }).click();
    await expect(criterion(pmDetails)).toContainText("Needs evidence");
    await criterion(pmDetails).getByRole("button", { name: "Check delivery draft" }).click();
    await expect(pmDetails.getByText("Required evidence", { exact: true })).toBeVisible();
    await expect(editor(pmDetails)).toHaveCount(0);
    await criterion(pmDetails).getByRole("button", { name: "Check delivery draft" }).click();
    const inlineTitle = pmDetails.getByRole("textbox", { name: "Criterion title" });
    await expect(inlineTitle).toBeFocused();
    await expect(inlineTitle).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
    await expect(inlineTitle).toHaveCSS("outline-style", "none");
    await expect(inlineTitle).toHaveCSS("background-color", "rgb(48, 48, 54)");
    await inlineTitle.fill(original);
    await inlineTitle.press("Enter");
    await expect(criterion(pmDetails).getByRole("button", { name: original, exact: true })).toBeVisible();
    await expect(pmDetails.getByRole("button", { name: "Edit criterion", exact: true })).toHaveCount(0);
    await expect(add(pmDetails)).toHaveCount(0);
    await expect(verify).toHaveCount(0);

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=board`);
    await taskCard(developer).click();
    const devDetails = developer.getByRole("dialog");
    await criterion(devDetails).click();
    await expect(editor(devDetails)).toHaveCount(0);
    await expect(add(devDetails)).toHaveCount(0);
    await devDetails.getByRole("button", { name: "Start", exact: true }).click();
    await expect(pmDetails.getByText("Required evidence", { exact: true })).toBeVisible();
    await expect(add(pmDetails)).toHaveCount(0);
    await add(devDetails).click();
    await devDetails.getByRole("textbox", { name: "Evidence note" }).fill("Delivery confirmed in test.");
    await devDetails.getByRole("button", { name: "Save", exact: true }).click();
    await expect(criterion(pmDetails)).toContainText("Waiting for review");
    const row = criterion(pmDetails).locator("..");
    const notMet = row.getByRole("button", { name: "Fail", exact: true });
    const avatar = row.getByText("AN", { exact: true });
    await expect(avatar).toBeVisible();
    await expect(avatar).toHaveCSS("width", "20px");
    await expect(row.getByText("An Nguyen", { exact: false })).toBeVisible();
    const attachments = row.getByRole("list", { name: "Submitted evidence" });
    await expect(attachments.getByRole("listitem")).toHaveCount(1);
    const evidenceType = attachments.getByText("Manual check", { exact: true });
    await expect(evidenceType).toBeVisible();
    const note = attachments.getByText("Delivery confirmed in test.", { exact: true });
    await expect(note).toBeVisible();
    await expect(attachments.getByRole("button")).toHaveCount(0);
    const author = await row.getByText("An Nguyen", { exact: false }).boundingBox();
    expect((await evidenceType.boundingBox()).y).toBe(author.y);
    expect(author.y).toBeLessThan((await note.boundingBox()).y);
    const requirement = await row.getByText("Required evidence", { exact: true }).boundingBox();
    expect(author.y).toBeLessThan(requirement.y);
    await expect(verify).toHaveCount(0);
    await expect(notMet).toHaveCount(0);
    await devDetails.getByRole("button", { name: "Send for review", exact: true }).click();
    const deliveryEvidence = devDetails.getByRole("textbox", { name: "Evidence", exact: true });
    await expect(deliveryEvidence).toHaveAttribute("required", "");
    await devDetails.locator("form").getByRole("button", { name: "Send for review", exact: true }).click();
    await expect(deliveryEvidence).toBeVisible();
    await deliveryEvidence.fill("Checked the complete invitation flow.");
    await devDetails.locator("form").getByRole("button", { name: "Send for review", exact: true }).click();
    await expect(verify).toBeVisible();
    await expect(pmDetails.getByText("Note from developer", { exact: true })).toBeVisible();
    await expect(pmDetails.getByText("Checked the complete invitation flow.", { exact: true })).toBeVisible();
    await expect(pmDetails.getByText("Submission evidence", { exact: true })).toHaveCount(0);
    await expect(row.getByText("Required evidence", { exact: true })).toHaveCount(0);
    await expect(verify).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(verify).toHaveCSS("color", "rgb(0, 0, 0)");
    await expect(verify).toHaveCSS("font-weight", "400");
    await expect(notMet).toHaveCSS("font-weight", "400");
    await expect(notMet).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    if (testInfo.project.name === "desktop") {
        await verify.hover();
        await expect(verify).not.toHaveCSS("background-color", "rgb(227, 229, 225)");
        await notMet.hover();
        await expect(notMet).toHaveCSS("background-color", "rgb(54, 54, 55)");
        await expect(notMet).toHaveCSS("color", "rgb(227, 229, 225)");
        await expect(verify).toHaveCSS("background-color", "rgb(227, 229, 225)");
    }
    await expect(add(pmDetails)).toHaveCount(0);
    await expect(criterionInput).toHaveCount(0);
    await expect(add(devDetails)).toHaveCount(0);
    const changeDecision = row.getByRole("button", { name: "Change decision", exact: true });
    const developerCriterion = criterion(devDetails).locator("..");
    await notMet.click();
    await expect(criterion(devDetails)).toContainText("Failed");
    await expect(row.getByText("Reviewed by Lead", { exact: true })).toBeVisible();
    await expect(developerCriterion.getByText("Reviewed by Lead", { exact: true })).toBeVisible();
    await expect(developerCriterion.getByRole("button", { name: "Change decision", exact: true })).toHaveCount(0);
    await expect(verify).toHaveCount(0);
    await changeDecision.click();
    await verify.click();
    await expect(criterion(devDetails)).toContainText("Passed");
    await expect(criterion(pmDetails)).toContainText("Passed");
    for (const verifiedRow of [row, developerCriterion]) {
        await expect(verifiedRow.getByText("Reviewed by Lead", { exact: true })).toBeVisible();
        await expect(verifiedRow.getByRole("list", { name: "Submitted evidence" }).getByText("Delivery confirmed in test.")).toBeVisible();
    }
    await expect(developerCriterion.getByRole("button", { name: "Change decision", exact: true })).toHaveCount(0);
    await expect(notMet).toHaveCount(0);
    if (testInfo.project.name === "desktop") {
        await changeDecision.hover();
        await expect(changeDecision).toHaveCSS("background-color", "rgb(54, 54, 55)");
        await expect(changeDecision).toHaveCSS("text-decoration-line", "none");
    }
    await changeDecision.click();
    await expect(notMet).toBeVisible();
    await pm.mouse.move(0, 0);
    await expect(notMet).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(notMet).toHaveCSS("color", "rgb(0, 0, 0)");
    const cancelDecision = row.getByRole("button", { name: "Cancel", exact: true });
    if (testInfo.project.name === "desktop") {
        await cancelDecision.hover();
        await expect(cancelDecision).toHaveCSS("background-color", "rgb(54, 54, 55)");
        await expect(cancelDecision).toHaveCSS("text-decoration-line", "none");
    }
    await cancelDecision.click();
    await expect(notMet).toHaveCount(0);
    await pmDetails.getByRole("button", { name: "Send back", exact: true }).click();
    const returnReason = "Include retries in the check.\nVerify that a second attempt still works.";
    await pmDetails.getByRole("textbox", { name: "Reason for changes" }).fill(returnReason);
    const changeForm = pmDetails.locator("form");
    const sendBack = changeForm.getByRole("button", { name: "Send back", exact: true });
    const cancel = changeForm.getByRole("button", { name: "Cancel", exact: true });
    await pm.mouse.move(0, 0);
    await expect(sendBack).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(sendBack).toHaveCSS("border-radius", "8px");
    await expect(cancel).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(cancel).toHaveCSS("border-radius", "8px");
    await sendBack.click();
    const changesRequested = devDetails.getByRole("region", { name: "Changes requested" });
    const noticeText = changesRequested.locator("span");
    await expect(noticeText).toHaveText(returnReason);
    await expect(noticeText).toHaveCSS("white-space", "pre-wrap");
    const noticeBox = await changesRequested.boundingBox();
    const sendAgain = await devDetails.getByRole("button", { name: "Send for review", exact: true }).boundingBox();
    const assignee = await devDetails.getByText("Assignee", { exact: true }).boundingBox();
    expect(noticeBox.y).toBeGreaterThan(sendAgain.y + sendAgain.height);
    expect(noticeBox.y + noticeBox.height).toBeLessThan(assignee.y);
    await expect(changeDecision).toHaveCount(0);
    await expect(add(devDetails)).toBeVisible();
    await criterion(pmDetails).getByRole("button", { name: original, exact: true }).click();
    await inlineTitle.fill(revised);
    await inlineTitle.press("Enter");
    await expect(criterion(pmDetails)).toContainText("Waiting for review");
    await row.getByRole("button", { name: "Evidence type: Manual check" }).click();
    await row.getByRole("button", { name: "Test report", exact: true }).click();
    await expect(criterion(pmDetails)).toContainText("Needs evidence");
    await expect(row.getByText("Delivery confirmed in test.", { exact: true })).toBeVisible();
    await pmDetails.getByText("Activity", { exact: true }).click();
    await expect(pmDetails.getByText("Check delivery · Manual check · Passed", { exact: true })).toBeVisible();
});

test("Subtask uses compact evidence and PM review across Board and Sprint Backlog", async ({ page: pm, context }) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.goto(`${projectUrl}?section=board`);
    await taskCard(pm).click();
    const pmDetails = pm.getByRole("dialog");
    await pmDetails.getByRole("button", { name: "Test resend limits", exact: true }).click();
    await pmDetails.getByPlaceholder("Describe what must be true").fill("Verify resend limits");
    await pmDetails.getByRole("heading", { name: /BD-4/ }).click();
    const summary = pmDetails.locator("summary").filter({ hasText: "Verify resend limits" });
    const title = summary.getByRole("button", { name: "Verify resend limits", exact: true });
    await title.click();
    await expect(pmDetails.getByText("Required evidence", { exact: true })).toBeVisible();
    await title.click();
    await pmDetails.getByRole("textbox", { name: "Criterion title" }).fill("Verify resend limits and retries");
    const row = summary.locator("..");
    await row.getByRole("button", { name: "Evidence type: Manual check" }).click();
    await row.getByRole("button", { name: "Test report", exact: true }).click();
    await expect(summary).toContainText("Verify resend limits and retries");
    await expect(row.getByRole("button", { name: "Evidence type: Test report" })).toBeVisible();
    await expect(pmDetails.getByRole("button", { name: "Add evidence", exact: true })).toHaveCount(0);

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=backlog`);
    await taskCard(developer).click();
    const devDetails = developer.getByRole("dialog");
    await devDetails.getByRole("button", { name: "Test resend limits", exact: true }).click();
    await devDetails.getByRole("spinbutton", { name: "Remaining hours (h)", exact: true }).fill("2.5");
    await expect(devDetails.getByText("Progress updated.", { exact: true })).toBeVisible();
    await pmDetails.locator("summary").filter({ hasText: "Activity" }).click();
    await expect(pmDetails.getByText("Remaining hours · — → 2.5 h", { exact: true })).toBeVisible();
    const devSummary = devDetails.locator("summary").filter({ hasText: "Verify resend limits and retries" });
    await devSummary.click();
    await expect(devDetails.getByText("Test report required", { exact: true })).toBeVisible();
    await expect(devDetails.getByRole("button", { name: /^Evidence type:/ })).toHaveCount(0);
    await devDetails.getByRole("button", { name: "Add evidence", exact: true }).click();
    await devDetails.getByRole("textbox", { name: "Test report URL" }).fill("https://example.com/resend-report");
    await devDetails.getByRole("button", { name: "Save", exact: true }).click();
    await expect(devSummary).toContainText("Waiting for review");
    await expect(summary).toContainText("Waiting for review");
    await expect(row.getByText("A", { exact: true })).toBeVisible();
    const attachment = row.getByRole("list", { name: "Submitted evidence" });
    await expect(attachment.getByText("Test report", { exact: true })).toBeVisible();
    await expect(attachment.getByRole("link")).toHaveAttribute("href", "https://example.com/resend-report");
    await expect(attachment.getByRole("button")).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Fail", exact: true })).toHaveCount(0);
    await devDetails.getByRole("button", { name: "Clear blocker", exact: true }).click();
    await devDetails.getByRole("button", { name: "Send for review", exact: true }).click();
    await devDetails.locator("form").getByRole("button", { name: "Send for review", exact: true }).click();
    await expect(row.getByRole("button", { name: "Fail", exact: true })).toBeVisible();
    await row.getByRole("button", { name: "Pass", exact: true }).click();
    await expect(devSummary).toContainText("Passed");
    const devRow = devSummary.locator("..");
    await expect(devRow.getByText("Reviewed by Lead", { exact: true })).toBeVisible();
    await expect(devRow.getByRole("list", { name: "Submitted evidence" }).getByRole("link")).toHaveAttribute("href", "https://example.com/resend-report");
    await expect(devRow.getByRole("button", { name: "Change decision" })).toHaveCount(0);
    await row.getByRole("button", { name: "Change decision", exact: true }).click();
    await row.getByRole("button", { name: "Fail", exact: true }).click();
    await expect(devSummary).toContainText("Failed");
    await expect(devRow.getByText("Reviewed by Lead", { exact: true })).toBeVisible();
    await expect(devRow.getByRole("list", { name: "Submitted evidence" }).getByRole("link")).toHaveAttribute("href", "https://example.com/resend-report");
    await pmDetails.getByRole("button", { name: "Send back", exact: true }).click();
    await pmDetails.getByRole("textbox", { name: "Reason for changes" }).fill("Update the report.");
    await pmDetails.locator("form").getByRole("button", { name: "Send back", exact: true }).click();
    await expect(row.getByRole("button", { name: "Change decision" })).toHaveCount(0);
    await expect(devRow.getByRole("button", { name: "Add evidence", exact: true })).toBeVisible();
});

test("Bug checklist reuses a linked GitHub PR and shares progress across Backlog and Board", async ({ page: pm, context }) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((pmEmail) => {
        const key = `devsphere.demo.backlog:${pmEmail}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items.push({ id: "code-bug", sequence: 8, type: "Bug", title: "Fix verification retry", status: "In progress",
            assignee: "An", sprint: "Sprint 1",
            acceptanceCriteria: [{ id: "retry-pr", description: "PR covers the retry fix", kind: "PR", evidence: [] }] });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.goto(`${projectUrl}?section=backlog`);
    await pm.getByRole("button", { name: /BD-8 Fix verification retry/ }).click();
    const managerDetails = pm.getByRole("dialog");
    await managerDetails.getByRole("button", { name: "What to submit: Use existing review rules", exact: true }).click();
    await managerDetails.getByRole("group", { name: "Choose what to submit" }).getByRole("button", { name: "Code", exact: true }).click();
    await expect(managerDetails.getByRole("button", { name: "What to submit: Code", exact: true })).toBeVisible();

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=board`);
    await developer.getByRole("button", { name: /Fix verification retry/ }).click();
    const details = developer.getByRole("dialog");
    const definition = details.getByRole("group", { name: "What to submit", exact: true });
    await expect(definition.getByText("Code", { exact: true })).toBeVisible();
    await expect(definition.getByRole("button")).toHaveCount(0);
    await details.getByRole("spinbutton", { name: "Time spent (h)", exact: true }).fill("4");
    await expect(details.getByText("Progress updated.", { exact: true })).toBeVisible();
    await managerDetails.locator("summary").filter({ hasText: "Activity" }).click();
    await expect(managerDetails.getByText("Time spent · — → 4 h", { exact: true })).toBeVisible();

    const github = details.getByRole("region", { name: "GitHub & CI" });
    const review = details.getByRole("button", { name: "Send for review", exact: true });
    await expect(review).toBeDisabled();
    const githubHeading = details.locator("summary").filter({ hasText: /^GitHub & CI$/ });
    await githubHeading.click();
    await expect(githubHeading.getByText("Demo", { exact: true })).toHaveCount(0);
    await expect(github.getByText("No pull request linked", { exact: true })).toBeVisible();
    await github.getByRole("button", { name: "Link PR", exact: true }).click();
    await expect(github.getByText("No pull request linked", { exact: true })).toHaveCount(0);
    await expect(github.getByRole("button", { name: /^Attached PR:/ })).toHaveCount(0);
    const urlField = github.getByRole("textbox", { name: "Pull request URL" });
    const idleBackground = await urlField.evaluate((input) => getComputedStyle(input).backgroundColor);
    await urlField.fill("https://example.com/pull/42");
    await expect(urlField).toHaveCSS("border-color", "rgba(0, 0, 0, 0)");
    await expect(urlField).not.toHaveCSS("background-color", idleBackground);
    await github.getByRole("button", { name: "Save", exact: true }).click();
    await expect(github.getByRole("alert")).toHaveText("Enter a valid GitHub pull request URL.");
    await github.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(github.getByText("No pull request linked", { exact: true })).toBeVisible();
    const pr = "https://github.com/devsphere/demo/pull/42";
    const previousPr = "https://github.com/devsphere/demo/pull/41";
    await details.locator("summary").filter({ hasText: "PR covers the retry fix" }).click();
    await details.getByRole("button", { name: "Add evidence", exact: true }).click();
    await expect(details.getByText("Link a pull request in GitHub & CI to use it here.")).toBeVisible();
    const prField = details.getByRole("textbox", { name: "Pull request URL", exact: true });
    const saveEvidence = details.getByRole("button", { name: "Save", exact: true });
    await expect(saveEvidence).toBeDisabled();
    await expect(saveEvidence).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(saveEvidence).toHaveCSS("border-radius", "8px");
    await expect(details.getByRole("button", { name: "Cancel", exact: true })).toHaveCSS("border-radius", "8px");
    await prField.fill("Build invitation card");
    await expect(prField).toHaveAttribute("aria-invalid", "true");
    await expect(details.getByRole("alert")).toHaveText("Enter a GitHub pull request URL.");
    await expect(saveEvidence).toBeDisabled();
    await prField.fill(previousPr);
    await saveEvidence.click();
    await github.getByRole("button", { name: "Link PR", exact: true }).click();
    await github.getByRole("textbox", { name: "Pull request URL" }).fill(pr);
    await github.getByRole("button", { name: "Save", exact: true }).click();
    const checks = github.locator("summary");
    await expect(checks).toContainText("1/3 checks passed");
    await expect(review).toBeDisabled();
    await expect(github.getByText("Demo status", { exact: true })).toHaveCount(0);
    await details.getByRole("button", { name: "Add evidence", exact: true }).click();
    await expect(prField).toHaveCount(0);
    await expect(saveEvidence).toBeDisabled();
    await details.getByRole("button", { name: "Pull request evidence: Select a pull request", exact: true }).click();
    await details.getByRole("group", { name: "Choose pull request evidence" })
        .getByRole("button", { name: "devsphere/demo #42 · Linked in GitHub & CI", exact: true }).click();
    await saveEvidence.click();
    const criterion = details.locator("summary").filter({ hasText: "PR covers the retry fix" });
    await expect(criterion.locator("..").locator(`a[href="${pr}"]`)).toBeVisible();
    await expect(checks).toContainText("3/3 checks passed");
    await expect(checks.locator("progress")).toHaveAttribute("value", "3");
    const openIcon = await github.getByRole("link", { name: "Open PR", exact: true }).locator("svg").boundingBox();
    const checksIcon = await checks.locator("svg").boundingBox();
    expect(checksIcon.x).toBeCloseTo(openIcon.x, 0);
    await checks.click();
    await expect(github.getByRole("listitem").filter({ hasText: "Integration tests" })).toContainText("Passed");
    await github.getByRole("button", { name: "Change PR", exact: true }).click();
    await github.getByRole("textbox", { name: "Pull request URL" }).fill("https://github.com/devsphere/demo/pull/43");
    await github.getByRole("button", { name: "Save", exact: true }).click();
    await expect(checks).toContainText("1/3 checks passed");
    await expect(review).toBeDisabled();
    await github.getByRole("button", { name: "Change PR", exact: true }).click();
    await github.getByRole("textbox", { name: "Pull request URL" }).fill(pr);
    await github.getByRole("button", { name: "Save", exact: true }).click();
    await expect(checks).toContainText("3/3 checks passed");
    await expect(review).toBeEnabled();
    await review.click();
    const submission = details.getByRole("region", { name: "Task review" }).locator("form");
    await expect(submission).toBeFocused();
    await expect(review).toHaveCount(0);
    await expect(details.getByRole("button", { name: "Report blocker", exact: true })).toHaveCount(0);
    await expect(submission.getByRole("link", { name: "devsphere/demo #42", exact: true })).toHaveAttribute("href", pr);
    await expect(submission.getByText("Merged", { exact: true })).toBeVisible();
    const ciPassCount = submission.getByText("3/3 passed", { exact: true });
    await expect(ciPassCount).toBeVisible();
    const prLabel = await submission.getByText("Pull request", { exact: true }).boundingBox();
    const ciLabel = await submission.getByText("CI checks", { exact: true }).boundingBox();
    if (developer.viewportSize().width <= 420) expect(ciLabel.y).toBeGreaterThan(prLabel.y);
    else expect(ciLabel.y).toBeCloseTo(prLabel.y, 0);
    const send = submission.getByRole("button", { name: "Send to PM", exact: true });
    const cancel = submission.getByRole("button", { name: "Cancel", exact: true });
    await cancel.click();
    await expect(review).toBeFocused();
    await review.click();
    await developer.mouse.move(0, 0);
    await expect(send).toHaveCSS("background-color", "rgb(227, 229, 225)");
    await expect(send).toHaveCSS("border-radius", "8px");
    await expect(cancel).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(cancel).toHaveCSS("border-radius", "8px");
    await send.click();
    const pmGitHub = managerDetails.getByRole("region", { name: "GitHub & CI" });
    await managerDetails.locator("summary").filter({ hasText: /^GitHub & CI/ }).click();
    const openPR = pmGitHub.getByRole("link", { name: "Open PR", exact: true });
    await expect(openPR).toHaveAttribute("href", pr);
    await expect(openPR).toHaveAttribute("target", "_blank");
    const passedChecks = pmGitHub.getByText("3/3 checks passed", { exact: true });
    await expect(pmGitHub.getByRole("list")).toBeHidden();
    await passedChecks.click();
    await expect(pmGitHub.getByRole("listitem")).toHaveText([/Build.*Passed/, /Unit tests.*Passed/, /Integration tests.*Passed/]);
    await expect(pmGitHub.getByText("Technical checks passed", { exact: true })).toBeVisible();
    await passedChecks.click();
    await expect(pmGitHub.getByRole("list")).toBeHidden();
    await expect(pmGitHub.getByText("Demo status", { exact: true })).toHaveCount(0);
    const savedEvidence = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:board-demo`))
        .items.find(({ id }) => id === "code-bug").reviewEvidence, pmEmail);
    expect(savedEvidence.githubDemo).toMatchObject({ pullRequest: pr, pullRequestStatus: "Merged" });
    expect(savedEvidence.githubDemo.checks.map(({ status }) => status)).toEqual(["Passed", "Passed", "Passed"]);
    await expect(managerDetails.getByRole("group", { name: "What to submit", exact: true }).getByRole("button")).toHaveCount(0);
    const pmCriterion = managerDetails.locator("summary").filter({ hasText: "PR covers the retry fix" });
    const checklistProgress = managerDetails.getByRole("button", { name: "Checklist · 0/1 passed", exact: true });
    const approve = managerDetails.getByRole("button", { name: "Approve task", exact: true });
    await expect(approve).toBeDisabled();
    await expect(pmCriterion.locator("..")).not.toHaveAttribute("open", "");
    await checklistProgress.click();
    await expect(pmCriterion).toBeFocused();
    const pmEvidence = pmCriterion.locator("..");
    const currentSubmission = pmEvidence.getByRole("list", { name: "Current submission" });
    await expect(currentSubmission.getByRole("link", { name: "devsphere/demo #42", exact: true })).toHaveAttribute("href", pr);
    const previousLink = pmEvidence.locator(`a[href="${previousPr}"]`);
    const history = pmEvidence.locator("summary").filter({ hasText: "Previous PRs · 1" });
    await expect(previousLink).toBeHidden();
    await history.click();
    await expect(previousLink).toBeVisible();
    await history.click();
    const pass = pmEvidence.getByRole("button", { name: "Pass", exact: true });
    const fail = pmEvidence.getByRole("button", { name: "Fail", exact: true });
    await expect(fail).toHaveAttribute("class", await pass.getAttribute("class"));
    await pass.click();
    await expect(checklistProgress).toHaveCount(0);
    await expect(approve).toBeEnabled();
    await approve.click();
    await expect(managerDetails.getByText("Done", { exact: true })).toBeVisible();
    await expect(managerDetails.getByText("Demo · Required checks passed at submission.", { exact: true })).toHaveCount(0);
    await expect(pmGitHub.getByText("3/3 checks passed", { exact: true })).toBeVisible();
    await expect(details.getByRole("spinbutton", { name: "Time spent (h)", exact: true })).toHaveCount(0);
    await expect(details.getByText("4 h", { exact: true })).toBeVisible();
});

test("PM manages dependencies and Developer can start only after the prerequisite is Done", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items.push({ id: "email-api", sequence: 8, type: "Task", title: "Prepare invitation API", sprint: "Sprint 1",
            status: "In review", reviewEvidence: { kind: "manual", note: "API verified." } });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.goto(`${projectUrl}?section=backlog`);
    await taskCard(pm).click();
    const managerDetails = pm.getByRole("dialog");
    const addDependency = managerDetails.getByRole("button", { name: "Dependency: Add dependency", exact: true });
    const dependencyMenu = managerDetails.getByRole("group", { name: "Choose dependency", exact: true });
    await addDependency.click();
    await expect(dependencyMenu.getByRole("button", { name: "BD-2 · Verify email delivery", exact: true })).toHaveCount(0);
    await dependencyMenu.getByRole("searchbox").fill("BD-8");
    await dependencyMenu.getByRole("button", { name: "BD-8 · Prepare invitation API", exact: true }).press("Enter");
    const waiting = (details) => details.getByText("Waiting on 1", { exact: true });
    await expect(waiting(managerDetails)).toBeVisible();

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=board`);
    await expect(taskCard(developer)).toHaveAttribute("draggable", "true");
    if (testInfo.project.name === "desktop") {
        await taskCard(developer).dragTo(column(developer, "In progress").getByRole("heading"), { targetPosition: { x: 12, y: 10 } });
        await expect(developer.getByRole("main", { name: "Board" }).getByRole("alert")).toContainText("Waiting for BD-8 to be completed.");
        await expect(column(developer, "To do").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    }
    await taskCard(developer).click();
    const details = developer.getByRole("dialog");
    const start = details.getByRole("button", { name: "Start", exact: true });
    await expect(start).toBeDisabled();
    await expect(details.getByRole("button", { name: /Add dependency|Remove dependency/ })).toHaveCount(0);
    await details.getByRole("button", { name: "View dependencies", exact: true }).click();
    await details.getByRole("button", { name: /BD-8 Prepare invitation API In review/ }).click();
    await expect(details.getByRole("heading", { name: /BD-8.*Task/ })).toBeVisible();
    await details.getByRole("button", { name: "Back to Task BD-2", exact: true }).click();
    await expect(start).toBeDisabled();

    await managerDetails.getByRole("button", { name: /BD-8 Prepare invitation API In review/ }).click();
    await addDependency.click();
    await dependencyMenu.getByRole("searchbox").fill("Verify email delivery");
    await dependencyMenu.getByRole("button", { name: "BD-2 · Verify email delivery", exact: true }).press("Enter");
    await expect(managerDetails.getByRole("alert")).toContainText("BD-8 → BD-2 → BD-8");
    await managerDetails.getByRole("button", { name: "Approve task", exact: true }).click();
    await expect(start).toBeEnabled();
    await expect(waiting(details)).toHaveCount(0);
    await expect(details.getByRole("button", { name: /BD-8 Prepare invitation API Done/ })).toBeVisible();

    if (testInfo.project.name === "desktop") {
        await details.getByRole("button", { name: "Close work item" }).click();
        await expect(taskCard(developer)).toHaveAttribute("draggable", "true");
        await taskCard(developer).dragTo(column(developer, "In progress").getByRole("heading"), { targetPosition: { x: 12, y: 10 } });
    } else {
        await start.click();
        await details.getByRole("button", { name: "Close work item" }).click();
    }
    await expect(column(developer, "In progress").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    await managerDetails.getByRole("button", { name: "Back to Task BD-2", exact: true }).click();
    await managerDetails.getByRole("button", { name: "Remove dependency BD-8", exact: true }).click();
    await managerDetails.getByRole("button", { name: "Confirm removal", exact: true }).click();
    await expect(managerDetails.getByRole("button", { name: "Remove dependency BD-8", exact: true })).toHaveCount(0);
});

test("Dependency rules follow work through Backlog, Sprint, Board, and PM review", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(90000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        const task = backlog.items.find(({ id }) => id === "task");
        task.status = "In progress";
        task.definitionOfDone = "manual";
        delete backlog.items.find(({ id }) => id === "subtask").blockedReason;
        backlog.items.push(
            { id: "email-api", sequence: 8, type: "Task", title: "Prepare invitation API",
                status: "In review", reviewEvidence: { kind: "manual", note: "API verified." } },
            { id: "copy", sequence: 9, type: "Bug", title: "Fix invitation copy", status: "To do" },
        );
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.goto(`${projectUrl}?section=backlog`);
    await taskCard(pm).click();
    const pmDetails = pm.getByRole("dialog");
    const picker = pmDetails.getByRole("button", { name: "Dependency: Add dependency", exact: true });
    const options = pmDetails.getByRole("group", { name: "Choose dependency" });
    async function addDependency(name) {
        await picker.click();
        await options.getByRole("searchbox", { name: "Search work items" }).fill(name);
        await options.getByRole("button", { name, exact: true }).press("Enter");
    }
    await addDependency("BD-8 · Prepare invitation API");
    await addDependency("BD-9 · Fix invitation copy");
    await picker.click();
    await expect(options.getByRole("button", { name: /BD-(2|8|9) ·/ })).toHaveCount(0);
    await options.getByRole("searchbox").press("Escape");
    await expect(pmDetails.getByRole("status").filter({ hasText: "Waiting on BD-8, BD-9." })).toBeVisible();
    await expect(pmDetails.getByText("Waiting on 2", { exact: true })).toBeVisible();
    await pmDetails.getByText("Activity", { exact: true }).click();
    await expect(pmDetails.getByText("Added dependency", { exact: true })).toHaveCount(2);

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=board`);
    const card = taskCard(developer);
    await expect(card).toHaveAttribute("draggable", "true");
    await expect(card.getByText("Blocked", { exact: true })).toHaveAttribute("title", /Waiting on BD-8.*BD-9/);
    if (testInfo.project.name === "desktop") {
        await card.dragTo(column(developer, "In review").getByRole("heading"), { targetPosition: { x: 12, y: 10 } });
        await expect(developer.getByRole("main", { name: "Board" }).getByRole("alert")).toContainText("Waiting for BD-8 and BD-9 to be completed.");
        await expect(column(developer, "In progress").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    }
    await card.click();
    const devDetails = developer.getByRole("dialog");
    const submit = devDetails.getByRole("button", { name: "Send for review", exact: true });
    await expect(submit).toBeDisabled();
    await expect(statusPill(devDetails)).toHaveText("In progress");

    await pmDetails.getByRole("button", { name: /BD-8 Prepare invitation API In review/ }).click();
    const dependents = pmDetails.getByRole("region", { name: "Work items depending on this" });
    await expect(dependents.getByRole("button", { name: /BD-2 Verify email delivery/ })).toBeVisible();
    await pmDetails.getByRole("button", { name: "Approve task", exact: true }).click();
    await pmDetails.getByRole("button", { name: "Back to Task BD-2", exact: true }).click();
    await pmDetails.getByText("Activity", { exact: true }).click();
    await expect(submit).toBeDisabled();
    await expect(pmDetails.getByText("Waiting on 1", { exact: true })).toBeVisible();

    await devDetails.getByRole("button", { name: "Report blocker", exact: true }).click();
    await devDetails.getByRole("textbox", { name: "Reason", exact: true }).fill("Test mailbox unavailable");
    await devDetails.getByRole("button", { name: "Send report", exact: true }).click();
    const manualBlock = devDetails.getByRole("region", { name: "Blocked", exact: true });
    await expect(manualBlock).toContainText("Test mailbox unavailable");
    const reportedBlocker = pmDetails.getByRole("region", { name: "Reported blocker", exact: true });
    await expect(reportedBlocker).toContainText("Test mailbox unavailable");
    const waitingForCopy = pmDetails.getByRole("status").filter({ hasText: "Waiting on BD-9." });
    await expect(waitingForCopy).toBeVisible();
    await pmDetails.getByRole("button", { name: "Remove dependency BD-9", exact: true }).click();
    const confirmation = pmDetails.getByRole("region", { name: "Confirm dependency removal" });
    await expect(confirmation).toContainText("BD-2 · Verify email delivery");
    await expect(confirmation).toContainText("BD-9 · Fix invitation copy");
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(submit).toBeDisabled();
    await pmDetails.getByRole("button", { name: "Remove dependency BD-9", exact: true }).click();
    await confirmation.getByRole("button", { name: "Confirm removal", exact: true }).click();
    await expect(pmDetails.getByText("Removed dependency", { exact: true })).toBeVisible();
    await expect(devDetails.getByRole("button", { name: "View dependencies", exact: true })).toHaveCount(0);
    await expect(manualBlock).toContainText("Test mailbox unavailable");
    await expect(reportedBlocker).toContainText("Test mailbox unavailable");
    await expect(waitingForCopy).toHaveCount(0);

    await manualBlock.getByRole("button", { name: "Clear blocker", exact: true }).click();
    await submit.click();
    await devDetails.getByRole("textbox", { name: "Evidence", exact: true }).fill("Verified manually in staging.");
    await devDetails.locator("form").getByRole("button", { name: "Send for review", exact: true }).click();
    const approve = pmDetails.getByRole("button", { name: "Approve task", exact: true });
    await expect(approve).toBeEnabled();
    await addDependency("BD-9 · Fix invitation copy");
    await expect(approve).toBeDisabled();
    await expect(pmDetails.getByRole("button", { name: "Send back", exact: true })).toBeEnabled();
    await expect(statusPill(pmDetails)).toHaveText("In review");
    await pmDetails.getByRole("button", { name: "Close work item" }).click();

    const backlog = pm.getByRole("main");
    await backlog.locator("summary").filter({ hasText: "Filters" }).click();
    await backlog.getByRole("button", { name: "Attention", exact: true }).click();
    const blocked = backlog.getByRole("checkbox", { name: "Blocked", exact: true });
    await blocked.check();
    const row = pm.getByRole("row", { name: /Verify email delivery/ });
    await expect(row.getByRole("img", { name: "Blocked", exact: true })).toHaveAttribute("title", /Waiting on BD-9/);
    await expect(pm.getByRole("row", { name: /Review delivery checklist/ })).toHaveCount(0);
    await pm.goto(`${projectUrl}?section=board`);
    const pmCard = taskCard(pm);
    await expect(pmCard).toHaveAttribute("data-blocked", "true");
    if (testInfo.project.name === "desktop") {
        await pmCard.dragTo(column(pm, "Done").getByRole("heading"), { targetPosition: { x: 12, y: 10 } });
        await expect(pm.getByRole("main", { name: "Board" }).getByRole("alert")).toContainText("Waiting for BD-9 to be completed.");
        await expect(pmDetails).toHaveCount(0);
        await expect(column(pm, "In review").getByRole("button", { name: /Verify email delivery/ })).toBeVisible();
    }
    await pm.goto(`${projectUrl}?section=backlog`);
    const bug = pm.getByRole("row", { name: /Fix invitation copy/ });
    await bug.getByRole("button", { name: "Actions for BD-9", exact: true }).click();
    await bug.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(pmDetails).toContainText("Dependencies will stay linked to:");
    await expect(pmDetails).toContainText("BD-2 · Verify email delivery");
    await expect(pmDetails).toContainText("Will still be waiting");
    await pmDetails.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(bug).toHaveCount(0);
    await taskCard(pm).click();
    await expect(approve).toBeDisabled();
    await expect(pmDetails.getByRole("status").filter({ hasText: "Waiting on BD-9 (deleted)." })).toBeVisible();
    await pmDetails.getByRole("button", { name: "Remove dependency BD-9", exact: true }).click();
    await pmDetails.getByRole("button", { name: "Confirm removal", exact: true }).click();
    await expect(approve).toBeEnabled();
    await expect(pmDetails.getByText("Removed dependency", { exact: true })).toHaveCount(2);

    const alerts = await pm.evaluate((email) =>
        JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:board-demo`)).blockerAlerts, pmEmail);
    expect(alerts.filter(({ kind }) => kind === "dependency")).toHaveLength(2);
    expect(alerts.filter(({ kind }) => kind !== "dependency")).toHaveLength(1);
});

test("Adding dependencies in Product Backlog and planned Sprint does not notify the PM", async ({ page: pm }) => {
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.goto(`${projectUrl}?section=backlog`);
    const details = pm.getByRole("dialog");
    for (const workItem of [/^BD-7 /, /^BD-5 Future sprint work$/]) {
        await pm.getByRole("button", { name: workItem }).click();
        await details.getByRole("button", { name: "Dependency: Add dependency", exact: true }).click();
        await details.getByRole("group", { name: "Choose dependency" })
            .getByRole("button", { name: "BD-6 · Review delivery checklist", exact: true }).click();
        await expect(details.getByRole("status").filter({ hasText: "Waiting on BD-6." })).toBeVisible();
        await details.getByText("Activity", { exact: true }).click();
        await expect(details.getByText("Added dependency", { exact: true })).toBeVisible();
        await details.getByRole("button", { name: "Close work item" }).click();
    }

    const alerts = await pm.evaluate((email) =>
        JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:board-demo`)).blockerAlerts, pmEmail);
    expect(alerts).toEqual([]);
});

test("PM restores a deleted Task and only the Subtasks deleted with it", async ({ page: pm, context }) => {
    test.setTimeout(65000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        const task = backlog.items.find(({ id }) => id === "task");
        task.description = "Preserve this description";
        task.reviewHistory = [{ action: "start", actor: "An", at: "2026-12-01T12:00:00.000Z" }];
        task.comments = [{ id: "preserved", body: "Keep this comment", authorName: "An",
            authorEmail: "board-dev@example.com", createdAt: "2026-12-01T12:00:00.000Z" }];
        task.acceptanceCriteria = [{ id: "criterion", description: "Keep the delivery checklist", kind: "MANUAL",
            evidence: [{ id: "evidence", kind: "MANUAL", value: "Verified delivery", actor: "An", at: "2026-12-01T12:00:00.000Z" }] }];
        backlog.items.push({ id: "independent", sequence: 8, type: "Subtask", title: "Separately deleted work",
            status: "To do", sprint: "Sprint 1", parentId: "task" });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.goto(`${projectUrl}?section=backlog`);
    const details = pm.getByRole("dialog");
    const filters = pm.locator("summary").filter({ hasText: "Filters" });
    async function openDeleted() {
        await filters.click();
        await pm.getByRole("button", { name: "Deleted work items", exact: true }).click();
        await expect(details).toHaveAccessibleName("Deleted work items");
    }

    await taskCard(pm).click();
    await details.getByRole("button", { name: "Actions for BD-8", exact: true }).click();
    await details.getByRole("group", { name: "Subtask actions" }).getByRole("button", { name: "Delete", exact: true }).click();
    await details.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(details.getByRole("button", { name: "Separately deleted work", exact: true })).toHaveCount(0);
    await details.getByRole("button", { name: "Close work item", exact: true }).click();

    const row = pm.getByRole("row", { name: /Verify email delivery/ });
    await row.getByRole("button", { name: "Actions for BD-2", exact: true }).click();
    await row.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(details).toContainText("1 subtask will also be deleted.");
    await details.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(row).toHaveCount(0);
    await pm.reload();
    await openDeleted();
    await expect(details.getByRole("button", { name: "Restore BD-4", exact: true })).toHaveCount(0);
    await expect(details.getByRole("button", { name: "Restore BD-8", exact: true })).toBeDisabled();
    await expect(details.getByText(/Deleted by Lead/)).toHaveCount(2);
    const restoreTask = details.getByRole("button", { name: "Restore BD-2", exact: true });
    await pm.evaluate((email) => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (this === localStorage && key === `devsphere.demo.backlog:${email}:board-demo`) {
                Storage.prototype.setItem = setItem;
                throw new DOMException("Unable to save", "QuotaExceededError");
            }
            return setItem.call(this, key, value);
        };
    }, pmEmail);
    await restoreTask.click();
    const deletedTask = details.getByRole("listitem")
        .filter({ has: pm.getByRole("button", { name: "Restore BD-2", exact: true }) });
    await expect(deletedTask.getByRole("alert")).toContainText("The work item could not be restored.");
    await expect(details.getByRole("status").filter({ hasText: "restored to" })).toHaveCount(0);
    await restoreTask.click();
    const restoreNotice = details.getByRole("status").filter({ hasText: "BD-2 restored to Sprint 1." });
    await expect(restoreNotice).toBeVisible();
    const remainingButton = details.getByRole("button", { name: "Restore BD-8", exact: true });
    await expect(remainingButton).toBeEnabled();
    const remainingRow = await remainingButton.locator("..").boundingBox();
    expect((await restoreNotice.boundingBox()).y).toBeGreaterThanOrEqual(remainingRow.y + remainingRow.height);
    await expect(restoreNotice).toBeHidden({ timeout: 4500 });
    await expect(details).toBeVisible();
    await details.getByRole("button", { name: "Close deleted work items" }).click();

    const sprint = pm.getByRole("region", { name: "Sprint 1", exact: true });
    await sprint.getByRole("button", { name: /Verify email delivery/ }).click();
    await expect(details.getByText("Preserve this description", { exact: true })).toBeVisible();
    await expect(details.getByRole("button", { name: "Separately deleted work", exact: true })).toHaveCount(0);
    const activity = details.locator("summary").filter({ hasText: "Activity" });
    await activity.click();
    await expect(details.getByText("Work item deleted", { exact: true })).toBeVisible();
    await expect(details.getByText("Work item restored", { exact: true })).toBeVisible();
    await expect(details.getByText("Started work", { exact: true })).toBeVisible();
    await details.getByRole("button", { name: "Test resend limits", exact: true }).click();
    await activity.click();
    await expect(details.getByText("Work item restored", { exact: true })).toBeVisible();

    const state = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:board-demo`)), pmEmail);
    expect(state.deletedItems.map(({ id }) => id)).toEqual(["independent"]);
    const restoredTask = state.items.find(({ id }) => id === "task");
    expect(restoredTask).toMatchObject({ sequence: 2, sprint: "Sprint 1" });
    expect(restoredTask.comments[0].body).toBe("Keep this comment");
    expect(restoredTask.acceptanceCriteria[0].evidence[0].value).toBe("Verified delivery");
    expect(state.items.find(({ id }) => id === "subtask")).toMatchObject({ parentId: "task", sequence: 4, sprint: "Sprint 1" });

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=backlog`);
    await developer.locator("summary").filter({ hasText: "Filters" }).click();
    await expect(developer.getByRole("button", { name: "Deleted work items", exact: true })).toHaveCount(0);
});

test("Backlog preserves Story links and completed dependencies and restores work outside closed Sprints", async ({ page: pm, context }) => {
    test.setTimeout(65000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate(({ pmEmail, developerEmail }) => {
        const key = `devsphere.demo.backlog:${pmEmail}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        const task = backlog.items.find(({ id }) => id === "task");
        task.parentId = "story";
        task.dependencyIds = ["done-prerequisite"];
        task.assigneeId = developerEmail;
        backlog.items.push({ id: "done-prerequisite", sequence: 8, type: "Task", title: "Completed prerequisite", status: "Done" });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { pmEmail, developerEmail });
    await pm.goto(`${projectUrl}?section=backlog`);
    const details = pm.getByRole("dialog");
    async function removeRow(itemKey, title) {
        const row = pm.getByRole("row", { name: new RegExp(title) });
        await row.getByRole("button", { name: `Actions for ${itemKey}`, exact: true }).click();
        await row.getByRole("button", { name: "Delete", exact: true }).click();
        await details.getByRole("button", { name: "Delete", exact: true }).click();
        await expect(row).toHaveCount(0);
    }
    await removeRow("BD-1", "Email verification");
    await removeRow("BD-8", "Completed prerequisite");
    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=backlog`);
    await taskCard(developer).click();
    const devDetails = developer.getByRole("dialog");
    await expect(devDetails.getByText("BD-1 · Email verification · Deleted", { exact: true })).toBeVisible();
    await expect(devDetails.getByText("Deleted · Done", { exact: true })).toBeVisible();
    await expect(devDetails.getByRole("button", { name: "Start", exact: true })).toBeEnabled();

    await removeRow("BD-2", "Verify email delivery");
    const snapshot = { done: [], unfinished: [], points: 0, note: "Closed while the Task was deleted." };
    await pm.evaluate(({ pmEmail, snapshot }) => {
        const key = `devsphere.demo.backlog:${pmEmail}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        const sprint = backlog.sprints.find(({ name }) => name === "Sprint 1");
        Object.assign(sprint, { status: "COMPLETED", summary: snapshot });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { pmEmail, snapshot });
    await pm.reload();
    await pm.locator("summary").filter({ hasText: "Filters" }).click();
    await pm.getByRole("button", { name: "Deleted work items", exact: true }).click();
    await details.getByRole("button", { name: "Restore BD-2", exact: true }).click();
    await expect(details.getByRole("status")).toContainText("BD-2 restored to Product Backlog.");
    await details.getByRole("button", { name: "Restore BD-1", exact: true }).click();
    await expect(details).toBeVisible();
    await details.getByRole("button", { name: "Restore BD-8", exact: true }).click();
    const notification = details.getByRole("status").filter({ hasText: "BD-8 restored to Product Backlog." });
    await expect(notification).toBeVisible();
    await expect(details.getByText("No deleted work items.", { exact: true })).toBeVisible();
    await expect(notification).toBeHidden({ timeout: 4500 });
    await expect(details).toBeVisible();
    await details.getByRole("button", { name: "Close deleted work items", exact: true }).click();
    await expect(details).toBeHidden();
    await pm.getByRole("region", { name: "Product Backlog" }).getByRole("button", { name: /BD-1 Email verification/ }).click();
    await expect(details.getByRole("button", { name: /BD-2.*Verify email delivery/ })).toBeVisible();
    const state = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:board-demo`)), pmEmail);
    expect(state.sprints.find(({ name }) => name === "Sprint 1").summary).toEqual(snapshot);
    expect(state.items.find(({ id }) => id === "task")).toMatchObject({ sprint: "", parentId: "story", dependencyIds: ["done-prerequisite"] });
    expect(state.items.find(({ id }) => id === "subtask")).toMatchObject({ sprint: "", parentId: "task" });
});

test("Blocked Subtask matches Product Backlog attention without adding a row", async ({ page: pm }) => {
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items.find(({ id }) => id === "task").sprint = "";
        const subtask = backlog.items.find(({ id }) => id === "subtask");
        delete subtask.blockedReason;
        subtask.sprint = "";
        subtask.dependencyIds = ["planned"];
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.goto(`${projectUrl}?section=backlog`);
    const product = pm.getByRole("region", { name: "Product Backlog" });
    await expect(product.getByRole("row", { name: /Verify email delivery/ })).toBeVisible();
    const headings = await product.getByRole("columnheader").allTextContents();
    await pm.locator("summary").filter({ hasText: "Filters" }).click();
    await pm.getByRole("button", { name: "Attention", exact: true }).click();
    await pm.getByRole("checkbox", { name: "Blocked", exact: true }).check();
    await expect(product.getByRole("columnheader")).toHaveText(headings);
    const row = product.getByRole("row", { name: /Verify email delivery/ });
    await expect(row.getByRole("img", { name: "Blocked", exact: true })).toHaveAttribute("title", /Subtask BD-4.*Waiting on BD-5/);
    await expect(product.getByRole("row", { name: /Test resend limits/ })).toHaveCount(0);
    await pm.locator("summary").filter({ hasText: "Filters" }).click();
    await row.getByRole("button", { name: /Verify email delivery/ }).click();
    const details = pm.getByRole("dialog");
    await details.getByRole("button", { name: "Test resend limits", exact: true }).click();
    await expect(details.getByRole("button", { name: /BD-5 Future sprint work To do/ })).toBeVisible();
});

test("Backlog Overdue warnings and filters respect assignment and flat Subtask rows", async ({ page: pm, context }) => {
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate(({ pmEmail, developerEmail }) => {
        const key = `devsphere.demo.backlog:${pmEmail}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        const subtask = backlog.items.find(({ id }) => id === "subtask");
        subtask.parentId = "other";
        const today = new Date();
        const todayDate = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())).toISOString().slice(0, 10);
        const pastDue = { type: "Task", status: "To do", dueDate: "2020-10-10" };
        backlog.items.push(
            { ...pastDue, id: "my-overdue", sequence: 8, title: "My overdue backlog work", assigneeId: developerEmail },
            { ...pastDue, id: "unassigned-overdue", sequence: 9, title: "Unassigned overdue work" },
            { ...pastDue, id: "done", sequence: 10, title: "Completed before filter", assigneeId: developerEmail, status: "Done" },
            { ...pastDue, id: "due-today", sequence: 11, title: "Due today", assigneeId: developerEmail, dueDate: todayDate },
            { id: "blocked-only", sequence: 12, title: "Blocked without a deadline", type: "Task", status: "To do",
                assigneeId: developerEmail, blockedReason: "Waiting for approval" },
        );
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { pmEmail, developerEmail });
    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=backlog`);

    const product = developer.getByRole("region", { name: "Product Backlog" });
    const sprint = developer.getByRole("region", { name: "Sprint 1", exact: true });
    const myWork = product.getByRole("row", { name: /My overdue backlog work/ });
    const unassignedWork = product.getByRole("row", { name: /Unassigned overdue work/ });
    const completed = product.getByRole("row", { name: /Completed before filter/ });
    const dueToday = product.getByRole("row", { name: /Due today/ });
    await expect(myWork.getByRole("img", { name: "Overdue", exact: true }).locator("..")).toContainText("Oct 10");
    await expect(sprint.getByRole("row", { name: /Verify email delivery/ }).getByRole("img", { name: "Overdue", exact: true })).toBeVisible();
    await expect(unassignedWork.getByRole("img", { name: "Overdue", exact: true })).toBeVisible();
    await expect(completed.getByRole("img", { name: "Overdue", exact: true })).toHaveCount(0);
    await expect(dueToday.getByRole("img", { name: "Overdue", exact: true })).toHaveCount(0);
    const columns = await product.getByRole("columnheader").allTextContents();

    await developer.getByRole("button", { name: "Assigned to me", exact: true }).click();
    const filters = developer.locator("summary").filter({ hasText: "Filters" });
    await filters.click();
    await developer.getByRole("button", { name: "Attention", exact: true }).click();
    await developer.getByRole("checkbox", { name: "Overdue", exact: true }).check();
    await expect(product.getByRole("columnheader")).toHaveText(columns);
    await expect(myWork).toBeVisible();
    await expect(unassignedWork).toHaveCount(0);
    await expect(completed).toHaveCount(0);
    await expect(dueToday).toHaveCount(0);
    await expect(developer.getByRole("region", { name: "Sprint 2", exact: true })).toBeHidden();

    const blockedOnly = product.getByRole("row", { name: /Blocked without a deadline/ });
    await expect(blockedOnly).toHaveCount(0);
    const blockedFilter = developer.getByRole("checkbox", { name: "Blocked", exact: true });
    await blockedFilter.check();
    await expect(blockedOnly).toBeVisible();
    await expect(myWork).toBeVisible();
    await blockedFilter.uncheck();
    await filters.click();

    const parentRow = sprint.getByRole("row", { name: /Work for a teammate/ });
    await expect(parentRow.getByRole("img", { name: "Subtask BD-4 overdue", exact: true })).toBeVisible();
    await expect(sprint.getByRole("row", { name: /Test resend limits/ })).toHaveCount(0);
    await parentRow.getByRole("button", { name: /Work for a teammate/ }).click();
    const details = developer.getByRole("dialog");
    await details.getByRole("button", { name: "Test resend limits", exact: true }).click();
    await expect(details.getByRole("img", { name: "Overdue", exact: true })).toBeVisible();
});

test("Board filters match one Subtask and keep its parent card in the original column", async ({ page: pm, context }) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate(({ pmEmail, developerEmail }) => {
        const key = `devsphere.demo.backlog:${pmEmail}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        Object.assign(backlog.items.find(({ id }) => id === "task"), { assignee: "Lead", dueDate: "" });
        backlog.items.unshift(
            { id: "sibling", sequence: 8, type: "Subtask", title: "Check the resend notification copy", parentId: "task",
                sprint: "Sprint 1", status: "In review", assigneeId: developerEmail,
                dueDate: "2020-10-15", blockedReason: "Waiting for copy approval" },
            { id: "later-child", sequence: 9, type: "Subtask", title: "Test resend next sprint", parentId: "task",
                sprint: "Sprint 2", status: "In progress", assigneeId: developerEmail, dueDate: "2020-10-15" },
        );
        localStorage.setItem(key, JSON.stringify(backlog));
    }, { pmEmail, developerEmail });
    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=backlog`);
    const backlogSearch = developer.getByRole("searchbox", { name: "Search work items" }).locator("..");
    await expect(backlogSearch).toBeVisible();
    const backlogSearchSize = await backlogSearch.boundingBox();
    await developer.goto(`${projectUrl}?section=board`);

    const board = developer.getByRole("main", { name: "Board" });
    const filters = board.locator("summary").filter({ hasText: "Filters" });
    const search = board.getByRole("searchbox", { name: "Search work items" });
    const assigned = board.getByRole("button", { name: "Assigned to me" });
    const parentCard = column(developer, "To do").getByRole("button", { name: /Verify email delivery/ });
    const openField = (field) => board.getByRole("button", { name: field, exact: true }).click();
    const option = (name) => board.getByRole("checkbox", { name, exact: true });

    await expect(search.locator("..")).toBeVisible();
    const boardSearchSize = await search.locator("..").boundingBox();
    expect(boardSearchSize.width).toBe(backlogSearchSize.width);
    expect(boardSearchSize.height).toBe(backlogSearchSize.height);
    expect(await filters.evaluate((filter) => filter.closest("details").nextElementSibling?.textContent.trim())).toBe("Assigned to me");
    await assigned.click();
    await filters.click();
    await openField("Work type");
    await option("Subtask").check();
    await openField("Assignee");
    await option("An").check();
    await openField("Status");
    await option("In progress").check();
    await openField("Attention");
    await option("Overdue").check();
    await filters.click();
    await search.fill("Test resend limits");
    await expect(parentCard).toBeVisible();
    const overdue = parentCard.getByText("Overdue", { exact: true });
    const blocked = parentCard.getByText("Blocked", { exact: true });
    await expect(overdue).toBeVisible();
    await expect(blocked).toHaveCount(0);
    await expect(column(developer, "In progress").getByRole("button", { name: /Verify email delivery/ })).toHaveCount(0);
    await expect(board.getByRole("button", { name: /Test resend limits/ })).toHaveCount(0);

    await search.fill("Verify email delivery");
    await expect(parentCard).toHaveCount(0);
    await search.fill("Test resend next sprint");
    await expect(parentCard).toHaveCount(0);
    await search.fill("Test resend limits");
    await filters.click();
    await openField("Status");
    await option("In progress").uncheck();
    await option("In review").check();
    await expect(parentCard).toHaveCount(0);
    await option("In review").uncheck();
    await option("In progress").check();
    await openField("Attention");
    await option("Blocked").check();
    await expect(parentCard).toBeVisible();
    await expect(overdue).toBeVisible();
    await expect(blocked).toBeVisible();
    await expect(parentCard).not.toContainText(/BD-4|BD-8|BD-9|Waiting for test data/);
    await option("Overdue").uncheck();
    await expect(overdue).toHaveCount(0);
    await expect(blocked).toBeVisible();
    await filters.click();
    await parentCard.click();
    const details = developer.getByRole("dialog");
    await details.getByRole("button", { name: "Test resend limits", exact: true }).click();
    await expect(details.getByText("Waiting for test data", { exact: true })).toBeVisible();

    await pm.goto(`${projectUrl}?section=board`);
    await pm.getByRole("searchbox", { name: "Search work items" }).fill("resend");
    const pmParentCard = column(pm, "To do").getByRole("button", { name: /Verify email delivery/ });
    await expect(pmParentCard.getByText("Blocked", { exact: true })).toHaveCount(1);
    await expect(pmParentCard.getByText("Overdue", { exact: true })).toHaveCount(1);
});

test("Backlog and Sprint tables align with the active Sprint when it scrolls", async ({ page: pm }, testInfo) => {
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        for (const id of ["story", "task", "planned"]) {
            backlog.items.find((item) => item.id === id).dueDate = "2020-10-13";
        }
        for (let index = 0; index < 16; index++) {
            backlog.items.push({ id: `sprint-extra-${index}`, sequence: 20 + index, type: "Task",
                title: `Extra Sprint work ${index}`, status: "To do", sprint: "Sprint 1" });
        }
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    await pm.goto(`${projectUrl}?section=backlog`);

    const active = pm.getByRole("region", { name: "Sprint 1", exact: true });
    const planned = pm.getByRole("region", { name: "Sprint 2", exact: true });
    const product = pm.getByRole("region", { name: "Product Backlog" });
    const activeRow = active.getByRole("row", { name: /Verify email delivery/ });
    const plannedRow = planned.getByRole("row", { name: /Future sprint work/ });
    const productRow = product.getByRole("row", { name: /BD-1 Email verification/ });
    await expect(activeRow).toBeVisible();
    const panelOverflows = (group) => group.getByRole("table").evaluate((table) => {
        const panel = table.parentElement;
        return panel.scrollHeight > panel.clientHeight;
    });
    expect(await panelOverflows(active)).toBe(true);
    expect(await panelOverflows(planned)).toBe(false);
    expect(await panelOverflows(product)).toBe(false);

    const columnPositions = (row) => row.locator("td").evaluateAll((cells) => cells.map((cell) => {
        const { left, width } = cell.getBoundingClientRect();
        return [Math.round(left), Math.round(width)];
    }));
    const referenceColumns = await columnPositions(activeRow);
    expect(await columnPositions(plannedRow)).toEqual(referenceColumns);
    expect(await columnPositions(productRow)).toEqual(referenceColumns);
    const overdueIcon = (row) => row.getByRole("img", { name: "Overdue", exact: true });
    const referenceWarningX = (await overdueIcon(activeRow).boundingBox()).x;
    expect((await overdueIcon(plannedRow).boundingBox()).x).toBeCloseTo(referenceWarningX);
    expect((await overdueIcon(productRow).boundingBox()).x).toBeCloseTo(referenceWarningX);
    if (testInfo.project.name === "desktop") {
        const statusCounts = (group) => group.getByRole("group", { name: "Work items by status" });
        const referenceCountsX = (await statusCounts(active).boundingBox()).x;
        expect((await statusCounts(planned).boundingBox()).x).toBeCloseTo(referenceCountsX);
        expect((await statusCounts(product).boundingBox()).x).toBeCloseTo(referenceCountsX);
    }
});

test("Task mentions notify the selected member and open Comments for the right task", async ({ page: pm, context }) => {
    test.setTimeout(60000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto("/workspace-home#notifications");

    await pm.goto(`${projectUrl}?section=backlog`);
    await taskCard(pm).click();
    const pmDetails = pm.getByRole("dialog");
    await pmDetails.locator("summary").filter({ hasText: "Comments" }).click();
    const draft = pmDetails.getByRole("textbox", { name: "Write a comment", exact: true });
    const post = pmDetails.getByRole("button", { name: "Post comment", exact: true });
    await expect(pmDetails.getByText("No comments yet.", { exact: true })).toHaveCount(0);
    await expect(draft).toHaveAttribute("rows", "1");
    await expect(post).toBeDisabled();
    const { backgroundColor: idleBackground, borderTopColor: idleBorder, height: idleHeight } = await draft.evaluate((field) => {
        const { backgroundColor, borderTopColor } = getComputedStyle(field);
        return { backgroundColor, borderTopColor, height: field.getBoundingClientRect().height };
    });
    await draft.click();
    await expect.poll(async () => (await draft.boundingBox()).height).toBe(idleHeight);
    await expect(draft).not.toHaveCSS("background-color", idleBackground);
    await expect(draft).toHaveCSS("border-top-color", idleBorder);
    await expect(draft).toHaveCSS("outline-style", "none");
    await expect(post).toBeDisabled();
    await expect(pmDetails.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await draft.fill("First line\nSecond line");
    await expect.poll(async () => (await draft.boundingBox()).height).toBeGreaterThan(idleHeight);
    await draft.fill("Can you check this, @An");
    await expect(pmDetails.getByRole("option", { name: /An.*board-dev@example.com/ })).toBeVisible();
    await draft.press("Enter");
    await expect(draft).toHaveValue(`Can you check this, @${developerEmail} `);
    await post.click();
    await expect.poll(async () => (await draft.boundingBox()).height).toBe(idleHeight);
    await expect(pmDetails.getByText("@An", { exact: true })).toBeVisible();

    const mentions = developer.getByRole("region", { name: "Task mentions notifications" });
    const notice = mentions.getByRole("listitem").filter({ hasText: "Mentioned in BD-2 · Verify email delivery" });
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("Lead mentioned you");
    await notice.getByRole("link", { name: "Open task" }).click();
    const linkedDetails = developer.getByRole("dialog", { name: /BD-2/ });
    await expect(linkedDetails.getByText("@An", { exact: true })).toBeVisible();
    await linkedDetails.getByRole("button", { name: "Close work item" }).click();
    await expect(linkedDetails).toBeHidden();
    await developer.goto(`${projectUrl}?section=board`);
    await taskCard(developer).click();
    const boardDetails = developer.getByRole("dialog");
    await boardDetails.locator("summary").filter({ hasText: "Comments" }).click();
    await boardDetails.getByRole("button", { name: "Reply", exact: true }).click();
    const reply = boardDetails.getByRole("textbox", { name: "Write a reply" });
    await reply.fill("I’ll check it, @Lead");
    await boardDetails.getByRole("option", { name: /Lead.*board-pm@example.com/ }).click();
    await boardDetails.getByRole("button", { name: "Post reply", exact: true }).click();
    await expect(pmDetails.getByText("@Lead", { exact: true })).toBeVisible();

    const actions = pmDetails.getByRole("button", { name: "More comment actions", exact: true });
    await expect(pmDetails.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await draft.fill("Unsent comment");
    const composerInputId = await draft.getAttribute("id");
    await actions.click();
    await pmDetails.getByRole("group", { name: "Comment actions", exact: true }).getByRole("button", { name: "Edit", exact: true }).click();
    const edit = pmDetails.getByRole("textbox", { name: "Edit comment", exact: true });
    await expect(edit).toBeFocused();
    await expect(edit).toHaveAttribute("id", composerInputId);
    await expect(edit).toHaveValue(`Can you check this, @${developerEmail}`);
    await expect(pmDetails.getByRole("button", { name: "Save changes", exact: true })).toBeDisabled();
    await edit.fill("Could you check retries, @An");
    await edit.press("Enter");
    await pmDetails.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(actions).toBeFocused();
    await expect(draft).toHaveValue("Unsent comment");
    await expect(boardDetails.getByText(/Could you check retries/)).toBeVisible();
    await developer.goto("/workspace-home#notifications");
    await expect(notice).toHaveCount(1);
    await expect(notice).toHaveAttribute("data-unread", "false");
    await pm.goto("/workspace-home#notifications");
    await expect(pm.getByRole("region", { name: "Task mentions notifications" }).getByRole("listitem")).toHaveCount(1);
});

test("Bug and Subtask comments open from mentions and survive Backlog restore", async ({ page: pm, context }) => {
    test.setTimeout(90000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items.push({ id: "comment-bug", sequence: 8, type: "Bug", title: "Resend requests fail",
            sprint: "Sprint 1", status: "To do" });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await pm.goto(`${projectUrl}?section=backlog`);

    const pmDetails = pm.getByRole("dialog");
    const devDetails = developer.getByRole("dialog");
    const bug = pm.getByRole("row", { name: /Resend requests fail/ });
    const subtask = pmDetails.getByRole("button", { name: "Test resend limits", exact: true });
    const targets = [
        { id: "comment-bug", key: "BD-8", title: "Resend requests fail", type: "Bug", open: () => bug.getByRole("button", { name: /Resend requests fail/ }).click() },
        { id: "subtask", key: "BD-4", title: "Test resend limits", type: "Subtask", open: async () => {
            await taskCard(pm).click();
            await subtask.click();
        } },
    ];
    const comments = (panel) => panel.locator("summary").filter({ hasText: "Comments" });

    for (const target of targets) {
        await developer.goto("/workspace-home#notifications");
        await target.open();
        await comments(pmDetails).click();
        const draft = pmDetails.getByRole("textbox", { name: "Write a comment", exact: true });
        await expect(pmDetails.getByText("No comments yet.", { exact: true })).toHaveCount(0);
        await expect(draft).toHaveAttribute("rows", "1");
        await draft.click();
        await expect(draft).toBeFocused();
        await draft.fill(`Please check ${target.type}, @An`);
        await pmDetails.getByRole("option", { name: /An.*board-dev@example.com/ }).click();
        await pmDetails.getByRole("button", { name: "Post comment", exact: true }).click();
        await expect(pmDetails.getByText("@An", { exact: true })).toBeVisible();
        const thread = pmDetails.getByRole("list", { name: "Task comments", exact: true });
        await expect(thread.getByRole("listitem").first()).toHaveCSS("border-top-width", "0px");
        const actions = thread.getByRole("button", { name: "More comment actions", exact: true });
        const pmComposerInputId = await draft.getAttribute("id");
        await actions.click();
        const menu = thread.getByRole("group", { name: "Comment actions", exact: true });
        await expect(menu.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
        await menu.getByRole("button", { name: "Edit", exact: true }).click();
        const edit = pmDetails.getByRole("textbox", { name: "Edit comment", exact: true });
        await expect(edit).toBeFocused();
        await expect(edit).toHaveAttribute("id", pmComposerInputId);
        await expect(edit).toHaveValue(`Please check ${target.type}, @${developerEmail}`);
        await expect(thread.getByRole("textbox")).toHaveCount(0);
        await edit.fill("Discard these changes");
        await edit.press("Escape");
        await expect(actions).toBeFocused();
        await expect(draft).toHaveValue("");
        await expect(thread.getByText(/Discard these changes/)).toHaveCount(0);
        await actions.click();
        await menu.getByRole("button", { name: "Edit", exact: true }).click();
        await edit.fill(`Please review ${target.type}, @${developerEmail}`);
        await pmDetails.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(thread.getByText("Edited", { exact: true })).toBeVisible();

        const notice = developer.getByRole("region", { name: "Task mentions notifications" }).getByRole("listitem")
            .filter({ hasText: `Mentioned in ${target.key} · ${target.title}` });
        await expect(notice).toHaveCount(1);
        await notice.getByRole("link", { name: "Open task" }).click();
        await expect(developer).toHaveURL(new RegExp(`section=backlog&task=${target.id}$`));
        await expect(devDetails).toHaveAccessibleName(new RegExp(`${target.key}.*${target.type}`));
        await expect(devDetails.getByText("@An", { exact: true })).toBeVisible();
        await expect(devDetails.getByText(`Please review ${target.type},`, { exact: false })).toBeVisible();
        await expect(devDetails.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
        await expect(devDetails.getByRole("button", { name: "More comment actions", exact: true })).toHaveCount(0);
        const source = devDetails.getByRole("list", { name: "Task comments", exact: true });
        const replyAction = source.getByRole("button", { name: "Reply", exact: true });
        const composer = devDetails.getByRole("textbox", { name: "Write a comment", exact: true });
        const composerInputId = await composer.getAttribute("id");
        await replyAction.click();
        const reply = devDetails.getByRole("textbox", { name: "Write a reply", exact: true });
        await expect(reply).toBeFocused();
        await expect(reply).toHaveAttribute("id", composerInputId);
        await expect(reply).toHaveAccessibleDescription("Replying to Lead");
        await expect(source.getByRole("textbox")).toHaveCount(0);
        await reply.press("Escape");
        await expect(composer).toHaveAttribute("id", composerInputId);
        await replyAction.click();
        await reply.fill("@Le");
        await expect(devDetails.getByRole("option", { name: /Lead.*board-pm@example.com/ })).toBeVisible();
        await reply.fill(`Checked the ${target.type}.`);
        await devDetails.getByRole("button", { name: "Post reply", exact: true }).click();
        await expect(composer).toHaveValue("");
        await expect(pmDetails.getByText(`Checked the ${target.type}.`, { exact: true })).toBeVisible();
        await pmDetails.getByRole("button", { name: "Close work item" }).click();
    }

    await bug.getByRole("button", { name: "Actions for BD-8", exact: true }).click();
    await bug.getByRole("button", { name: "Delete", exact: true }).click();
    await pmDetails.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(bug).toHaveCount(0);
    await taskCard(pm).click();
    await pmDetails.getByRole("button", { name: "Actions for BD-4", exact: true }).click();
    await pmDetails.getByRole("group", { name: "Subtask actions" }).getByRole("button", { name: "Delete", exact: true }).click();
    await pmDetails.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(subtask).toHaveCount(0);
    await pmDetails.getByRole("button", { name: "Close work item" }).click();
    await developer.reload();
    await expect(developer.getByRole("status").filter({ hasText: "This work item is no longer available." })).toBeVisible();
    await expect(devDetails).toBeHidden();

    await pm.locator("summary").filter({ hasText: "Filters" }).click();
    await pm.getByRole("button", { name: "Deleted work items", exact: true }).click();
    for (const { key } of targets) {
        await pmDetails.getByRole("button", { name: `Restore ${key}`, exact: true }).click();
    }
    await expect(pmDetails.getByText("No deleted work items.", { exact: true })).toBeVisible();
    await pmDetails.getByRole("button", { name: "Close deleted work items" }).click();
    await pm.reload();
    for (const target of targets) {
        await target.open();
        await comments(pmDetails).click();
        await expect(pmDetails.getByText("@An", { exact: true })).toBeVisible();
        await expect(pmDetails.getByText(`Checked the ${target.type}.`, { exact: true })).toBeVisible();
        await pmDetails.getByRole("button", { name: "Close work item" }).click();
    }
});

test("Board shares Bug and Subtask comments, mentions, edits and deletes with Backlog", async ({ page: pm, context }) => {
    test.setTimeout(90000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.evaluate((email) => {
        const key = `devsphere.demo.backlog:${email}:board-demo`;
        const backlog = JSON.parse(localStorage.getItem(key));
        backlog.items.push({ id: "board-comment-bug", sequence: 8, type: "Bug", title: "Broken resend link",
            sprint: "Sprint 1", status: "To do" });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, pmEmail);
    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await pm.goto(`${projectUrl}?section=board`);
    const boardDetails = pm.getByRole("dialog");
    const backlogDetails = developer.getByRole("dialog");
    const cases = [
        { type: "Bug", title: "Broken resend link", id: "board-comment-bug", key: "BD-8" },
        { type: "Subtask", title: "Test resend limits", id: "subtask", key: "BD-4" },
    ];

    async function deleteComment(thread) {
        await thread.getByRole("button", { name: "More comment actions", exact: true }).click();
        await thread.getByRole("group", { name: "Comment actions", exact: true }).getByRole("button", { name: "Delete", exact: true }).click();
        await thread.getByRole("group", { name: "Confirm delete comment", exact: true }).getByRole("button", { name: "Delete", exact: true }).click();
    }

    for (const { type, title, id, key } of cases) {
        await developer.goto("/workspace-home#notifications");
        if (type === "Bug") await pm.getByRole("button", { name: new RegExp(title) }).click();
        else {
            await taskCard(pm).click();
            await boardDetails.getByRole("button", { name: title, exact: true }).click();
        }

        await boardDetails.locator("summary").filter({ hasText: "Comments" }).click();
        const composer = boardDetails.getByRole("textbox", { name: "Write a comment", exact: true });
        const inputId = await composer.getAttribute("id");
        await composer.fill(`Board note about the ${type}, @An`);
        await boardDetails.getByRole("option", { name: /An.*board-dev@example.com/ }).click();
        await boardDetails.getByRole("button", { name: "Post comment", exact: true }).click();
        const notice = developer.getByRole("region", { name: "Task mentions notifications" }).getByRole("listitem")
            .filter({ hasText: `Mentioned in ${key} · ${title}` });
        await notice.getByRole("link", { name: "Open task" }).click();
        await expect(developer).toHaveURL(new RegExp(`section=backlog&task=${id}$`));
        await expect(backlogDetails.getByText("@An", { exact: true })).toBeVisible();
        await expect(backlogDetails.getByRole("button", { name: "More comment actions", exact: true })).toHaveCount(0);

        await backlogDetails.getByRole("button", { name: "Reply", exact: true }).click();
        await backlogDetails.getByRole("textbox", { name: "Write a reply", exact: true }).fill("Reply from Backlog");
        await backlogDetails.getByRole("button", { name: "Post reply", exact: true }).click();
        await expect(boardDetails.getByRole("list", { name: "Replies" })).toContainText("Reply from Backlog");
        const boardThread = boardDetails.getByRole("list", { name: "Task comments", exact: true });
        await boardThread.getByRole("button", { name: "More comment actions", exact: true }).click();
        await boardThread.getByRole("button", { name: "Edit", exact: true }).click();
        const edit = boardDetails.getByRole("textbox", { name: "Edit comment", exact: true });
        await expect(edit).toHaveAttribute("id", inputId);
        await expect(edit).toHaveValue(`Board note about the ${type}, @${developerEmail}`);
        await edit.fill("Updated from Board");
        await boardDetails.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(backlogDetails.getByText("Updated from Board", { exact: true })).toBeVisible();

        await deleteComment(boardThread);
        await expect(backlogDetails.getByText("Comment deleted.", { exact: true })).toBeVisible();
        const backlogReplies = backlogDetails.getByRole("list", { name: "Replies" });
        await expect(backlogReplies).toContainText("Reply from Backlog");
        await deleteComment(backlogReplies);
        await expect(boardDetails.getByText("Comment deleted.", { exact: true })).toHaveCount(0);
        await boardDetails.getByRole("button", { name: "Close work item" }).click();
    }
});

test("Backlog authors confirm comment deletion and keep replies until the last one is deleted", async ({ page: pm, context }) => {
    test.setTimeout(90000);
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    const developer = await context.newPage();
    await signIn(developer, developerEmail);

    async function openComments(page) {
        await page.goto(`${projectUrl}?section=backlog`);
        await taskCard(page).click();
        const details = page.getByRole("dialog");
        await details.locator("summary").filter({ hasText: "Comments" }).click();
        return details;
    }

    async function confirmDeletion(comment) {
        await comment.getByRole("button", { name: "More comment actions", exact: true }).click();
        await comment.getByRole("button", { name: "Delete", exact: true }).click();
        return comment.getByRole("group", { name: "Confirm delete comment", exact: true });
    }

    const details = await openComments(pm);
    const draft = details.getByRole("textbox", { name: "Write a comment", exact: true });
    const summary = details.locator("summary").filter({ hasText: "Comments" });
    await draft.fill("Original thread");
    await details.getByRole("button", { name: "Post comment", exact: true }).click();
    await expect(summary.locator("span")).toHaveText("1");
    await draft.fill("Standalone comment");
    await details.getByRole("button", { name: "Post comment", exact: true }).click();
    await expect(summary.locator("span")).toHaveText("2");

    const standalone = details.getByRole("listitem").filter({ hasText: "Standalone comment" });
    const confirmation = await confirmDeletion(standalone);
    await expect(standalone.getByText("Standalone comment", { exact: true })).toBeVisible();
    await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(summary.locator("span")).toHaveText("2");
    await confirmDeletion(standalone);
    await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(standalone).toHaveCount(0);
    await expect(summary.locator("span")).toHaveText("1");
    await expect(details.getByText("Comment deleted.", { exact: true })).toHaveCount(0);

    const devDetails = await openComments(developer);
    await expect(devDetails.getByRole("button", { name: "More comment actions", exact: true })).toHaveCount(0);
    await devDetails.getByRole("button", { name: "Reply", exact: true }).click();
    await devDetails.getByRole("textbox", { name: "Write a reply", exact: true }).fill("Reply from developer");
    await devDetails.getByRole("button", { name: "Post reply", exact: true }).click();
    await expect(summary.locator("span")).toHaveText("2");
    const parent = details.getByRole("listitem").filter({ hasText: "Original thread" });
    await (await confirmDeletion(parent)).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(details.getByText("Original thread", { exact: true })).toHaveCount(0);
    await expect(details.getByText("Comment deleted.", { exact: true })).toBeVisible();
    await expect(details.getByRole("button", { name: "Reply", exact: true })).toHaveCount(0);
    await expect(details.getByRole("list", { name: "Replies" })).toContainText("Reply from developer");
    await expect(summary.locator("span")).toHaveText("1");

    const reopened = await openComments(developer);
    await expect(reopened.getByText("Comment deleted.", { exact: true })).toBeVisible();
    const reply = reopened.getByRole("list", { name: "Replies" }).getByRole("listitem");
    await (await confirmDeletion(reply)).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(reopened.getByText("Comment deleted.", { exact: true })).toHaveCount(0);
    await expect(reopened.getByText("Reply from developer", { exact: true })).toHaveCount(0);
    await expect(summary.locator("span")).toHaveText("0");
});

test("DevSphere Board appends sample cards to the current sprint and preserves existing work", async ({ page: pm }) => {
    test.setTimeout(60000);
    const route = "/w/devsphere/projects?section=board";
    const existing = { id: "existing", sequence: 40, type: "Task", title: "My existing task",
        sprint: "Current Sprint", status: "To do", points: "7" };
    const invitation = {
        id: "3", sequence: 3, type: "Task", title: "Build invitation card", sprint: existing.sprint,
        status: "In progress", dueDate: "2026-12-03",
        acceptanceCriteria: [{ id: "original-criterion", description: "Show Accept and Decline", kind: "MANUAL", evidence: [] }],
    };
    await signIn(pm, pmEmail);
    await pm.evaluate(({ email, item, invitation }) => {
        const key = `devsphere.demo.backlog:${email}:devsphere`;
        sessionStorage.setItem(key, JSON.stringify({ items: [item, invitation], sprints: [{ name: item.sprint, status: "ACTIVE" }] }));
        sessionStorage.setItem(`${key}:lastSequence`, "50");
    }, { email: pmEmail, item: existing, invitation });
    await pm.goto(route);
    for (const status of ["To do", "In progress", "In review", "Done"]) {
        await expect(column(pm, status).getByRole("group", { name: `${status} cards` }).getByRole("button").first()).toBeVisible();
    }
    const blocked = pm.getByRole("button", { name: /\[Sample\] Send the invitation reminder/ });
    await expect(blocked).toContainText("Blocked");
    await expect(blocked.getByRole("img", { name: "Overdue", exact: true })).toBeVisible();
    await expect(pm.getByRole("button", { name: /My existing task/ })).toBeVisible();
    const samples = pm.getByRole("region", { name: "Sprint board" }).locator("button[draggable]").filter({ hasText: "[Sample]" });
    await expect(samples).toHaveCount(15);
    await pm.reload();
    await expect(samples).toHaveCount(15);
    const saved = await pm.evaluate((email) => JSON.parse(sessionStorage.getItem(`devsphere.demo.backlog:${email}:devsphere`)), pmEmail);
    expect(saved.sprints).toEqual([{ name: "Current Sprint", status: "ACTIVE" }]);
    expect(saved.items[0]).toEqual(existing);
    expect(saved.items[2].sequence).toBe(51);
    expect(saved.items[1]).toMatchObject({ ...invitation, acceptanceCriteria: expect.arrayContaining(invitation.acceptanceCriteria) });
    expect(saved.items[1].acceptanceCriteria).toHaveLength(2);
    expect(saved.items.filter(({ id }) => id.startsWith("devsphere-subtask-sample-"))).toHaveLength(4);
    const parentBySubtask = {
        "devsphere-criterion-subtask-sample-acceptance": "devsphere-board-sample-verify-acceptance",
        "devsphere-criterion-subtask-sample-access": "devsphere-board-sample-verify-acceptance",
        "devsphere-criterion-subtask-sample-visibility": "devsphere-board-sample-today",
        "devsphere-criterion-subtask-sample-refresh": "devsphere-board-sample-today",
    };
    const criterionSubtasks = (items) => items.filter(({ id }) => Object.hasOwn(parentBySubtask, id));
    expect(criterionSubtasks(saved.items)).toHaveLength(4);
    for (const { id, parentId } of criterionSubtasks(saved.items)) expect(parentId).toBe(parentBySubtask[id]);
    const details = pm.getByRole("dialog");
    async function expectInvitationCriterionSample() {
        await pm.getByRole("button", { name: /Build invitation card/ }).click();
        const criterion = details.locator("summary").filter({ hasText: "Display the sender and role on the invitation card." });
        await expect(criterion).toContainText("Waiting for review");
        await criterion.getByRole("button").click();
        await expect(details.getByText("The invitation card displays the sender name and the invited role.", { exact: true })).toBeVisible();
        await expect(details.getByRole("button", { name: "Pass", exact: true })).toHaveCount(0);
        await details.getByRole("button", { name: "Close work item" }).click();
    }
    async function expectSampleHierarchy() {
        await pm.getByRole("button", { name: /Improve workspace invitations/ }).click();
        const subtasks = details.locator("summary").filter({ hasText: /^Subtasks/ });
        await expect(subtasks).toHaveCount(0);
        await details.getByRole("button", { name: /Manage pending invitations/ }).click();
        await expect(subtasks).toHaveCount(0);
        await details.getByRole("button", { name: /Verify invitation acceptance/ }).click();
        await expect(details.getByRole("button", { name: "[Sample] Check workspace access", exact: true })).toBeVisible();
        await details.getByRole("button", { name: "[Sample] Check invitation acceptance", exact: true }).click();
        await expect(details.getByText("The invitation can be accepted.", { exact: true })).toBeVisible();
        await details.getByRole("button", { name: /^Back to Task/ }).click();
        await details.getByRole("button", { name: /^Back to Story/ }).click();
        await details.getByRole("button", { name: /Refresh the invitation list/ }).click();
        await expect(details.getByRole("button", { name: "[Sample] Check pending invitation visibility", exact: true })).toBeVisible();
        await expect(details.getByRole("button", { name: "[Sample] Check the invitation list refresh", exact: true })).toBeVisible();
        await details.getByRole("button", { name: "Close work item" }).click();
    }
    await expectSampleHierarchy();
    await expectInvitationCriterionSample();
    const reviewTask = pm.getByRole("button", { name: /\[Sample\] Review invitation card/ });
    await column(pm, "In review").getByRole("button", { name: /\[Sample\] Review invitation card/ }).click();
    const reviewCriterion = details.locator("summary").filter({ hasText: "Display the sender and role on the invitation card." });
    const submissionLabel = details.getByText("Submission evidence", { exact: true });
    const duplicateNote = details.getByText("The invitation card displays the sender name and the invited role.", { exact: true });
    await expect(submissionLabel).toHaveCount(0);
    await expect(details.getByText("View criterion", { exact: true })).toHaveCount(0);
    await expect(duplicateNote).toBeHidden();
    await reviewCriterion.getByText("Waiting for review", { exact: true }).click();
    const submissionAttachment = reviewCriterion.locator("..").getByRole("listitem").filter({ hasText: "Manual check" });
    await expect(submissionAttachment.getByText("Manual check", { exact: true })).toBeVisible();
    await expect(submissionLabel).toHaveCount(0);
    await expect(duplicateNote).toHaveCount(1);
    await expect(duplicateNote).toBeVisible();
    const verifiedSample = details.locator("summary").filter({ hasText: "Show the workspace name on the invitation card." });
    await expect(verifiedSample).toContainText("Passed");
    await verifiedSample.getByText("Passed", { exact: true }).click();
    const verifiedSampleRow = verifiedSample.locator("..");
    await expect(verifiedSampleRow.getByText("The workspace name is visible at the top of the invitation card.", { exact: true })).toBeVisible();
    await expect(verifiedSampleRow.getByRole("button", { name: "Change decision", exact: true })).toBeVisible();
    const notMetSample = details.locator("summary").filter({ hasText: "Hide expired invitations." });
    await notMetSample.getByText("Failed", { exact: true }).click();
    await expect(notMetSample.locator("..").getByText("An expired invitation still appears in the list.", { exact: true })).toBeVisible();
    await expect(reviewCriterion).toContainText("Waiting for review");
    await expect(details.getByRole("button", { name: "Pass", exact: true })).toBeEnabled();
    await details.getByRole("button", { name: "Fail", exact: true }).click();
    await expect(reviewCriterion).toContainText("Failed");
    await details.getByRole("button", { name: "Close work item" }).click();

    const savedNotes = "Existing notes on the sample Story";
    const legacySubtasks = await pm.evaluate(({ email, notes, parentBySubtask }) => {
        const key = `devsphere.demo.backlog:${email}:devsphere`;
        const state = JSON.parse(sessionStorage.getItem(key));
        const story = state.items.find(({ id }) => id === "devsphere-board-sample-story");
        story.criteria = notes;
        delete story.parentId;
        delete state.items.find(({ id }) => id === "devsphere-board-sample-today").parentId;
        const review = state.items.find(({ id }) => id === "devsphere-board-sample-invitation-review");
        review.acceptanceCriteria = review.acceptanceCriteria.filter(({ id }) => id !== "devsphere-board-sample-invitation-review-not-met");
        state.items.find(({ id }) => id === "devsphere-board-sample-overdue").dueDate = "2020-11-30";
        state.items.find(({ id }) => id === "devsphere-board-sample-blocked").dueDate = "2020-12-03";
        delete state.subtaskSamplesAdded;
        state.items = state.items.filter(({ id }) => !id.startsWith("devsphere-subtask-sample-")
            && id !== "devsphere-board-sample-verify-acceptance");
        const subtasks = state.items.filter(({ id }) => Object.hasOwn(parentBySubtask, id));
        for (const subtask of subtasks) {
            subtask.parentId = parentBySubtask[subtask.id].endsWith("verify-acceptance")
                ? "devsphere-board-sample-epic" : story.id;
            subtask.description = `Saved demo notes for ${subtask.id}`;
        }
        sessionStorage.setItem(key, JSON.stringify(state));
        return subtasks;
    }, { email: pmEmail, notes: savedNotes, parentBySubtask });
    await pm.goto("/w/devsphere/projects?section=backlog");
    const novemberRow = pm.getByRole("row").filter({ hasText: "Fix duplicate invitation badges" });
    const decemberRow = pm.getByRole("row").filter({ hasText: "Send the invitation reminder" });
    const novemberDate = novemberRow.getByText("Nov 30", { exact: true });
    const decemberDate = decemberRow.getByText("Dec 3", { exact: true });
    await expect(novemberDate).toBeVisible();
    await expect(decemberDate).toBeVisible();
    expect((await novemberDate.boundingBox()).x).toBeCloseTo((await decemberDate.boundingBox()).x);
    const novemberWarning = novemberRow.getByRole("img", { name: "Overdue", exact: true });
    const decemberWarning = decemberRow.getByRole("img", { name: "Overdue", exact: true });
    await expect(novemberWarning).toBeVisible();
    await expect(decemberWarning).toBeVisible();
    expect((await novemberWarning.boundingBox()).x).toBeCloseTo((await decemberWarning.boundingBox()).x);
    await expectSampleHierarchy();
    const sprintRows = pm.getByRole("region", { name: "Current Sprint", exact: true }).getByRole("row");
    const storyLink = sprintRows.getByRole("button", { name: /Manage pending invitations/ });
    const taskLink = sprintRows.getByRole("button", { name: /Verify invitation acceptance/ });
    expect((await storyLink.boundingBox()).x).toBe((await taskLink.boundingBox()).x);
    await expect(sprintRows.filter({ hasText: /Check workspace access|Check pending invitation visibility/ })).toHaveCount(0);
    await expectInvitationCriterionSample();
    await reviewTask.click();
    await expect(reviewCriterion).toContainText("Failed");
    await expect(verifiedSample).toContainText("Passed");
    await expect(notMetSample).toContainText("Failed");
    await reviewCriterion.getByText("Failed", { exact: true }).click();
    await expect(submissionLabel).toHaveCount(0);
    await expect(duplicateNote).toHaveCount(1);
    await reviewCriterion.locator("..").getByRole("button", { name: "Change decision", exact: true }).click();
    await reviewCriterion.locator("..").getByRole("button", { name: "Pass", exact: true }).click();
    await expect(reviewCriterion).toContainText("Passed");
    await details.getByRole("button", { name: "Close work item" }).click();
    const reloaded = await pm.evaluate((email) => JSON.parse(sessionStorage.getItem(`devsphere.demo.backlog:${email}:devsphere`)), pmEmail);
    expect(reloaded.items.find(({ id }) => id === "devsphere-board-sample-story").criteria).toBe(savedNotes);
    expect(reloaded.items[0]).toEqual(existing);
    expect(criterionSubtasks(reloaded.items)).toEqual(legacySubtasks.map((item) => ({ ...item, parentId: parentBySubtask[item.id] })));
    await pm.getByRole("button", { name: /Add the resend invitation action/ }).click();
    const cases = [
        { title: /Add loading feedback/, bug: 0, blocked: 0, overdue: 0 },
        { title: /Bug only/, bug: 1, blocked: 0, overdue: 0 },
        { title: /Blocked only/, bug: 0, blocked: 1, overdue: 0 },
        { title: /Overdue only/, bug: 0, blocked: 0, overdue: 1 },
        { title: /Bug \+ Blocked \+ Overdue/, bug: 1, blocked: 1, overdue: 1 },
    ];
    for (const { title, bug, blocked, overdue } of cases) {
        const button = details.getByRole("button", { name: title });
        await expect(button).toHaveCount(1);
        const card = button.locator("..").locator("..");
        const alert = card.getByRole("button", { name: /^View alerts for / });
        await expect(card.getByText("Bug", { exact: true })).toHaveCount(0);
        await expect(card.locator("time")).toHaveCount(0);
        await expect(card.getByRole("img", { name: /Blocked|Overdue/ })).toHaveCount(0);
        if (bug || blocked || overdue) {
            await expect(alert).toHaveCount(1);
            await alert.click();
            await expect(details.getByText("Bug", { exact: true })).toHaveCount(bug);
            await expect(details.getByRole("region", { name: "Reported blocker", exact: true })).toHaveCount(blocked);
            await expect(details.getByRole("img", { name: "Overdue", exact: true })).toHaveCount(overdue);
            await details.getByRole("button", { name: /^Back to Task/ }).click();
        } else {
            await expect(alert).toHaveCount(0);
        }
    }
});

test("Board columns scroll independently and PM can add Bug, Task, Story, and Epic to the active sprint", async ({ page }) => {
    await page.setViewportSize({ ...page.viewportSize(), height: 620 });
    await signIn(page, pmEmail);
    await page.evaluate(({ pmEmail }) => {
        const slug = "board-scroll";
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Board Scroll", ownerEmail: pmEmail, createdBy: "Lead", status: "ACTIVE" },
            project: { name: "Board Scroll", projectKey: "BS", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "Lead", status: "ACCEPTED" } },
            members: [{ id: pmEmail, email: pmEmail, displayName: "Lead", role: "Owner", status: "ACTIVE" }],
        }]));
        const items = ["To do", "In progress"].flatMap((status, column) => Array.from({ length: 12 }, (_, index) => ({
            id: `${column}-${index}`, sequence: column * 12 + index + 1, type: "Task",
            title: `${status} example ${index + 1}`, status, sprint: "Sprint 1",
        })));
        items.push({ id: "single", sequence: 25, type: "Task", title: "Only review card", status: "In review", sprint: "Sprint 1" });
        localStorage.setItem(`devsphere.demo.backlog:${pmEmail}:${slug}`, JSON.stringify({
            items, sprints: [{ name: "Sprint 1", status: "ACTIVE" }],
        }));
    }, { pmEmail });
    await page.goto("/w/board-scroll/projects?section=board");
    const list = page.getByRole("group", { name: "To do cards", exact: true });
    const progress = page.getByRole("group", { name: "In progress cards", exact: true });
    const create = page.getByRole("button", { name: "Create work item", exact: true });
    await expect(create).toBeVisible();
    const emptyColumn = column(page, "Done");
    const reviewColumn = column(page, "In review");
    const emptyBounds = await emptyColumn.boundingBox();
    const emptyHeading = await emptyColumn.getByRole("heading").boundingBox();
    const reviewBounds = await reviewColumn.boundingBox();
    const singleCard = await reviewColumn.getByRole("button", { name: /Only review card/ }).boundingBox();
    expect(emptyBounds.height).toBeLessThanOrEqual(emptyHeading.height + 22);
    expect(reviewBounds.y + reviewBounds.height - singleCard.y - singleCard.height).toBeLessThanOrEqual(12);
    const footer = await create.boundingBox();
    await expect.poll(() => list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
    await expect.poll(() => progress.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
    await list.evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    expect(await progress.evaluate((node) => node.scrollTop)).toBe(0);
    expect((await create.boundingBox()).y).toBe(footer.y);
    const createdTypes = ["Bug", "Task", "Story", "Epic"];
    for (const type of createdTypes) {
        await create.click();
        await page.getByRole("button", { name: "Work type: Task", exact: true }).click();
        await page.getByRole("group", { name: "Choose work type" }).getByRole("button", { name: type, exact: true }).click();
        await page.getByRole("textbox", { name: "Title", exact: true }).fill(`${type} created from Board`);
        await page.getByRole("button", { name: "Create", exact: true }).click();
        await expect(list.getByRole("button", { name: new RegExp(`${type} created from Board`) })).toBeInViewport();
    }
    await page.reload();
    for (const type of createdTypes) {
        const card = list.getByRole("button", { name: new RegExp(`${type} created from Board`) });
        await expect(card).toHaveCount(1);
        if (type === "Bug") await expect(card.getByText("Bug", { exact: true })).toBeVisible();
        else await expect(card.getByRole("img", { name: type, exact: true })).toBeAttached();
    }
});

test("Board keeps the Bug title when another tab completes the active sprint", async ({ page: pm, context }) => {
    await signIn(pm, pmEmail);
    await seedBoard(pm);
    await pm.goto(`${projectUrl}?section=board`);
    const otherTab = await context.newPage();
    await signIn(otherTab, pmEmail);
    await otherTab.goto(`${projectUrl}?section=board`);

    await pm.getByRole("button", { name: "Create work item", exact: true }).click();
    await pm.getByRole("button", { name: "Work type: Task", exact: true }).click();
    await pm.getByRole("group", { name: "Choose work type" }).getByRole("button", { name: "Bug", exact: true }).click();
    const title = pm.getByRole("textbox", { name: "Title", exact: true });
    const draft = "Bug drafted before Sprint completion";
    await title.fill(draft);

    await otherTab.getByRole("button", { name: "SCRUM Sprint 1", exact: true }).click();
    await otherTab.getByRole("dialog", { name: "Active sprint", exact: true }).getByRole("button", { name: "Complete", exact: true }).click();
    await otherTab.getByRole("dialog", { name: "Complete Sprint 1", exact: true }).getByRole("button", { name: "Complete", exact: true }).click();

    const empty = pm.getByRole("region", { name: "No active sprint", exact: true });
    await expect(empty.getByRole("alert")).toContainText("The sprint is no longer active");
    await expect(title).toHaveValue(draft);
    await expect(empty.getByRole("button", { name: "Work type: Bug", exact: true })).toBeVisible();
    await expect(empty.getByRole("button", { name: "Create", exact: true })).toBeDisabled();
    await title.press("Enter");
    const items = await pm.evaluate((email) => JSON.parse(localStorage.getItem(`devsphere.demo.backlog:${email}:board-demo`)).items, pmEmail);
    expect(items.some(({ title }) => title === draft)).toBe(false);
    await empty.getByRole("button", { name: "Cancel creating work item", exact: true }).click();
    await expect(title).toHaveCount(0);
});
