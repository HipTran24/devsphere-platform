import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    chatFileProblem, confirmChatFile, directChatFileProblem, downloadChatFile, downloadChatFileDirect,
    fetchInlineChatImageUrl, fileExtensionLabel, formatFileSize, isInlinePreviewImage,
    uploadChatFile, uploadChatFileDirect, validateChatStorageUrl,
} from "../src/features/project/tools/chat-files.js";
import { clearAccessToken, clearCsrfCache, setAccessToken } from "../src/lib/api-client.js";
import { previewType, readPreview } from "../src/features/project/tools/file-preview.js";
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

test("direct chat file helpers accept any file type up to 20 MiB and classify raster previews safely", () => {
    assert.equal(directChatFileProblem(new File(["data"], "report.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })), null);
    assert.equal(directChatFileProblem(new File(["bin"], "archive.tar.gz", { type: "" })), null);
    assert.equal(directChatFileProblem(new File(["<html>"], "snippet.html", { type: "text/html" })), null);
    assert.match(directChatFileProblem({ name: "huge.mp4", type: "video/mp4", size: 20 * 1024 * 1024 + 1 }), /20 MiB/);
    assert.match(directChatFileProblem({ name: "a".repeat(256), type: "text/plain", size: 10 }), /255/);

    assert.equal(isInlinePreviewImage("image/png"), true);
    assert.equal(isInlinePreviewImage("image/webp; charset=utf-8"), true);
    assert.equal(isInlinePreviewImage("image/svg+xml"), false);
    assert.equal(isInlinePreviewImage("application/pdf"), false);

    assert.equal(formatFileSize(512), "512 B");
    assert.equal(formatFileSize(2048), "2.0 KB");
    assert.equal(formatFileSize(2 * 1024 * 1024), "2.0 MB");
    assert.equal(fileExtensionLabel("design.fig"), "FIG");
    assert.equal(fileExtensionLabel("README"), "FILE");
});

test("direct chat upload and content download use authenticated backend endpoints and sanitize filenames", async (t) => {
    const calls = [];
    const signal = new AbortController().signal;
    t.mock.method(globalThis, "fetch", async (url, opts) => {
        if (url.endsWith("/auth/csrf")) return Response.json({ token: "csrf" });
        if (url.endsWith(`/attachments/chat-messages/${messageId}/upload`)) {
            calls.push({ kind: "upload", method: opts.method, auth: opts.headers.get("Authorization"), bodyIsFormData: opts.body instanceof FormData });
            return Response.json({ id: attachmentId, filename: "slides.pptx", contentType: "application/octet-stream", fileSize: 12, scanStatus: "CLEAN" }, { status: 201 });
        }
        if (url.endsWith(`/attachments/${attachmentId}/content`)) {
            calls.push({ kind: "download", auth: opts.headers.get("Authorization") });
            return new Response("binary-bytes", { headers: { "Content-Type": "application/octet-stream" } });
        }
        if (url.endsWith(`/attachments/${attachmentId}/content?inline=1`)) {
            return new Response("not-an-image", { headers: { "Content-Type": "application/octet-stream" } });
        }
        throw new Error(`Unexpected URL: ${url}`);
    });
    setAccessToken("direct-token");
    try {
        const uploaded = await uploadChatFileDirect({
            scope,
            messageId,
            file: new File(["binary-bytes"], "slides.pptx", { type: "application/vnd.ms-powerpoint" }),
            signal,
        });
        assert.equal(uploaded.id, attachmentId);
        assert.equal(calls[0].method, "POST");
        assert.equal(calls[0].bodyIsFormData, true);
        assert.equal(calls[0].auth, "Bearer direct-token");

        const downloaded = await downloadChatFileDirect({
            scope,
            file: { id: attachmentId, filename: "../evil\nfile.pptx", scanStatus: "CLEAN" },
            signal,
        });
        assert.equal(downloaded.filename, "evilfile.pptx");
        assert.equal(await downloaded.blob.text(), "binary-bytes");

        // Inline image helper refuses non-image server response even if metadata claimed image/png
        const refusedInline = await fetchInlineChatImageUrl({
            scope,
            file: { id: attachmentId, contentType: "image/png", scanStatus: "CLEAN" },
            signal,
        });
        assert.equal(refusedInline, null);
    } finally {
        clearAccessToken();
        clearCsrfCache();
    }
});

test("preview treats active documents as text, restricts binary files and bounds UTF-8 rendering", async () => {
    const file = { filename: "notes.MD", contentType: "application/octet-stream", scanStatus: "CLEAN" };
    assert.equal(previewType(file), "text/markdown");
    assert.equal(previewType({ ...file, scanStatus: "PENDING" }), null);
    assert.equal(previewType({ ...file, filename: "file.zip" }), null);
    assert.equal(previewType({ ...file, filename: "page.html", contentType: "text/html" }), "text/plain");
    assert.equal(previewType({ ...file, filename: "image.svg", contentType: "image/svg+xml" }), null);
    assert.equal(formatFileSize(2048, "vi"), "2,0 KB");
    assert.equal((await readPreview(new Blob([]), "text/plain")).message, "This file is empty.");
    assert.ok((await readPreview(new Blob(["a\0b"]), "text/plain")).message);
    const prefix = "a".repeat(256 * 1024 - 1);
    const result = await readPreview(new Blob([prefix, "ồ"]), "text/markdown");
    assert.equal(result.truncated, true);
    assert.equal(result.markdown, false);
    assert.equal(result.text, prefix);
});
