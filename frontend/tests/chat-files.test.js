import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    chatFileProblem, confirmChatFile, downloadChatFile, uploadChatFile, validateChatStorageUrl,
} from "../src/features/project/tools/chat-files.js";
import { clearAccessToken, clearCsrfCache, setAccessToken } from "../src/lib/api-client.js";
import { projectToolsPath } from "../src/features/project/tools/tools-api.js";

const workspaceId = "906ae7ed-f27e-43f7-a0ca-9143aa64ac1f";
const projectId = "992dcb3b-f2ca-46d9-8f59-25931eb9fa5d";
const attachmentId = "89bb86ef-782c-4533-9f67-27cba9ed1609";
const messageId = "7f9767a7-5655-4d00-a337-242e777dbe7a";
const scope = projectToolsPath(workspaceId, projectId);
const storageKey = `workspaces/${workspaceId}/projects/${projectId}/attachments/${attachmentId}/test.txt`;
const bytes = "Attachment content";
const metadata = { id: attachmentId, filename: "../malicious.html", contentType: "text/plain", fileSize: bytes.length, scanStatus: "CLEAN" };

function signedUrl(method, host = "example-bucket.s3.us-east-1.amazonaws.com", key = storageKey) {
    const params = new URLSearchParams({
        "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
        "X-Amz-Date": "20261215T083000Z",
        "X-Amz-Expires": "300",
        "X-Amz-SignedHeaders": method === "PUT" ? "content-type;host" : "host",
        "X-Amz-Signature": "f".repeat(64),
        "X-Amz-Credential": "example/20261215/us-east-1/s3/aws4_request",
        "x-id": method === "PUT" ? "PutObject" : "GetObject",
    });
    return `https://${host}/${key}?${params}`;
}

test("validates file size and media whitelist before requesting upload", () => {
    assert.equal(chatFileProblem(new File([bytes], "test.txt", { type: "text/plain" })), null);
    assert.match(chatFileProblem(new File(["<html>"], "index.html", { type: "text/html" })), /Choose/);
    assert.match(chatFileProblem(new File(["<svg>"], "icon.svg", { type: "image/svg+xml" })), /Choose/);
    assert.match(chatFileProblem({ name: "large.pdf", type: "application/pdf", size: 20 * 1024 * 1024 + 1 }), /20 MiB/);
});

test("requires a signed standard S3 HTTPS URL in the exact project object path", () => {
    const validate = (candidate) => validateChatStorageUrl(candidate, { workspaceId, projectId, method: "PUT", storageKey });
    const valid = signedUrl("PUT");
    assert.equal(validate(valid), valid);
    const pathStyle = signedUrl("PUT", "s3.us-east-1.amazonaws.com", `example-bucket/${storageKey}`);
    assert.equal(validate(pathStyle), pathStyle);
    for (const invalid of [
        valid.replace("https:", "http:"),
        signedUrl("PUT", "example-bucket.s3.us-east-1.amazonaws.com.unrelated.test"),
        signedUrl("PUT", "assets.test"),
        signedUrl("PUT", "127.0.0.1"),
        signedUrl("PUT", "user@example-bucket.s3.us-east-1.amazonaws.com"),
        signedUrl("PUT", "example-bucket.s3.us-east-1.amazonaws.com:444"),
        signedUrl("PUT", "example-bucket.s3.us-east-1.amazonaws.com", storageKey.replace(projectId, messageId)),
        signedUrl("PUT", "example-bucket.s3.us-east-1.amazonaws.com", storageKey.replace("test.txt", "other.txt")),
        signedUrl("GET"),
        valid + "#fragment",
        valid + "&X-Amz-Expires=301",
        valid.replace("Expires=300", "Expires=301"),
        valid.split("?")[0],
    ]) assert.throws(() => validate(invalid), /storage is unavailable/);
});

test("upload hashes exact bytes, omits credentials on S3 PUT, and confirms separately", async (t) => {
    const calls = [];
    const signal = new AbortController().signal;
    t.mock.method(globalThis, "fetch", async (url, opts) => {
        if (url.endsWith("/auth/csrf")) return Response.json({ token: "csrf" });
        if (url.endsWith("/attachments/upload-request")) {
            calls.push("request");
            const body = JSON.parse(opts.body);
            assert.equal(body.parentId, messageId);
            assert.equal(body.sha256, createHash("sha256").update(bytes).digest("hex"));
            assert.equal(body.fileSize, bytes.length);
            assert.equal(body.kind, "CHAT_FILE");
            assert.equal(opts.headers.get("Authorization"), "Bearer test");
            return Response.json({ attachmentId, storageKey, uploadUrl: signedUrl("PUT") });
        }
        if (url.endsWith(`/attachments/${attachmentId}/confirm`)) {
            calls.push("confirm");
            return Response.json({ ...metadata });
        }
        calls.push("put");
        assert.equal(url, signedUrl("PUT"));
        assert.equal(opts.method, "PUT");
        assert.equal(opts.credentials, "omit");
        assert.equal(opts.referrerPolicy, "no-referrer");
        assert.equal(opts.redirect, "error");
        assert.equal(opts.headers["Content-Type"], "text/plain");
        assert.equal(opts.headers.Authorization, undefined);
        return new Response();
    });
    setAccessToken("test");
    try {
        const id = await uploadChatFile({
            scope, workspaceId, projectId, messageId, file: new File([bytes], "test.txt", { type: "text/plain" }), signal, onPhase: () => {},
        });
        assert.deepEqual(calls, ["request", "put"]);
        await confirmChatFile(scope, id, signal);
        assert.deepEqual(calls, ["request", "put", "confirm"]);
    } finally {
        clearAccessToken();
        clearCsrfCache();
    }
});

test("download enforces credential isolation, media type, size, and safe filename", async (t) => {
    let payload = bytes;
    let type = metadata.contentType;
    const fetch = t.mock.method(globalThis, "fetch", async (url, opts) => {
        if (url.endsWith("/download")) return Response.json({ attachmentId, downloadUrl: signedUrl("GET") });
        assert.equal(opts.credentials, "omit");
        assert.equal(opts.referrerPolicy, "no-referrer");
        assert.equal(opts.redirect, "error");
        return new Response(payload, { headers: { "Content-Type": type } });
    });
    const options = { scope, workspaceId, projectId, file: metadata, signal: new AbortController().signal };
    const received = await downloadChatFile(options);
    assert.equal(received.filename, "malicious.txt");
    assert.equal(await received.blob.text(), bytes);
    payload += "unexpected";
    await assert.rejects(downloadChatFile(options), /declared size/);
    type = "text/html";
    await assert.rejects(downloadChatFile(options), /unexpected response/);
    await assert.rejects(downloadChatFile({ ...options, file: { ...metadata, scanStatus: "PENDING" } }), /unavailable/);
    assert.equal(fetch.mock.callCount(), 6);
});
