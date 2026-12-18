import assert from "node:assert/strict";
import test from "node:test";
import { clearCsrfCache } from "../src/lib/api-client.js";
import { projectDeliveryApi } from "../src/features/project/delivery/delivery-api.js";
import { boardLanes, getBoardTargets, getDeliveryAccess, getWorkActions, workHierarchy } from "../src/features/project/delivery/delivery-model.js";

test("narrow board navigation and columns share counts, order and empty lanes after filtering", () => {
    const cards = [
        { id: 1, status: "DONE" }, { id: 2, status: "IN_PROGRESS" }, { id: 3, status: "DONE" },
    ];
    const lanes = boardLanes(cards);
    assert.deepEqual(lanes.map(({ status, lane }) => [status, lane.map(({ id }) => id)]), [
        ["TO_DO", []], ["IN_PROGRESS", [2]], ["IN_REVIEW", []], ["DONE", [1, 3]],
    ]);
    assert.deepEqual(boardLanes(cards.slice(0, 1)).map(({ lane }) => lane.length), [0, 0, 0, 1]);
});

test("project delivery policy allows internal roles and scopes developer actions to the assigned item", () => {
    assert.equal(getDeliveryAccess(["CLIENT"]).allowed, false);
    assert.equal(getDeliveryAccess([]).allowed, false);
    assert.equal(getDeliveryAccess(["CLIENT", "VIEWER"]).allowed, true);
    const item = { status: "TO_DO", assigneeId: "developer" };
    assert.deepEqual(getWorkActions(item, getDeliveryAccess(["DEVELOPER"]), "developer"), {
        nextStatus: "IN_PROGRESS", canReview: false, canEdit: true, canBlock: true, canAssign: false,
    });
    assert.equal(getWorkActions(item, getDeliveryAccess(["DEVELOPER"]), "other").nextStatus, undefined);
    assert.equal(getWorkActions({ status: "IN_REVIEW" }, getDeliveryAccess(["PM"]), "other").canReview, true);
    assert.equal(getWorkActions({ status: "DONE" }, getDeliveryAccess(["PM"]), "other").canEdit, false);
    assert.deepEqual(getBoardTargets({ status: "TO_DO", assigneeId: "developer" }, getDeliveryAccess(["DEVELOPER"]), "developer"), ["IN_PROGRESS"]);
    assert.deepEqual(getBoardTargets({ status: "IN_PROGRESS", assigneeId: "developer" }, getDeliveryAccess(["DEVELOPER"]), "developer"), ["TO_DO", "IN_REVIEW"]);
    assert.deepEqual(getBoardTargets({ status: "IN_REVIEW", assigneeId: "developer" }, getDeliveryAccess(["DEVELOPER"]), "developer"), ["IN_PROGRESS"]);
    assert.deepEqual(getBoardTargets({ status: "IN_REVIEW", assigneeId: "developer" }, getDeliveryAccess(["PM"]), "pm"), ["IN_PROGRESS", "DONE"]);
    assert.deepEqual(getBoardTargets({ status: "IN_PROGRESS", assigneeId: "developer" }, getDeliveryAccess(["DEVELOPER"]), "other"), []);
    assert.deepEqual(getBoardTargets({ status: "DONE", assigneeId: "developer" }, getDeliveryAccess(["PM"]), "pm"), []);
});

test("work hierarchy renders children beside their parent and keeps orphaned items visible", () => {
    const rows = workHierarchy([
        { id: "child", parentId: "parent" },
        { id: "parent" },
        { id: "orphan", parentId: "removed" },
    ]);
    assert.deepEqual(rows.map(({ item, depth }) => [item.id, depth]), [
        ["parent", 0], ["child", 1], ["orphan", 0],
    ]);
});

test("delivery mutations use scoped controller payloads and preserve API conflict codes", async (t) => {
    clearCsrfCache();
    t.after(clearCsrfCache);
    const requests = [];
    t.mock.method(globalThis, "fetch", async (input, options) => {
        const { pathname } = new URL(input);
        if (pathname === "/api/v1/auth/csrf") return Response.json({ token: "fixture", headerName: "X-CSRF-TOKEN" });
        assert.equal(options.headers.get("X-CSRF-TOKEN"), "fixture");
        requests.push([pathname, options.method, options.body ? JSON.parse(options.body) : null]);
        return pathname.endsWith("/reject")
            ? Response.json({ code: "PLAN_STALE", detail: "Work item version conflict" }, { status: 409 })
            : Response.json({ id: "accepted" });
    });

    const api = projectDeliveryApi("workspace-id", "project-id");
    const record = { id: "item-id", version: 8 };
    assert.deepEqual(await api.moveWorkItem(record, "IN_PROGRESS"), { id: "accepted" });
    await api.setBlocked(record, true, "Waiting on review");
    await api.assignWorkItem(record, null);
    await api.updateRequirement({ id: "req-id", version: 3 }, { description: "Revised" });
    await api.decideChangeRequest({ id: "change-id", version: 4 }, { decision: "APPROVED" });
    await api.startSprint({ id: "sprint-id", version: 2 });
    await api.closeSprint({ id: "sprint-id", version: 3 }, { reviewNotes: "Reviewed" });
    await api.updateAlert({ id: "alert-id", version: 0 }, "ACKNOWLEDGED");
    await assert.rejects(api.rejectWorkItem(record, "Revise"), { status: 409, code: "PLAN_STALE" });

    const prefix = "/api/v1/workspaces/workspace-id/projects/project-id";
    assert.deepEqual(requests, [
        [`${prefix}/work-items/item-id/status`, "PATCH", { status: "IN_PROGRESS", expectedVersion: 8 }],
        [`${prefix}/work-items/item-id/blocked`, "PATCH", { isBlocked: true, blockedReason: "Waiting on review", expectedVersion: 8 }],
        [`${prefix}/work-items/item-id/assign`, "PATCH", { assigneeId: null, expectedVersion: 8 }],
        [`${prefix}/requirements/req-id`, "PATCH", { description: "Revised", expectedVersion: 3 }],
        [`${prefix}/change-requests/change-id/decision`, "POST", { decision: "APPROVED", expectedVersion: 4 }],
        [`${prefix}/sprints/sprint-id/start`, "POST", { expectedVersion: 2 }],
        [`${prefix}/sprints/sprint-id/close`, "POST", { reviewNotes: "Reviewed", expectedVersion: 3 }],
        [`${prefix}/alerts/alert-id/status`, "PATCH", { status: "ACKNOWLEDGED", expectedVersion: 0 }],
        [`${prefix}/work-items/item-id/reject`, "POST", { rejectionReason: "Revise", expectedVersion: 8 }],
    ]);
});

test("Control Tower and linked quality evidence use only scoped DevSphere endpoints", async (t) => {
    clearCsrfCache();
    t.after(clearCsrfCache);
    const calls = [];
    t.mock.method(globalThis, "fetch", async (input, options) => {
        const url = new URL(input);
        if (url.pathname === "/api/v1/auth/csrf") return Response.json({ token: "fixture", headerName: "X-CSRF-TOKEN" });
        calls.push([url.pathname + url.search, options.method, options.body ? JSON.parse(options.body) : null]);
        if (url.pathname.endsWith("/quality-gate")) return Response.json({ status: "PENDING_EVIDENCE" });
        if (url.pathname.endsWith("/ci-runs")) return Response.json([{ id: "ci-id" }]);
        if (url.pathname.endsWith("/code-reviews")) return Response.json([{ id: "review-id" }]);
        if (url.pathname.endsWith("/impact-analyses")) return Response.json({ projectEtaDelayMinutes: 8, affectedTasks: [] });
        return Response.json({ proposalId: "proposal-id", proposalStatus: "DRAFT" });
    });

    const api = projectDeliveryApi("workspace-id", "project-id");
    const prefix = "/api/v1/workspaces/workspace-id/projects/project-id";
    assert.equal((await api.qualityGate("item-id")).status, "PENDING_EVIDENCE");
    assert.deepEqual(await api.linkedCodeEvidence("item-id"), {
        runs: [{ id: "ci-id" }], reviews: [{ id: "review-id" }],
    });
    assert.equal((await api.analyzeImpact("item-id", 10)).projectEtaDelayMinutes, 8);
    assert.equal((await api.reschedule()).proposalStatus, "DRAFT");
    assert.deepEqual(calls, [
        [`${prefix}/work-items/item-id/quality-gate`, "GET", null],
        [`${prefix}/ci-runs?workItemId=item-id`, "GET", null],
        [`${prefix}/code-reviews?workItemId=item-id`, "GET", null],
        [`${prefix}/impact-analyses`, "POST", { workItemId: "item-id", delayMinutes: 10 }],
        [`${prefix}/reschedule`, "POST", null],
    ]);
});

test("requirement planning only submits approved fields, edits and selected predecessors", async () => {
    const { planDraft, reviewPlan } = await import("../src/features/project/ai/requirement-plan.js");
    const draft = planDraft([
        { key: "T1", title: "Research", estimateMinutes: 30, dependsOn: [], assigneeId: "ignored" },
        { key: "T2", title: "Draft", estimateMinutes: 15, dependsOn: ["T1"] },
    ]);
    assert.equal(reviewPlan(draft).minutes, 45);
    const enriched = planDraft([
        { key: "T1", title: "Build API", estimateMinutes: "60", workKind: "code", priority: "high", dependsOn: [] },
    ]);
    assert.deepEqual(reviewPlan(enriched).items[0], {
        key: "T1", title: "Build API", description: "", estimateMinutes: 60, workKind: "CODE", priority: "HIGH",
    });
    draft[0].selected = false;
    assert.equal(reviewPlan(draft).error, "Select all required predecessors.");
    draft[0].selected = true;
    draft[1].selected = false;
    draft[0].estimateMinutes = "35";
    draft[0].title = "  Revised  ";
    assert.deepEqual(reviewPlan(draft), {
        items: [{ key: "T1", title: "Revised", description: "", estimateMinutes: 35, workKind: "NON_CODE", priority: "MEDIUM" }],
        minutes: 35, error: "",
    });
    draft[1].selected = true;
    draft[1].title = "revised";
    assert.equal(reviewPlan(draft).error, "Task titles must be distinct.");
    draft[0].estimateMinutes = "1.5";
    assert.equal(reviewPlan(draft).error, "Check task titles and estimates.");
});

test("requirement planning declines incomplete or ambiguous dependency graphs", async () => {
    const { planDraft } = await import("../src/features/project/ai/requirement-plan.js");
    const task = { key: "T1", title: "Research", estimateMinutes: 30, dependsOn: [] };
    for (const items of [null, [], [null], [task, task], [ { ...task, dependsOn: ["T1"] } ],
        [ { ...task, dependsOn: ["T3"] } ], Array.from({ length: 21 }, (_, i) => ({ ...task, key: "K" + i }))]) {
        assert.deepEqual(planDraft(items), []);
    }
});
