import { unzipSync } from "fflate";

const DEFAULT_MAX_COMPRESSED_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_XML_BYTES = 8 * 1024 * 1024;
const DOCUMENT_XML_PATH = "word/document.xml";

const NAMED_ENTITIES = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: "\"",
    apos: "'",
    nbsp: " ",
};

function decodeXmlEntities(text) {
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity) => {
        if (entity.startsWith("#x")) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
        }
        if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
        }
        return Object.hasOwn(NAMED_ENTITIES, entity) ? NAMED_ENTITIES[entity] : match;
    });
}

function getAttr(attrs, name) {
    const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    const match = pattern.exec(attrs);
    return match ? decodeXmlEntities(match[1] ?? match[2] ?? "") : "";
}

function headingPrefixForStyle(styleId) {
    if (!styleId) return "";
    const normalized = styleId.trim().toLowerCase();
    if (normalized === "title") return "# ";
    const heading = /^(?:heading|tiu|tiêu đề)[\s_-]*([1-6])$/i.exec(normalized)
        || /^heading([1-6])$/i.exec(normalized);
    if (heading) {
        return `${"#".repeat(Number(heading[1]))} `;
    }
    return "";
}

/**
 * Extracts readable plain text / lightweight Markdown structure (headings, list items,
 * line breaks, tabs, and table rows) from OOXML `word/document.xml` without executing
 * external entities or depending on DOM APIs.
 */
export function extractTextFromDocumentXml(xml) {
    if (typeof xml !== "string" || !xml.trim()) {
        return "";
    }

    const tokenPattern = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>|([^<]+)/g;
    const lines = [];
    let currentParagraph = "";
    let paragraphStyle = "";
    let paragraphIsList = false;
    let inText = false;
    let inDeletedText = 0;
    let inTable = false;
    let tableCells = null;
    let currentCell = null;

    function flushParagraphToTarget() {
        const text = currentParagraph.replace(/\r\n?/g, "\n").trim();
        currentParagraph = "";
        const style = paragraphStyle;
        const isList = paragraphIsList;
        paragraphStyle = "";
        paragraphIsList = false;

        if (!text) return;

        if (currentCell !== null) {
            currentCell.push(text.replace(/\s*\n\s*/g, " "));
            return;
        }

        const prefix = isList ? "- " : headingPrefixForStyle(style);
        const formatted = prefix ? `${prefix}${text}` : text;
        lines.push(formatted);
    }

    let match;
    while ((match = tokenPattern.exec(xml)) !== null) {
        const [raw, tagName, attrs = "", selfClose = "", textNode] = match;
        if (raw.startsWith("<!--")) continue;

        if (textNode !== undefined) {
            if (inText && inDeletedText === 0) {
                currentParagraph += decodeXmlEntities(textNode);
            }
            continue;
        }

        const isClosing = raw.startsWith("</");
        const isSelfClosing = selfClose === "/";
        const local = tagName.includes(":") ? tagName.slice(tagName.indexOf(":") + 1) : tagName;

        if (local === "del" || local === "delText") {
            if (!isClosing && !isSelfClosing) inDeletedText += 1;
            else if (isClosing && inDeletedText > 0) inDeletedText -= 1;
            continue;
        }

        if (local === "t") {
            if (!isClosing && !isSelfClosing) inText = true;
            else if (isClosing) inText = false;
            continue;
        }

        if (local === "tab" && !isClosing && inDeletedText === 0) {
            currentParagraph += "\t";
            continue;
        }

        if ((local === "br" || local === "cr") && !isClosing && inDeletedText === 0) {
            currentParagraph += "\n";
            continue;
        }

        if (local === "pStyle" && !isClosing) {
            const val = getAttr(attrs, "w:val") || getAttr(attrs, "val");
            if (val) paragraphStyle = val;
            continue;
        }

        if (local === "numPr" && !isClosing) {
            paragraphIsList = true;
            continue;
        }

        if (local === "tbl") {
            if (!isClosing && !isSelfClosing) {
                inTable = true;
            } else if (isClosing) {
                inTable = false;
                tableCells = null;
                currentCell = null;
            }
            continue;
        }

        if (local === "tr" && inTable) {
            if (!isClosing && !isSelfClosing) {
                tableCells = [];
            } else if (isClosing && tableCells) {
                const rowText = tableCells
                    .map((parts) => parts.join(" ").trim())
                    .filter(Boolean)
                    .join(" | ");
                if (rowText) {
                    lines.push(rowText);
                }
                tableCells = null;
            }
            continue;
        }

        if (local === "tc" && inTable && tableCells) {
            if (!isClosing && !isSelfClosing) {
                currentCell = [];
            } else if (isClosing && currentCell !== null) {
                flushParagraphToTarget();
                tableCells.push(currentCell);
                currentCell = null;
            }
            continue;
        }

        if (local === "p" && isClosing) {
            flushParagraphToTarget();
        }
    }

    flushParagraphToTarget();

    return lines
        .map((line) => line.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trimEnd())
        .filter((line, index, arr) => line !== "" || (index > 0 && arr[index - 1] !== ""))
        .join("\n")
        .trim();
}

export function isLegacyDocFile(bytes) {
    return bytes.length >= 8
        && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
        && bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1;
}

export function extractDocxPlanText(
    arrayBuffer,
    { maxCompressedBytes = DEFAULT_MAX_COMPRESSED_BYTES, maxXmlBytes = DEFAULT_MAX_XML_BYTES } = {},
) {
    const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    if (!bytes.length) {
        throw new Error("EMPTY_DOCX");
    }
    if (bytes.length > maxCompressedBytes) {
        throw new Error("DOCX_TOO_LARGE");
    }
    if (isLegacyDocFile(bytes)) {
        throw new Error("LEGACY_DOC");
    }
    // Check ZIP local file header magic ("PK")
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        throw new Error("INVALID_DOCX");
    }

    let entries;
    try {
        entries = unzipSync(bytes, {
            filter(file) {
                if (file.name !== DOCUMENT_XML_PATH) return false;
                if (file.originalSize > maxXmlBytes) {
                    throw new Error("DOCX_TOO_LARGE");
                }
                return true;
            },
        });
    } catch (error) {
        if (error?.message === "DOCX_TOO_LARGE") throw error;
        throw new Error("INVALID_DOCX");
    }

    const xmlBytes = entries[DOCUMENT_XML_PATH];
    if (!xmlBytes || !xmlBytes.length) {
        throw new Error("MISSING_DOCUMENT_XML");
    }
    if (xmlBytes.length > maxXmlBytes) {
        throw new Error("DOCX_TOO_LARGE");
    }

    let xml;
    try {
        xml = new TextDecoder("utf-8", { fatal: true }).decode(xmlBytes);
    } catch {
        throw new Error("INVALID_DOCX");
    }

    const text = extractTextFromDocumentXml(xml);
    if (!text) {
        throw new Error("EMPTY_DOCX");
    }
    return text;
}
