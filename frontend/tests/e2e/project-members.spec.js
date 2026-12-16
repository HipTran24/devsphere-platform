import { test, expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 15000 });
const projectPath = "/w/release-board/projects";

async function signIn(page, email) {
    await page.goto("/login");
    await page.locator('input[name="email"]:visible').fill(email);
    await page.locator('input[name="password"]:visible').fill("demo-password-123");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace-home$/);
}

async function openProjectMembers(page) {
    await expect(page.getByRole("heading", { name: "RP · Release Plan" })).toBeVisible();
    const navigationToggle = page.getByRole("button", { name: "Project navigation" });
    if (await navigationToggle.isVisible()) await navigationToggle.click();
    const navigation = page.getByRole("navigation", { name: "Project sections" });
    const sections = navigation.getByRole("link");
    await expect(sections.nth(0)).toHaveText("Overview");
    await expect(sections.nth(1)).toHaveText("Members");
    await navigation.getByRole("link", { name: "Members", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Project Members" })).toBeVisible();
}

test("invite email and role controls remain readable in light and dark appearance", async ({ page }) => {
    await page.addInitScript(() => {
        const now = Date.now();
        const user = { id: "pm", email: "invite-manager@example.test", displayName: "Invite Manager" };
        sessionStorage.setItem("devsphere.demo.session", JSON.stringify({
            mode: "demo", user, issuedAt: now, expiresAt: now + 3600000,
        }));
    });
    await page.goto("/w/devsphere/projects?section=members");
    const invite = page.getByRole("button", { name: "Invite member", exact: true });
    const dialog = page.getByRole("dialog", { name: "Invite member" });
    const email = dialog.getByRole("textbox", { name: "Email" });
    const role = dialog.getByRole("button", { name: /^Project role/ });
    const themeToggle = page.getByRole("button", { name: "Light appearance" });
    const contrast = (first, second) => {
        const luminance = (color) => color.match(/\d+/g).slice(0, 3).map(Number).map((value) => value / 255)
            .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
            .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
        const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
        return (light + .05) / (dark + .05);
    };

    for (const theme of ["light", "dark"]) {
        await themeToggle.click();
        await invite.click();
        await expect(dialog).toHaveCSS("color-scheme", theme);
        await expect(email).toBeFocused();
        await expect(email).toHaveCSS("outline-style", "solid");

        const field = await email.evaluate((element) => {
            const style = getComputedStyle(element);
            return { background: style.backgroundColor, text: style.color, placeholder: getComputedStyle(element, "::placeholder").color,
                focus: style.outlineColor, surrounding: getComputedStyle(element.closest("dialog")).backgroundColor };
        });
        expect(contrast(field.text, field.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(field.placeholder, field.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(field.focus, field.surrounding)).toBeGreaterThanOrEqual(3);
        await expect(role).toHaveCSS("background-color", field.background);
        await expect(role).toHaveCSS("color", field.text);

        await email.fill("invalid-email");
        await dialog.getByRole("button", { name: "Send invite" }).click();
        await expect(email).toHaveCSS("border-top-color", theme === "light" ? "rgb(146, 36, 40)" : "rgb(255, 90, 101)");
        await email.fill("new-member@example.test");
        await dialog.getByRole("button", { name: "Send invite" }).click();
        await expect(role).toHaveAttribute("data-invalid", "true");
        await expect(role).toHaveAccessibleDescription("Select a project role.");
        await role.press("Enter");
        const choices = dialog.getByRole("group", { name: "Project role options" });
        await choices.getByRole("button", { name: "Viewer" }).click();
        await expect(role).toHaveAccessibleName("Project role Viewer");
        await expect(role).not.toHaveAttribute("data-invalid", "true");
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
    }
});

test("members and invitations keep a six-row frame while paging", async ({ page }, testInfo) => {
    test.setTimeout(90000);
    if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1024, height: 576 });
    const fitsViewport = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight);
    async function expectCleanBottom(table) {
        const lastRow = table.getByRole("row").last();
        await expect(table.locator("..")).toHaveCSS("border-bottom-width", "1px");
        await expect(lastRow).toHaveCSS("border-bottom-width", "0px");
        await expect(lastRow.locator("th, td").first()).toHaveCSS("border-bottom-width", "0px");
    }
    await page.addInitScript(() => {
        const now = Date.now();
        const pm = { id: "pm", email: "pm@example.com", displayName: "Demo PM" };
        sessionStorage.setItem("devsphere.demo.session", JSON.stringify({
            mode: "demo", user: pm, issuedAt: now, expiresAt: now + 3600000,
        }));
        localStorage.setItem("devsphere.demo.shared-workspaces", JSON.stringify([{
            workspace: { slug: "paging-demo", name: "Paging Demo", createdBy: pm.displayName, ownerEmail: pm.email, status: "ACTIVE" },
            project: {
                name: "Paging Demo", projectKey: "PG", status: "PLANNING",
                pmAssignment: { email: pm.email, displayName: pm.displayName, status: "ACCEPTED" },
            },
            members: [
                { ...pm, role: "Owner", status: "ACTIVE" },
                ...Array.from({ length: 7 }, (_, index) => ({
                    id: `member-${index + 1}`, email: `member${index + 1}@example.com`, displayName: `Member ${index + 1}`,
                    role: "Member", projectRole: ["Legacy role", "Viewer"][index] ?? "Developer", status: "ACTIVE",
                })),
            ],
        }, ...Array.from({ length: 5 }, (_, index) => ({
            workspace: { slug: `workspace-size-${index}`, name: `Workspace ${index}`, createdBy: pm.displayName, ownerEmail: pm.email, status: "ACTIVE" },
            members: [{ ...pm, role: "Owner", status: "ACTIVE" }],
        }))]));
    });
    async function tableHeights(table) {
        return table.evaluate((element) =>
            [element.parentElement, ...element.rows].map((node) => node.getBoundingClientRect().height));
    }
    await page.goto("/workspace-home");
    const workspaceTable = page.getByRole("table", { name: "My Workspaces", exact: true });
    await expect(workspaceTable.getByRole("row")).toHaveCount(7);
    const workspaceHeights = await tableHeights(workspaceTable);

    await page.goto("/w/paging-demo/projects?section=members");
    const tabs = page.getByRole("group", { name: "Project members and invitations" });
    const members = page.getByRole("table", { name: "Project members" });
    const memberPages = page.getByRole("navigation", { name: "Member pagination" });
    await expect(members.getByRole("row")).toHaveCount(7);
    const memberHeights = await tableHeights(members);
    for (const [index, height] of memberHeights.entries()) {
        expect(Math.abs(height - workspaceHeights[index])).toBeLessThanOrEqual(1);
    }
    await expectCleanBottom(members);
    const memberTab = tabs.getByRole("button", { name: /^Members/ });
    const invitationTab = tabs.getByRole("button", { name: /^Sent invites/i });
    await expect(tabs).toHaveCSS("border-bottom-width", "0px");
    const dot = (button) => button.evaluate((element) => getComputedStyle(element, "::before").backgroundColor);
    expect(await dot(memberTab)).toBe("rgb(45, 212, 191)");
    expect(await dot(invitationTab)).toBe("rgb(244, 206, 130)");
    if (testInfo.project.name === "desktop") {
        await memberTab.hover();
        await expect(memberTab).toHaveCSS("background-color", "rgb(54, 54, 55)");
    }
    const fullMembersFrame = await members.locator("..").boundingBox();
    const tabsBox = await tabs.boundingBox();
    expect(tabsBox.y + tabsBox.height).toBeLessThan(fullMembersFrame.y);
    expect(await fitsViewport()).toBe(true);
    const pmRow = members.getByRole("row", { name: /pm@example.com/ });
    const pmRole = pmRow.getByText("PM", { exact: true });
    await expect(pmRole).toHaveCSS("color", "rgb(45, 212, 191)");
    await expect(pmRole.locator("svg.lucide-badge")).toHaveAttribute("aria-hidden", "true");
    await expect(pmRole.locator("svg")).toHaveCSS("width", "14px");
    await expect(members.getByText("Developer", { exact: true }).first()).toHaveCSS("color", "rgb(131, 201, 255)");
    await expect(members.getByText("Viewer", { exact: true })).toHaveCSS("color", "rgb(168, 171, 166)");
    const avatar = pmRow.locator("span[aria-hidden='true']").first();
    await expect(avatar).toHaveCSS("width", "24px");
    await expect(avatar).toHaveCSS("height", "24px");
    if (testInfo.project.name === "desktop") {
        const actionHeading = members.getByRole("columnheader", { name: "Action", exact: true });
        await expect(actionHeading).toHaveCSS("white-space", "nowrap");
        const actionBox = await actionHeading.boundingBox();
        const menuBox = await members.getByRole("button", { name: "Actions for Member 1" }).boundingBox();
        expect(actionBox.x + actionBox.width / 2).toBeCloseTo(menuBox.x + menuBox.width / 2);
        const name = pmRow.getByText("Demo PM (you)");
        const nameColor = await name.evaluate((element) => getComputedStyle(element).color);
        await pmRow.hover();
        await expect(name).toHaveCSS("color", nameColor);
        await expect(name).toHaveCSS("background-image", "none");
    }
    const filters = page.getByRole("button", { name: /^Filters/ });
    const filterMenu = page.getByRole("group", { name: "Filter project roles" });
    await filters.click();
    await filterMenu.getByRole("button", { name: "Developer" }).click();
    await expect(members.getByRole("row")).toHaveCount(6);
    const fiveMembersFrame = await members.locator("..").boundingBox();
    const lastMemberRow = await members.getByRole("row").last().boundingBox();
    const fiveMembersPager = await memberPages.boundingBox();
    expect(fiveMembersFrame.height).toBeLessThan(fullMembersFrame.height);
    expect(fiveMembersFrame.y + fiveMembersFrame.height - lastMemberRow.y - lastMemberRow.height).toBeLessThanOrEqual(2);
    expect(fiveMembersPager.y - fiveMembersFrame.y - fiveMembersFrame.height).toBeLessThanOrEqual(12);
    await filters.click();
    await filterMenu.getByRole("button", { name: "All roles" }).click();
    await expect(memberPages.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await memberPages.getByRole("button", { name: "Next page" }).click();
    await expect(members.getByRole("row")).toHaveCount(3);
    await expect(memberPages.getByRole("button", { name: "Next page" })).toBeDisabled();
    expect((await members.locator("..").boundingBox()).height).toBeLessThan(fiveMembersFrame.height);
    const memberHeading = members.getByRole("columnheader", { name: "Member", exact: true });
    await expect(members.getByRole("columnheader", { name: "Action", exact: true })).toHaveCount(1);
    await expect(memberHeading).toHaveAttribute("aria-sort", "none");
    await memberHeading.getByRole("button").click();
    await expect(memberHeading).toHaveAttribute("aria-sort", "ascending");
    await expect(memberPages.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await expect(members.getByRole("rowheader").first()).toContainText("Demo PM");
    await memberHeading.getByRole("button").click();
    await expect(memberHeading).toHaveAttribute("aria-sort", "descending");
    await expect(members.getByRole("rowheader").first()).toContainText("Member 7");
    await page.getByRole("searchbox", { name: "Search by name or email" }).fill("Member 1");
    await expect(members.getByText("Member 1", { exact: true })).toBeVisible();
    await expect(memberPages.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await expect(memberPages.getByRole("button", { name: "Next page" })).toBeDisabled();
    const singleFrame = await members.locator("..").boundingBox();
    const singlePager = await memberPages.boundingBox();
    expect(singleFrame.height).toBeLessThan(fullMembersFrame.height / 2);
    expect(singlePager.y - singleFrame.y - singleFrame.height).toBeLessThanOrEqual(12);

    await members.getByRole("button", { name: "Actions for Member 1" }).click();
    await members.getByRole("button", { name: "Change role" }).click();
    const changeRole = page.getByRole("dialog", { name: "Change project role" });
    const roleTrigger = changeRole.getByRole("button", { name: /^Project role/ });
    const roleTitle = changeRole.getByRole("heading", { name: "Change project role" });
    await expect(roleTitle.locator("..").getByText("Member 1", { exact: true })).toBeVisible();
    await expect(roleTrigger).toHaveText("Select a role");
    await changeRole.getByRole("button", { name: "Save role" }).click();
    await expect(changeRole.getByRole("alert")).toHaveText("Select a project role.");
    await expect(roleTrigger).toHaveAccessibleDescription("Select a project role.");
    await expect(roleTrigger).toHaveCSS("border-top-color", "rgb(255, 90, 101)");
    await roleTrigger.click();
    await changeRole.getByRole("group", { name: "Project role options" }).getByRole("button", { name: "Client" }).click();
    await expect(changeRole.getByRole("alert")).toHaveCount(0);
    await roleTrigger.click();
    await expect(roleTrigger).toHaveCSS("border-top-color", "rgb(48, 48, 46)");
    const fieldBox = await roleTrigger.boundingBox();
    const arrowBox = await roleTrigger.locator("svg").boundingBox();
    expect(arrowBox.y + arrowBox.height / 2).toBeCloseTo(fieldBox.y + fieldBox.height / 2);
    const menuBox = await changeRole.getByRole("group", { name: "Project role options" }).boundingBox();
    const saveBox = await changeRole.getByRole("button", { name: "Save role" }).boundingBox();
    expect(menuBox.width).toBeLessThan(fieldBox.width);
    expect(menuBox.y + menuBox.height).toBeLessThan(saveBox.y);
    await page.keyboard.press("Escape");
    await changeRole.getByRole("button", { name: "Save role" }).click();
    await expect(members.getByRole("cell", { name: "Client", exact: true })).toBeVisible();
    await expect(members.getByText("Client", { exact: true })).toHaveCSS("color", "rgb(251, 191, 36)");

    const memberFrameBeforeSwitch = await members.locator("..").boundingBox();
    const memberSearchBox = await page.getByRole("searchbox", { name: "Search by name or email" }).boundingBox();
    const inviteMemberButton = page.getByRole("button", { name: "Invite member" });
    const inviteButtonBox = await inviteMemberButton.boundingBox();
    const tabsBeforeSwitch = await tabs.boundingBox();
    await invitationTab.click();
    const invitations = page.getByRole("table", { name: "Project invitations" });
    const recipientHeading = invitations.getByRole("columnheader", { name: "Email", exact: true });
    await expect(invitations.getByRole("columnheader", { name: "Role", exact: true })).toHaveCount(1);
    const invitationActionHeading = invitations.getByRole("columnheader", { name: "Action", exact: true });
    await expect(recipientHeading).toHaveAttribute("aria-sort", "none");
    await expect(invitationActionHeading).toHaveCSS("white-space", "nowrap");
    const invitationPages = page.getByRole("navigation", { name: "Invitation pagination" });
    await expect(page.getByRole("button", { name: "Load sample invitations" })).toHaveCount(0);
    await expect(invitations.getByRole("row")).toHaveCount(7);
    await expect(invitationTab).toHaveText("Sent invites · 4 pending");
    const sampleInvite = invitations.getByRole("row", { name: /nam\.invite@example.com/ });
    await expect(sampleInvite.getByRole("rowheader").locator("svg.lucide-mail")).toHaveAttribute("aria-hidden", "true");
    const invitedRole = sampleInvite.getByText("Developer", { exact: true });
    await expect(invitedRole).toHaveCSS("color", "rgb(131, 201, 255)");
    await expect(invitedRole.locator("svg.lucide-badge")).toHaveAttribute("aria-hidden", "true");
    const pendingStatus = sampleInvite.getByText("Pending", { exact: true });
    expect(await pendingStatus.evaluate((status) => getComputedStyle(status, "::before").height)).toBe("6px");
    await expect(sampleInvite.locator("time")).toHaveText(/^\d{1,2} [A-Z][a-z]{2,3}$/);
    await expect(sampleInvite.locator("time")).toHaveAttribute("title", /\b\d{4}$/);
    await expectCleanBottom(invitations);
    await expect(invitationPages.locator('[aria-current="page"]')).toHaveText("1");
    await expect(invitationPages.getByRole("button", { name: "Previous page" })).toBeDisabled();
    const fullInvitationsFrame = await invitations.locator("..").boundingBox();
    expect(fullInvitationsFrame.x).toBeCloseTo(fullMembersFrame.x);
    expect(fullInvitationsFrame.width).toBeCloseTo(fullMembersFrame.width);
    expect(fullInvitationsFrame.y).toBeCloseTo(memberFrameBeforeSwitch.y);
    const invitationSearchBox = await page.getByRole("searchbox", { name: "Search invitations by email" }).boundingBox();
    expect(invitationSearchBox).toEqual(memberSearchBox);
    expect(await inviteMemberButton.boundingBox()).toEqual(inviteButtonBox);
    expect(await tabs.boundingBox()).toEqual(tabsBeforeSwitch);
    expect(await fitsViewport()).toBe(true);
    await invitationPages.getByRole("button", { name: "Next page" }).click();
    await expect(invitationPages.locator('[aria-current="page"]')).toHaveText("2");
    await expect(invitations.getByRole("row")).toHaveCount(3);
    expect((await invitations.locator("..").boundingBox()).height).toBeLessThan(fullInvitationsFrame.height);
    const inviteRow = invitations.getByRole("row", { name: /an\.invite@example.com/ });
    const invitationMenuTrigger = inviteRow.getByRole("button", { name: /^Actions for/ });
    await invitationMenuTrigger.click();
    const inviteCancel = inviteRow.getByRole("button", { name: "Cancel", exact: true });
    await expect(inviteCancel).toBeVisible();
    const cancelMenuBox = await inviteCancel.locator("..").boundingBox();
    const invitationRowMenuBox = await invitationMenuTrigger.boundingBox();
    expect(cancelMenuBox.width).toBeLessThan(100);
    expect(cancelMenuBox.x + cancelMenuBox.width / 2).toBeCloseTo(invitationRowMenuBox.x + invitationRowMenuBox.width / 2, 0);
    expect(cancelMenuBox.x + cancelMenuBox.width).toBeLessThanOrEqual(page.viewportSize().width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.keyboard.press("Escape");
    const invitationActionBox = await invitationActionHeading.boundingBox();
    expect(invitationActionBox.x + invitationActionBox.width / 2).toBeCloseTo(invitationRowMenuBox.x + invitationRowMenuBox.width / 2);
    await recipientHeading.getByRole("button").click();
    await expect(recipientHeading).toHaveAttribute("aria-sort", "ascending");
    await expect(invitationPages.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await expect(invitations.getByRole("rowheader").first()).toHaveText("an.invite@example.com");
    await recipientHeading.getByRole("button").click();
    await expect(recipientHeading).toHaveAttribute("aria-sort", "descending");
    await expect(invitations.getByRole("rowheader").first()).toHaveText("nam.invite@example.com");

    const invitationSearch = page.getByRole("searchbox", { name: "Search invitations by email" });
    await invitationSearch.fill("chi.invite");
    await expect(invitations.getByRole("row")).toHaveCount(2);
    await expect(invitations.getByRole("row", { name: /chi\.invite@example.com/ })).toBeVisible();
    await expect(invitationPages.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await inviteRow.waitFor({ state: "hidden" });
    await invitationSearch.fill("no-matching-invitation");
    await expect(invitations.getByText("No invitations match your search or filters.")).toBeVisible();
    await expectCleanBottom(invitations);
    await expect(invitationPages.getByRole("button", { name: "Next page" })).toBeDisabled();
    await invitationSearch.fill("");
    const invitationFilters = page.getByRole("group", { name: "Filter invitations" });
    await filters.click();
    const filterBounds = await invitationFilters.boundingBox();
    expect(filterBounds.x).toBeGreaterThanOrEqual(0);
    expect(filterBounds.x + filterBounds.width).toBeLessThanOrEqual(page.viewportSize().width);
    await expect(invitationFilters.getByRole("button")).toHaveCount(4);
    await expect(invitationFilters.getByRole("button", { name: "Declined", exact: true })).toHaveCount(0);
    await invitationFilters.getByRole("button", { name: "Developer" }).click();
    await expect(invitations.getByRole("row")).toHaveCount(5);
    await expect(filters.getByLabel("1 active filter")).toBeVisible();
    await filters.click();
    await invitationFilters.getByRole("button", { name: "All roles" }).click();
    await expect(invitations.getByRole("row")).toHaveCount(7);

    await page.getByRole("button", { name: "Invite member" }).click();
    const inviteDialog = page.getByRole("dialog", { name: "Invite member" });
    const inviteEmail = inviteDialog.getByLabel("Email");
    const inviteRole = inviteDialog.getByRole("button", { name: /^Project role/ });
    const sendInvite = inviteDialog.getByRole("button", { name: "Send invite" });
    await expect(inviteEmail).toHaveCSS("height", "42px");
    await expect(inviteEmail).toHaveCSS("background-color", "rgb(30, 30, 31)");
    await expect(inviteRole).toHaveCSS("height", "42px");
    const roleBox = await inviteRole.boundingBox();
    const inviteArrowBox = await inviteRole.locator("svg").boundingBox();
    expect(inviteArrowBox.y + inviteArrowBox.height / 2).toBeCloseTo(roleBox.y + roleBox.height / 2);
    await inviteEmail.fill("invalid-email");
    await sendInvite.click();
    expect(await inviteEmail.evaluate((input) => input.validity.typeMismatch)).toBe(true);
    const longEmail = `new.viewer.${"x".repeat(49)}@example.com`;
    await inviteEmail.fill(longEmail);
    await sendInvite.click();
    await expect(inviteDialog.getByRole("alert")).toHaveText("Select a project role.");
    await inviteRole.click();
    await inviteDialog.getByRole("group", { name: "Project role options" }).getByRole("button", { name: "Viewer" }).click();
    await sendInvite.click();
    const longInvite = invitations.getByRole("row", { name: /new\.viewer\./ });
    await expect(longInvite).toContainText("Pending");
    const emailLabel = longInvite.getByText(longEmail, { exact: true });
    await expect(emailLabel).toHaveCSS("text-overflow", "ellipsis");
    expect(await emailLabel.evaluate((label) => label.scrollWidth > label.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
});

test("the owner assigns a PM and only the PM can invite and manage project members", async ({ page: owner, context }) => {
    test.setTimeout(120000);
    const pm = await context.newPage();
    const member = await context.newPage();
    await signIn(owner, "owner@example.com");
    await signIn(pm, "linh@example.com");
    await signIn(member, "minh@example.com");

    await owner.getByRole("button", { name: "Create workspace", exact: true }).first().click();
    const create = owner.getByRole("dialog", { name: "Create workspace" });
    await create.getByLabel("Workspace name").fill("Release Board");
    await create.getByRole("button", { name: "Create", exact: true }).click();
    const workspaceRow = owner.getByRole("row").filter({ hasText: "Release Board" });
    await expect(workspaceRow.getByRole("link", { name: "Members of Release Board" })).toHaveCount(0);
    await workspaceRow.getByRole("link", { name: "Continue setup for Release Board" }).click();
    await owner.getByLabel("Project name").fill("Release Plan");
    await owner.getByLabel("Objective").fill("Prepare the next release.");
    await owner.getByLabel("Planned start").fill("2026-12-01");
    await owner.getByLabel("Committed deadline").fill("2026-12-31");
    await owner.getByRole("button", { name: "Create project" }).click();
    await owner.getByRole("radio", { name: /Assign someone else/ }).check();
    await owner.getByLabel("PM email").fill("linh@example.com");
    await owner.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(owner.getByText(/Pending acceptance from linh@example.com/)).toBeVisible();

    await pm.goto("/workspace-home#notifications");
    const assignment = pm.locator("article").filter({ has: pm.getByRole("heading", { name: "Project manager assignment" }) });
    await assignment.getByRole("button", { name: "Accept PM role" }).click();
    await assignment.getByRole("link", { name: "Open Project" }).click();
    await expect(pm.getByRole("heading", { name: "RP · Release Plan" })).toBeVisible();
    await expect(pm.getByText("Planning", { exact: true })).toBeVisible();

    await openProjectMembers(pm);
    expect(await pm.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    const memberFrame = await pm.getByRole("table", { name: "Project members" }).locator("..").boundingBox();
    const inviteButton = await pm.getByRole("button", { name: "Invite member" }).boundingBox();
    const memberTabs = await pm.getByRole("group", { name: "Project members and invitations" }).boundingBox();
    const toolbarGap = memberTabs.y - (inviteButton.y + inviteButton.height);
    expect(toolbarGap).toBeGreaterThanOrEqual(8);
    expect(toolbarGap).toBeLessThanOrEqual(12);
    expect(memberFrame.y - (memberTabs.y + memberTabs.height)).toBeCloseTo(toolbarGap);
    await expect(pm.getByRole("row", { name: /linh@example.com/ })).toContainText("PM");
    await expect(pm.getByRole("row", { name: /owner@example.com/ })).toContainText("Viewer");
    const filters = pm.getByRole("button", { name: /^Filters/ });
    const roleMenu = pm.getByRole("group", { name: "Filter project roles" });
    await filters.click();
    await expect(roleMenu.getByRole("button", { name: "All roles", pressed: true })).toBeVisible();
    await roleMenu.getByRole("button", { name: "PM", exact: true }).click();
    await expect(roleMenu).toBeHidden();
    await expect(pm.getByRole("row", { name: /owner@example.com/ })).toHaveCount(0);
    await expect(pm.getByRole("row", { name: /linh@example.com/ })).toBeVisible();
    await filters.click();
    await expect(roleMenu.getByRole("button", { name: "PM", exact: true, pressed: true })).toBeVisible();
    await roleMenu.getByRole("button", { name: "All roles" }).click();
    await expect(pm.getByRole("row", { name: /owner@example.com/ })).toBeVisible();

    await owner.goto(`${projectPath}?section=members`);
    await expect(owner.getByRole("heading", { name: "Project Members" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Invite member" })).toHaveCount(0);
    await expect(owner.getByRole("button", { name: /^Sent invites/i })).toHaveCount(0);

    await member.goto(`${projectPath}?section=members`);
    await expect(member.getByRole("heading", { name: "Project unavailable" })).toBeVisible();
    await member.goto("/workspace-home#invitations");

    await pm.getByRole("button", { name: "Invite member" }).click();
    const invite = pm.getByRole("dialog", { name: "Invite member" });
    await invite.getByLabel("Email").fill("Minh@Example.com");
    await invite.getByRole("button", { name: /^Project role/ }).click();
    await invite.getByRole("group", { name: "Project role options" }).getByRole("button", { name: "Developer" }).click();
    await invite.getByRole("button", { name: "Send invite" }).click();
    const invitationNotice = pm.getByRole("status").filter({ hasText: /^Invitation sent$/ });
    await expect(invitationNotice).toBeVisible();
    const pagination = pm.getByRole("navigation", { name: "Invitation pagination" });
    const pagerBounds = await pagination.boundingBox();
    const nextButtonBounds = await pagination.getByRole("button", { name: "Next page" }).boundingBox();
    const noticeBounds = await invitationNotice.boundingBox();
    expect(Math.abs(noticeBounds.y + noticeBounds.height / 2 - (pagerBounds.y + pagerBounds.height / 2))).toBeLessThan(1);
    expect(Math.abs(noticeBounds.x + noticeBounds.width - (pagerBounds.x + pagerBounds.width))).toBeLessThan(1);
    expect(noticeBounds.x).toBeGreaterThan(nextButtonBounds.x + nextButtonBounds.width);
    const invitationRow = pm.getByRole("row", { name: /minh@example.com/ });
    await expect(invitationRow).toContainText("Developer");
    await expect(invitationRow).toContainText("Pending");
    const rowTop = (await invitationRow.boundingBox()).y;
    await expect(invitationNotice).toHaveCount(0, { timeout: 4500 });
    expect((await invitationRow.boundingBox()).y).toBe(rowTop);

    const invitation = member.locator("article").filter({ has: member.getByRole("heading", { name: "Join Release Plan" }) });
    const myInvitations = member.getByRole("region", { name: "My invitations" });
    await expect(invitation).toContainText("Developer");
    await expect(invitation).toContainText("Pending");
    const receivedSearch = myInvitations.getByRole("searchbox", { name: "Search invitations by project or inviter" });
    const receivedRole = myInvitations.getByRole("combobox", { name: "Filter invitations by project role" });
    await receivedSearch.fill("release plan");
    await receivedRole.selectOption("Viewer");
    await expect(invitation).toHaveCount(0);
    await receivedRole.selectOption("Developer");
    await expect(invitation).toBeVisible();
    expect(await myInvitations.evaluate((section) => section.scrollWidth > section.clientWidth)).toBe(false);
    await invitation.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(invitationRow).toContainText("Accepted");
    await expect(invitation).toContainText("Accepted");
    await invitation.getByRole("link", { name: "Open Project" }).click();
    await openProjectMembers(member);
    await expect(member.getByRole("row", { name: /minh@example.com/ })).toContainText("Developer");
    await expect(member.getByRole("button", { name: "Invite member" })).toHaveCount(0);

    await pm.getByRole("button", { name: /^Members/ }).click();
    const memberRow = pm.getByRole("row", { name: /minh@example.com/ });
    await memberRow.getByRole("button", { name: /^Actions for/ }).click();
    await memberRow.getByRole("button", { name: "Change role" }).click();
    const change = pm.getByRole("dialog", { name: "Change project role" });
    await change.getByRole("button", { name: /^Project role/ }).click();
    await change.getByRole("group", { name: "Project role options" }).getByRole("button", { name: "Client" }).click();
    await change.getByRole("button", { name: "Save role" }).click();
    await expect(member.getByRole("row", { name: /minh@example.com/ })).toContainText("Client");

    await memberRow.getByRole("button", { name: /^Actions for/ }).click();
    await memberRow.getByRole("button", { name: "Remove member" }).click();
    await pm.getByRole("dialog", { name: "Remove member" }).getByRole("button", { name: "Remove member" }).click();
    await expect(memberRow).toHaveCount(0);
    await expect(member.getByRole("heading", { name: "Project unavailable" })).toBeVisible();

    await pm.getByRole("button", { name: "Invite member" }).click();
    await invite.getByLabel("Email").fill("an@example.com");
    await invite.getByRole("button", { name: /^Project role/ }).click();
    await invite.getByRole("group", { name: "Project role options" }).getByRole("button", { name: "Viewer" }).click();
    await invite.getByRole("button", { name: "Send invite" }).click();
    const pendingRow = pm.getByRole("row", { name: /an@example.com/ });
    await expect(pendingRow).toContainText("Pending");
    expect(await pm.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await pendingRow.getByRole("button", { name: /^Actions for/ }).click();
    await pendingRow.getByRole("button", { name: "Cancel", exact: true }).click();
    const cancelInvite = pm.getByRole("dialog", { name: "Cancel invite" });
    await expect(cancelInvite.getByRole("button", { name: "Keep invite" })).toBeVisible();
    await cancelInvite.getByRole("button", { name: "Cancel invite" }).click();
    await expect(pendingRow).toContainText("Canceled");
    await expect(pm.getByRole("button", { name: /^Sent invites/i })).toHaveText("Sent invites · 0 pending");
});
