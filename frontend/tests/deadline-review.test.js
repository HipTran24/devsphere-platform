import assert from "node:assert/strict";
import test from "node:test";
import { clearCsrfCache } from "../src/lib/api-client.js";
import {
    confirmClientDeadline, deadlineProposalIdPattern, deadlineProposalPath, deadlineReviewHref, deadlineReviewState, manualProposalPayload,
} from "../src/features/governance/deadline-review-api.js";

const proposalId = "00000000-0000-0000-0000-000000000123";
const review = {
    isDesignatedApprover: true,
    confirmationAvailable: true,
    changesCommittedDeadline: true,
    proposedCommittedDeadline: "2027-01-31",
    proposalVersion: 3,
    baseProjectVersion: 5,
};

test("deadline confirmation requires a designated approver and a current actionable proposal", () => {
    assert.equal(deadlineReviewState(review), "ready");
    assert.equal(deadlineReviewState({ ...review, isDesignatedApprover: false }), "denied");
    assert.equal(deadlineReviewState({ ...review, confirmationAvailable: false }), "unavailable");
    assert.equal(deadlineReviewState({ ...review, confirmed: true }), "confirmed");
    assert.equal(deadlineReviewState(review, { status: 409 }), "conflict");
    assert.equal(deadlineReviewState(review, { status: 404 }), "denied");
});

test("manual planning adds deadline consent only for a changed deadline", () => {
    const project = { version: 5, committedDeadline: "2027-01-15" };
    const basic = { kind: "MANUAL_REPLAN", expectedProjectVersion: 5 };
    assert.deepEqual(manualProposalPayload(project, ""), basic);
    assert.deepEqual(manualProposalPayload(project, project.committedDeadline), basic);
    assert.deepEqual(manualProposalPayload(project, review.proposedCommittedDeadline), {
        ...basic,
        changesCommittedDeadline: true,
        proposedCommittedDeadline: review.proposedCommittedDeadline,
    });
});

test("deadline confirmation sends the viewed versions to the same project via the CSRF-aware client", async (t) => {
    assert.ok(deadlineProposalIdPattern.test(proposalId));
    assert.ok(!deadlineProposalIdPattern.test("invalid/id"));
    assert.equal(deadlineReviewHref("project/slug", proposalId), `/w/project%2Fslug/deadline-review/${proposalId}`);
    clearCsrfCache();
    t.after(clearCsrfCache);
    t.mock.method(globalThis, "fetch", async (url, options) => {
        const { pathname } = new URL(url);
        if (pathname === "/api/v1/auth/csrf") return Response.json({ token: "fixture", headerName: "X-CSRF-TOKEN" });
        assert.equal(pathname, `/api/v1/workspaces/space/projects/project/plan-proposals/${proposalId}/deadline-confirmation`);
        assert.equal(options.method, "POST");
        assert.equal(options.headers.get("X-CSRF-TOKEN"), "fixture");
        assert.deepEqual(JSON.parse(options.body), {
            confirmation: true, expectedProposalVersion: 3, expectedProjectVersion: 5,
        });
        return Response.json({ confirmed: true });
    });
    const confirmed = await confirmClientDeadline(deadlineProposalPath("space", "project", proposalId), review);
    assert.equal(confirmed.confirmed, true);
});
