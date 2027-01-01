import { unzipSync } from "fflate";

// Read only document text and stored cell values. Never insert Office markup into the page.
const PARTS = {
    docx: /^word\/document\.xml$/,
    pptx: /^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d+\.xml)$/,
    xlsx: /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/,
};
const MAX_XML_BYTES = 6 * 1024 * 1024;

function parse(bytes) {
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!xml || /<!DOCTYPE/i.test(xml)) throw new Error("Invalid document");
    const document = new DOMParser().parseFromString(xml, "application/xml");
    if (document.querySelector("parsererror")) throw new Error("Invalid document");
    return document;
}

function elements(node, name) {
    return Array.from(node.getElementsByTagNameNS("*", name));
}

function textRuns(node) {
    return elements(node, "t").map(run => run.textContent).join("");
}

function paragraphs(bytes) {
    return elements(parse(bytes), "p").map(textRuns).filter(Boolean).join("\n\n");
}

// Use the package relationships for the actual sheet/slide order, ignoring external references.
function orderedParts(files, directory, manifest, tag) {
    const entries = elements(parse(files[directory + "/" + manifest]), tag);
    const relationships = parse(files[directory + "/_rels/" + manifest + ".rels"]);
    const paths = new Map();
    for (const link of elements(relationships, "Relationship")) {
        if (link.getAttribute("TargetMode") === "External") continue;
        const target = link.getAttribute("Target");
        paths.set(link.getAttribute("Id"), target.startsWith("/") ? target.slice(1) : directory + "/" + target);
    }
    const seen = new Set();
    return entries.flatMap(entry => {
        if (entry.hasAttribute("state") && entry.getAttribute("state") !== "visible") return [];
        const reference = Array.from(entry.attributes).find(attr => attr.prefix && attr.localName === "id");
        const path = paths.get(reference?.value);
        if (!path || !files[path] || seen.has(path)) return [];
        seen.add(path);
        return [{ name: entry.getAttribute("name"), bytes: files[path] }];
    });
}

function cellValue(cell, strings) {
    const type = cell.getAttribute("t");
    if (type === "inlineStr") return textRuns(cell);
    const value = elements(cell, "v")[0]?.textContent ?? "";
    if (!value) return "";
    if (type === "s") return strings[Number(value)] ?? "";
    if (type === "b") return value === "1" ? "TRUE" : "FALSE";
    return value;
}

function workbook(files) {
    const shared = files["xl/sharedStrings.xml"];
    const strings = shared ? elements(parse(shared), "si").map(textRuns) : [];
    const parts = orderedParts(files, "xl", "workbook.xml", "sheet");
    if (!parts.length) throw new Error("No visible worksheets");
    const sheets = parts.map(({ name, bytes }) => {
        let width = 1;
        const rows = [];
        for (const row of elements(parse(bytes), "row")) {
            if (row.getAttribute("hidden") === "1") continue;
            const cells = [];
            for (const cell of elements(row, "c")) {
                const ref = cell.getAttribute("r");
                const column = ref ? ref.charCodeAt(0) - 65 : cells.length;
                if (ref && !/^[A-Z]\d+$/.test(ref)) continue;
                cells[column] = cellValue(cell, strings).slice(0, 500);
            }
            width = Math.max(width, cells.length);
            rows.push({ number: row.getAttribute("r") || rows.length + 1, cells });
            if (rows.length === 100) break;
        }
        return { name, width, rows };
    });
    return { sheets };
}

export async function readOfficePreview(blob, type) {
    try {
        let total = 0;
        let count = 0;
        const files = unzipSync(new Uint8Array(await blob.arrayBuffer()), {
            filter({ name, size, originalSize }) {
                if (++count > 4096) throw new Error("Too many parts");
                if (!PARTS[type].test(name)) return false;
                total += Math.max(size, originalSize);
                if (total > MAX_XML_BYTES) throw new Error("Document too large");
                return true;
            },
        });
        if (type === "xlsx") return workbook(files);
        const pages = type === "docx" ? [paragraphs(files["word/document.xml"])]
            : orderedParts(files, "ppt", "presentation.xml", "sldId").map(part => paragraphs(part.bytes));
        if (!pages.some(Boolean)) return { message: "No text to preview." };
        return { pages };
    } catch {
        return { message: "Preview unavailable for this file." };
    }
}
