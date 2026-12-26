import { expect, test } from "@playwright/test";
import { current, projectFixture, scope } from "../project-ai-fixture.js";

const id = "a1a1a1a1-a1a1-4a1a-81a1-a1a1a1a1a1a1";
const proposal = "b2b2b2b2-b2b2-4b2b-82b2-b2b2b2b2b2b2";

test("PM can prepare a phase from a complete AI roadmap", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    let draftExists = false;
    const roadmap = {
        id, appliedPhases: [], content: {
            summary: "Review two delivery phases.",
            phases: [
                { title: "Invoice", epics: [{ key: "E1", title: "Issue invoices", tasks: [{ key: "T1", title: "Calculate invoice", estimateMinutes: 60 }] }] },
                { title: "Exports", epics: [{ key: "E2", title: "Send invoices", tasks: [{ key: "T2", title: "Export CSV", estimateMinutes: 90 }] }] },
            ],
        },
    };
    api.set(scope + "/ai/roadmaps", (request) => {
        if (request.method() === "POST") {
            draftExists = true;
            return roadmap;
        }
        return draftExists ? [roadmap] : [];
    });
    api.set(scope + "/ai/roadmaps/" + id + "/proposal", (request) => {
        expect(request.postDataJSON()).toEqual({ phase: 1 });
        return { id: proposal, status: "DRAFT", baseProjectVersion: 0, version: 1 };
    });
    api.set(scope + "/plan-proposals/" + proposal + "/solve", (request) => {
        expect(request.postDataJSON()).toEqual({ expectedProposalVersion: 1, expectedProjectVersion: 0, solverLimitSeconds: 15 });
        return { id: proposal, status: "PENDING_APPROVAL" };
    });
    api.set(scope + "/plan-proposals", []);
    await page.goto(current + "?section=planning");
    await page.getByText("AI project roadmap", { exact: true }).click();
    await page.getByRole("button", { name: "Generate project roadmap" }).click();
    await expect(page.getByText("Calculate invoice", { exact: false })).toBeVisible();
    await expect(page.getByText("Export CSV", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Prepare the full schedule" })).toBeVisible();
    const preparing = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith(`/ai/roadmaps/${id}/proposal`));
    const solving = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith(`/plan-proposals/${proposal}/solve`));
    await page.getByRole("button", { name: "Prepare this phase" }).click();
    expect((await preparing).postDataJSON()).toEqual({ phase: 1 });
    expect((await solving).postDataJSON()).toMatchObject({ expectedProposalVersion: 1, expectedProjectVersion: 0 });
});

test("PM can approve a pending repository grant for one run", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    let decided = false;
    api.set(scope + "/plan-proposals", []);
    api.set(scope + "/ai/access", () => ({
        canDecide: true,
        requests: [
            { id, requesterName: "Project Developer", capability: "REPOSITORY_CONTEXT",
                reason: "Review the next source revision", status: decided ? "APPROVED" : "PENDING", oneRun: decided },
        ],
    }));
    api.set(scope + "/ai/access/" + id + "/decision", (request) => {
        expect(request.postDataJSON()).toEqual({ decision: "APPROVE_ONCE" });
        decided = true;
        return {};
    });
    await page.goto(current + "?section=planning");
    await page.getByText("AI permissions", { exact: true }).click();
    await expect(page.getByText("Project Developer · Review the next source revision")).toBeVisible();
    await page.getByRole("button", { name: "Approve one run" }).click();
    await expect(page.getByText("AI access decision saved.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Revoke AI access" })).toBeVisible();
});

test("PM imports a plan file, reviews assignments and applies with one approval", async ({ page }) => {
    const api = await projectFixture(page, "PM");
    const plan = "# Billing\nDeliver invoices and CSV exports.";
    const draft = {
        id: proposal, kind: "AI_REQUIREMENT", status: "DRAFT", solverStatus: "NOT_RUN",
        version: 1, baseProjectVersion: 0, createdAt: "2026-12-20T09:00:00Z",
        assumptions: ["Confirm export estimate."],
        proposalPayload: {
            importedPlan: true, roadmapPhase: 0, planSummary: "Deliver invoices and exports.",
            items: [{ tempKey: "T1", title: "Calculate total", estimateMinutes: 60,
                developerId: "33333333-3333-4333-8333-333333333333", sprintName: "Delivery 1" }],
        },
    };
    let stored = [];
    const operations = [];
    api.set(scope + "/ai/roadmaps/import", (request) => {
        expect(request.postDataJSON()).toEqual({ locale: "en", plan });
        operations.push("import");
        stored = [draft];
        return draft;
    });
    const path = scope + "/plan-proposals/" + proposal;
    let reads = 0;
    api.set(scope + "/ai/roadmaps/import/" + proposal + "/schedule", () => ({
        status: stored[0]?.status === "DRAFT" ? "QUEUED" : "SUCCESS",
    }));
    api.set(path, () => {
        if (++reads === 2 && stored[0]?.status === "DRAFT") {
            operations.push("solve");
            stored = [{ ...draft, status: "PENDING_APPROVAL", solverStatus: "FEASIBLE", version: 2 }];
        }
        return stored[0];
    });
    api.set(scope + "/plan-proposals", () => stored);
    api.set(path + "/preview", {
        proposedTaskCount: 1,
        tasks: [{ tempKey: "T1", title: "Calculate total", startAt: "2026-12-21T09:00:00Z", finishAt: "2026-12-21T10:00:00Z" }],
    });
    api.set(path + "/approve", (request) => {
        expect(request.postDataJSON()).toEqual({ expectedProjectVersion: 0, expectedProposalVersion: 2 });
        operations.push("approve");
        stored = [{ ...stored[0], status: "APPLIED", version: 3 }];
        return stored[0];
    });
    await page.goto(current + "?section=planning");
    const panel = page.getByRole("region", { name: "Import a project plan" });
    await panel.getByLabel("Choose a text or Markdown file").setInputFiles({
        name: "billing.md", mimeType: "text/markdown", buffer: Buffer.from(plan),
    });
    await expect(panel.getByRole("textbox", { name: "Project plan" })).toHaveValue(plan);
    await panel.getByRole("button", { name: "Create schedule for approval" }).click();
    await expect(page.getByRole("table", { name: "Proposed dates" })).toContainText("Calculate total");
    await expect(page.getByRole("table", { name: "Proposed dates" })).toContainText("Delivery 1");
    await expect(page.getByText("Confirm export estimate.")).toBeVisible();
    expect(operations).toEqual(["import", "solve"]);
    await page.getByRole("button", { name: "Approve and apply schedule" }).click();
    await expect(page.getByRole("region", { name: "Selected proposal" }).getByText("Applied", { exact: true })).toBeVisible();
    expect(operations).toEqual(["import", "solve", "approve"]);
});
