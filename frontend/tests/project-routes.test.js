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

test("AI settings unifies workspace and project AI controls into one sidebar link while AI Assistant stays creator-only", () => {
    for (const roles of [[], ["PM"], ["DEVELOPER"], ["VIEWER"]]) {
        const ownerLinks = availableProjectLinks("core", roles, true);
        assert.equal(ownerLinks["AI settings"], "/w/core/projects?section=ai-settings");
        assert.equal(ownerLinks["AI policy"], undefined);
        assert.equal(availableProjectLinks("core", roles, false, true)["AI Assistant"], "/w/core/projects?section=ai-assistant");
        assert.equal(availableProjectLinks("core", roles, true, false)["AI Assistant"], undefined);
        assert.equal(availableProjectLinks("core", roles, false, false)["AI Assistant"], undefined);
    }
    for (const internalRole of [["PM"], ["DEVELOPER"], ["VIEWER"]]) {
        const memberLinks = availableProjectLinks("core", internalRole, false);
        assert.equal(memberLinks["AI settings"], "/w/core/projects?section=ai-settings");
        assert.equal(memberLinks["AI policy"], undefined);
    }
    assert.equal(availableProjectLinks("core", [], false)["AI settings"], undefined);
    assert.equal(availableProjectLinks("core", ["CLIENT"], false)["AI settings"], undefined);
    assert.equal(safeSignInDestination("/w/core/projects?section=ai-settings"), "/w/core/projects?section=ai-settings");
    assert.equal(safeSignInDestination("/w/core/projects?section=ai-policy"), "/w/core/projects?section=ai-policy");
    assert.equal(safeSignInDestination("/w/core/projects?section=ai-assistant"), "/w/core/projects?section=ai-assistant");
});

test("workspace ownership allows membership management independently of project management", () => {
    for (const roles of [[], ["VIEWER"], ["DEVELOPER"]]) {
        const links = availableProjectLinks("core", roles, true);
        assert.equal(links["Workspace members"], "/w/core/projects?section=workspace-members");
        assert.equal(links["AI Planning"], undefined);
        assert.equal(links.Milestones, undefined);
        assert.equal(availableProjectLinks("core", roles)["Workspace members"], undefined);
    }
});

test("overview distinguishes restricted or failed data from empty results and only shows an active sprint", async () => {
    const { loadOverview } = await import("../src/features/project/overview/overview-data.js");
    const read = async (path) => {
        if (path === "/milestones") throw Object.assign(new Error(), { status: 403 });
        if (path === "/schedule") throw Object.assign(new Error(), { status: 500 });
        if (path === "/work-items") throw new TypeError("network error");
        if (path === "/sprints") return [{ status: "CLOSED" }, { status: "PLANNED" }];
        return [];
    };
    const allowed = { schedule: true, milestones: true };
    const result = await loadOverview(read, allowed);
    assert.equal(result.activeSprint, null);
    assert.equal(result.milestones, null);
    assert.equal(result.scheduleEntries, null);
    assert.equal(result.items, null);
    assert.deepEqual(result.alerts, []);
    assert.deepEqual(result.issues, {
        milestones: "Access restricted", schedule: "Could not load data", items: "Could not load data",
    });
    const empty = await loadOverview(async () => [], allowed);
    assert.deepEqual(empty.issues, {});
    assert.deepEqual(empty.milestones, []);
    assert.equal(empty.activeSprint, null);
    const calls = [];
    const limited = await loadOverview(async (path) => {
        calls.push(path);
        return path === "/sprints" ? [{ status: "PLANNED" }, { name: "Current", status: "ACTIVE" }] : [];
    }, { schedule: false, milestones: false });
    assert.equal(limited.activeSprint.name, "Current");
    assert.equal(calls.includes("/schedule"), false);
    assert.equal(calls.includes("/milestones"), false);
    assert.equal(limited.issues.milestones, "Access restricted");
});
