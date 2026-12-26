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
