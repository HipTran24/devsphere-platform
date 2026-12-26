import { expect, test } from "@playwright/test";
import { current, projectFixture, projectId, scope, userId, workspaceId } from "../project-ai-fixture.js";

const ws = `/api/v1/workspaces/${workspaceId}`;
const privateAiPath = `${scope}/ai/chat/messages`;
const channelsPath = `${scope}/chat/channels`;
const teamPath = `${channelsPath}/team/messages`;
const otherCreatorId = "99999999-9999-4999-8999-999999999999";

test("Project creator chats in a dedicated private AI Assistant pane while shared channels stay strictly human-only", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    api.set(scope, {
        id: projectId,
        workspaceId,
        createdBy: userId,
        projectKey: "AIP",
        name: "AI Project",
        status: "ACTIVE",
        version: 0,
        timezone: "UTC",
    });
    api.set(ws + "/projects", [api.get(scope)]);
    api.set(channelsPath, [
        { id: "team", name: "Internal team", type: "TEAM" },
        { id: "client", name: "Client discussion", type: "CLIENT_PM" },
    ]);
    api.set(teamPath, [
        { id: "human-1", senderId: userId, senderKind: "USER", body: "Welcome team!", sentAt: "2026-12-01T09:00:00Z" },
        { id: "legacy-ai", senderKind: "AI", body: "Legacy shared AI wall of text", sentAt: "2026-12-01T09:01:00Z" },
    ]);
    api.set(`${channelsPath}/client/messages`, []);

    const history = [];
    const asked = [];
    let cleared = 0;
    api.set(privateAiPath, (request) => {
        if (request.method() === "GET") return history;
        if (request.method() === "DELETE") {
            cleared += 1;
            history.length = 0;
            return {};
        }
        const post = request.postDataJSON();
        asked.push(post);
        const userMessage = {
            id: "job-1:user",
            jobId: "12121212-1212-4212-8212-121212121212",
            senderKind: "USER",
            body: post.body,
            createdAt: "2026-12-01T10:00:00Z",
        };
        const assistantMessage = {
            id: "job-1:ai",
            jobId: "12121212-1212-4212-8212-121212121212",
            senderKind: "AI",
            body: "Two tasks are blocked on schema approval.",
            modelName: "deepseek-flash",
            createdAt: "2026-12-01T10:00:01Z",
        };
        history.push(userMessage, assistantMessage);
        return { jobId: userMessage.jobId, userMessage, assistantMessage };
    });

    // 1. Shared team chat has NO @ProjectAI mention button and hides legacy shared AI messages
    await page.goto(`${current}?section=chat`);
    await expect(page.getByText("Welcome team!")).toBeVisible();
    await expect(page.getByText("Legacy shared AI wall of text")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Mention ProjectAI/i })).toHaveCount(0);

    // Project creator gets a link to open their separate Private AI Assistant pane
    await page.getByRole("link", { name: "Private AI Assistant" }).click();
    await expect(page).toHaveURL(/section=ai-assistant/);
    await expect(page.getByRole("heading", { name: "AI Assistant", exact: true })).toBeVisible();
    await expect(page.getByText("Private · Project creator only")).toBeVisible();

    // 2. Starter prompt fills the private composer without auto-sending
    await page.getByRole("button", { name: "What is blocking progress?" }).click();
    const input = page.getByRole("textbox", { name: "Message", exact: true });
    await expect(input).toHaveValue("What is blocking progress?");
    expect(asked).toHaveLength(0);

    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Two tasks are blocked on schema approval.")).toBeVisible();
    expect(asked).toEqual([{ body: "What is blocking progress?", locale: "en" }]);

    // 3. Creator can clear private conversation history with confirmation
    await page.getByRole("button", { name: "Clear chat" }).click();
    await page.getByRole("button", { name: "Confirm clear" }).click();
    expect(cleared).toBe(1);
    await expect(page.getByText("Ask ProjectAI about your project")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Project creator can recover a failed private AI question without losing a new draft", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    api.set(privateAiPath, []);
    await page.route(`**${privateAiPath}`, (route) => route.request().method() === "POST"
        ? route.fulfill({ status: 503, json: { detail: "Provider unavailable" } })
        : route.fallback());

    await page.goto(`${current}?section=ai-assistant`);
    const input = page.getByRole("textbox", { name: "Message", exact: true });
    await expect(input).toBeEditable();
    await input.fill("Which tasks are overdue?");
    await page.getByRole("button", { name: "Send", exact: true }).click();

    await expect(page.getByText("ProjectAI is unavailable. Check the AI connection selected for this project.")).toBeVisible();
    const restore = page.getByRole("button", { name: "Restore previous question" });
    await expect(restore).toBeVisible();
    await input.fill("Follow-up note");
    await restore.click();
    await expect(input).toHaveValue("Which tasks are overdue?\nFollow-up note");
});

for (const role of ["PM", "DEVELOPER", "QA", "VIEWER"]) {
    test(`Non-creator ${role} never sees AI Assistant navigation, chat shortcut, or private AI pane`, async ({ page }) => {
        const api = await projectFixture(page, role);
        const nonCreatorProject = {
            id: projectId,
            workspaceId,
            createdBy: otherCreatorId,
            projectKey: "AIP",
            name: "AI Project",
            status: "ACTIVE",
            version: 0,
            timezone: "UTC",
        };
        api.set(ws, { id: workspaceId, slug: "ai-studio", name: "AI Studio", ownerId: otherCreatorId, status: "ACTIVE" });
        api.set(ws + "/projects", [nonCreatorProject]);
        api.set(scope, nonCreatorProject);
        api.set(channelsPath, [{ id: "team", name: "Internal team", type: "TEAM" }]);
        api.set(teamPath, []);

        await page.goto(`${current}?section=chat`);
        await expect(page.getByRole("heading", { name: "Project chat" })).toBeVisible();
        await expect(page.getByRole("link", { name: "Private AI Assistant" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: /Mention ProjectAI/i })).toHaveCount(0);
        await expect(page.getByRole("link", { name: "AI Assistant", exact: true })).toHaveCount(0);

        await page.goto(`${current}?section=ai-assistant`);
        await expect(page.getByText("AI Assistant is unavailable")).toBeVisible();
        await expect(page.getByText("Private · Project creator only")).toHaveCount(0);
    });
}

test("Repository source mode is explicit and shows the indexed revision", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    api.set(scope, {
        id: projectId, workspaceId, projectKey: "AI", name: "Atlas", status: "ACTIVE", createdBy: userId,
    });
    const requests = [];
    api.set(privateAiPath, (request) => {
        if (request.method() === "GET") return [];
        const body = request.postDataJSON();
        requests.push(body);
        return {
            userMessage: { id: "source:user", senderKind: "USER", body: body.body },
            assistantMessage: { id: "source:ai", senderKind: "AI", body: "See src/Router.java:12-20." },
            repositorySource: { branch: "main", commit: "a".repeat(40), indexedFiles: 87, excerptCount: 4, omittedFiles: 2 },
        };
    });
    await page.goto(`${current}?section=ai-assistant`);
    const source = page.getByRole("checkbox", { name: "Search the connected repository" });
    await expect(source).not.toBeChecked();
    await source.check();
    await expect(page.getByText("Relevant source excerpts go to the selected AI provider.", { exact: false })).toBeVisible();
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Where does Router resolve the project role?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("See src/Router.java:12-20.")).toBeVisible();
    await expect(page.getByText("main · aaaaaaa · 87 indexed files · 4 excerpts · 2 excluded")).toBeVisible();
    expect(requests).toEqual([{ body: "Where does Router resolve the project role?", locale: "en", useRepositorySource: true }]);
});
