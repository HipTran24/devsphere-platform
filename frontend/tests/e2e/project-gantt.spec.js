import { expect, test } from "@playwright/test";

const slug = "manual-gantt-demo";
const projectUrl = `/w/${slug}/projects`;
const pmEmail = "gantt-pm@example.com";
const developerEmail = "gantt-dev@example.com";
const viewerEmail = "gantt-viewer@example.com";
const storageKey = `devsphere.demo.backlog:${pmEmail}:${slug}`;

async function signIn(page, email) {
    await page.goto("/login");
    await page.locator('input[name="email"]:visible').fill(email);
    await page.locator('input[name="password"]:visible').fill("demo-password-123");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace-home$/);
}

async function seedGantt(page, scheduled = false) {
    await page.evaluate(({ slug, pmEmail, developerEmail, viewerEmail, storageKey, scheduled }) => {
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Manual Gantt Demo", ownerEmail: pmEmail, createdBy: "PM", status: "ACTIVE" },
            project: { name: "Manual Gantt Demo", projectKey: "GT", status: "PLANNING",
                pmAssignment: { email: pmEmail, displayName: "PM", status: "ACCEPTED" } },
            members: [
                { id: pmEmail, email: pmEmail, displayName: "PM", role: "Owner", status: "ACTIVE" },
                { id: developerEmail, email: developerEmail, displayName: "An", role: "Member", projectRole: "Developer", status: "ACTIVE" },
                { id: viewerEmail, email: viewerEmail, displayName: "Viewer", role: "Member", projectRole: "Viewer", status: "ACTIVE" },
            ],
        }]));
        localStorage.setItem(storageKey, JSON.stringify({
            items: [
                { id: "prerequisite", sequence: 1, type: "Task", title: "Prepare fixtures", status: "In progress",
                    sprint: "Sprint A", plannedStart: "2026-12-07", plannedEnd: "2026-12-09" },
                { id: "assigned", sequence: 2, type: "Task", title: "Verify invitation expiry", status: "To do",
                    sprint: "Sprint A", assigneeId: developerEmail, dependencyIds: ["prerequisite"], dueDate: "2026-12-08",
                    ...(scheduled && { plannedStart: "2026-12-10", plannedEnd: "2026-12-10" }) },
                { id: "unrelated", sequence: 3, type: "Task", title: "Unrelated work", status: "To do" },
                { id: "completed", sequence: 4, type: "Task", title: "Closed work", status: "Done",
                    ...(scheduled && { sprint: "Sprint A", plannedStart: "2026-12-07", plannedEnd: "2026-12-08" }) },
                { id: "subtask", sequence: 5, type: "Subtask", parentId: "unrelated", title: "Check expiry copy",
                    status: "To do", assigneeId: developerEmail,
                    ...(scheduled && { parentId: "assigned", sprint: "Sprint A", plannedStart: "2026-12-11", plannedEnd: "2026-12-11" }) },
            ],
            sprints: [{ name: "Sprint A", start: "2026-12-07T09:00", end: "2026-12-18T17:00", status: scheduled ? "ACTIVE" : "PLANNED" }],
        }));
    }, { slug, pmEmail, developerEmail, viewerEmail, storageKey, scheduled });
}

async function editSchedule(page, key, title) {
    await page.getByRole("button", { name: `Edit schedule ${key}`, exact: true }).click();
    return page.getByRole("dialog", { name: title, exact: true });
}

test("PM schedules an existing task and Developer opens it from My Tasks", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(75_000);
    await signIn(pm, pmEmail);
    await seedGantt(pm);

    await pm.goto(`${projectUrl}?section=backlog`);
    const sprint = pm.getByRole("region", { name: "Sprint A", exact: true });
    await sprint.getByRole("button", { name: "Start Sprint", exact: true }).click();
    await pm.getByRole("dialog").getByRole("button", { name: "Start with warnings", exact: true }).click();
    await expect(sprint.getByText("Active", { exact: true })).toBeVisible();
    const menu = pm.getByRole("button", { name: "Project navigation" });
    if (await menu.isVisible()) await menu.click();
    await pm.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Gantt" }).click();
    const gantt = pm.getByRole("main", { name: "Gantt" });
    await expect(gantt).toBeVisible();
    await expect(gantt.getByRole("heading", { name: "Gantt", exact: true })).toHaveCount(0);
    await expect(gantt.getByRole("button", { name: "Subtasks of GT-3", exact: true })).toHaveAttribute("aria-expanded", "false");
    await expect(gantt.getByText("Check expiry copy", { exact: true })).toBeHidden();
    const sprintGroup = gantt.getByRole("button", { name: /^Sprint A/ });
    await sprintGroup.click();
    await expect(sprintGroup).toHaveAttribute("aria-expanded", "false");
    await expect(gantt.getByRole("button", { name: "Schedule GT-2", exact: true })).toBeHidden();
    await sprintGroup.click();
    await expect(sprintGroup).toHaveAttribute("aria-expanded", "true");
    await expect(gantt.getByRole("button", { name: "Schedule GT-2", exact: true })).toBeVisible();
    const unscheduledTask = gantt.getByRole("button", { name: /Verify invitation expiry/ });
    await expect(unscheduledTask.getByText("Due 8 Dec")).toHaveCount(0);
    await expect(unscheduledTask.getByRole("img", { name: "Overdue" })).toHaveCount(0);
    await unscheduledTask.click();
    const taskDetails = pm.getByRole("dialog", { name: /GT-2.*Task/ });
    await expect(taskDetails.getByText("Planned dates", { exact: true })).toHaveCount(0);
    await expect(taskDetails.getByRole("link", { name: "Schedule", exact: true })).toHaveCount(0);
    await expect(taskDetails.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Verify invitation expiry");
    await expect(taskDetails.getByLabel("Due date", { exact: true })).toHaveValue("2026-12-08");
    await expect(taskDetails.getByLabel("Planned start")).toHaveCount(0);
    await taskDetails.getByRole("button", { name: "Close work item" }).click();
    await expect(gantt.getByRole("button", { name: /View schedule for GT-2/ })).toHaveCount(0);
    if (testInfo.project.name === "desktop") {
        await expect(gantt.getByRole("img", { name: "Sprint A: 7 Dec 2026 – 18 Dec 2026" })).toBeVisible();
        await expect(gantt.getByRole("img", { name: "Due date for GT-2, 8 Dec 2026" })).toBeVisible();
        const dates = gantt.getByRole("group", { name: "Timeline dates" });
        const selected = dates.getByRole("button", { pressed: true });
        await dates.getByRole("button").first().click();
        const before = await selected.textContent();
        const nextDate = dates.getByRole("button", { pressed: false }).last();
        const after = await nextDate.textContent();
        await nextDate.click();
        await expect(selected).toHaveText(after);
        expect(after).not.toBe(before);
    }
    const filterButton = gantt.getByRole("button", { name: /^Filters/ });
    await filterButton.click();
    const filterMenu = gantt.getByRole("group", { name: "Gantt filters" });
    await filterMenu.getByRole("radio", { name: "Outside sprint", exact: true }).check();
    await expect(gantt.getByText("Unrelated work", { exact: true })).toBeVisible();
    await expect(gantt.getByText("Verify invitation expiry", { exact: true })).toHaveCount(0);
    await filterMenu.getByRole("button", { name: "Clear sprint filters" }).click();
    await filterMenu.getByRole("button", { name: "Assignee", exact: true }).click();
    await filterMenu.getByRole("searchbox", { name: "Search assignee" }).fill("An");
    await filterMenu.getByRole("radio", { name: "An", exact: true }).check();
    await expect(gantt.getByText("Verify invitation expiry", { exact: true })).toBeVisible();
    await expect(gantt.getByText("Unrelated work", { exact: true })).toBeVisible();
    await expect(gantt.getByText("Check expiry copy", { exact: true })).toBeHidden();
    await filterMenu.getByRole("button", { name: "Sprint", exact: true }).click();
    await filterMenu.getByRole("radio", { name: "Sprint A", exact: true }).check();
    await expect(filterButton).toContainText("2");
    await expect(gantt.getByText("Unrelated work", { exact: true })).toHaveCount(0);
    await filterMenu.getByRole("button", { name: "Clear all", exact: true }).click();
    await pm.keyboard.press("Escape");
    await expect(filterMenu).toBeHidden();
    await expect(gantt.getByText("Unrelated work", { exact: true })).toBeVisible();
    await expect(pm.getByRole("button", { name: "Schedule GT-4" })).toHaveCount(0);

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=gantt`);
    const myTasks = developer.getByRole("region", { name: "My Tasks" });
    await myTasks.getByRole("button", { name: "Filters", exact: true }).click();
    const developerFilters = myTasks.getByRole("group", { name: "Gantt filters" });
    await expect(developerFilters.getByRole("button", { name: "Sprint", exact: true })).toBeVisible();
    await expect(developerFilters.getByRole("button", { name: "Assignee", exact: true })).toHaveCount(0);
    await developer.keyboard.press("Escape");
    await expect(myTasks.getByText("Verify invitation expiry", { exact: true })).toBeVisible();
    await expect(myTasks.getByText(/Depends on/)).toBeVisible();
    await expect(myTasks.getByText("Unrelated work", { exact: true })).toHaveCount(0);
    await expect(myTasks.getByRole("button", { name: "Schedule GT-2" })).toHaveCount(0);
    await expect(myTasks.getByText("Check expiry copy", { exact: true })).toBeVisible();
    await myTasks.getByRole("button", { name: /Check expiry copy/ }).click();
    const developerSubtask = developer.getByRole("dialog", { name: /GT-5.*Subtask/ });
    await expect(developerSubtask.getByText("Check expiry copy", { exact: true })).toBeVisible();
    await expect(developerSubtask.getByRole("link", { name: "Schedule", exact: true })).toHaveCount(0);
    await developerSubtask.getByRole("button", { name: "Close work item" }).click();

    await pm.getByRole("button", { name: "Schedule GT-2" }).click();
    const form = pm.getByRole("dialog", { name: "Verify invitation expiry" });
    await expect(form.locator('input[type="date"]')).toHaveCount(2);
    const plannedStart = form.getByLabel("Planned start");
    const plannedFinish = form.getByLabel("Planned finish");
    await expect(plannedStart).toBeFocused();
    await expect(plannedStart.locator("..")).toHaveCSS("border-top-color", "rgb(82, 82, 91)");
    await expect(form.getByText("· Schedule Window", { exact: true })).toBeVisible();
    const rangePrompt = form.getByText("Select a date range", { exact: true });
    await expect(rangePrompt).toBeVisible();
    const baseFont = await pm.locator("body").evaluate((body) => getComputedStyle(body).fontFamily);
    await expect(rangePrompt).toHaveCSS("font-family", baseFont);
    await expect(plannedStart).toHaveCSS("font-family", baseFont);
    if (testInfo.project.name === "mobile") {
        expect((await plannedFinish.boundingBox()).y).toBeGreaterThan((await plannedStart.boundingBox()).y);
    }
    await expect(form.getByText("Due date", { exact: true })).toBeVisible();
    await expect(form.getByText("2026-12-08", { exact: true })).toBeVisible();
    await expect(form.getByText("Assignee", { exact: true })).toHaveCount(0);
    await expect(form.getByText("Depends on", { exact: true })).toHaveCount(0);
    await expect(form.getByText("Schedule warnings", { exact: true })).toHaveCount(0);
    await expect(form.getByRole("link", { name: "Open Task" })).toHaveCount(0);
    await plannedStart.fill("2026-12-08");
    await form.getByRole("button", { name: "Reset dates" }).click();
    await expect(plannedStart).toHaveValue("");
    await expect(plannedFinish).toHaveValue("");
    await plannedStart.fill("2026-12-08");
    await form.getByLabel("Planned finish").fill("2026-12-07");
    await expect(form.getByText("Invalid date range", { exact: true })).toBeVisible();
    await expect(form.getByText("Planned finish must be on or after the start date.")).toBeVisible();
    await expect(form.getByRole("button", { name: "Save schedule", exact: true })).toBeDisabled();
    await form.getByLabel("Planned finish").fill("2026-12-10");
    await expect(form.getByText("3 days", { exact: true })).toBeVisible();
    await expect(form.getByText(/task due date/)).toHaveCSS("color", "rgb(244, 244, 245)");
    await expect(form.getByText(/must start after GT-1/)).toBeVisible();
    await form.getByLabel("Save these dates anyway").check();
    const saveButton = form.getByRole("button", { name: "Save schedule", exact: true });
    await expect(saveButton).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(saveButton.locator("svg")).toHaveCount(1);
    await saveButton.click();
    await expect(form.getByRole("button", { name: "Schedule saved", exact: true })).toBeVisible();
    const saveNotice = gantt.getByRole("status").filter({ hasText: "Schedule saved for GT-2." });
    await expect(saveNotice).toBeVisible();
    if (testInfo.project.name === "desktop") {
        await expect(pm.getByRole("button", { name: /View schedule for GT-2/ })).toBeVisible();
        await expect(pm.locator("path[marker-end]")).toHaveCount(1);
    }
    await expect(saveNotice).toBeHidden({ timeout: 4500 });

    await myTasks.getByRole("button", { name: /Verify invitation expiry/ }).click();
    const developerDetails = developer.getByRole("dialog", { name: /GT-2.*Task/ });
    await expect(developerDetails.getByText("Planned dates", { exact: true })).toHaveCount(0);
    await expect(developerDetails.getByText("2026-12-08", { exact: true })).toBeVisible();
    await expect(developerDetails.getByRole("link", { name: "Edit schedule" })).toHaveCount(0);
    await expect(developer).toHaveURL(/section=gantt$/);
    await developerDetails.getByRole("button", { name: "Close work item" }).click();

    await pm.reload();
    await pm.getByRole("button", { name: /Verify invitation expiry/ }).click();
    await expect(taskDetails.getByText("Planned dates", { exact: true })).toHaveCount(0);
    await taskDetails.getByRole("button", { name: "Close work item" }).click();
    await gantt.getByRole("button", { name: "Edit schedule GT-2", exact: true }).click();
    await expect(pm).toHaveURL(/section=gantt$/);
    await expect(form.getByLabel("Planned start")).toHaveValue("2026-12-08");
    await expect(form.getByLabel("Planned finish")).toHaveValue("2026-12-10");
    await form.getByLabel("Planned start").fill("2026-12-10");
    await form.getByLabel("Save these dates anyway").check();
    await form.getByRole("button", { name: "Save schedule", exact: true }).click();
    await expect(form).toBeHidden();
    const saved = await pm.evaluate((key) => JSON.parse(localStorage.getItem(key)).items.find(({ id }) => id === "assigned"), storageKey);
    expect(saved).toMatchObject({ dueDate: "2026-12-08", dependencyIds: ["prerequisite"], plannedStart: "2026-12-10", plannedEnd: "2026-12-10" });

    const toggle = gantt.getByRole("button", { name: "Subtasks of GT-3", exact: true });
    await toggle.click();
    await expect(gantt.getByText("Check expiry copy", { exact: true })).toBeVisible();
    await toggle.click();
    await expect(gantt.getByText("Check expiry copy", { exact: true })).toBeHidden();

    await gantt.getByRole("button", { name: "Schedule GT-3", exact: true }).click();
    const parentSchedule = pm.getByRole("dialog", { name: "Unrelated work" });
    await expect(parentSchedule.getByLabel("Planned start")).toBeVisible();
    await expect(parentSchedule.getByText("No due date", { exact: true })).toBeVisible();
    await expect(parentSchedule.getByText("Subtasks", { exact: true })).toHaveCount(0);
    await parentSchedule.getByRole("button", { name: "Close schedule" }).click();

    await gantt.getByRole("button", { name: /Unrelated work/ }).click();
    const parentDetails = pm.getByRole("dialog", { name: /GT-3.*Task/ });
    await expect(parentDetails.getByLabel("Planned start")).toHaveCount(0);
    await parentDetails.getByRole("button", { name: "Check expiry copy", exact: true }).click();
    const childDetails = pm.getByRole("dialog", { name: /GT-5.*Subtask/ });
    const title = childDetails.getByRole("textbox", { name: "Title", exact: true });
    await title.fill("Check invitation expiry copy");
    await title.press("Enter");
    await expect(childDetails.getByRole("link", { name: "Schedule", exact: true })).toHaveCount(0);
    await childDetails.getByRole("button", { name: "Close work item" }).click();
    await toggle.click();
    await gantt.getByRole("button", { name: "Schedule GT-5", exact: true }).click();
    const childSchedule = pm.getByRole("dialog", { name: "Check invitation expiry copy" });
    await childSchedule.getByLabel("Planned start").fill("2026-12-11");
    await childSchedule.getByLabel("Planned finish").fill("2026-12-12");
    await childSchedule.getByRole("button", { name: "Save schedule", exact: true }).click();
    await expect(gantt.getByText("Schedule saved for GT-5.")).toBeVisible();
    await expect(childSchedule).toBeHidden();
    await expect(gantt.getByText("Check invitation expiry copy", { exact: true })).toBeVisible();
    const work = await pm.evaluate((key) => JSON.parse(localStorage.getItem(key)).items, storageKey);
    expect(work.find(({ id }) => id === "subtask")).toMatchObject({ parentId: "unrelated", plannedStart: "2026-12-11", plannedEnd: "2026-12-12" });
    expect(work.find(({ id }) => id === "unrelated")).not.toHaveProperty("plannedStart");

    await pm.goto(`${projectUrl}?section=backlog&task=assigned&focus=details`);
    const backlogDetails = pm.getByRole("dialog", { name: /GT-2.*Task/ });
    await expect(backlogDetails.getByLabel("Due date", { exact: true })).toHaveValue("2026-12-08");
    await expect(backlogDetails.getByText("Planned dates", { exact: true })).toHaveCount(0);
    await expect(backlogDetails.getByRole("link", { name: /^(Edit schedule|Schedule)$/ })).toHaveCount(0);

    const viewer = await context.newPage();
    await signIn(viewer, viewerEmail);
    await viewer.goto(`${projectUrl}?section=gantt`);
    await expect(viewer.getByRole("heading", { name: "Project details", exact: true })).toBeVisible();
    await expect(viewer.getByRole("main", { name: "Gantt", exact: true })).toHaveCount(0);
    await expect(viewer.getByRole("link", { name: "Gantt", exact: true, includeHidden: true })).toHaveCount(0);
});

test("Today restores the real current date after navigating away or selecting another date", async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date(2026, 11, 11, 12));
    await signIn(page, pmEmail);
    await seedGantt(page, true);
    await page.goto(`${projectUrl}?section=gantt`);

    const dates = page.getByRole("group", { name: "Timeline dates" });
    const today = page.getByRole("button", { name: "Today", exact: true });
    if (testInfo.project.name === "mobile") {
        const task = page.getByRole("button", { name: /^GT-1 Prepare fixtures/ });
        const assigned = page.getByRole("button", { name: /^GT-2 Verify invitation expiry/ });
        const storedSchedule = () => page.evaluate((key) => localStorage.getItem(key), storageKey);
        const before = await storedSchedule();
        await expect(today).toHaveCount(0);
        await expect(dates).toHaveCount(0);
        await expect(task).toContainText("7 Dec 2026 – 9 Dec 2026");
        await expect(assigned).toContainText("10 Dec 2026");
        await page.reload();
        await expect(task).toContainText("7 Dec 2026 – 9 Dec 2026");
        await expect(assigned).toContainText("10 Dec 2026");
        expect(await storedSchedule()).toBe(before);
        return;
    }
    const december11 = dates.getByRole("button", { name: "11 Dec", exact: true });
    await expect(december11).toHaveAttribute("aria-current", "date");
    await expect(december11).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Next period" }).click();
    await expect(dates.getByRole("button", { pressed: true })).toHaveCount(0);
    await expect(dates.locator('[aria-current="date"]')).toHaveCount(0);
    await expect(today).toHaveAttribute("data-current", "false");

    await today.click();
    await expect(december11).toHaveAttribute("aria-pressed", "true");
    await expect(today).toHaveAttribute("data-current", "true");

    const december7 = dates.getByRole("button", { name: "7 Dec", exact: true });
    await december7.click();
    await expect(december7).toHaveAttribute("aria-pressed", "true");

    const december22 = dates.getByRole("button", { name: "22 Dec", exact: true });
    await expect(december22).toHaveCount(1);
    await december22.scrollIntoViewIfNeeded();
    await expect(december22).toBeInViewport();
    await expect(december11).toHaveAttribute("aria-current", "date");

    await today.click();
    await expect(december11).toHaveAttribute("aria-pressed", "true");
    await december11.click({ trial: true });

    await page.getByRole("button", { name: "Previous period" }).click();
    await expect(dates.getByRole("button", { pressed: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Next period" }).click();
    await expect(december11).toHaveAttribute("aria-pressed", "true");
});

async function dragByDays(page, bar, days, daysPerColumn = 1) {
    await bar.scrollIntoViewIfNeeded();
    const start = await bar.boundingBox();
    const tick = await page.getByRole("group", { name: "Timeline dates" }).getByRole("button").first().boundingBox();
    const x = start.x + start.width / 2;
    const y = start.y + start.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + days * tick.width / daysPerColumn, y, { steps: 8 });
}

test("Gantt shows planned lateness and Due date independently of actual lateness", async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date(2026, 11, 15, 12));
    await signIn(page, pmEmail);
    await seedGantt(page, true);
    await page.evaluate((key) => {
        const backlog = JSON.parse(localStorage.getItem(key));
        Object.assign(backlog.items.find(({ id }) => id === "completed"), {
            dueDate: "2026-12-09", plannedEnd: "2026-12-09",
            reviewHistory: [{ action: "approve", at: "2026-12-11T12:00:00Z" }],
        });
        Object.assign(backlog.items.find(({ id }) => id === "unrelated"), {
            dueDate: "2026-12-17", plannedStart: "2026-12-18", plannedEnd: "2026-12-20",
        });
        localStorage.setItem(key, JSON.stringify(backlog));
    }, storageKey);
    await page.goto(`${projectUrl}?section=gantt`);
    if (testInfo.project.name === "mobile") {
        const storedSchedule = () => page.evaluate((key) => localStorage.getItem(key), storageKey);
        const before = await storedSchedule();
        const details = page.getByRole("dialog");
        await page.getByRole("button", { name: /^GT-4 Closed work/ }).click();
        await expect(details.getByText("Approved late · 2 days", { exact: true })).toBeVisible();
        await details.getByRole("button", { name: "Close work item" }).click();
        await page.getByRole("button", { name: /^GT-2 Verify invitation expiry/ }).click();
        await expect(details.getByText("Overdue · 7 days", { exact: true })).toBeVisible();
        await details.getByRole("button", { name: "Close work item" }).click();
        const edit = await editSchedule(page, "GT-3", "Unrelated work");
        await expect(edit.getByLabel("Planned start")).toHaveValue("2026-12-18");
        await expect(edit.getByLabel("Planned finish")).toHaveValue("2026-12-20");
        await edit.getByLabel("Planned finish").fill("2026-12-21");
        await expect(edit.getByText(/after the task due date \(17 Dec 2026\)/)).toBeVisible();
        await expect(edit.getByRole("button", { name: "Save schedule", exact: true })).toBeDisabled();
        await edit.getByLabel("Save these dates anyway").check();
        await expect(edit.getByRole("button", { name: "Save schedule", exact: true })).toBeEnabled();
        await edit.getByRole("button", { name: "Close schedule", exact: true }).click();
        await expect(edit).toBeHidden();
        expect(await storedSchedule()).toBe(before);
        return;
    }
    const bar = page.getByRole("button", { name: "View schedule for GT-4, 7 Dec 2026 – 9 Dec 2026", exact: true });
    await expect(bar).toHaveAttribute("data-late-overlap", "true");
    await expect(bar.getByText("+2d late", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Closed work/ }).getByText("+2d late", { exact: true })).toHaveCount(0);
    await expect(bar).toHaveAccessibleDescription("Approved 2 days after due date");
    await bar.hover();
    await expect(page.getByText("· 2 days late", { exact: true }).locator("..")).toHaveCSS("opacity", "1");
    const approvalDate = await page.getByRole("button", { name: "11 Dec", exact: true }).boundingBox();
    await expect.poll(async () => {
        const bounds = await bar.boundingBox();
        return Math.abs(approvalDate.x + approvalDate.width - (bounds.x + bounds.width) - 5);
    }).toBeLessThan(2);
    await expect(bar).toHaveAttribute("data-movable", "false");
    const future = page.getByRole("button", { name: /^View schedule for GT-3,/ });
    await expect(future).toHaveAttribute("data-late-full", "true");
    await expect(future).toHaveAccessibleDescription("Planned finish 3 days after due date");
    const due = page.getByRole("img", { name: "Due date for GT-2, 8 Dec 2026" });
    const dueDay = page.getByRole("button", { name: "8 Dec", exact: true });
    const [markerBounds, dayBounds] = await Promise.all([due.boundingBox(), dueDay.boundingBox()]);
    expect(Math.abs(markerBounds.x + markerBounds.width / 2 - dayBounds.x - dayBounds.width)).toBeLessThan(2);
    await page.mouse.move(markerBounds.x + markerBounds.width / 2, markerBounds.y + markerBounds.height / 2);
    const dueTooltip = page.getByText("8 Dec 2026", { exact: true });
    await expect(dueTooltip).toBeVisible();
    await bar.click();
    await expect(page.getByRole("dialog").getByText("Approved late · 2 days", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close work item" }).click();
    await page.getByRole("button", { name: /^View schedule for GT-2,/ }).click();
    await expect(page.getByRole("dialog").getByText("Overdue · 7 days", { exact: true })).toBeVisible();
});

test("PM can pin a baseline, save an immutable schedule version, and compare it after reload", async ({ page }, testInfo) => {
    const mobile = testInfo.project.name === "mobile";
    test.setTimeout(75_000);
    await signIn(page, pmEmail);
    await seedGantt(page, true);
    await page.goto(`${projectUrl}?section=gantt`);
    const historyButton = page.getByRole("button", { name: "Schedule history", exact: true });
    const panel = page.getByRole("dialog", { name: "Schedule history" });
    const saved = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey);
    const initialItems = (await saved()).items;
    await historyButton.click();
    await expect(panel.getByRole("button", { name: "Set baseline", exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Compare with current" })).toHaveCount(0);
    if (!mobile) {
        const [triggerBounds, panelBounds] = await Promise.all([historyButton.boundingBox(), panel.boundingBox()]);
        expect(panelBounds.y).toBeGreaterThanOrEqual(triggerBounds.y + triggerBounds.height);
        expect(panelBounds.y - triggerBounds.y - triggerBounds.height).toBeLessThan(16);
    }
    await panel.getByRole("button", { name: "Set baseline", exact: true }).click();
    await panel.getByRole("button", { name: "Confirm baseline", exact: true }).click();
    await expect(panel.getByRole("button", { name: /v1 Baseline/ })).toBeVisible();
    const initial = await saved();
    expect(initial.items).toEqual(initialItems);
    expect(initial.scheduleHistory.baselineVersion).toBe(1);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    const bar = page.getByRole("button", { name: /^View schedule for GT-1,/ });
    const move = page.getByRole("dialog", { name: "Move schedule", exact: true });
    if (mobile) {
        let edit = await editSchedule(page, "GT-1", "Prepare fixtures");
        await edit.getByLabel("Planned start").fill("2026-12-08");
        await edit.getByLabel("Planned finish").fill("2026-12-10");
        await edit.getByRole("button", { name: "Close schedule", exact: true }).click();
        await expect(edit).toBeHidden();
        expect(await saved()).toEqual(initial);
        edit = await editSchedule(page, "GT-1", "Prepare fixtures");
        await edit.getByLabel("Planned start").fill("2026-12-08");
        await edit.getByLabel("Planned finish").fill("2026-12-10");
        await edit.getByLabel("Save these dates anyway").check();
        await edit.getByRole("button", { name: "Save schedule", exact: true }).click();
        await expect(edit).toBeHidden();
    } else {
        await dragByDays(page, bar, 1);
        await page.mouse.up();
        await move.getByRole("button", { name: "Cancel", exact: true }).click();
        expect((await saved()).scheduleHistory).toEqual(initial.scheduleHistory);
        await dragByDays(page, bar, 1);
        await page.mouse.up();
        await move.getByLabel("Save these dates anyway").check();
        await move.getByRole("button", { name: "Confirm move", exact: true }).click();
        await expect(move).toBeHidden();
    }
    const updated = await saved();
    expect(updated.scheduleHistory.versions).toHaveLength(2);
    expect(updated.scheduleHistory.versions[0]).toEqual(initial.scheduleHistory.versions[0]);

    await page.reload();
    await historyButton.click();
    await expect(panel.getByRole("button", { name: /v2 Current/ })).toBeVisible();
    await panel.getByRole("button", { name: /v1 Baseline/ }).click();
    await expect(panel.getByText("Finish +1d", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Compare with current" }).click();
    await expect(panel).toBeHidden();
    if (mobile) {
        await expect(page.getByRole("button", { name: /^GT-1 Prepare fixtures/ })).toContainText("8 Dec 2026 – 10 Dec 2026");
        await expect(page.getByRole("img", { name: "GT-1, v1, 7 Dec 2026 – 9 Dec 2026" })).toHaveCount(0);
    } else {
        await expect(page.getByRole("img", { name: "GT-1, v1, 7 Dec 2026 – 9 Dec 2026" })).toBeVisible();
        await expect(page.getByRole("img", { name: /^GT-2, v1,/ })).toHaveCount(0);
        await expect(bar).toHaveAccessibleName("View schedule for GT-1, 8 Dec 2026 – 10 Dec 2026");
    }
    expect((await saved()).scheduleHistory).toEqual(updated.scheduleHistory);
});

test("Dependency impact previews downstream work and saves only the edited task", async ({ page }, testInfo) => {
    test.setTimeout(75_000);
    await page.clock.setFixedTime(new Date(2026, 11, 13, 12));
    await signIn(page, pmEmail);
    await seedGantt(page, true);
    await page.evaluate((key) => {
        const state = JSON.parse(localStorage.getItem(key));
        const fields = { type: "Task", status: "To do", sprint: "Sprint A" };
        state.items.push(
            { ...fields, id: "handoff", sequence: 6, title: "Prepare handoff", plannedStart: "2026-12-12", plannedEnd: "2026-12-13" },
            { ...fields, id: "validate", sequence: 7, title: "Validate handoff", plannedStart: "2026-12-14", plannedEnd: "2026-12-15", dependencyIds: ["handoff"] },
            { ...fields, id: "publish", sequence: 8, title: "Publish handoff", plannedStart: "2026-12-16", plannedEnd: "2026-12-17", dependencyIds: ["validate"], milestoneId: "handoff-milestone" },
            { ...fields, id: "notes", sequence: 9, title: "Draft notes", dependencyIds: ["validate"] },
        );
        state.milestones = [{ id: "handoff-milestone", code: "MS-01", name: "Handoff", dueDate: "2026-12-18" }];
        localStorage.setItem(key, JSON.stringify(state));
    }, storageKey);
    const read = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey);
    await page.goto(`${projectUrl}?section=gantt`);

    await page.getByRole("button", { name: "Edit schedule GT-6", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Prepare handoff", exact: true });
    const editImpact = edit.getByRole("region", { name: "Dependency impact" });
    await expect(editImpact).toHaveCount(0);
    await edit.getByLabel("Planned finish").fill("2026-12-15");
    await expect(editImpact).toContainText("Starts 14 Dec 2026. Start on or after 16 Dec 2026.");
    await expect(editImpact).toContainText("MS-01 · Handoff");
    await expect(editImpact).toContainText("Not scheduled. Review schedule · depends on GT-7.");
    const ack = edit.getByRole("checkbox", { name: "Save these dates anyway" });
    const save = edit.getByRole("button", { name: "Save schedule", exact: true });
    await expect(save).toBeDisabled();
    await ack.check();
    await page.evaluate((key) => {
        const state = JSON.parse(localStorage.getItem(key));
        state.items.find(({ id }) => id === "notes").title = "Draft updated notes";
        localStorage.setItem(key, JSON.stringify(state));
    }, storageKey);
    await save.click();
    await expect(edit.getByRole("alert").filter({ hasText: "Dependency impact changed" })).toBeVisible();
    await expect(ack).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(edit).toBeHidden();

    const before = await read();
    const mobile = testInfo.project.name === "mobile";
    let move;
    if (mobile) {
        move = await editSchedule(page, "GT-6", "Prepare handoff");
        await move.getByLabel("Planned finish").fill("2026-12-15");
        await move.getByLabel("Planned start").fill("2026-12-14");
    } else {
        const bar = page.getByRole("button", { name: /^View schedule for GT-6,/ });
        await dragByDays(page, bar, 2);
        await page.mouse.up();
        move = page.getByRole("dialog", { name: "Move schedule", exact: true });
    }
    const impact = move.getByRole("region", { name: "Dependency impact" });
    await expect(impact.getByRole("listitem")).toHaveCount(3);
    await expect(impact).toContainText("Only this task’s schedule will be saved.");
    const confirm = move.getByRole("button", { name: mobile ? "Save schedule" : "Confirm move", exact: true });
    await expect(confirm).toBeDisabled();
    await move.getByRole("checkbox", { name: "Save these dates anyway" }).check();
    await confirm.click();
    await expect(move).toBeHidden();
    const after = await read();
    expect(after.items).toEqual(before.items.map((item) => item.id === "handoff"
        ? { ...item, plannedStart: "2026-12-14", plannedEnd: "2026-12-15" } : item));
    expect(after.milestones).toEqual(before.milestones);
});

test("PM previews and confirms a Gantt move, while Developer only views the schedule", async ({ page: pm, context }, testInfo) => {
    test.setTimeout(75_000);
    await signIn(pm, pmEmail);
    await seedGantt(pm, true);
    await pm.goto(`${projectUrl}?section=gantt`);

    const moveDialog = pm.getByRole("dialog", { name: "Move schedule", exact: true });
    const prerequisite = pm.getByRole("button", { name: /^View schedule for GT-1,/ });
    const assigned = pm.getByRole("button", { name: /^View schedule for GT-2,/ });
    const closed = pm.getByRole("button", { name: /^View schedule for GT-4,/ });
    const confirm = moveDialog.getByRole("button", { name: "Confirm move", exact: true });
    const readItems = () => pm.evaluate((key) => JSON.parse(localStorage.getItem(key)).items, storageKey);
    const original = await readItems();
    if (testInfo.project.name === "mobile") {
        await expect(pm.getByRole("button", { name: "Edit schedule GT-4", exact: true })).toHaveCount(0);
        let edit = await editSchedule(pm, "GT-2", "Verify invitation expiry");
        const plannedStart = edit.getByLabel("Planned start");
        const plannedFinish = edit.getByLabel("Planned finish");
        const save = edit.getByRole("button", { name: "Save schedule", exact: true });
        await expect(plannedStart).toHaveValue("2026-12-10");
        await expect(plannedFinish).toHaveValue("2026-12-10");
        await plannedFinish.fill("2026-12-12");
        await plannedStart.fill("2026-12-12");
        await expect(edit.getByText(/after the task due date \(8 Dec 2026\)/)).toBeVisible();
        await expect(save).toBeDisabled();
        await edit.getByRole("button", { name: "Close schedule", exact: true }).click();
        await expect(edit).toBeHidden();
        expect(await readItems()).toEqual(original);

        edit = await editSchedule(pm, "GT-2", "Verify invitation expiry");
        await expect(plannedStart).toHaveValue("2026-12-10");
        await plannedFinish.fill("2026-12-12");
        await plannedStart.fill("2026-12-12");
        await expect(save).toBeDisabled();
        await edit.getByLabel("Save these dates anyway").check();
        await expect(save).toBeEnabled();
        await save.click();
        await expect(pm.getByRole("status").filter({ hasText: "Schedule saved for GT-2." })).toBeVisible();
        await expect(edit).toBeHidden();
        const updated = await readItems();
        expect(updated).toEqual(original.map((item) => item.id === "assigned"
            ? { ...item, plannedStart: "2026-12-12", plannedEnd: "2026-12-12" } : item));

        const developer = await context.newPage();
        await signIn(developer, developerEmail);
        await developer.goto(`${projectUrl}?section=gantt`);
        const card = developer.getByRole("button", { name: /^GT-2 Verify invitation expiry/ });
        await expect(card).toContainText("12 Dec 2026");
        await expect(developer.getByRole("button", { name: "Edit schedule GT-2", exact: true })).toHaveCount(0);
        await expect(developer.getByRole("button", { name: "Schedule history", exact: true })).toHaveCount(0);
        await card.click();
        const details = developer.getByRole("dialog", { name: /GT-2.*Task/ });
        await expect(details).toBeVisible();
        await expect(details.getByRole("link", { name: "Edit schedule", exact: true })).toHaveCount(0);
        expect(await readItems()).toEqual(updated);
        return;
    }

    await expect(prerequisite).toHaveAttribute("data-movable", "true");
    await expect(closed).toHaveAttribute("data-movable", "false");
    await dragByDays(pm, prerequisite, 1);
    await expect(prerequisite).toHaveAttribute("data-move-original", "true");
    expect(await readItems()).toEqual(original);
    await pm.mouse.up();
    await expect(moveDialog.getByText("7 Dec 2026 – 9 Dec 2026", { exact: true })).toBeVisible();
    await expect(moveDialog.getByText("8 Dec 2026 – 10 Dec 2026", { exact: true })).toBeVisible();
    await expect(moveDialog.getByText("+1 day", { exact: true })).toBeVisible();
    await expect(moveDialog.getByText(/must finish before GT-2/)).toBeVisible();
    await expect(confirm).toBeDisabled();
    await pm.keyboard.press("Escape");
    await expect(moveDialog).toBeHidden();
    await expect(prerequisite).toHaveAttribute("data-move-original", "false");
    expect(await readItems()).toEqual(original);

    await prerequisite.click();
    const details = pm.getByRole("dialog", { name: /GT-1.*Task/ });
    await expect(details).toBeVisible();
    await details.getByRole("button", { name: "Close work item" }).click();

    await pm.getByRole("button", { name: "Weeks", exact: true }).click();
    await dragByDays(pm, assigned, 2, 7);
    await pm.mouse.up();
    await expect(moveDialog.getByText("10 Dec 2026", { exact: true })).toBeVisible();
    await expect(moveDialog.getByText("12 Dec 2026", { exact: true })).toBeVisible();
    await expect(moveDialog.getByText("+2 days", { exact: true })).toBeVisible();
    await expect(moveDialog.getByText(/after the task due date/)).toBeVisible();
    await expect(confirm).toBeDisabled();
    expect(await readItems()).toEqual(original);

    const acknowledge = moveDialog.getByLabel("Save these dates anyway");
    await acknowledge.check();
    await expect(confirm).toBeEnabled();
    await pm.evaluate((key) => {
        const previous = localStorage.getItem(key);
        const state = JSON.parse(previous);
        state.items.find(({ id }) => id === "assigned").dueDate = "2026-12-09";
        const next = JSON.stringify(state);
        localStorage.setItem(key, next);
        window.dispatchEvent(new StorageEvent("storage", { key, oldValue: previous, newValue: next, storageArea: localStorage }));
    }, storageKey);
    await expect(moveDialog.getByText(/after the task due date \(9 Dec 2026\)/)).toBeVisible();
    await expect(acknowledge).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    await acknowledge.check();
    await confirm.click();
    await expect(moveDialog).toBeHidden();
    const moveNotice = pm.getByRole("status").filter({ hasText: "Schedule saved for GT-2." });
    await expect(moveNotice).toBeVisible();
    await expect(moveNotice.locator("..")).toHaveAttribute("data-compact", "true");
    await expect(moveNotice).toBeHidden();
    const updated = await readItems();
    expect(updated.find(({ id }) => id === "assigned")).toMatchObject({
        plannedStart: "2026-12-12", plannedEnd: "2026-12-12", dueDate: "2026-12-09", sprint: "Sprint A", assigneeId: developerEmail,
    });
    expect(updated.find(({ id }) => id === "subtask")).toEqual(original.find(({ id }) => id === "subtask"));

    const developer = await context.newPage();
    await signIn(developer, developerEmail);
    await developer.goto(`${projectUrl}?section=gantt`);
    const developerBar = developer.getByRole("button", { name: "View schedule for GT-2, 12 Dec 2026" });
    await expect(developerBar).toHaveAttribute("data-movable", "false");
    await expect(developer.getByRole("button", { name: "Schedule history", exact: true })).toHaveCount(0);
    await dragByDays(developer, developerBar, 1);
    await developer.mouse.up();
    await expect(developer.getByRole("dialog", { name: "Move schedule", exact: true })).toHaveCount(0);
    await developerBar.click();
    await expect(developer.getByRole("dialog", { name: /GT-2.*Task/ })).toBeVisible();
    expect(await readItems()).toEqual(updated);
});

test("Gantt reveals a clipped bar and lets the PM drag past the timeline edge", async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date(2026, 11, 14, 12));
    await signIn(page, pmEmail);
    await seedGantt(page, true);
    const savedState = await page.evaluate((key) => {
        const state = JSON.parse(localStorage.getItem(key));
        Object.assign(state.sprints[0], { start: "2026-11-30T09:00", end: "2026-12-30T17:00" });
        Object.assign(state.items[0], { plannedStart: "2026-12-18", plannedEnd: "2026-12-19" });
        Object.assign(state.items[1], { plannedStart: "2026-12-20", plannedEnd: "2026-12-21", dueDate: "2026-12-21" });
        const next = JSON.stringify(state);
        localStorage.setItem(key, next);
        return next;
    }, storageKey);
    await page.goto(`${projectUrl}?section=gantt`);

    if (testInfo.project.name === "mobile") {
        const card = page.getByRole("button", { name: /^GT-2 Verify invitation expiry/ });
        await expect(card).toContainText("20 Dec 2026 – 21 Dec 2026");
        await expect(page.getByRole("button", { name: "Show later dates for GT-2" })).toHaveCount(0);
        const edit = await editSchedule(page, "GT-2", "Verify invitation expiry");
        await expect(edit.getByLabel("Planned start")).toHaveValue("2026-12-20");
        await expect(edit.getByLabel("Planned finish")).toHaveValue("2026-12-21");
        await edit.getByLabel("Planned finish").fill("2026-12-23");
        await expect(edit.getByText(/after the task due date \(21 Dec 2026\)/)).toBeVisible();
        await expect(edit.getByRole("button", { name: "Save schedule", exact: true })).toBeDisabled();
        await edit.getByRole("button", { name: "Close schedule", exact: true }).click();
        await expect(edit).toBeHidden();
        await expect(card).toContainText("20 Dec 2026 – 21 Dec 2026");
        expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(savedState);
        return;
    }

    const dates = page.getByRole("group", { name: "Timeline dates" });
    const december20 = dates.getByRole("button", { name: "20 Dec", exact: true });
    const december21 = dates.getByRole("button", { name: "21 Dec", exact: true });
    const continuation = page.getByRole("button", { name: "Show later dates for GT-2" });
    const bar = page.getByRole("button", { name: "View schedule for GT-2, 20 Dec 2026 – 21 Dec 2026" });
    await expect(december21).toHaveCount(0);
    await continuation.click();
    await expect(december20).toBeInViewport();
    await expect(december21).toBeInViewport();
    await expect(bar).toHaveAttribute("data-clipped-end", "false");
    await expect(continuation).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(savedState);

    const area = page.getByLabel("Task schedule timeline");
    await area.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
    const bounds = await bar.boundingBox();
    const rightEdge = await area.evaluate((element) => element.getBoundingClientRect().left + element.clientWidth);
    const y = bounds.y + bounds.height / 2;
    await page.mouse.move(bounds.x + bounds.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(rightEdge - 4, y, { steps: 4 });
    await expect(dates.getByRole("button", { name: "23 Dec", exact: true })).toBeVisible();
    await page.mouse.up();

    const dialog = page.getByRole("dialog", { name: "Move schedule", exact: true });
    await expect(dialog.getByText("20 Dec 2026 – 21 Dec 2026", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/after the task due date/)).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(savedState);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(savedState);
});
