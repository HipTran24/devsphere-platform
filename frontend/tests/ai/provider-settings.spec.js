import { expect, test } from "@playwright/test";
import { projectFixture, userId, current, scope, workspaceId } from "../project-ai-fixture.js";

const personalPath = "/api/v1/users/me/ai/provider";
const policyPath = "/api/v1/admin/ai/providers";
const allProviders = { DEEPSEEK: true, CODEX: true, GEMINI: true, CLAUDE: true, CUSTOM: true, VLLM_SELF_HOST: true };
const defaultPolicy = { officialOnly: false, enabled: allProviders };

test("member tests, saves and removes a personal provider with suggested or manual model IDs without revealing its key", async ({ page }) => {
    await projectFixture(page, "VIEWER");
    let connection = null;
    let testPayload;
    let savedPayload;
    await page.route("**" + personalPath, async (route) => {
        if (route.request().method() === "DELETE") {
            connection = null;
            return route.fulfill({ status: 204 });
        }
        if (route.request().method() === "PUT") {
            savedPayload = route.request().postDataJSON();
            const { apiKey, ...publicFields } = savedPayload;
            connection = { ...publicFields, apiKeyConfigured: !!apiKey || connection?.apiKeyConfigured, enabled: true };
        }
        return route.fulfill({ json: { connection, policy: defaultPolicy } });
    });
    await page.route("**" + personalPath + "/test", (route) => {
        testPayload = route.request().postDataJSON();
        return route.fulfill({ status: 204 });
    });
    await page.goto("/account/language");
    await page.getByRole("link", { name: "AI provider" }).click();
    await expect(page.getByRole("heading", { name: "Workspace default" })).toBeVisible();
    const select = page.getByRole("group", { name: "Provider", exact: true });
    await expect(select.getByRole("radio")).toHaveCount(6);
    await select.getByRole("radio", { name: "Codex (OpenAI)" }).check();
    await expect(page.getByLabel("API endpoint")).toHaveValue("https://api.openai.com/v1");
    await expect(page.getByLabel("API endpoint")).not.toBeEditable();
    await expect(page.getByLabel("Model ID")).toHaveValue("gpt-4.1");
    await expect(page.getByText("Suggested models")).toHaveCount(0);
    await page.getByRole("button", { name: "Toggle model list" }).click();
    const listbox = page.getByRole("listbox", { name: "Model list" });
    await expect(listbox.getByRole("option", { name: "gpt-3.5-turbo", exact: true })).toBeVisible();
    await expect(listbox.getByRole("option", { name: "gpt-5.3-codex", exact: true })).toBeVisible();
    await listbox.getByRole("option", { name: "gpt-4o", exact: true }).click();
    await expect(listbox).toHaveCount(0);
    await expect(page.getByLabel("Model ID")).toHaveValue("gpt-4o");
    await page.getByLabel("Model ID").fill("gpt-manual-custom-preview");
    await expect(page.getByLabel("Model ID")).toHaveValue("gpt-manual-custom-preview");
    await select.getByRole("radio", { name: "Custom OpenAI-compatible" }).check();
    await page.getByLabel("Provider name").fill("Local lab");
    await page.getByLabel("API endpoint").fill("https://models.example.test/v1");
    await page.getByLabel("Model ID").fill("custom-chat");
    await page.getByLabel("API key", { exact: true }).fill("fixture-key");
    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByText("Connection verified")).toBeVisible();
    expect(testPayload).toEqual({ provider: "CUSTOM", id: "Local lab", model: "custom-chat", baseUrl: "https://models.example.test/v1", apiKey: "fixture-key" });
    expect(connection).toBe(null);
    await page.getByRole("button", { name: "Verify and save" }).click();
    await expect(page.getByText("AI connection saved.")).toBeVisible();
    expect(savedPayload).toEqual(testPayload);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Personal connection" })).toBeVisible();
    const key = page.getByLabel("API key", { exact: true });
    await expect(key).toHaveValue("");
    await expect(key).toHaveAttribute("type", "password");
    await page.getByLabel("Model ID").fill("custom-chat-v2");
    await page.getByRole("button", { name: "Verify and save" }).click();
    await expect(page.getByText("Local lab · custom-chat-v2")).toBeVisible();
    expect(savedPayload.apiKey).toBe("");
    await page.getByLabel("API endpoint").fill("https://new.example.test/v1");
    await expect(key).toHaveAttribute("required", "");
    await select.getByRole("radio", { name: "Self-hosted (vLLM)" }).check();
    await expect(page.getByLabel("API key (optional)")).not.toHaveAttribute("required");
    await page.getByRole("button", { name: "Use workspace default" }).click();
    await expect(page.getByRole("heading", { name: "Workspace default" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Workspace default" })).toBeVisible();
});

test("admin restricts providers, adds new models to catalog, and sees saved changes in Account", async ({ page }) => {
    const api = await projectFixture(page);
    api.set("/api/v1/auth/me", { userId, systemRole: "ADMIN", displayName: "Admin" });
    api.set("/api/v1/admin/ai/usage", {});
    let policy = defaultPolicy;
    api.set(policyPath, (request) => {
        if (request.method() === "PUT") policy = request.postDataJSON();
        return policy;
    });
    api.set(personalPath, () => ({ connection: null, policy }));
    await page.goto("/admin");
    await page.getByRole("button", { name: "AI usage", exact: true }).click();
    const panel = page.getByRole("region", { name: "AI provider policy" });
    await panel.getByLabel("Gemini").uncheck();
    await panel.getByLabel("Official providers only").check();
    await expect(panel.getByLabel("Custom OpenAI-compatible")).toBeDisabled();
    await expect(panel.getByLabel("Self-hosted (vLLM)")).toBeDisabled();
    await panel.getByRole("button", { name: "Save changes" }).click();
    await expect(panel.getByText("Provider policy saved.")).toBeVisible();
    expect(policy).toEqual({ officialOnly: true, enabled: { ...allProviders, GEMINI: false } });

    const catalogPanel = page.getByRole("region", { name: "AI model catalog" });
    await catalogPanel.getByLabel("New model ID for Codex (OpenAI)").fill("gpt-5.4-pro");
    await catalogPanel.getByLabel("New model ID for Codex (OpenAI)").press("Enter");
    await catalogPanel.getByRole("button", { name: "Save model catalog" }).click();
    await expect(catalogPanel.getByText("Model catalog saved.")).toBeVisible();
    expect(policy.models.CODEX).toContain("gpt-5.4-pro");

    await page.goto("/account/language");
    await page.getByRole("link", { name: "AI provider" }).click();
    const select = page.getByRole("group", { name: "Provider", exact: true });
    await expect(select.getByRole("radio")).toHaveCount(3);
    expect(await select.locator("label").allTextContents()).toEqual(["DeepSeek", "Codex (OpenAI)", "Claude"]);
    await select.getByRole("radio", { name: "Codex (OpenAI)" }).check();
    await page.getByLabel("Model ID").click();
    const listbox = page.getByRole("listbox", { name: "Model list" });
    await listbox.getByRole("option", { name: "gpt-5.4-pro", exact: true }).click();
    await expect(page.getByLabel("Model ID")).toHaveValue("gpt-5.4-pro");
});

test("unavailable personal connection remains removable when all providers are blocked", async ({ page }) => {
    const api = await projectFixture(page, "DEVELOPER");
    await page.addInitScript(() => localStorage.setItem("devsphere.locale", "vi"));
    api.set(personalPath, {
        connection: { id: "saved", provider: "CUSTOM", model: "lab-model", baseUrl: "https://models.example.test/v1", enabled: true, apiKeyConfigured: true },
        policy: { officialOnly: true, enabled: { DEEPSEEK: false, GEMINI: false, CODEX: false, CLAUDE: false, CUSTOM: true, VLLM_SELF_HOST: true } },
    });
    await page.goto("/account/ai");
    await expect(page.getByRole("heading", { name: "Kết nối cá nhân không khả dụng" })).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Dùng kết nối mặc định của không gian làm việc" })).toBeEnabled();
});

test("failed verification retains the previous connection and allows a corrected draft", async ({ page }) => {
    await projectFixture(page);
    const saved = { id: "deepseek", provider: "DEEPSEEK", model: "deepseek-chat", baseUrl: "https://api.deepseek.com/v1", enabled: true, apiKeyConfigured: true };
    await page.route("**" + personalPath, (route) => {
        if (route.request().method() === "PUT") return route.fulfill({ status: 422, json: { detail: "Provider validation failed" } });
        return route.fulfill({ json: { connection: saved, policy: defaultPolicy } });
    });
    await page.goto("/account/ai");
    await page.getByRole("radio", { name: "Claude" }).check();
    await page.getByLabel("API key", { exact: true }).fill("fixture-key");
    await page.getByRole("button", { name: "Verify and save" }).click();
    await expect(page.getByText("Could not verify the connection.", { exact: false })).toBeVisible();
    await expect(page.getByText("DeepSeek · deepseek-chat")).toBeVisible();
    await expect(page.getByLabel("Model ID")).toBeEditable();
});

test("developer manages project policy, 3-level AI permissions, and personal provider in unified 2-tab AI settings page", async ({ page }) => {
    const api = await projectFixture(page, "DEVELOPER");
    const ws = "/api/v1/workspaces/" + workspaceId;
    const memberWorkspace = { ...api.get(ws), ownerId: workspaceId };
    api.set(ws, memberWorkspace);
    api.set("/api/v1/workspaces", { items: [memberWorkspace], totalPages: 1 });
    api.set(personalPath, { connection: null, policy: defaultPolicy });
    const access = scope + "/ai/access";
    let mode = "AUTO";
    let accessLevel = "FULL_WORKSPACE";
    api.set(access, () => ({ userId, canDecide: false, mode, accessLevel, chatAutoExpand: false, requests: [] }));
    api.set(access + "/policy", (request) => {
        mode = request.postDataJSON().mode;
        return {};
    });
    api.set(access + "/level", (request) => {
        accessLevel = request.postDataJSON().accessLevel;
        return { userId, canDecide: false, mode, accessLevel, chatAutoExpand: false, requests: [] };
    });
    await page.goto(current + "?section=ai-policy");
    await expect(page.getByRole("heading", { name: "AI settings", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "AI policy" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /Policy & permissions/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("radio", { name: /^Auto/ })).toBeChecked();
    await expect(page.getByRole("radio", { name: /Full workspace & repository access/ })).toBeChecked();

    await page.getByRole("radio", { name: /No data access/ }).check();
    await page.getByRole("button", { name: "Save AI permissions" }).click();
    await expect(page.getByText("AI permissions saved.")).toBeVisible();
    expect(accessLevel).toBe("NONE");

    await page.getByRole("radio", { name: /^Off/ }).check();
    await page.getByRole("button", { name: "Save AI policy" }).click();
    await expect(page.getByText("AI policy saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("radio", { name: /^Off/ })).toBeChecked();
    await expect(page.getByRole("radio", { name: /No data access/ })).toBeChecked();
    await page.getByRole("radio", { name: /^Workspace/ }).check();
    await page.getByRole("button", { name: "Save AI policy" }).click();
    await expect(page.getByText("AI policy saved.")).toBeVisible();

    await page.getByRole("tab", { name: "Connections & routing" }).click();
    await expect(page.getByRole("region", { name: "Personal AI settings" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Workspace AI settings" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Workspace AI settings" })).toHaveCount(0);
    await expect(page.getByRole("radio", { name: "DeepSeek" })).toBeChecked();
    await expect(page.getByLabel("Model ID")).toHaveValue("deepseek-chat");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("workspace privacy narrows the shared connection to self-hosted providers", async ({ page }) => {
    const api = await projectFixture(page);
    const path = "/api/v1/workspaces/" + workspaceId + "/ai/config";
    let config = { policy: defaultPolicy, connections: [], routes: {}, privacyPolicy: "CLOUD_ALLOWED" };
    api.set(path, () => config);
    api.set(path + "/privacy", (request) => {
        config = { ...config, privacyPolicy: request.postDataJSON().privacyPolicy };
        return config;
    });
    api.set(path + "/provider/test", (request) => {
        expect(request.postDataJSON()).toMatchObject({ provider: "VLLM_SELF_HOST", model: "local", apiKey: "" });
        return {};
    });
    await page.goto(current + "?section=ai-settings");
    const shared = page.getByRole("region", { name: "Workspace AI settings" });
    const provider = shared.getByRole("group", { name: "Provider", exact: true });
    await expect(provider.getByRole("radio")).toHaveCount(6);
    await shared.getByLabel("Privacy policy").selectOption("SELF_HOST_ONLY");
    await expect(provider.getByRole("radio")).toHaveCount(1);
    await expect(provider.getByRole("radio", { name: "Self-hosted (vLLM)" })).toBeChecked();
    await shared.getByLabel("Provider name").fill("Team server");
    await shared.getByLabel("API endpoint").fill("https://inference.example.test/v1");
    await shared.getByLabel("Model ID").fill("local");
    await shared.getByRole("button", { name: "Test connection" }).click();
    await expect(shared.getByText("Connection verified")).toBeVisible();
    await page.reload();
    await expect(provider.getByRole("radio", { name: "Self-hosted (vLLM)" })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("AI settings shows both connection scopes together and keeps their forms independent", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    const sharedPath = "/api/v1/workspaces/" + workspaceId + "/ai/config";
    let connection = null;
    let checks = 0;
    let sharedReads = 0;
    let accessReads = 0;
    api.set(scope + "/ai/access", () => {
        accessReads++;
        return { userId, canDecide: true, mode: "AUTO", requests: [] };
    });
    api.set(personalPath, (request) => {
        if (request.method() === "PUT") {
            const { provider, model, baseUrl, id } = request.postDataJSON();
            connection = { id, provider, model, baseUrl, apiKeyConfigured: true, enabled: true };
        }
        if (request.method() === "DELETE") connection = null;
        return { policy: defaultPolicy, connection };
    });
    api.set(personalPath + "/test", (request) => {
        checks++;
        expect(request.postDataJSON().provider).toBe("GEMINI");
        return {};
    });
    api.set(sharedPath, () => {
        sharedReads++;
        return { policy: defaultPolicy, connections: [], routes: {}, privacyPolicy: "SELF_HOST_ONLY" };
    });
    await page.goto(current + "?section=ai-settings");
    await expect.poll(() => sharedReads).toBeGreaterThan(0);
    const personal = page.getByRole("region", { name: "Personal AI settings" });
    const shared = page.getByRole("region", { name: "Workspace AI settings" });
    await expect(personal).toBeVisible();
    await expect(shared).toBeVisible();
    await expect(page.getByRole("group", { name: "Connection scope" })).toHaveCount(0);
    const group = personal.getByRole("group", { name: "Provider", exact: true });
    const sharedGroup = shared.getByRole("group", { name: "Provider", exact: true });
    await expect(sharedGroup.getByRole("radio")).toHaveCount(1);
    await expect(group.getByRole("radio")).toHaveCount(6);
    await expect.poll(() => group.locator("img").evaluateAll(images => images.filter(i => i.naturalWidth > 0).length)).toBe(5);
    await group.getByRole("radio", { name: "Google Gemini" }).check();
    await expect(personal.getByLabel("Model ID")).toHaveValue("gemini-2.5-flash");
    const key = personal.getByLabel("API key", { exact: true });
    await key.fill("test-only");
    await personal.getByRole("button", { name: "Test connection" }).click();
    await expect(personal.getByText("Connection verified")).toBeVisible();
    expect(checks).toBe(1);
    expect(connection).toBeNull();
    const before = accessReads;
    await personal.getByRole("button", { name: "Verify and save" }).click();
    await expect(key).toHaveValue("");
    await expect.poll(() => accessReads).toBeGreaterThan(before);
    await expect(personal.getByRole("heading", { name: "Personal connection" })).toBeVisible();

    await page.getByRole("link", { name: "Workspace AI settings" }).click();
    await expect(page).toHaveURL(current + "?section=ai-settings#workspace-ai-settings");
    await expect(shared.getByLabel("Privacy policy")).toHaveValue("SELF_HOST_ONLY");
    await expect(sharedGroup.getByRole("radio", { name: "Self-hosted (vLLM)" })).toBeChecked();

    await page.getByRole("tab", { name: /Policy & permissions/ }).click();
    await expect(page.getByRole("radio", { name: /Full workspace & repository access/ })).toBeChecked();
    await expect(page.getByRole("radio", { name: /Limited access/ })).toBeVisible();
    await expect(page.getByRole("radio", { name: /No data access/ })).toBeVisible();

    await page.getByRole("tab", { name: "Connections & routing" }).click();
    await expect(group.getByRole("radio", { name: "Google Gemini" })).toBeChecked();
    await personal.getByRole("button", { name: "Use workspace default" }).click();
    await expect(personal.getByRole("heading", { name: "Workspace default" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("owner switches AI access level and resets chat auto-expand while personal form draft stays preserved", async ({ page }) => {
    const api = await projectFixture(page, "VIEWER");
    api.set(personalPath, { connection: null, policy: defaultPolicy });
    api.set("/api/v1/workspaces/" + workspaceId + "/ai/config", {
        policy: defaultPolicy, connections: [], routes: {}, privacyPolicy: "CLOUD_ALLOWED",
    });
    const access = scope + "/ai/access";
    let accessLevel = "LIMITED_ASK";
    let chatAutoExpand = true;
    api.set(access, () => ({ userId, canDecide: true, mode: "AUTO", accessLevel, chatAutoExpand, requests: [] }));
    api.set(access + "/level", (request) => {
        accessLevel = request.postDataJSON().accessLevel;
        chatAutoExpand = false;
        return { userId, canDecide: true, mode: "AUTO", accessLevel, chatAutoExpand, requests: [] };
    });
    api.set(access + "/chat-auto-expand", (request) => {
        chatAutoExpand = request.postDataJSON().enabled;
        return { userId, canDecide: true, mode: "AUTO", accessLevel, chatAutoExpand, requests: [] };
    });

    await page.goto(current + "?section=ai-settings");
    const personal = page.getByRole("region", { name: "Personal AI settings" });
    await personal.getByRole("radio", { name: "Claude" }).check();
    await page.getByRole("tab", { name: /Policy & permissions/ }).click();
    await expect(page.getByRole("radio", { name: /Limited access/ })).toBeChecked();
    await expect(page.getByRole("button", { name: "Ask again in chat" })).toBeVisible();
    await page.getByRole("button", { name: "Ask again in chat" }).click();
    await expect(page.getByText("AI will ask again before expanding data in chat.")).toBeVisible();
    expect(chatAutoExpand).toBe(false);

    await page.getByRole("radio", { name: /Full workspace & repository access/ }).check();
    await page.getByRole("button", { name: "Save AI permissions" }).click();
    await expect(page.getByText("AI permissions saved.")).toBeVisible();
    expect(accessLevel).toBe("FULL_WORKSPACE");

    await page.getByRole("tab", { name: "Connections & routing" }).click();
    await expect(personal.getByRole("radio", { name: "Claude" })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("legacy workspace OpenAI records select Codex and retain the model without reusing the old key", async ({ page }) => {
    const api = await projectFixture(page);
    api.set(personalPath, { connection: null, policy: defaultPolicy });
    api.set(scope + "/ai/access", { userId, canDecide: true, mode: "AUTO", requests: [] });
    api.set("/api/v1/workspaces/" + workspaceId + "/ai/config", {
        policy: defaultPolicy, privacyPolicy: "CLOUD_ALLOWED", routes: { CHAT_ANSWER: "previous" },
        connections: [{ provider: "OPENAI", id: "previous", model: "gpt-4o", baseUrl: "https://api.openai.com",
            enabled: true, apiKeyConfigured: true }],
    });
    await page.goto(current + "?section=ai-settings");
    const shared = page.getByRole("region", { name: "Workspace AI settings" });
    await expect(shared.getByRole("radio", { name: "Codex (OpenAI)" })).toBeChecked();
    await expect(shared.getByLabel("Model ID")).toHaveValue("gpt-4o");
    await expect(shared.getByLabel("API endpoint")).toHaveValue("https://api.openai.com/v1");
    await expect(shared.getByLabel("API key", { exact: true })).toHaveAttribute("required", "");
    await expect(shared.getByLabel("API key", { exact: true })).toHaveValue("");
});
