import { expect, test } from "@playwright/test";

const slug = "navigation-release";
const project = `/w/${slug}/projects`;

test("KieuTien project sections remain linked and the mobile drawer restores keyboard focus", async ({ page }, info) => {
    const mobile = info.project.name === "mobile";
    const owner = { id: "navigation-pm", email: "navigation-pm@example.com", displayName: "Navigation PM" };
    await page.addInitScript(({ slug, owner }) => {
        localStorage.setItem("devsphere.demo.session", JSON.stringify({
            mode: "demo", user: owner, issuedAt: Date.now(), expiresAt: Date.now() + 3600000,
        }));
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug, name: "Navigation workspace", role: "Owner", ownerEmail: owner.email, status: "ACTIVE" },
            project: { name: "Navigation project", projectKey: "NAV", status: "PLANNING",
                pmAssignment: { email: owner.email, displayName: owner.displayName, status: "ACCEPTED" } },
            members: [{ ...owner, role: "Owner", status: "ACTIVE" }],
        }]));
    }, { slug, owner });
    await page.route("**/api/gantt/**", (route) => {
        const view = new URL(route.request().url()).searchParams.get("view");
        return route.fulfill({ json: view === "client-milestones" ? [] : { configured: false, items: [], tasks: [] } });
    });
    await page.goto(project);
    const open = page.getByRole("button", { name: "Project navigation", exact: true });
    const nav = page.getByRole("navigation", { name: "Project sections", exact: true });
    if (mobile) {
        await open.focus();
        await page.keyboard.press("Enter");
        await expect(nav.getByRole("link", { name: "Overview", exact: true })).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        expect(await nav.evaluate((element) => element.contains(document.activeElement))).toBe(true);
        await page.keyboard.press("Escape");
        await expect(open).toBeFocused();
        await expect(open).toHaveAttribute("aria-expanded", "false");
    }
    const links = [
        ["Reports", /section=reports$/, page.getByRole("main", { name: "Reports", exact: true })],
        ["GitHub", /section=github$/, page.getByRole("heading", { name: "GitHub & CI", exact: true })],
    ];
    for (const [label, urlPattern, landmark] of links) {
        if (mobile) await open.click();
        const link = nav.getByRole("link", { name: label, exact: true });
        await link.click();
        await expect(page).toHaveURL(urlPattern);
        await expect(landmark).toBeVisible();
        if (mobile) await expect(open).toHaveAttribute("aria-expanded", "false");
        if (mobile) await open.click();
        await expect(link).toHaveAttribute("aria-current", "page");
        if (mobile) await page.keyboard.press("Escape");
    }
    await page.goto(`/w/${slug}/milestones`);
    await expect(page).toHaveURL(/\/client$/);
    await expect(page.getByRole("heading", { name: "Client Portal", exact: true })).toBeVisible();
    await expect(page.getByText("No published milestones yet.", { exact: true })).toBeVisible();
});
