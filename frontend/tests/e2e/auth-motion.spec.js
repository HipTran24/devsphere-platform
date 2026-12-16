import { expect, test } from "@playwright/test";

test("authentication panels switch from the keyboard and keep the destination form usable", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign In", exact: true })).toBeVisible();
    await expect(page.locator('input[name="email"]:visible')).toBeEnabled();

    const aside = page.locator("main aside");
    const signup = aside.getByRole("link", { name: "Sign Up", exact: true });
    await signup.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/register$/);
    await expect(page.getByRole("heading", { name: "Create Account", exact: true })).toBeVisible();

    const name = page.getByRole("textbox", { name: "Full name", exact: true });
    await name.fill("Demo user");
    await name.selectText();
    await expect(name).toBeFocused();
    expect(await name.evaluate((input) => input.selectionEnd - input.selectionStart)).toBe("Demo user".length);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(aside).toHaveCSS("transition-duration", "0s");
    await aside.getByRole("link", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('input[name="email"]:visible')).toBeEnabled();
    await expect(page.getByRole("heading", { name: "Create Account", exact: true })).toHaveCount(0);
});
