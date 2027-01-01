import { test, expect } from "@playwright/test";
import { projectFixture, current, scope, userId } from "../project-ai-fixture.js";

test("Team chat searches loaded messages, inserts emoji and manages only owned files", async ({ page }) => {
    const api = await projectFixture(page);
    const channel = scope + "/chat/channels";
    api.set(channel, [{id: "design", name: "Design", type: "TEAM", createdBy:userId}]);
    api.set(channel+"/design/members", [{userId,displayName:"Lan",role:"PM",creator:true}]);
    const message = {channelId:"design",senderId:userId,senderKind:"USER",sentAt:"2026-12-09T09:20:00Z",attachments:[]};
    api.set(channel+"/design/messages",[{...message,id:"a",body:"First draft"},{...message,id:"b",body:"Ready for review"}]);
    const file = {id:"file1", filename:"Sprint notes.pdf", contentType:"application/pdf", fileSize:4255, kind:"CHAT_FILE", mine:true, createdAt:message.sentAt};
    let files=[file,{...file,id:"file2",filename:"Private notes.pdf",mine:false}];
    api.set(scope+"/files",request=>{
        const params=new URL(request.url()).searchParams;
        return {days:15,more:false,files:files.filter(f=>(params.get("mine")!=="true" || f.mine) && f.filename.includes(params.get("q")))};
    });
    api.set(scope+"/files/file1",request=>{
        if(request.method()==="DELETE") files=files.slice(1);
        return {};
    });
    await page.goto(current+"?section=chat");
    await expect(page.getByText("First draft")).toBeVisible();
    await page.getByRole("button",{name:"Search messages"}).click();
    await page.getByLabel("Search loaded messages").fill("review");
    await expect(page.getByText("First draft")).toHaveCount(0);
    await page.getByRole("button",{name:"Close search"}).click();
    await page.getByRole("button",{name:"Choose emoji"}).click();
    await page.getByRole("button",{name:"🎉"}).click();
    await expect(page.locator("#project-message")).toHaveValue("🎉");
    await page.getByRole("button",{name:"Project files"}).click();
    const library=page.getByRole("dialog",{name:"Project files"});
    await expect(library.getByText("Private notes.pdf")).toBeVisible();
    await expect(library.getByRole("button",{name:/Delete Private/})).toHaveCount(0);
    await page.route(`**${scope}/attachments/file1/content`, route => route.fulfill({
        status: 200, contentType: "application/octet-stream", body: Buffer.from("sample file"),
    }));
    const download = page.waitForEvent("download");
    await library.getByRole("button",{name:"Download Sprint notes.pdf"}).click();
    expect((await download).suggestedFilename()).toBe("Sprint notes.pdf");
    await library.getByLabel("Find a file").fill("Sprint");
    await expect(library.getByText("Private notes.pdf")).toHaveCount(0);
    await library.getByRole("button",{name:"My files"}).click();
    page.once("dialog",d=>d.dismiss());
    await library.getByRole("button",{name:/Delete Sprint/}).click();
    expect(files).toHaveLength(2);
    page.once("dialog",d=>d.accept());
    await library.getByRole("button",{name:/Delete Sprint/}).click();
    await expect(library.getByText("No files found.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(library).toBeHidden();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("Admin can choose permanent retention or confirm a finite retention period",async ({page})=>{
    const api=await projectFixture(page);
    api.set("/api/v1/auth/me",{...api.get("/api/v1/auth/me"),systemRole:"ADMIN"});
    let policy={days:15,version:0};
    api.set("/api/v1/admin/project-file-retention",req=>{
        if(req.method()==="PATCH") policy={...req.postDataJSON(),version:policy.version+1};
        return policy;
    });
    await page.goto("/admin");
    await page.getByRole("button",{name:"Resources",exact:true}).click();
    const region=page.getByRole("region",{name:"Project file retention"});
    await expect(region.getByRole("spinbutton")).toHaveValue("15");
    await region.getByRole("combobox").selectOption("forever");
    await region.getByRole("button",{name:"Save policy"}).click();
    await expect(region.getByRole("button",{name:"Save policy"})).toBeDisabled();
    await expect.poll(()=>policy.days).toBeNull();
    await expect(region.getByText("Retention policy saved.")).toBeVisible();
    await region.getByRole("combobox").selectOption("days");
    await region.getByRole("spinbutton").fill("45");
    page.once("dialog",d=>d.accept());
    await region.getByRole("button",{name:"Save policy"}).click();
    await expect.poll(()=>policy.days).toBe(45);
});

test("Chat previews Markdown in a drawer and downloads only on explicit request", async ({ page }) => {
    const api = await projectFixture(page);
    const channels = scope + "/chat/channels";
    const filename = "dp-test-checklist.md";
    const file = { id: "notes", filename, contentType: "application/octet-stream", fileSize: 160, scanStatus: "CLEAN" };
    const message = {
        id: "m1", channelId: "design", senderId: userId, senderKind: "USER", sentAt: "2026-12-30T17:30:00Z",
        body: "DP Test", attachments: [file, { ...file, id: "pending", filename: "pending.txt", scanStatus: "PENDING" }],
    };
    api.set(channels, [{ id: "design", name: "Design", type: "TEAM", createdBy: userId }]);
    api.set(channels + "/design/members", [{ userId, displayName: "Lan", role: "PM", creator: true }]);
    api.set(channels + "/design/messages", [message]);
    api.set(scope + "/attachments/chat-messages/m1", [file]);
    api.set(scope + "/files", { days: 15, files: [{ ...file, kind: "CHAT_FILE", createdAt: message.sentAt }] });
    const downloads = [];
    page.on("download", item => downloads.push(item));
    let fail = false;
    await page.route("**" + scope + "/attachments/notes/content", route => route.fulfill({
        status: fail ? 404 : 200,
        contentType: "application/octet-stream",
        body: fail ? "" : "# Checklist\n- [x] Passed\n- [ ] Chạy thử\n\n<script>alert(1)</script>",
    }));
    await page.goto(current + "?section=chat");
    const trigger = page.getByRole("button", { name: "Preview " + filename });
    const panel = page.getByRole("dialog", { name: "Preview " + filename });
    await trigger.click();
    await expect(panel.getByRole("heading", { name: "Checklist", exact: true })).toBeVisible();
    await expect(panel.getByRole("checkbox", { name: "Passed" })).toBeChecked();
    await expect(panel.getByText("<script>alert(1)</script>")).toBeVisible();
    await expect(panel.locator("script")).toHaveCount(0);
    await panel.getByRole("button", { name: "Source text" }).click();
    await expect(panel.locator("pre")).toContainText("- [ ] Chạy thử");
    expect(downloads).toHaveLength(0);
    const downloading = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Download " + filename }).click();
    expect((await downloading).suggestedFilename()).toBe(filename);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(page.getByRole("button", { name: "Preview pending.txt" })).toHaveCount(0);
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const sheet = page.getByRole("region", { name: "Message attachments" });
    await sheet.getByRole("button", { name: "Preview " + filename }).click();
    await expect(panel.getByRole("heading", { name: "Checklist", exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Close preview" }).click();
    await page.getByRole("button", { name: "Project files" }).click();
    const library = page.getByRole("dialog", { name: "Project files" });
    fail = true;
    await library.getByRole("button", { name: "Preview " + filename }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    fail = false;
    await panel.getByRole("button", { name: "Retry" }).click();
    await expect(panel.getByRole("heading", { name: "Checklist", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(library).toBeVisible();
});
