import assert from "node:assert/strict";
import test from "node:test";
import { isSystemAdminSession, loginHref, safeSignInDestination, signedInDestination } from "../src/features/auth/sign-in-destination.js";
import { resolveProjectLink } from "../src/features/project/legacy-project-link.js";
import { availableProjectLinks, projectHref } from "../src/features/project/project-routes.js";

const source = "11111111-1111-1111-1111-111111111111";
const other = "22222222-2222-2222-2222-222222222222";
const project = "33333333-3333-3333-3333-333333333333";
const linked = "44444444-4444-4444-4444-444444444444";

test("password sign-in and restored sessions use a role-aware default without losing a valid return link", () => {
    const admin = { isReal: true, user: { systemRole: "ADMIN" } };
    const user = { isReal: true, user: { systemRole: "USER" } };
    assert.equal(isSystemAdminSession(admin), true);
    assert.equal(isSystemAdminSession(user), false);
    assert.equal(isSystemAdminSession({ ...admin, isReal: false }), false);
    assert.equal(signedInDestination(admin), "/admin");
    assert.equal(signedInDestination(user), "/workspace-home");
    assert.equal(signedInDestination({ ...admin, isReal: false }), "/workspace-home");
    assert.equal(signedInDestination(admin, "/w/core/projects?section=chat"), "/admin");
    assert.equal(signedInDestination(user, "/w/core/projects?section=chat"), "/w/core/projects?section=chat");
    assert.equal(signedInDestination(admin, "//outside.example"), "/admin");
    assert.equal(signedInDestination(user, "/admin"), "/admin");
    assert.equal(safeSignInDestination("/admin"), undefined);
    assert.equal(loginHref("/admin"), "/login?returnTo=%2Fadmin");
});

test("project navigation preserves exact targets and sign-in allows only known application routes", () => {
    const href = projectHref("core", "chat", { channel: linked, project });
    assert.equal(href, `/w/core/projects?section=chat&channel=${linked}&project=${project}`);
    assert.equal(new URL(loginHref(href), "https://example.test").searchParams.get("returnTo"), href);
    assert.equal(safeSignInDestination(`/workspaces/${source}/projects/${project}/chat/${linked}`),
        `/workspaces/${source}/projects/${project}/chat/${linked}`);
    for (const invalid of [href + "&channel=" + linked, "/w/core/projects?section=__proto__",
        "/w/core/projects?next=https://example.test", "//example.test/w/core/projects", "/w/core/projects?task=bad"]) {
        assert.equal(safeSignInDestination(invalid), undefined);
    }
    assert.ok(availableProjectLinks("core", ["PM"])["AI Planning"]);
    assert.ok(!availableProjectLinks("core", ["VIEWER"]).Gantt);
});

test("legacy links resolve only through current account workspaces and reject stale, mismatched, or ambiguous targets", async () => {
    const requests = [];
    const fixture = {
        readWorkspaces: async () => [{ id: source, slug: "core" }, { id: other, slug: "other" }],
        readProjects: async (id) => {
            requests.push(id);
            return [{ id: id === source ? project : other, projectKey: "DSP" }];
        },
    };
    assert.equal(await resolveProjectLink({ workspace: source, project, channel: linked, section: "chat" }, fixture),
        projectHref("core", "chat", { channel: linked, project }));
    assert.deepEqual(requests, [source]);
    assert.equal(await resolveProjectLink({ workspace: other, project, channel: linked, section: "chat" }, fixture), null);
    assert.equal(await resolveProjectLink({ project, task: linked, section: "backlog" }, fixture),
        projectHref("core", "backlog", { task: linked, project }));
    assert.equal(await resolveProjectLink({ projectKey: "DSP", section: "planning" }, fixture), null);
    assert.equal(await resolveProjectLink({ workspace: "removed", project, section: "chat" }, fixture), null);
    assert.equal(await resolveProjectLink({ workspace: source, project, channel: "invalid", section: "chat" }, fixture), null);
});
