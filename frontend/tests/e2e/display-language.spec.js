import { expect, test } from "@playwright/test";

test("applies the account display language across navigation and reloads", async ({ page }) => {
    test.setTimeout(75_000);
    await page.goto("/login");
    const root = page.locator("html");
    const mark = page.locator('img[src="/devsphere-logo.png"]');
    await expect(root).toHaveAttribute("lang", "en");
    await expect(mark).toBeVisible();
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/devsphere-logo.png");
    await page.getByRole("button", { name: "Light appearance" }).click();
    await expect(root).toHaveCSS("color-scheme", "light");
    await expect(mark).toBeVisible();
    await page.goto("/register");
    await expect(mark).toBeVisible();
    await page.goto("/login");
    await page.getByRole("button", { name: "Continue with Google" }).click();

    await page.getByRole("button", { name: "Account", exact: true }).click();
    await page.getByRole("menuitem", { name: "Language", exact: true }).click();
    await expect(page).toHaveURL(/\/account\/language$/);
    await expect(mark).toBeVisible();

    await page.getByLabel("Display language").selectOption("vi");
    await expect(root).toHaveAttribute("lang", "vi");
    await expect(page.getByRole("heading", { name: "Ngôn ngữ", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Ngôn ngữ hiển thị")).toHaveValue("vi");
    await page.getByRole("link", { name: "DEVSPHERE", exact: true }).click();
    await expect(mark).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Điều hướng chính" })
        .getByRole("link", { name: "Trang chủ", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Tài khoản", exact: true }).click();
    await page.getByRole("menuitem", { name: "Ngôn ngữ", exact: true }).click();
    await page.getByLabel("Ngôn ngữ hiển thị").selectOption("en");
    await expect(root).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { name: "Language", exact: true })).toBeVisible();
});
