import { expect, test } from "@playwright/test";

test("switches between dark and light appearance and restores the preference on reload", async ({ page }) => {
    await page.goto("/login");
    const root = page.locator("html");
    const toggle = page.getByRole("button", { name: "Light appearance" });
    await expect(page.getByRole("heading", { name: "Sign In", exact: true })).toBeVisible();
    await expect(root).toHaveCSS("color-scheme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(root).toHaveCSS("color-scheme", "light");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");

    await page.reload();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(root).toHaveCSS("color-scheme", "light");
    await expect(page.locator('input[name="email"]:visible')).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(root).toHaveCSS("color-scheme", "dark");
});
