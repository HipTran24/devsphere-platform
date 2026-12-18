import test from "node:test";
import assert from "node:assert/strict";
import { clearAccessToken, setAccessToken } from "../src/lib/api-client.js";
import {
    displayDate, downloadReport, gitReviewType, mergeMessages, projectToolsAccess, projectToolsPath, reportTitle, selectHeadEvidence,
} from "../src/features/project/tools/tools-api.js";
import {
    PROJECT_SPECIALTY_PRESETS,
    defaultSpecialtyForRole,
    resolveMemberPosition,
    resolveRoleBadgeLabel,
} from "../src/features/project/shared/project-specialties.js";

test("project specialty helpers resolve member position, role badge, and join presets", () => {
    assert.equal(PROJECT_SPECIALTY_PRESETS.includes("QA Testing"), true);
    assert.equal(PROJECT_SPECIALTY_PRESETS.includes("DevOps"), true);
    assert.equal(PROJECT_SPECIALTY_PRESETS.includes("DEV"), true);
    assert.equal(PROJECT_SPECIALTY_PRESETS.includes("AI Engineer"), true);
    assert.equal(resolveMemberPosition({ positions: { DEVELOPER: "AI Engineer" } }), "AI Engineer");
    assert.equal(resolveMemberPosition({ positionName: "DevOps" }), "DevOps");
    assert.equal(resolveRoleBadgeLabel({ roles: ["PM"], position: "Ignored" }), "Project Manager");
    assert.equal(resolveRoleBadgeLabel({ roles: ["DEVELOPER"], position: "QA Testing" }), "QA Testing");
    assert.equal(resolveRoleBadgeLabel({ roles: ["CLIENT"] }), "Client");
    assert.equal(defaultSpecialtyForRole("QA"), "QA Testing");
    assert.equal(defaultSpecialtyForRole("DEVELOPER"), "DEV");
});

test("GitHub AI follows contribution access and the selected activity revision", () => {
    const commit = { id: "activity", kind: "COMMIT", commitSha: "a".repeat(40) };
    const pr = { id: "pr", kind: "PULL_REQUEST", prNumber: 14, prHeadSha: "b".repeat(40) };
    for (const role of ["PM", "DEVELOPER", "VIEWER", "PO", "QA", "BA", "SCRUM_MASTER", "CLIENT"]) {
        const { contribute } = projectToolsAccess([role], "ws", "project", "actor");
        const allowed = role === "PM" || role === "DEVELOPER";
        assert.equal(gitReviewType(commit, contribute), allowed ? "PUSH_REVIEW" : null);
        assert.equal(gitReviewType({ ...commit, kind: "BRANCH" }, contribute), allowed ? "PUSH_REVIEW" : null);
        assert.equal(gitReviewType(pr, contribute), allowed ? "PR_REVIEW" : null);
    }
    assert.equal(gitReviewType({ ...commit, kind: "HUMAN_REVIEW" }, true), null);
    assert.equal(gitReviewType({ ...commit, commitSha: "0".repeat(40) }, true), null);
    assert.equal(gitReviewType({ ...pr, prHeadSha: null, commitSha: commit.commitSha }, true), null);
    assert.equal(gitReviewType({ ...pr, prNumber: null }, true), null);
});

test("project tool access requires internal membership and complete scope", () => {
    assert.equal(projectToolsAccess(["PM"], "ws", "project", undefined).read, false);
    assert.equal(projectToolsAccess(["CLIENT"], "ws", "project", "actor").read, false);
    assert.equal(projectToolsAccess(["ADMIN", "OWNER"], "ws", "project", "actor").manage, false);
    const viewer = projectToolsAccess(["VIEWER", "CLIENT"], "ws", "project", "actor");
    assert.equal(viewer.read, true);
    assert.equal(viewer.contribute, false);
    assert.equal(projectToolsAccess(["DEVELOPER"], "ws", "project", "actor").contribute, true);
    assert.equal(projectToolsAccess(["PM"], "ws", "project", "actor").manage, true);
    assert.notEqual(viewer.key, projectToolsAccess(["VIEWER", "CLIENT"], "ws", "project", "other").key);
    assert.notEqual(viewer.key, projectToolsAccess(["VIEWER", "CLIENT"], "ws", "other", "actor").key);
    assert.equal(projectToolsPath("workspace/slug", "project"), "/api/v1/workspaces/workspace%2Fslug/projects/project");
});

test("evidence only matches the selected repository, PR, and head", () => {
    const selected = { repositoryId: "r", prNumber: 2, prHeadSha: "new", workItemId: "a" };
    const match = { repositoryId: "r", prNumber: 2, headSha: "new", workItemId: null };
    const unrelated = [
        { ...match, repositoryId: "other" },
        { ...match, prNumber: 3 },
        { ...match, workItemId: "b" },
    ];
    assert.deepEqual(selectHeadEvidence(selected, [...unrelated, match]), { matches: [match], mismatched: false });
    assert.deepEqual(selectHeadEvidence(selected, [...unrelated, { ...match, headSha: "old" }]), { matches: [], mismatched: true });
    assert.deepEqual(selectHeadEvidence({ ...selected, prHeadSha: null }, [match]), { matches: [], mismatched: false });
    const unlinked = { ...match, prNumber: null, headSha: "NEW" };
    assert.deepEqual(selectHeadEvidence(selected, [unlinked]), { matches: [], mismatched: false });
    assert.deepEqual(selectHeadEvidence(selected, [unlinked], { includeUnlinked: true }), { matches: [unlinked], mismatched: false });
});

test("messages merge updates in chronological order and reports have an explicit title fallback", () => {
    const older = { id: "older", sentAt: "2026-12-14T14:00:00Z", body: "Older" };
    const sent = { id: "sent", sentAt: "2026-12-14T16:00:00Z", body: "Original" };
    const edited = { ...sent, body: "Edited" };
    assert.deepEqual(mergeMessages([sent], [edited, older]), [older, edited]);
    const deleted = { ...sent, body: "", deletedAt: "2026-12-14T17:00:00Z" };
    assert.deepEqual(mergeMessages([sent], [edited, older], [deleted]), [older, deleted]);
    assert.equal(reportTitle({ type: "CODE_QUALITY", content: { title: "  " } }), "Code quality report");
    assert.equal(reportTitle({ type: "WEEKLY", content: { title: "  Weekly summary  " } }), "Weekly summary");
});

test("project tools distinguish calendar dates from message timestamps", () => {
    assert.equal(displayDate("2026-12-14"), new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })
        .format(new Date("2026-12-14T00:00:00")));
    assert.equal(displayDate("2026-12-14T16:00:00Z"), new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
        .format(new Date("2026-12-14T16:00:00Z")));
    assert.equal(displayDate("invalid"), "Unknown");
});

test("report exports preserve exact bytes, ignore filenames from headers, and use the authenticated transport", async (t) => {
    const scope = projectToolsPath("workspace", "project");
    const reportId = "62498067-94d8-4ae3-8b8b-d34875eaa735";
    const bytes = new Uint8Array([0, 255, 32, 149]);
    const signal = new AbortController().signal;
    const request = t.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(options.headers.get("authorization"), "Bearer test");
        assert.equal(options.headers.get("accept"), "application/pdf");
        assert.equal(options.credentials, "include");
        assert.equal(options.cache, "no-store");
        assert.equal(options.redirect, "error");
        assert.equal(options.signal, signal);
        assert.equal(Object.hasOwn(options, "responseType"), false);
        return new Response(bytes, { headers: {
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="../../untrusted.html"',
        } });
    });
    setAccessToken("test");
    try {
        const result = await downloadReport(scope, reportId, "PDF", signal);
        assert.equal(result.filename, `report-${reportId}.pdf`);
        assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), bytes);
        await downloadReport(scope, reportId, "PDF", signal, { clientView: true });
        const exportPath = `${scope}/reports/${reportId}/export?format=PDF`;
        assert.ok(request.mock.calls[0].arguments[0].endsWith(exportPath));
        assert.ok(request.mock.calls[1].arguments[0].endsWith(exportPath + "&clientView=true"));
    } finally {
        clearAccessToken();
    }
});

test("report export rejects wrong media types and unsupported formats", async (t) => {
    const scope = projectToolsPath("workspace", "project");
    const reportId = "62498067-94d8-4ae3-8b8b-d34875eaa735";
    const request = t.mock.method(globalThis, "fetch", async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }));
    await assert.rejects(downloadReport(scope, reportId, "XLSX"), { status: 502 });
    await assert.rejects(downloadReport(scope, reportId, "HTML"), { status: 400 });
    await assert.rejects(downloadReport(scope, "../reports", "PDF"), { status: 400 });
    assert.equal(request.mock.callCount(), 1);
});
