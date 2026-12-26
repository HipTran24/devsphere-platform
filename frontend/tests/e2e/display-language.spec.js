import { expect, test } from "@playwright/test";

test("applies the account display language across navigation, workspace home, project views, and reloads", async ({ page }) => {
    await page.goto("/login");
    const root = page.locator("html");
    const logo = page.locator('img[src="/devsphere-logo.png"]');
    await expect(root).toHaveAttribute("lang", "en");
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/devsphere-logo.png");
    await page.getByRole("button", { name: "Continue with Google" }).click();

    await page.getByRole("button", { name: "Account", exact: true }).click();
    await page.getByRole("menuitem", { name: "Language", exact: true }).click();
    await expect(page).toHaveURL(/\/account\/language$/);
    await expect(logo).toBeVisible();

    await page.getByLabel("Display language").selectOption("vi");
    await expect(root).toHaveAttribute("lang", "vi");
    await expect(page.getByRole("heading", { name: "Ngôn ngữ", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Ngôn ngữ hiển thị")).toHaveValue("vi");

    await page.getByRole("link", { name: "DevSphere", exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Điều hướng chính" })
        .getByRole("link", { name: "Trang chủ", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tạo không gian làm việc" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Không gian làm việc của tôi" })).toBeVisible();
    await expect(logo).toBeVisible();

    await page.goto("/w/devsphere/projects");
    await expect(page.getByRole("heading", { name: "Mục tiêu dự án" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chi tiết dự án" })).toBeVisible();
    const projectMenu = page.getByRole("button", { name: "Điều hướng dự án" });
    if (await projectMenu.isVisible()) {
        await projectMenu.click();
        await expect(page.getByRole("link", { name: "Biểu đồ Gantt" })).toBeVisible();
        await page.keyboard.press("Escape");
    } else {
        await expect(page.getByRole("link", { name: "Biểu đồ Gantt" })).toBeVisible();
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        page.viewportSize().width);

    await page.goto("/w/devsphere/projects?section=members");
    await expect(page.getByRole("heading", { name: "Thành viên dự án", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Bộ lọc", exact: true })).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Tìm theo tên hoặc email" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mời thành viên", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Lời mời đã gửi/ })).toBeVisible();

    await page.goto("/w/devsphere/setup");
    const main = page.locator("main#main-content");
    await expect(main).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator('a[href="#main-content"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(main).toBeFocused();

    await page.getByRole("button", { name: "Tài khoản", exact: true }).click();
    await page.getByRole("menuitem", { name: "Ngôn ngữ", exact: true }).click();
    await page.getByLabel("Ngôn ngữ hiển thị").selectOption("en");
    await expect(root).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { name: "Language", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        page.viewportSize().width);
});

test.describe("legacy browser timezone normalization", () => {
    test.use({ timezoneId: "Asia/Saigon" });

    test("project setup normalizes legacy Asia/Saigon browser timezone to canonical Asia/Ho_Chi_Minh select option", async ({ page }) => {
        await page.goto("/login");
        await page.getByRole("button", { name: "Continue with Google" }).click();
        await expect(page).toHaveURL(/\/workspace-home$/);

        await page.goto("/w/engineering-tools/setup");
        const tzSelect = page.locator('select[name="timezone"]');
        await expect(tzSelect).toBeVisible();
        await expect(tzSelect).toHaveValue("Asia/Ho_Chi_Minh");
    });
});
