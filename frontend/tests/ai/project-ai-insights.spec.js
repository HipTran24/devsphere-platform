import { expect, test } from "@playwright/test";
import { current, projectFixture, scope, workspaceId } from "../project-ai-fixture.js";

const ws = `/api/v1/workspaces/${workspaceId}`;
const sprint = {
    id: "77777777-7777-4777-8777-777777777777",
    name: "Sprint 1",
    goal: "Complete AI workflows",
    startDate: "2026-12-01",
    endDate: "2026-12-14",
    status: "ACTIVE",
    version: 1,
};
const alert = {
    id: "88888888-7777-4777-8777-777777777777",
    title: "API wiring is blocked",
    alertCode: "BLOCKED_WORK_ITEM",
    severity: "HIGH",
    status: "NEW",
    detectedAt: "2026-12-15T09:00:00Z",
    version: 1,
};
const validJob = {
    id: "55555555-6666-4666-8666-666666666666",
    modelName: "deepseek-flash",
    status: "SUCCESS",
    validationStatus: "VALID",
};

function wireOverviewDefaults(api) {
    api.set(scope + "/milestones", []);
    api.set(scope + "/alerts", [alert]);
    api.set(scope + "/schedule", []);
    api.set(scope + "/chat/channels", []);
    api.set(scope + "/sprints", [sprint]);
    api.set(scope + "/sprints/" + sprint.id + "/progress", {
        doneItems: 2,
        totalItems: 4,
        committedPoints: 8,
        completedPoints: 3,
        blockedCount: 1,
    });
    api.set(scope + "/control-tower/graph", {
        criticalTasksCount: 1,
        completedTasks: 2,
        totalTasks: 4,
        projectMakespanMinutes: 240,
        nodes: [],
        edges: [],
    });
}

test("Overview, Sprints and active Board explain progress for contributors and hide controls for Viewer", async ({ page }) => {
    const api = await projectFixture(page, "DEVELOPER");
    wireOverviewDefaults(api);
    const runs = [];
    api.set(scope + "/ai/jobs/run", (request) => {
        const body = request.postDataJSON();
        runs.push(body);
        return {
            ...validJob,
            jobType: "PROGRESS_EXPLAIN",
            inputRefs: { scopeTotals: { done: 2, blocked: 1, overdue: 0 } },
            outputJson: {
                schemaVersion: 1,
                summary: body.targetId ? "Sprint 1 has 1 blocked item." : "Project has 2 of 4 items completed.",
                blockers: ["Upstream schema pending"],
                nextSteps: ["Unblock API wiring"],
            },
        };
    });

    await page.goto(current);
    await page.getByRole("button", { name: "Explain progress" }).click();
    expect(runs).toHaveLength(0);
    await page.getByRole("button", { name: "Run analysis" }).click();
    await expect(page.getByRole("dialog")).toContainText("Project has 2 of 4 items completed.");
    await expect(page.getByRole("dialog")).toContainText("Upstream schema pending");
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Recorded data" })).toBeVisible();
    await expect(page.getByRole("dialog").getByText("Overdue", { exact: true }).locator("..").locator("dd")).toHaveText("0");
    await page.keyboard.press("Escape");

    await page.goto(`${current}?section=sprints`);
    await page.getByRole("button", { name: /Sprint 1/ }).click();
    await page.getByRole("button", { name: "Explain progress" }).click();
    await page.getByRole("button", { name: "Run analysis" }).click();
    await expect(page.getByRole("dialog")).toContainText("Sprint 1 has 1 blocked item.");
    await page.keyboard.press("Escape");

    await page.goto(`${current}?section=board`);
    await page.getByRole("button", { name: "Explain progress" }).click();
    await page.getByRole("button", { name: "Run analysis" }).click();
    await expect(page.getByRole("dialog")).toContainText("Sprint 1 has 1 blocked item.");

    expect(runs).toEqual([
        { jobType: "PROGRESS_EXPLAIN", locale: "en" },
        { jobType: "PROGRESS_EXPLAIN", targetId: sprint.id, locale: "en" },
        { jobType: "PROGRESS_EXPLAIN", targetId: sprint.id, locale: "en" },
    ]);

    const viewerApi = await projectFixture(page, "VIEWER");
    wireOverviewDefaults(viewerApi);
    await page.goto(current);
    await expect(page.getByRole("heading", { name: /AI Project/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explain progress" })).toHaveCount(0);
    await page.goto(`${current}?section=board`);
    await expect(page.getByRole("heading", { name: "Sprint 1", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explain progress" })).toHaveCount(0);
});

test("Control Tower explains alerts with impact and recommended action for contributors and hides for Viewer", async ({ page }) => {
    const api = await projectFixture(page, "DEVELOPER");
    wireOverviewDefaults(api);
    const runs = [];
    api.set(scope + "/ai/jobs/run", (request) => {
        runs.push(request.postDataJSON());
        return {
            ...validJob,
            jobType: "ALERT_EXPLAIN",
            outputJson: {
                schemaVersion: 1,
                summary: "API wiring has been blocked for two days.",
                impact: "Downstream UI integration slips by one day.",
                recommendedAction: "Pair with backend owner to lock the schema.",
            },
        };
    });

    await page.goto(`${current}?section=control-tower`);
    await expect(page.getByRole("heading", { name: alert.title, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Explain alert" }).click();
    await page.getByRole("button", { name: "Run analysis" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("API wiring has been blocked for two days.");
    await expect(dialog).toContainText("Downstream UI integration slips by one day.");
    await expect(dialog).toContainText("Pair with backend owner to lock the schema.");
    expect(runs).toEqual([{ jobType: "ALERT_EXPLAIN", targetId: alert.id, locale: "en" }]);

    const viewerApi = await projectFixture(page, "VIEWER");
    wireOverviewDefaults(viewerApi);
    await page.goto(`${current}?section=control-tower`);
    await expect(page.getByRole("heading", { name: alert.title, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explain alert" })).toHaveCount(0);
});

test("PM drafts a report summary with ProjectAI and submits validated aiJobId provenance", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    const savedReports = [];
    const runs = [];
    const createdPosts = [];
    api.set(scope + "/reports", (request) => {
        if (request.method() !== "POST") return savedReports;
        const body = request.postDataJSON();
        createdPosts.push(body);
        const created = {
            id: "99999999-8888-4888-8888-888888888888",
            type: body.type,
            status: "DRAFT",
            version: 1,
            periodStart: body.periodStart,
            periodEnd: body.periodEnd,
            aiJobId: body.aiJobId ?? null,
            content: body.content,
            createdAt: "2026-12-07T10:00:00Z",
        };
        savedReports.push(created);
        api.set(`${scope}/reports/${created.id}`, created);
        return created;
    });
    api.set(scope + "/ai/jobs/run", (request) => {
        runs.push(request.postDataJSON());
        return {
            ...validJob,
            jobType: "REPORT_SUMMARY",
            inputRefs: { periodActivity: { itemsCompleted: 2, alertsRaised: 1, milestonesAccepted: 0 } },
            outputJson: {
                schemaVersion: 1,
                summary: "Completed two core tasks and opened one blocker alert.",
                nextSteps: ["Resolve schema blocker"],
                metrics: { totalWorkItems: 4, completedWorkItems: 2 },
            },
        };
    });

    await page.goto(`${current}?section=reports`);
    await page.getByRole("button", { name: "Create report" }).click();
    const draftButton = page.getByRole("button", { name: "Draft summary" });
    await expect(draftButton).toBeDisabled();
    await expect(page.getByText("Select a reporting period to use ProjectAI.")).toBeVisible();

    await page.getByLabel("Period start").fill("2026-12-01");
    await page.getByLabel("Period end").fill("2026-12-07");
    await expect(draftButton).toBeEnabled();
    await draftButton.click();
    await page.getByRole("button", { name: "Run analysis" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Completed two core tasks and opened one blocker alert.");
    await expect(dialog.getByText("Completed in period", { exact: true }).locator("..").locator("dd")).toHaveText("2");
    await dialog.getByRole("button", { name: "Add to internal summary" }).click();

    await expect(page.getByLabel(/Internal summary/)).toHaveValue("Completed two core tasks and opened one blocker alert.");
    await page.getByRole("button", { name: "Create draft" }).click();

    expect(runs).toEqual([{
        jobType: "REPORT_SUMMARY",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-07",
        locale: "en",
    }]);
    expect(createdPosts).toEqual([{
        type: "WEEKLY",
        aiJobId: validJob.id,
        periodStart: "2026-12-01",
        periodEnd: "2026-12-07",
        content: {
            schemaVersion: 1,
            summary: "Completed two core tasks and opened one blocker alert.",
        },
    }]);

    const devApi = await projectFixture(page, "DEVELOPER");
    devApi.set(scope + "/reports", []);
    await page.goto(`${current}?section=reports`);
    await page.getByRole("button", { name: "Create report" }).click();
    await expect(page.getByRole("heading", { name: "Create draft" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Draft summary" })).toHaveCount(0);
});

test("Workspace owner verifies DeepSeek settings and Vietnamese localization renders AI flows cleanly", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    wireOverviewDefaults(api);
    const allRoutes = {
        CHAT_ANSWER: "deepseek-flash",
        REQUIREMENT_PLAN: "deepseek-flash",
        PUSH_REVIEW: "deepseek-flash",
        PR_REVIEW: "deepseek-flash",
        PROGRESS_EXPLAIN: "deepseek-flash",
        ALERT_EXPLAIN: "deepseek-flash",
        REPORT_SUMMARY: "deepseek-flash",
        AI_CRITIQUE: "deepseek-flash",
    };
    const configuredState = {
        policy: { officialOnly: false, enabled: { DEEPSEEK: true, GEMINI: true, CLAUDE: true, CODEX: true, CUSTOM: true, VLLM_SELF_HOST: true } },
        workspaceId,
        privacyPolicy: "CLOUD_ALLOWED",
        connections: [{
            id: "deepseek-flash",
            provider: "OPENAI",
            baseUrl: "https://api.deepseek.com",
            model: "deepseek-flash",
            enabled: true,
            apiKeyConfigured: true,
        }],
        routes: allRoutes,
    };
    let probes = 0;
    const savedKeys = [];
    const aiRuns = [];
    api.set(ws + "/ai/config", configuredState);
    api.set(ws + "/ai/config/deepseek/test", () => {
        probes += 1;
        return {};
    });
    api.set(ws + "/ai/config/provider", (request) => {
        savedKeys.push(request.postDataJSON());
        return configuredState;
    });
    api.set(scope + "/ai/jobs/run", (request) => {
        aiRuns.push(request.postDataJSON());
        return {
            ...validJob,
            jobType: "PROGRESS_EXPLAIN",
            outputJson: {
                schemaVersion: 1,
                summary: "Tiến độ dự án ổn định, đã hoàn thành một nửa công việc.",
                blockers: [],
                nextSteps: ["Hoàn tất tích hợp API"],
            },
        };
    });

    await page.goto(`${current}?section=ai-settings`);
    await expect(page.getByRole("heading", { name: "Workspace provider" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "DeepSeek" })).toBeChecked();
    await expect(page.getByLabel("Model ID")).toHaveValue("deepseek-flash");
    await expect(page.getByText("Active routes · 8 / 8")).toBeVisible();
    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByText("Connection verified")).toBeVisible();
    expect(probes).toBe(1);

    await page.getByLabel("API key", { exact: true }).fill("sk-test-replacement-key-1234567890");
    await page.getByRole("button", { name: "Verify and save" }).click();
    await expect(page.getByText("AI connection saved.")).toBeVisible();
    await expect(page.getByLabel("API key", { exact: true })).toHaveValue("");
    expect(savedKeys).toEqual([{ id: "deepseek-flash", provider: "DEEPSEEK", baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-flash", apiKey: "sk-test-replacement-key-1234567890" }]);

    await page.evaluate(() => {
        localStorage.setItem("devsphere.locale", "vi");
        document.documentElement.lang = "vi";
        window.dispatchEvent(new Event("devsphere:locale"));
    });
    await expect(page.getByRole("heading", { name: "Cài đặt AI", exact: true })).toBeVisible();
    await expect(page.getByText("Tác vụ đã kết nối · 8 / 8")).toBeVisible();

    await page.goto(current);
    await page.getByRole("button", { name: "Phân tích tiến độ" }).click();
    await page.getByRole("button", { name: "Bắt đầu phân tích" }).click();
    await expect(page.getByRole("dialog")).toContainText("Tiến độ dự án ổn định, đã hoàn thành một nửa công việc.");
    expect(aiRuns).toEqual([{ jobType: "PROGRESS_EXPLAIN", locale: "vi" }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Active Board lets PM drag Story and Task cards back and forth across all 4 columns", async ({ page }, testInfo) => {
    const api = await projectFixture(page, "PM");
    wireOverviewDefaults(api);

    let items = [
        {
            id: "10101010-1111-4111-8111-111111111111",
            itemKey: "AI-1",
            type: "TASK",
            workKind: "CODE",
            title: "Blocked code task",
            status: "TO_DO",
            isBlocked: true,
            blockedReason: "Waiting on schema",
            priority: "HIGH",
            sprintId: sprint.id,
            storyPoints: 5,
            version: 0,
        },
        {
            id: "20202020-2222-4222-8222-222222222222",
            itemKey: "AI-2",
            type: "USER_STORY",
            workKind: "NON_CODE",
            title: "Completed user story",
            status: "DONE",
            isBlocked: false,
            priority: "MEDIUM",
            sprintId: sprint.id,
            storyPoints: 8,
            version: 2,
        },
    ];
    const moves = [];
    api.set(scope + "/work-items", () => items);
    api.set(scope + "/dependencies", []);
    for (const row of items) {
        api.set(`${scope}/work-items/${row.id}/board-status`, (request) => {
            const body = request.postDataJSON();
            moves.push({ id: row.itemKey, status: body.status, expectedVersion: body.expectedVersion });
            items = items.map((entry) => (
                entry.id === row.id
                    ? { ...entry, status: body.status, version: entry.version + 1 }
                    : entry
            ));
            return items.find((entry) => entry.id === row.id);
        });
    }

    const col = (label) => page.getByRole("region", { name: new RegExp(`^${label}\\b`) });
    async function dragCardTo(cardName, targetColumn) {
        const card = page.getByRole("button", { name: cardName });
        const target = col(targetColumn).getByRole("heading");
        if (testInfo.project.name === "ai-desktop") {
            await card.dragTo(target, {
                sourcePosition: { x: 20, y: 16 },
                targetPosition: { x: 12, y: 10 },
            });
        } else {
            const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
            await card.dispatchEvent("dragstart", { dataTransfer });
            await target.dispatchEvent("dragover", { dataTransfer });
            await target.dispatchEvent("drop", { dataTransfer });
            await card.dispatchEvent("dragend", { dataTransfer });
        }
    }

    await page.goto(`${current}?section=board`);
    await expect(col("To do").getByRole("button", { name: /Blocked code task/ })).toBeVisible();
    await expect(col("Done").getByRole("button", { name: /Completed user story/ })).toBeVisible();
    await expect(col("To do").getByRole("button", { name: /Blocked code task/ })).toHaveAttribute("draggable", "true");
    await expect(col("Done").getByRole("button", { name: /Completed user story/ })).toHaveAttribute("draggable", "true");

    // Drag Task directly To do -> Done -> In review -> To do
    await dragCardTo(/Blocked code task/, "Done");
    await expect(col("Done").getByRole("button", { name: /Blocked code task/ })).toBeVisible();

    await dragCardTo(/Blocked code task/, "In review");
    await expect(col("In review").getByRole("button", { name: /Blocked code task/ })).toBeVisible();

    await dragCardTo(/Blocked code task/, "To do");
    await expect(col("To do").getByRole("button", { name: /Blocked code task/ })).toBeVisible();

    // Drag User Story out of Done -> In progress -> In review -> Done
    await dragCardTo(/Completed user story/, "In progress");
    await expect(col("In progress").getByRole("button", { name: /Completed user story/ })).toBeVisible();

    await dragCardTo(/Completed user story/, "In review");
    await expect(col("In review").getByRole("button", { name: /Completed user story/ })).toBeVisible();

    await dragCardTo(/Completed user story/, "Done");
    await expect(col("Done").getByRole("button", { name: /Completed user story/ })).toBeVisible();

    expect(moves).toEqual([
        { id: "AI-1", status: "DONE", expectedVersion: 0 },
        { id: "AI-1", status: "IN_REVIEW", expectedVersion: 1 },
        { id: "AI-1", status: "TO_DO", expectedVersion: 2 },
        { id: "AI-2", status: "IN_PROGRESS", expectedVersion: 2 },
        { id: "AI-2", status: "IN_REVIEW", expectedVersion: 3 },
        { id: "AI-2", status: "DONE", expectedVersion: 4 },
    ]);
});
