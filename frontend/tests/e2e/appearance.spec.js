import { expect, test } from "@playwright/test";

function contrast(first, second) {
    const luminance = (color) => color.match(/\d+/g).slice(0, 3).map(Number)
        .map((value) => value / 255)
        .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
        .reduce((result, value, index) => result + value * [0.2126, 0.7152, 0.0722][index], 0);
    const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (lighter + 0.05) / (darker + 0.05);
}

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
    const primary = page.getByRole("button", { name: "Sign In", exact: true });
    const colors = await primary.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.color, style.backgroundColor];
    });
    expect(contrast(...colors)).toBeGreaterThanOrEqual(4.5);

    await page.reload();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(root).toHaveCSS("color-scheme", "light");
    await expect(page.locator('input[name="email"]:visible')).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(root).toHaveCSS("color-scheme", "dark");
});

test("keeps the light workspace palette consistent and the graph controls clear", async ({ page }) => {
    await page.goto("/login");
    const toggle = page.getByRole("button", { name: "Light appearance" });
    await toggle.click();
    await page.locator('input[name="email"]:visible').fill("demo@example.com");
    await page.locator('input[name="password"]:visible').fill("demo-password-123");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace-home$/);

    const workspaceNav = page.getByRole("navigation", { name: "Main navigation" });
    const headerSurface = await workspaceNav.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.goto("/w/devsphere/projects?section=control-tower");

    const graph = page.getByRole("region", { name: "Dependency Graph" });
    const task = graph.getByRole("button", { name: /Build invitation card/ });
    await expect(task).toBeVisible();
    await expect(task).toHaveCSS("background-color", headerSurface);
    const colors = await task.evaluate((element) => [
        getComputedStyle(element.querySelector("strong")).color,
        getComputedStyle(element).backgroundColor,
    ]);
    expect(contrast(...colors)).toBeGreaterThanOrEqual(4.5);

    const minimap = graph.locator("svg").filter({ has: page.locator("rect[data-selected]") });
    await expect(minimap).toBeVisible();
    const [mapBounds, toggleBounds] = await Promise.all([minimap.boundingBox(), toggle.boundingBox()]);
    expect(mapBounds.x + mapBounds.width).toBeLessThanOrEqual(toggleBounds.x);

    await toggle.click();
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(task).not.toHaveCSS("background-color", headerSurface);
});
