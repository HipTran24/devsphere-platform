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
