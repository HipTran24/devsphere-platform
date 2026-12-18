import { expect, test } from "@playwright/test";
import { current, projectFixture, scope } from "../project-ai-fixture.js";

const requirement = {
    id: "44444444-4444-4444-4444-444444444444", kind: "REQUIREMENT", title: "Release checklist",
    code: "REQ-1", status: "DRAFT", version: 1, description: "Steps to prepare a release",
};
const job = { id: "55555555-5555-5555-5555-555555555555", status: "SUCCESS", validationStatus: "VALID" };

async function openRequirement(page, role) {
    const api = await projectFixture(page, role);
    api.set(scope + "/requirements", [requirement]);
    api.set(scope + "/requirements/" + requirement.id, requirement);
    await page.goto(current + "?section=requirements");
    await page.getByRole("button", { name: /Release checklist/ }).click();
    await expect(page.getByRole("heading", { name: requirement.title, exact: true })).toBeVisible();
    return api;
}

test("PM reviews a requirement plan, edits tasks and confirms once", async ({ page }) => {
    const api = await openRequirement(page, "PM");
    const runs = [];
    const imports = [];
    api.set(scope + "/ai/jobs/run", (request) => {
        runs.push(request.postDataJSON());
        return { ...job, jobType: "REQUIREMENT_PLAN", outputJson: { summary: "Prepare and review", items: [
            { key: "T1", title: "Draft checklist", description: "Write steps", estimateMinutes: 15, dependsOn: [] },
            { key: "T2", title: "Check release", description: "Review steps", estimateMinutes: 10, dependsOn: ["T1"] },
        ] } };
    });
    api.set(scope + "/ai/jobs/" + job.id + "/backlog", (request) => {
        imports.push(request.postDataJSON());
        return { items: [{ itemKey: "AIP-1" }, { itemKey: "AIP-2" }], dependencyCount: 1 };
    });
    await page.getByRole("button", { name: "Plan tasks" }).click();
    expect(runs).toHaveLength(0);
    await page.getByRole("button", { name: "Run analysis" }).click();
    await expect(page.getByText("Review suggested tasks")).toBeVisible();
    expect(runs).toEqual([expect.objectContaining({ jobType: "REQUIREMENT_PLAN", targetId: requirement.id })]);
    const create = page.getByRole("button", { name: "Create selected tasks" });
    const first = page.getByRole("checkbox", { name: "Include task T1" });
    await first.uncheck();
    await expect(create).toBeDisabled();
    await expect(page.getByText("Select all required predecessors.")).toBeVisible();
    await first.check();
    await page.getByText("Draft checklist", { exact: true }).click();
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Draft release checklist");
    await page.getByRole("spinbutton", { name: "Estimate (minutes)" }).fill("30");
    await page.getByRole("combobox", { name: "Work kind" }).selectOption("CODE");
    expect(imports).toHaveLength(0);
    await create.click();
    await expect(page.getByText("Tasks added to the backlog")).toBeVisible();
    await expect(page.getByText("AIP-1 · AIP-2")).toBeVisible();
    expect(imports).toEqual([{ items: [
        { key: "T1", title: "Draft release checklist", description: "Write steps", estimateMinutes: 30, workKind: "CODE", priority: "MEDIUM" },
        { key: "T2", title: "Check release", description: "Review steps", estimateMinutes: 10, workKind: "NON_CODE", priority: "MEDIUM" },
    ] }]);
});

test("developer can view the requirement without PM controls", async ({ page }) => {
    await openRequirement(page, "DEVELOPER");
    await expect(page.getByRole("button", { name: "Plan tasks" })).toHaveCount(0);
});

test("critique is scoped to the proposal selected in planning", async ({ page }) => {
    const api = await projectFixture(page);
    const proposal = {
        id: "66666666-6666-6666-6666-666666666666", kind: "MANUAL", createdAt: "2026-12-01T08:00:00Z",
        status: "DRAFT", baseProjectVersion: 0, solverStatus: "NOT_RUN", version: 0,
    };
    api.set(scope + "/plan-proposals", [proposal]);
    const runs = [];
    api.set(scope + "/ai/jobs/run", (request) => {
        runs.push(request.postDataJSON());
        return { ...job, jobType: "AI_CRITIQUE", outputJson: {
            critique: "Capacity needs review", verdict: "REVISE", recommendations: ["Reserve time for testing"],
        } };
    });
    await page.goto(current + "?section=planning");
    await page.getByRole("region", { name: "Proposal history" }).getByRole("button").click();
    await page.getByRole("button", { name: "Critique proposal" }).click();
    await page.getByRole("button", { name: "Run analysis" }).click();
    await expect(page.getByText("Capacity needs review")).toBeVisible();
    await expect(page.getByText("Reserve time for testing")).toBeVisible();
    expect(runs).toEqual([expect.objectContaining({ jobType: "AI_CRITIQUE", targetId: proposal.id })]);
});
