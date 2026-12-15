import { expect, test } from "@playwright/test";

test("authentication forms stay disabled before hydration and never default to GET", async ({ page }) => {
    await page.route((url) => url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js"),
        (route) => route.abort());
    const forms = [
        ["/login", "Sign In"],
        ["/register", "Create Account"],
        ["/forgot-password", "Send Code"],
        ["/create-new-password", "Reset password"],
    ];

    for (const [route, button] of forms) {
        await page.goto(route);
        const submit = page.getByRole("button", { name: button, exact: true });
        const form = page.locator("form").filter({ has: submit });
        await expect(form).toHaveAttribute("method", "post");
        await expect(submit).toBeDisabled();
    }
});
