import { isInlinePreviewImage } from "./chat-files.js";

const TEXT_EXTENSIONS = new Set([
    "txt", "log", "csv", "tsv", "json", "jsonl", "xml", "html", "css", "scss", "js", "jsx", "ts", "tsx",
    "java", "kt", "py", "go", "rs", "c", "h", "cpp", "cs", "php", "rb", "sql", "sh", "yaml", "yml", "toml",
    "properties", "ini", "conf", "diff", "patch", "vue", "swift", "dart", "dockerfile", "readme",
]);
const MEDIA_TYPES = new Map([
    ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["gif", "image/gif"], ["webp", "image/webp"],
    ["mp3", "audio/mpeg"], ["wav", "audio/wav"], ["m4a", "audio/mp4"], ["ogg", "audio/ogg"],
    ["mp4", "video/mp4"], ["webm", "video/webm"], ["mov", "video/quicktime"],
]);

export function previewType(file) {
    if (file.scanStatus !== "CLEAN") return null;
    const type = file.contentType?.split(";")[0].trim().toLowerCase() || "";
    const ext = file.filename.toLowerCase().split(".").at(-1);
    if (isInlinePreviewImage(type)) return type;
    if (["docx", "xlsx", "pptx"].includes(ext)) return ext;
    if (type === "application/pdf" || ext === "pdf") return "application/pdf";
    if (type === "text/markdown" || ext === "md" || ext === "markdown") return "text/markdown";
    if (type.startsWith("text/") || type === "application/json" || TEXT_EXTENSIONS.has(ext)) return "text/plain";
    return MEDIA_TYPES.get(ext) ?? null;
}

// Bound both decoding and rendering for long logs or minified source files.
const TEXT_LIMIT = 256 * 1024;
export async function readPreview(blob, type) {
    if (!blob.size) return { message: "This file is empty." };
    if (["docx", "xlsx", "pptx"].includes(type)) {
        const { readOfficePreview } = await import("./office-preview.js");
        return readOfficePreview(blob, type);
    }
    if (type.startsWith("text/")) {
        const bytes = await blob.slice(0, TEXT_LIMIT).arrayBuffer();
        const truncated = blob.size > TEXT_LIMIT;
        let text;
        try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated });
        } catch {
            return { message: "Preview unavailable for this file." };
        }
        if (text.includes("\0")) return { message: "Preview unavailable for this file." };
        // Complex Markdown tables or extremely long lines are cheaper to read as plain text.
        const markdown = type === "text/markdown" && !truncated && text.length <= 64000
            && text.split("\n").every(line => line.length <= 2000 && line.split("|").length <= 64);
        return { text, truncated, markdown };
    }
    if (type === "application/pdf" && (navigator.pdfViewerEnabled === false || await blob.slice(0, 5).text() !== "%PDF-")) {
        return { message: "Preview unavailable for this file." };
    }
    // The authenticated content endpoint returns octet-stream. Only use the selected safe media type.
    return { url: URL.createObjectURL(blob.slice(0, blob.size, type)) };
}
