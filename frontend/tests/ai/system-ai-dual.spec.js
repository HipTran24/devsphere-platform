import { expect, test } from "@playwright/test";
import { projectFixture, userId } from "../project-ai-fixture.js";

const allProviders = { DEEPSEEK: true, CODEX: true, GEMINI: true, CLAUDE: true, CUSTOM: true, VLLM_SELF_HOST: true };
const defaultPolicy = { officialOnly: false, enabled: allProviders };

test("admin manages System AI providers including self-hosted LLM, quota limits, and workspace usage logs", async ({ page }) => {
    const api = await projectFixture(page);
    api.set("/api/v1/auth/me", { userId, systemRole: "ADMIN", displayName: "Admin" });
    api.set("/api/v1/admin/ai/providers", defaultPolicy);
    api.set("/api/v1/admin/ai/usage", {
        totalJobs: 8,
        totalTokensIn: 5200,
        totalTokensOut: 2800,
        countsByStatus: { SUCCESS: 8 },
        countsByValidationStatus: { VALID: 8 },
        countsByJobType: { CHAT_ANSWER: 8 },
        workspacesByPrivacyPolicy: { CLOUD_ALLOWED: 2 },
        configuredConnectionsCount: 2,
        enabledConnectionsCount: 2,
    });

    let providersList = [
        {
            id: "11111111-1111-1111-1111-111111111111",
            name: "System Gemini",
            provider: "GEMINI",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            model: "gemini-2.5-flash",
            enabled: true,
            active: true,
            apiKeyConfigured: true,
        },
        {
            id: "22222222-2222-2222-2222-222222222222",
            name: "On-Prem Qwen vLLM",
            provider: "VLLM_SELF_HOST",
            baseUrl: "https://llm.internal.example/v1",
            model: "Qwen/Qwen3-32B",
            enabled: true,
            active: false,
            apiKeyConfigured: false,
        },
    ];
    let quota = { dailyTokenLimit: 50000, total30dTokenLimit: 1000000, windowDays: 30 };

    api.set("/api/v1/admin/ai/system", () => ({ providers: providersList, quota, policy: defaultPolicy }));
    await page.route("**/api/v1/admin/ai/system/providers/*/activate", async (route) => {
        const url = route.request().url();
        const activeId = url.split("/providers/")[1].split("/activate")[0];
        providersList = providersList.map((p) => ({ ...p, active: p.id === activeId }));
        await route.fulfill({ json: { providers: providersList, quota, policy: defaultPolicy } });
    });
    await page.route("**/api/v1/admin/ai/system/quota", async (route) => {
        if (route.request().method() === "PUT") {
            quota = route.request().postDataJSON();
        }
        await route.fulfill({ json: quota });
    });
    await page.route("**/api/v1/admin/ai/system/quotas**", async (route) => {
        await route.fulfill({
            json: {
                items: [
                    {
                        userId: "33333333-3333-3333-3333-333333333333",
                        email: "dev@example.test",
                        displayName: "Dev Member",
                        dailyUsed: 42000,
                        dailyLimit: quota.dailyTokenLimit,
                        totalUsed: 120000,
                        totalLimit: quota.total30dTokenLimit,
                        bonusTokens: 0,
                        expiresAt: "2027-01-29T00:00:00Z",
                        resetCount: 0,
                        exhausted: false,
                        expired: false,
                    },
                ],
                page: 0,
                size: 10,
                totalElements: 1,
                totalPages: 1,
            },
        });
    });
    api.set("/api/v1/admin/ai/usage/workspaces", [
        {
            workspaceId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            workspaceName: "Core Platform",
            totalJobs: 6,
            systemJobs: 4,
            personalJobs: 2,
            workspaceJobs: 0,
            tokensIn: 4000,
            tokensOut: 2000,
            totalTokens: 6000,
            lastUsedAt: "2026-12-30T08:00:00Z",
        },
    ]);
    let requestedLogUrl = "";
    await page.route("**/api/v1/admin/ai/usage/logs**", async (route) => {
        requestedLogUrl = route.request().url();
        await route.fulfill({
            json: {
                items: [
                    {
                        id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
                        workspaceId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                        workspaceName: "Core Platform",
                        projectName: "API Gateway",
                        userEmail: "dev@example.test",
                        userDisplayName: "Dev Member",
                        jobType: "CHAT_ANSWER",
                        status: "SUCCESS",
                        sourceType: "SYSTEM",
                        sourceName: "System Gemini",
                        provider: "GEMINI",
                        model: "gemini-2.5-flash",
                        tokensIn: 600,
                        tokensOut: 400,
                        totalTokens: 1000,
                        createdAt: "2026-12-30T08:00:00Z",
                    },
                ],
                page: 0,
                size: 20,
                totalElements: 1,
                totalPages: 1,
            },
        });
    });

    await page.goto("/admin");
    await page.getByRole("button", { name: "AI usage", exact: true }).click();

    const sysRegion = page.getByRole("region", { name: "System AI providers" });
    await expect(sysRegion.getByText("System Gemini", { exact: true })).toBeVisible();
    await expect(sysRegion.getByText("On-Prem Qwen vLLM", { exact: true })).toBeVisible();
    await sysRegion.getByRole("button", { name: "Set Active" }).click();
    await expect(sysRegion.getByText("Active System AI provider switched.")).toBeVisible();

    const quotaRegion = page.getByRole("region", { name: "System AI user quota policy" });
    await quotaRegion.getByLabel("Daily token limit per user").fill("75000");
    await quotaRegion.getByRole("button", { name: "Save quota limits" }).click();
    await expect(quotaRegion.getByText("System AI quota limits saved.")).toBeVisible();
    expect(quota.dailyTokenLimit).toBe(75000);

    const wsRegion = page.getByRole("region", { name: "AI usage by workspace" });
    await expect(wsRegion.getByText("Core Platform")).toBeVisible();
    await wsRegion.getByRole("button", { name: "View logs" }).click();
    await expect.poll(() => requestedLogUrl).toContain("workspaceId=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
});

test("user sees System AI daily and 30-day quota, plugs in personal key, switches dual modes, and views per-AI usage", async ({ page }) => {
    await projectFixture(page, "VIEWER");
    let state = {
        connection: null,
        policy: defaultPolicy,
        connections: [],
        activeSource: "SYSTEM",
        activeConnectionId: null,
        systemAi: {
            configured: true,
            available: true,
            name: "System Gemini",
            provider: "GEMINI",
            model: "gemini-2.5-flash",
        },
        quota: {
            dailyLimit: 50000,
            dailyUsed: 12000,
            dailyRemaining: 38000,
            dailyResetsAt: "2026-12-31T00:00:00Z",
            totalLimit: 1000000,
            totalUsed: 120000,
            totalRemaining: 880000,
            windowDays: 30,
            firstUsedAt: "2026-12-10T00:00:00Z",
            expiresAt: "2027-01-09T00:00:00Z",
            dailyExhausted: false,
            totalExhausted: false,
            expired: false,
            usable: true,
        },
    };

    await page.route("**/api/v1/users/me/ai/provider", async (route) => {
        await route.fulfill({ json: state });
    });
    await page.route("**/api/v1/users/me/ai/connections**", async (route) => {
        if (route.request().method() === "POST" && !route.request().url().includes("/test")) {
            const body = route.request().postDataJSON();
            const conn = {
                connectionId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
                id: body.id,
                provider: body.provider,
                baseUrl: body.baseUrl,
                model: body.model,
                enabled: true,
                apiKeyConfigured: Boolean(body.apiKey),
                active: true,
            };
            state = {
                ...state,
                connection: conn,
                connections: [...state.connections, conn],
                activeSource: "PERSONAL",
                activeConnectionId: conn.connectionId,
            };
            await route.fulfill({ status: 201, json: state });
            return;
        }
        await route.fulfill({ status: 204 });
    });
    await page.route("**/api/v1/users/me/ai/active", async (route) => {
        const body = route.request().postDataJSON();
        state = {
            ...state,
            activeSource: body.source,
            activeConnectionId: body.source === "PERSONAL" ? body.connectionId : null,
            connections: state.connections.map((c) => ({
                ...c,
                active: body.source === "PERSONAL" && c.connectionId === body.connectionId,
            })),
        };
        await route.fulfill({ json: state });
    });
    await page.route("**/api/v1/users/me/ai/usage**", async (route) => {
        await route.fulfill({
            json: {
                quota: state.quota,
                total: { totalJobs: 5, successfulJobs: 5, failedJobs: 0, tokensIn: 15000, tokensOut: 7000, totalTokens: 22000 },
                systemAi: { totalJobs: 3, successfulJobs: 3, failedJobs: 0, tokensIn: 8000, tokensOut: 4000, totalTokens: 12000 },
                byConnection: [
                    {
                        sourceType: "SYSTEM",
                        connectionId: "sys-1",
                        connectionName: "System Gemini",
                        provider: "GEMINI",
                        model: "gemini-2.5-flash",
                        totalJobs: 3,
                        tokensIn: 8000,
                        tokensOut: 4000,
                        totalTokens: 12000,
                        lastUsedAt: "2026-12-30T07:00:00Z",
                    },
                    {
                        sourceType: "PERSONAL",
                        connectionId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
                        connectionName: "My DeepSeek Key",
                        provider: "DEEPSEEK",
                        model: "deepseek-chat",
                        totalJobs: 2,
                        tokensIn: 7000,
                        tokensOut: 3000,
                        totalTokens: 10000,
                        lastUsedAt: "2026-12-30T08:00:00Z",
                    },
                ],
                recentLogs: [
                    {
                        id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
                        workspaceName: "Core Platform",
                        projectName: "API Gateway",
                        jobType: "CHAT_ANSWER",
                        status: "SUCCESS",
                        sourceType: "PERSONAL",
                        connectionName: "My DeepSeek Key",
                        provider: "DEEPSEEK",
                        model: "deepseek-chat",
                        tokensIn: 3500,
                        tokensOut: 1500,
                        totalTokens: 5000,
                        createdAt: "2026-12-30T08:00:00Z",
                    },
                ],
            },
        });
    });

    await page.goto("/account/ai");
    await expect(page.getByRole("heading", { name: "System AI (Default)" })).toBeVisible();
    await expect(page.getByText("12,000 / 50,000").first()).toBeVisible();
    await expect(page.getByText("120,000 / 1,000,000").first()).toBeVisible();

    // Plug in personal AI key
    await page.getByLabel("Provider name").fill("My DeepSeek Key");
    await page.getByLabel("API key", { exact: true }).fill("personal-key-123");
    await page.getByRole("button", { name: "Verify and save" }).click();
    await expect(page.getByText("Personal AI connection added and activated.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "My DeepSeek Key" })).toBeVisible();

    // Switch freely back to System AI without removing the personal key
    await page.getByRole("button", { name: "Use System AI" }).click();
    await expect(page.getByText("Switched to System AI.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Use this AI" })).toBeVisible();

    // Verify detailed per-AI usage panel is visible
    const usageRegion = page.getByRole("region", { name: "Your AI usage details" });
    await expect(usageRegion.getByText("22,000")).toBeVisible();
    await expect(usageRegion.getByText("My DeepSeek Key").first()).toBeVisible();
    await expect(page.getByText(/System Gemini/)).toHaveCount(0);
    await expect(usageRegion.getByText("System AI", { exact: true }).first()).toBeVisible();
});
