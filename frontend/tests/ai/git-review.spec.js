import { expect, test } from "@playwright/test";
import { current, projectFixture, scope } from "../project-ai-fixture.js";

const repositoryId = "88888888-8888-4888-8888-888888888888";
const happenedAt = "2026-12-15T10:20:00Z";
const commit = {
    id: "99999999-9999-4999-8999-999999999999", repositoryId, kind: "COMMIT", title: "Handle an empty list",
    commitSha: "a".repeat(40), state: "COMMITTED", happenedAt,
};
const pull = {
    id: "aaaaaaab-aaaa-4aaa-8aaa-aaaaaaaaaaaa", repositoryId, kind: "PULL_REQUEST", title: "Fix list pagination",
    prNumber: 14, prHeadSha: "b".repeat(40), state: "OPEN", happenedAt,
};

async function openGitHub(page, role, active = true) {
    const api = await projectFixture(page, role);
    api.set(scope + "/github/repositories", [{ id: repositoryId, active, fullName: "team/list", defaultBranch: "main" }]);
    api.set(scope + "/github/activities", [commit, pull]);
    api.set(scope + "/ci-runs", []);
    api.set(scope + "/code-reviews", []);
    const requests = [];
    api.set(scope + "/ai/jobs/run", (request) => {
        const body = request.postDataJSON();
        requests.push({ method: request.method(), ...body });
        const isPr = body.jobType === "PR_REVIEW";
        return {
            id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", jobType: body.jobType, modelName: "test-model",
            status: "SUCCESS", validationStatus: "VALID",
            inputRefs: { reviewScope: isPr ? "patch" : "metadata", headSha: isPr ? pull.prHeadSha : commit.commitSha },
            outputJson: isPr
                ? { schemaVersion: 1, summary: "One pagination issue.", findings: [
                    { filePath: "src/list.js", line: 4, severity: "MEDIUM", message: "Handle the last page explicitly." },
                ] }
                : { schemaVersion: 1, summary: "No code was inspected.", findings: [] },
        };
    });
    await page.goto(current + "?section=github");
    await expect(page.getByText(commit.commitSha, { exact: true })).toBeVisible();
    return requests;
}

test("GitHub reviews require confirmation and send only the selected activity and locale", async ({ page }) => {
    const requests = await openGitHub(page, "DEVELOPER");
    const modal = page.getByRole("dialog");
    const run = modal.getByRole("button", { name: "Run analysis" });
    await page.getByRole("button", { name: "Review changes" }).click();
    await expect(run).toBeVisible();
    expect(requests).toHaveLength(0);
    await run.click();
    await expect(modal).toContainText("No code was inspected.");
    await expect(modal).toContainText("Metadata only. No source code was reviewed.");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await page.getByRole("button", { name: /Fix list pagination/ }).click();
    await expect(page.getByRole("button", { name: "Review changes" })).toHaveCount(0);
    await page.getByRole("button", { name: "Review pull request" }).click();
    await expect(modal).not.toContainText("No code was inspected.");
    await run.click();
    await expect(modal).toContainText("Handle the last page explicitly.");
    await expect(modal).toContainText("src/list.js:4");
    await expect(modal).not.toContainText("Metadata only.");
    expect(requests).toEqual([
        { method: "POST", jobType: "PUSH_REVIEW", targetId: commit.id, locale: "en" },
        { method: "POST", jobType: "PR_REVIEW", targetId: pull.id, locale: "en" },
    ]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const [role, active] of [["VIEWER", true], ["PM", false]]) {
    test(`GitHub hides AI for ${role} on ${active ? "connected" : "disconnected"} repository`, async ({ page }) => {
        const requests = await openGitHub(page, role, active);
        await expect(page.getByRole("button", { name: "Review changes" })).toHaveCount(0);
        await page.getByRole("button", { name: /Fix list pagination/ }).click();
        await expect(page.getByText(pull.prHeadSha, { exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Review pull request" })).toHaveCount(0);
        expect(requests).toHaveLength(0);
    });
}
