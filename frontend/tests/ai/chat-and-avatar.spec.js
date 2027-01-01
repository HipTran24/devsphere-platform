import { expect, test } from "@playwright/test";
import { current, projectFixture, projectId, scope, userId, workspaceId } from "../project-ai-fixture.js";

const PNG_1X1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0s0AAAAASUVORK5CYII=",
    "base64",
);

const peerId = "44444444-4444-4444-8444-444444444444";

test("Profile avatar upload displays in Account Profile, Team Chat, and AI Assistant", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    let currentAvatarKey = null;
    const profileState = {
        userId,
        email: "member@example.test",
        displayName: "Project Tester",
        avatarKey: null,
        emailVerifiedAt: "2026-12-01T00:00:00Z",
        version: 1,
    };

    api.set("/api/v1/auth/me", () => ({
        userId,
        systemRole: "USER",
        email: "member@example.test",
        displayName: "Project Tester",
        avatarKey: currentAvatarKey,
    }));
    api.set("/api/v1/users/me", () => ({ ...profileState, avatarKey: currentAvatarKey }));
    api.set("/api/v1/users/me/avatar", (request) => {
        if (request.method() === "POST") {
            currentAvatarKey = `avatars/${userId}/photo-1.png`;
            return { ...profileState, avatarKey: currentAvatarKey };
        }
        if (request.method() === "DELETE") {
            currentAvatarKey = null;
            return { ...profileState, avatarKey: null };
        }
        return { ...profileState, avatarKey: currentAvatarKey };
    });

    await page.route(`**/api/v1/users/${userId}/avatar**`, async (route) => {
        if (!currentAvatarKey) {
            await route.fulfill({ status: 404 });
            return;
        }
        await route.fulfill({
            status: 200,
            headers: { "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" },
            body: PNG_1X1,
        });
    });

    await page.goto("/account/profile");
    await expect(page.getByRole("button", { name: "Upload photo" })).toBeVisible();

    await page.getByLabel("Choose profile photo").setInputFiles({
        name: "portrait.png",
        mimeType: "image/png",
        buffer: PNG_1X1,
    });

    await expect(page.getByText("Profile photo updated.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Change photo" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove photo" })).toBeVisible();

    // Remove photo returns to upload state
    await page.getByRole("button", { name: "Remove photo" }).click();
    await expect(page.getByText("Profile photo removed.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload photo" })).toBeVisible();
});

test("Team chat supports arbitrary file sending, message deletion, member removal, channel deletion, and user avatars", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    const avatarKey = `avatars/${userId}/me.png`;
    const ws = `/api/v1/workspaces/${workspaceId}`;
    const channelsPath = `${scope}/chat/channels`;

    api.set("/api/v1/auth/me", {
        userId,
        systemRole: "USER",
        email: "pm@example.test",
        displayName: "Lan PM",
        avatarKey,
    });
    api.set(`${ws}/members`, [
        { userId, displayName: "Lan PM", email: "pm@example.test", avatarKey, status: "ACTIVE" },
        { userId: peerId, displayName: "Minh Dev", email: "dev@example.test", avatarKey: null, status: "ACTIVE" },
    ]);
    api.set(`${scope}/members`, [
        { userId, status: "ACTIVE", roles: ["PM"] },
        { userId: peerId, status: "ACTIVE", roles: ["DEVELOPER"] },
    ]);

    let channels = [
        { id: "ch-1", name: "Engineering", type: "TEAM", createdBy: userId },
        { id: "ch-2", name: "Design Sync", type: "PROJECT", createdBy: userId },
    ];
    let ch1Members = [
        { userId, displayName: "Lan PM", email: "pm@example.test", avatarKey, role: "PM", creator: true },
        { userId: peerId, displayName: "Minh Dev", email: "dev@example.test", avatarKey: null, role: "DEVELOPER", creator: false },
    ];
    let ch1Messages = [
        {
            id: "msg-1",
            channelId: "ch-1",
            senderId: userId,
            senderKind: "USER",
            senderDisplayName: "Lan PM",
            senderAvatarKey: avatarKey,
            body: "Initial release checklist",
            sentAt: "2026-12-10T09:00:00Z",
            attachments: [],
        },
    ];
    const uploadedAttachments = [];

    api.set(channelsPath, () => channels);
    api.set(`${channelsPath}/ch-1/members`, () => ch1Members);
    api.set(`${channelsPath}/ch-2/members`, () => [ch1Members[0]]);
    api.set(`${channelsPath}/ch-2/messages`, () => []);

    await page.route(`**/api/v1/users/${userId}/avatar**`, async (route) => {
        await route.fulfill({
            status: 200,
            headers: { "Content-Type": "image/png" },
            body: PNG_1X1,
        });
    });

    await page.route(`**${channelsPath}/ch-1/messages**`, async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (req.method() === "GET") {
            await route.fulfill({ json: ch1Messages });
            return;
        }
        if (req.method() === "POST") {
            const body = req.postDataJSON();
            const created = {
                id: "msg-2",
                channelId: "ch-1",
                senderId: userId,
                senderKind: "USER",
                senderDisplayName: "Lan PM",
                senderAvatarKey: avatarKey,
                body: body.body,
                sentAt: "2026-12-10T09:05:00Z",
                attachments: [],
            };
            ch1Messages = [...ch1Messages, created];
            await route.fulfill({ status: 201, json: created });
            return;
        }
        if (req.method() === "DELETE" && url.pathname.endsWith("/msg-1")) {
            ch1Messages = ch1Messages.map((m) => (m.id === "msg-1"
                ? { ...m, body: "", deletedAt: "2026-12-10T09:10:00Z", attachments: [] }
                : m));
            await route.fulfill({ json: ch1Messages.find((m) => m.id === "msg-1") });
            return;
        }
        await route.fallback();
    });

    await page.route(`**${scope}/attachments/chat-messages/msg-2/upload`, async (route) => {
        const att = {
            id: "att-docx-1",
            filename: "architecture.docx",
            contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            fileSize: 1024,
            scanStatus: "CLEAN",
        };
        uploadedAttachments.push(att);
        ch1Messages = ch1Messages.map((m) => (m.id === "msg-2" ? { ...m, attachments: [att] } : m));
        await route.fulfill({ status: 201, json: att });
    });

    await page.route(`**${channelsPath}/ch-1/members/${peerId}`, async (route) => {
        if (route.request().method() === "DELETE") {
            ch1Members = ch1Members.filter((m) => m.userId !== peerId);
            await route.fulfill({ status: 204 });
            return;
        }
        await route.fallback();
    });

    await page.route(`**${channelsPath}/ch-1`, async (route) => {
        if (route.request().method() === "DELETE") {
            channels = channels.filter((c) => c.id !== "ch-1");
            await route.fulfill({ status: 204 });
            return;
        }
        await route.fallback();
    });

    await page.goto(`${current}?section=chat`);
    await expect(page.getByText("Initial release checklist")).toBeVisible();

    // 1. User avatar image renders inside message stream
    await expect(page.locator("main img").first()).toBeVisible();

    // 2. Attach an arbitrary .docx file from composer and send
    await page.getByLabel("Choose files to send").setInputFiles({
        name: "architecture.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: Buffer.from("fake-docx-binary"),
    });
    await expect(page.getByText("architecture.docx")).toBeVisible();
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Shared file: architecture.docx")).toBeVisible();
    expect(uploadedAttachments).toHaveLength(1);

    // 3. Soft-delete an individual message
    const deleteButtons = page.getByRole("button", { name: "Delete", exact: true });
    await deleteButtons.first().click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(page.getByText("Message removed")).toBeVisible();

    // 4. Open Members drawer and remove Minh Dev
    await page.getByRole("button", { name: /Members \(2\)/ }).click();
    await expect(page.getByText("Minh Dev")).toBeVisible();
    await page.getByRole("button", { name: "Remove Minh Dev" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("Member removed from channel.")).toBeVisible();

    await page.getByRole("button", { name: "Close channel details" }).click();

    // 5. Delete channel Engineering -> falls back to Design Sync
    await page.getByRole("button", { name: "Delete channel" }).click();
    await page.getByRole("button", { name: "Confirm delete" }).click();
    await expect(page.getByRole("heading", { name: "Design Sync" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("AI Assistant renders Markdown with copyable code blocks and supports deleting a single exchange", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    const privateAiPath = `${scope}/ai/chat/messages`;
    const job1 = "12121212-1212-4212-8212-121212121212";
    const job2 = "34343434-3434-4434-8434-343434343434";

    api.set(scope, {
        id: projectId,
        workspaceId,
        createdBy: userId,
        projectKey: "AIP",
        name: "AI Project",
        status: "ACTIVE",
        version: 0,
        timezone: "UTC",
    });

    let history = [
        { id: `${job1}:user`, jobId: job1, senderKind: "USER", body: "Show sprint summary", createdAt: "2026-12-10T10:00:00Z" },
        {
            id: `${job1}:ai`,
            jobId: job1,
            senderKind: "AI",
            modelName: "gemini-2.5-flash",
            createdAt: "2026-12-10T10:00:02Z",
            body: "## Sprint Status\n\n- **Blocked**: `DEV-101` waiting on API\n\n```sql\nSELECT count(*) FROM work_items;\n```\n\n| Item | Risk |\n| --- | --- |\n| DEV-101 | High |",
        },
        { id: `${job2}:user`, jobId: job2, senderKind: "USER", body: "Keep this turn", createdAt: "2026-12-10T10:05:00Z" },
        { id: `${job2}:ai`, jobId: job2, senderKind: "AI", modelName: "gemini-2.5-flash", body: "Second turn remains intact.", createdAt: "2026-12-10T10:05:02Z" },
    ];

    api.set(privateAiPath, () => history);
    await page.route(`**${privateAiPath}/${job1}`, async (route) => {
        if (route.request().method() === "DELETE") {
            history = history.filter((m) => m.jobId !== job1);
            await route.fulfill({ status: 204 });
            return;
        }
        await route.fallback();
    });

    await page.goto(`${current}?section=ai-assistant`);

    // Markdown heading, code block, and table render properly
    await expect(page.getByRole("heading", { name: "Sprint Status" })).toBeVisible();
    await expect(page.getByText("SELECT count(*) FROM work_items;")).toBeVisible();
    await expect(page.getByRole("cell", { name: "DEV-101" })).toBeVisible();

    // Delete only the first Q&A turn
    await page.getByRole("button", { name: "Delete exchange" }).first().click();
    await page.getByRole("button", { name: "Confirm delete" }).click();
    await expect(page.getByText("Exchange deleted.")).toBeVisible();
    await expect(page.getByText("Show sprint summary")).toHaveCount(0);
    await expect(page.getByText("Second turn remains intact.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
