import { expect, test } from "@playwright/test";
import { current, projectFixture, projectId, scope, userId, workspaceId } from "../project-ai-fixture.js";

test("LIMITED_ASK prompts inline in AI chat with Allow once, Allow & don't ask again, and Use limited data only", async ({ page }) => {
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

    const accessPath = `${scope}/ai/access`;
    const chatPath = `${scope}/ai/chat/messages`;
    let accessLevel = "LIMITED_ASK";
    let chatAutoExpand = false;
    const history = [];
    const sentPayloads = [];

    api.set(accessPath, () => ({
        userId,
        canDecide: true,
        mode: "AUTO",
        accessLevel,
        chatAutoExpand,
        requests: [],
    }));
    api.set(`${accessPath}/chat-auto-expand`, (request) => {
        chatAutoExpand = request.postDataJSON().enabled;
        return { userId, canDecide: true, mode: "AUTO", accessLevel, chatAutoExpand, requests: [] };
    });

    let seq = 0;
    api.set(chatPath, (request) => {
        if (request.method() === "GET") return history;
        const post = request.postDataJSON();
        sentPayloads.push(post);
        if (!chatAutoExpand && !post.expansionMode) {
            return {
                permissionPrompt: {
                    question: post.body,
                    requestedScope: "WORKSPACE_AND_REPO",
                    reason: "ProjectAI needs broader workspace data and connected repository context to answer accurately.",
                    hasRepository: true,
                },
                appliedScope: "PROMPT_REQUIRED",
            };
        }
        if (post.expansionMode === "ALLOW_ALWAYS") {
            chatAutoExpand = true;
        }
        seq += 1;
        const appliedScope = post.expansionMode === "LIMITED_ONLY"
            ? "LIMITED"
            : (chatAutoExpand ? "EXPANDED_AUTO" : "EXPANDED_ONCE");
        const answer = post.expansionMode === "LIMITED_ONLY"
            ? "Answered using limited basic project metrics only."
            : (chatAutoExpand
                ? `Auto-expanded answer #${seq} with full workspace and repository data.`
                : "One-time expanded answer with repository source.");
        const jobId = `11111111-1111-4111-8111-00000000000${seq}`;
        const userMessage = { id: `${jobId}:user`, jobId, senderKind: "USER", body: post.body, createdAt: "2026-12-30T10:00:00Z" };
        const assistantMessage = { id: `${jobId}:ai`, jobId, senderKind: "AI", body: answer, modelName: "gemini-2.5-flash", createdAt: "2026-12-30T10:00:01Z" };
        history.push(userMessage, assistantMessage);
        return { jobId, userMessage, assistantMessage, appliedScope };
    });

    await page.goto(`${current}?section=ai-assistant`);
    const input = page.getByRole("textbox", { name: "Message", exact: true });
    const sendBtn = page.getByRole("button", { name: "Send", exact: true });

    // 1. Ask deep question -> inline prompt appears -> decline with "Use limited data only"
    await input.fill("Inspect BillingService.java");
    await sendBtn.click();
    await expect(page.getByRole("region", { name: "Allow broader workspace access?" })).toBeVisible();
    await page.getByRole("button", { name: "Use limited data only" }).click();
    await expect(page.getByText("Answered using limited basic project metrics only.")).toBeVisible();
    expect(sentPayloads.at(-1).expansionMode).toBe("LIMITED_ONLY");

    // 2. Ask again -> click "Allow once"
    await input.fill("Check BillingService.java routes");
    await sendBtn.click();
    await expect(page.getByRole("region", { name: "Allow broader workspace access?" })).toBeVisible();
    await page.getByRole("button", { name: "Allow once" }).click();
    await expect(page.getByText("One-time expanded answer with repository source.")).toBeVisible();
    expect(sentPayloads.at(-1).expansionMode).toBe("ALLOW_ONCE");

    // 3. Ask again -> click "Allow & don't ask again" -> future messages auto-expand without prompting
    await input.fill("Analyze all workspace projects");
    await sendBtn.click();
    await expect(page.getByRole("region", { name: "Allow broader workspace access?" })).toBeVisible();
    await page.getByRole("button", { name: "Allow & don't ask again" }).click();
    await expect(page.getByText("Auto-expanded answer #3 with full workspace and repository data.")).toBeVisible();
    await expect(page.getByText("Auto-search workspace: On")).toBeVisible();

    // 4. Subsequent question answers immediately with zero prompt
    await input.fill("Check second workspace project");
    await sendBtn.click();
    await expect(page.getByText("Auto-expanded answer #4 with full workspace and repository data.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Allow broader workspace access?" })).toHaveCount(0);
    expect(sentPayloads.at(-1).expansionMode).toBeUndefined();

    // 5. Clicking "Ask again in chat" restores prompting
    await page.getByRole("button", { name: "Ask again in chat" }).click();
    await expect(page.getByText("Limited · Asks before expanding")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("NONE access level blocks AI chat and lets user enable Full workspace access inline in Vietnamese", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    await page.addInitScript(() => localStorage.setItem("devsphere.locale", "vi"));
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

    const accessPath = `${scope}/ai/access`;
    let accessLevel = "NONE";
    api.set(accessPath, () => ({ userId, canDecide: true, mode: "AUTO", accessLevel, chatAutoExpand: false, requests: [] }));
    api.set(`${accessPath}/level`, (request) => {
        accessLevel = request.postDataJSON().accessLevel;
        return { userId, canDecide: true, mode: "AUTO", accessLevel, chatAutoExpand: false, requests: [] };
    });
    api.set(`${scope}/ai/chat/messages`, []);

    await page.goto(`${current}?section=ai-assistant`);
    await expect(page.getByText("AI chưa được cấp quyền truy cập dữ liệu trong phần Quyền AI.", { exact: false })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Tin nhắn", exact: true })).toBeDisabled();

    // 1-click switch to Full workspace access unlocks chat immediately
    await page.getByRole("button", { name: "Cho phép truy cập dữ liệu & mã nguồn" }).click();
    await expect(page.getByRole("textbox", { name: "Tin nhắn", exact: true })).toBeEditable();
    await expect(page.getByText("Toàn quyền workspace & repo")).toBeVisible();
    expect(accessLevel).toBe("FULL_WORKSPACE");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
