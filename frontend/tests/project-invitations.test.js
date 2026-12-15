import test from "node:test";
import assert from "node:assert/strict";
import { matchesPersonalProject } from "../src/features/project/members/project-invitations-api.js";

test("preview invitations require the same canonical owner and project key", () => {
    const connection = { workspace: { ownerId: "self", slug: "preview" }, project: { projectKey: "MATCH" }, canManage: true };
    assert.equal(matchesPersonalProject(connection, "MATCH", "self"), true);
    assert.equal(matchesPersonalProject(connection, "OTHER", "self"), false);
    assert.equal(matchesPersonalProject(connection, "MATCH", "other"), false);
    assert.equal(matchesPersonalProject({ workspace: connection.workspace }, "MATCH", "self"), false);
});

function json(data, status = 200) {
    return Response.json(data, { status });
}

test("workspace project resolution searches all pages and scopes active roles to the caller", async (t) => {
    const { discoverProject, listAccountWorkspaces } = await import("../src/features/workspace-home/workspace-project-api.js");
    const workspace = { id: "workspace-id", slug: "target", ownerId: "owner" };
    const project = { id: "project-id", projectKey: "APP" };
    const projectsUrl = "/api/v1/workspaces/workspace-id/projects";
    const calls = t.mock.method(globalThis, "fetch", async (input) => {
        const url = new URL(input);
        if (url.pathname === "/api/v1/workspaces") {
            return url.searchParams.get("page") === "0"
                ? json({ items: [{ id: "first", slug: "first" }], totalPages: 2 })
                : json({ content: [workspace], totalPages: 2 });
        }
        if (url.pathname === projectsUrl) return json([project]);
        if (url.pathname === `${projectsUrl}/project-id/members`) {
            return json([
                { userId: "owner", status: "REMOVED", roles: ["PM"] },
                { userId: "staff", status: "ACTIVE", roles: ["DEVELOPER", "CLIENT"] },
                { userId: "client", status: "ACTIVE", roles: ["CLIENT"] },
                { userId: "pm", status: "ACTIVE", roles: ["PM"] },
            ]);
        }
        assert.fail(`Unexpected request: ${url.pathname}`);
    });

    assert.deepEqual((await listAccountWorkspaces()).map(({ slug }) => slug), ["first", "target"]);
    const owner = await discoverProject("target", "owner");
    assert.equal(owner.workspace.id, "workspace-id");
    assert.equal(owner.project.id, "project-id");
    assert.equal(owner.isOwner, true);
    assert.equal(owner.canManage, false);
    assert.deepEqual(owner.roles, []);
    const staff = await discoverProject("target", "staff");
    assert.deepEqual(staff.roles, ["DEVELOPER", "CLIENT"]);
    assert.equal(staff.isClientOnly, false);
    assert.equal((await discoverProject("target", "client")).isClientOnly, true);
    assert.equal((await discoverProject("target", "pm")).canManage, true);
    assert.equal(await discoverProject("other", "pm"), null);
    assert.ok(calls.mock.calls.every(({ arguments: [url] }) => !new URL(url).pathname.endsWith("workspace-id/members")));
});

test("workspace project resolution distinguishes no project from denied and unavailable endpoints", async (t) => {
    const { discoverProject } = await import("../src/features/workspace-home/workspace-project-api.js");
    let status = 200;
    t.mock.method(globalThis, "fetch", async (input) => {
        const { pathname } = new URL(input);
        if (pathname === "/api/v1/workspaces") {
            return json({ items: [{ id: "workspace-id", slug: "target", ownerId: "owner" }], totalPages: 1 });
        }
        if (pathname === "/api/v1/workspaces/workspace-id/setup") {
            return json({ projectConfigured: false, pmAssigned: false });
        }
        assert.equal(pathname, "/api/v1/workspaces/workspace-id/projects");
        return status === 200 ? json([]) : json({ code: "PROJECT_LIST_FAILED" }, status);
    });

    const empty = await discoverProject("target", "owner", { setup: true });
    assert.equal(empty.project, undefined);
    assert.equal(empty.setupDetails.projectConfigured, false);
    assert.deepEqual(empty.roles, []);

    for (status of [403, 503]) {
        await assert.rejects(discoverProject("target", "owner"), { status, code: "PROJECT_LIST_FAILED" });
    }
});

test("workspace and planning project creation use accepted API payloads and skip activation", async (t) => {
    const { createPlanningProject, createWorkspace } = await import("../src/features/workspace-home/workspace-project-api.js");
    const { clearCsrfCache } = await import("../src/lib/api-client.js");
    clearCsrfCache();
    t.after(clearCsrfCache);

    const workspace = { id: "workspace-id", name: "Accepted", slug: "accepted" };
    const project = { id: "project-id", name: "Test project", projectKey: "TP", status: "PLANNING" };
    let rejectWorkspace = false;
    t.mock.method(globalThis, "fetch", async (input, options) => {
        const { pathname } = new URL(input);
        if (pathname === "/api/v1/auth/csrf") return json({ headerName: "X-CSRF-TOKEN", token: "fixture" });
        assert.equal(options.method, "POST");
        assert.equal(options.headers.get("X-CSRF-TOKEN"), "fixture");
        if (pathname === "/api/v1/workspaces") {
            assert.deepEqual(JSON.parse(options.body), { name: "Requested", slug: "requested", description: "Test" });
            return rejectWorkspace ? json({ code: "DUPLICATE_RESOURCE" }, 409) : json(workspace, 201);
        }
        assert.equal(pathname, "/api/v1/workspaces/workspace-id/projects");
        assert.deepEqual(JSON.parse(options.body), { name: "Test project", projectKey: "TP", selfAssignPm: true });
        return json(project, 201);
    });

    const details = { name: "Requested", slug: "requested", description: "Test" };
    assert.deepEqual(await createWorkspace(details), workspace);
    assert.deepEqual(await createPlanningProject(workspace.id, { ...project, committedDeadline: "2027-01-01" }), project);
    rejectWorkspace = true;
    await assert.rejects(createWorkspace(details), { status: 409, code: "DUPLICATE_RESOURCE" });
});

test("the personal-preview bridge rediscovers a creation conflict and requires a matching current PM", async (t) => {
    const { connectPersonalProject } = await import("../src/features/project/members/project-invitations-api.js");
    const { clearCsrfCache } = await import("../src/lib/api-client.js");
    clearCsrfCache();
    t.after(clearCsrfCache);

    const workspace = { slug: "personal", name: "Personal" };
    const project = { projectKey: "APP", name: "App" };
    const existingWorkspace = { ...workspace, id: "workspace-id", ownerId: "owner" };
    const existingProject = { ...project, id: "project-id" };
    const projectPath = "/api/v1/workspaces/workspace-id/projects";
    const discovery = [];
    let projectExists = false;
    let roles = ["PM"];
    t.mock.method(globalThis, "fetch", async (input, options) => {
        const { pathname } = new URL(input);
        if (pathname === "/api/v1/auth/csrf") return json({ headerName: "X-CSRF-TOKEN", token: "fixture" });
        if (pathname === "/api/v1/workspaces") {
            discovery.push(pathname);
            return json({ items: [existingWorkspace], totalPages: 1 });
        }
        if (pathname === projectPath && options.method === "POST") {
            assert.equal(JSON.parse(options.body).selfAssignPm, true);
            projectExists = true;
            return json({ code: "DUPLICATE_RESOURCE" }, 409);
        }
        if (pathname === projectPath) return json(projectExists ? [existingProject] : []);
        if (pathname === `${projectPath}/project-id/members`) return json([{ status: "ACTIVE", userId: "owner", roles }]);
        if (pathname === "/api/v1/workspaces/workspace-id/members") return json([{ userId: "owner", displayName: "Owner" }]);
        assert.fail(`Unexpected request: ${pathname}`);
    });

    const matched = await connectPersonalProject(workspace, project, "owner");
    assert.equal(discovery.length, 2);
    assert.equal(matched.project.id, "project-id");
    assert.equal(matched.canManage, true);
    await assert.rejects(connectPersonalProject(workspace, { ...project, projectKey: "OTHER" }, "owner"), /could not be verified/);
    await assert.rejects(connectPersonalProject(workspace, project, "other"), /could not be verified/);
    roles = ["CLIENT"];
    await assert.rejects(connectPersonalProject(workspace, project, "owner"), /could not be verified/);
});
