import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { extractDocxPlanText } from "../src/features/governance/docx-plan.js";

function buildDocx(xmlContent) {
    return zipSync({
        "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types/>`),
        "word/document.xml": strToU8(xmlContent),
    });
}

test("extractDocxPlanText preserves headings, lists, entities, tables, and ignores tracked deletions", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p>
          <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
          <w:r><w:t>Release Plan &amp; Scope</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
          <w:r><w:t>Build checkout API</w:t></w:r>
          <w:del><w:r><w:delText> old text</w:delText></w:r></w:del>
        </w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Task</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Hours</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Payment &lt;v2&gt;</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>16</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body>
    </w:document>`;

    const text = extractDocxPlanText(buildDocx(xml));
    assert.match(text, /# Release Plan & Scope/);
    assert.match(text, /- Build checkout API/);
    assert.doesNotMatch(text, /old text/);
    assert.match(text, /Task \| Hours/);
    assert.match(text, /Payment <v2> \| 16/);
});

test("extractDocxPlanText rejects invalid, legacy .doc, empty, missing xml, and oversized files", () => {
    assert.throws(() => extractDocxPlanText(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), /LEGACY_DOC/);
    assert.throws(() => extractDocxPlanText(strToU8("not a zip")), /INVALID_DOCX/);
    assert.throws(
        () => extractDocxPlanText(zipSync({ "other.xml": strToU8("<ok/>") })),
        /MISSING_DOCUMENT_XML/,
    );
    assert.throws(
        () => extractDocxPlanText(buildDocx(`<w:document><w:body><w:p/></w:body></w:document>`)),
        /EMPTY_DOCX/,
    );
    const largeXml = `<w:document><w:body><w:p><w:r><w:t>${"A".repeat(1024)}</w:t></w:r></w:p></w:body></w:document>`;
    assert.throws(
        () => extractDocxPlanText(buildDocx(largeXml), { maxXmlBytes: 200 }),
        /DOCX_TOO_LARGE/,
    );
});
