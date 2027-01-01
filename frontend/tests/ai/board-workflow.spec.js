import { expect, test } from "@playwright/test";
import { current, projectFixture, scope } from "../project-ai-fixture.js";

test("Owner needs an admin grant, a lock and explicit consent for AI moves", async ({ page }) => {
    const api = await projectFixture(page);
    const path = scope + "/board-workflow";
    let state = api.get(path);
    let sent;
    api.set(path, request => {
        if (request.method() === "PUT") {
            sent = request.postDataJSON();
            state = { ...state, ...sent, version: state.version + 1 };
        }
        return state;
    });
    api.set(scope + "/sprints", [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Delivery", status: "ACTIVE", version: 1 }]);
    await page.goto(current + "?section=board");
    const open = page.getByRole("button", { name: "Board rules" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Board rules" });
    const ai = dialog.getByRole("switch", { name: "Automatic AI moves" });
    await dialog.getByRole("switch", { name: "Lock Done" }).check();
    await expect(ai).toBeDisabled();
    await expect(dialog.getByText(/An Admin must grant/)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(sent).toBeUndefined();
    state = { ...state, aiGranted: true, version: 1 };
    await page.reload();
    await open.click();
    await expect(ai).toBeDisabled();
    await dialog.getByRole("switch", { name: "Lock Done" }).check();
    await ai.check();
    await dialog.getByRole("button", { name: "Save rules" }).click();
    await expect(page.getByRole("button", { name: /Done locked/ })).toBeVisible();
    expect(sent).toEqual({ doneLocked: true, automatic: true, version: 1 });
    state = { ...state, owner: false };
    await page.reload();
    await page.getByRole("button", { name: /Done locked/ }).click();
    await expect(dialog.getByRole("switch", { name: "Lock Done" })).toBeDisabled();
    await expect(ai).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Save rules" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
});

test("Planning uses the project outline and preserves the draft on invalid input", async ({ page }) => {
    const api = await projectFixture(page);
    api.set(scope, { ...api.get(scope), objective: "Release mobile checkout", sprintLengthDays: 14, committedDeadline: "2027-04-12" });
    api.set(scope + "/plan-proposals", []);
    await page.goto(current + "?section=planning");
    const area = page.getByRole("textbox", { name: "Project plan" });
    await page.getByRole("button", { name: "Use outline" }).click();
    await expect(area).toHaveValue(/Release mobile checkout/);
    await expect(area).toHaveValue(/2027-04-12/);
    await page.getByLabel("Choose a .txt, .md, or .docx file").setInputFiles({
        name: "wrong.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a plan"),
    });
    await expect(area).toHaveValue(/Release mobile checkout/);
    await area.fill("A".repeat(48001));
    await expect(page.getByRole("button", { name: "Create schedule for approval" })).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Only a confirmed admin grant enables the owner option and revocation stops it", async ({ page }) => {
    const api = await projectFixture(page);
    api.set("/api/v1/auth/me", { ...api.get("/api/v1/auth/me"), systemRole: "ADMIN" });
    api.set("/api/v1/admin/ai/providers", { officialOnly: false, enabled: {} });
    api.set("/api/v1/admin/ai/usage", { totalJobs: 0, totalTokensIn: 0, totalTokensOut: 0, countsByStatus: {}, countsByJobType: {} });
    api.set("/api/v1/admin/ai/system", { providers: [], quota: { dailyTokenLimit: 1000, total30dTokenLimit: 30000, windowDays: 30 } });
    api.set("/api/v1/admin/ai/system/quotas", { items: [], totalPages: 0 });
    api.set("/api/v1/admin/ai/usage/workspaces", []);
    api.set("/api/v1/admin/ai/usage/logs", { items: [], totalPages: 0 });
    const path = "/api/v1/admin/ai/board-grants";
    let row = { projectId: api.get(scope).id, workspace: "AI Studio", project: "Billing", granted: false, automatic: false, version: 0 };
    api.set(path, () => [row]);
    const changes = [];
    api.set(path + "/" + row.projectId, request => {
        const change = request.postDataJSON();
        changes.push(change);
        row = { ...row, granted: change.granted, automatic: false, version: row.version + 1 };
        return {};
    });
    await page.goto("/admin");
    await page.getByRole("button", { name: "AI usage", exact: true }).click();
    await page.getByText("AI board permissions", { exact: true }).click();
    const grant = page.getByRole("button", { name: "Grant access", exact: true });
    await expect(grant).toBeVisible();
    page.once("dialog", dialog => dialog.dismiss());
    await grant.click();
    expect(changes).toEqual([]);
    page.once("dialog", dialog => dialog.accept());
    await grant.click();
    const revoke = page.getByRole("button", { name: "Revoke access", exact: true });
    await expect(revoke).toBeVisible();
    page.once("dialog", dialog => dialog.accept());
    await revoke.click();
    await expect(grant).toBeVisible();
    expect(changes).toEqual([{ version: 0, granted: true }, { version: 1, granted: false }]);
});
