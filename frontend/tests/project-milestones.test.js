import assert from "node:assert/strict";
import test from "node:test";
import { clearCsrfCache } from "../src/lib/api-client.js";
import { isEditableMilestone, projectMilestoneApi } from "../src/features/project/delivery/milestone-api.js";

test("only private planned milestones without client review can be edited", () => {
    const draft = { status: "PLANNED", acceptanceStatus: "NOT_SUBMITTED", publishedToClient: false };
    assert.equal(isEditableMilestone(draft), true);
    assert.equal(isEditableMilestone({ ...draft, publishedToClient: true }), false);
    assert.equal(isEditableMilestone({ ...draft, status: "READY_FOR_ACCEPTANCE" }), false);
    assert.equal(isEditableMilestone({ ...draft, acceptanceStatus: "CHANGES_REQUESTED" }), false);
    assert.equal(isEditableMilestone({ ...draft, publishedToClient: true, status: "READY_FOR_ACCEPTANCE",
        acceptanceStatus: "CHANGES_REQUESTED" }), true);
});

test("milestone preparation uses scoped requests, a versioned edit and explicit publication", async (t) => {
    clearCsrfCache();
    t.after(clearCsrfCache);
    const logged = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        const { pathname } = new URL(url);
        if (pathname === "/api/v1/auth/csrf") return Response.json({ token: "fixture", headerName: "X-CSRF-TOKEN" });
        if (options.method !== "GET") assert.equal(options.headers.get("X-CSRF-TOKEN"), "fixture");
        logged.push([pathname, options.method, options.body ? JSON.parse(options.body) : null]);
        return Response.json({ id: "milestone-id", version: 3 });
    });
    const fields = { code: "M-RELEASE", name: "Release", description: "Deliverable", dueDate: "2027-01-15" };
    const api = projectMilestoneApi("workspace-id", "project-id");
    const prefix = "/api/v1/workspaces/workspace-id/projects/project-id/milestones";
    await api.list();
    const milestone = await api.create({ ...fields, publishedToClient: true });
    await api.update(milestone, { ...fields, name: "Updated release" });
    await api.publish(milestone);
    assert.deepEqual(logged, [
        [prefix, "GET", null],
        [prefix, "POST", fields],
        [`${prefix}/milestone-id`, "PATCH", {
            name: "Updated release", description: "Deliverable", dueDate: "2027-01-15", expectedVersion: 3,
        }],
        [`${prefix}/milestone-id/publish`, "PATCH", { publishedToClient: true, expectedVersion: 3 }],
    ]);
});


test("milestone publication requires a version before sending a request", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", () => {
        assert.fail("A milestone without an exact version must not send a request");
    });
    const api = projectMilestoneApi("workspace-id", "project-id");
    for (const version of [undefined, null, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(api.publish({ id: "milestone-id", version }), {
            status: 409,
            code: "MILESTONE_VERSION_CONFLICT",
        });
    }
    assert.equal(fetch.mock.callCount(), 0);
});
