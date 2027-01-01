"use client";

import { Fragment, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import styles from "./ProjectAIAssistant.module.css";

/**
 * Pure-React safe Markdown renderer for ProjectAI responses.
 * Produces zero raw HTML (no dangerouslySetInnerHTML) while rendering
 * headings, paragraphs, bold/italic/strikethrough, inline code, fenced
 * code blocks with 1-click copy, lists, blockquotes, rules, and tables.
 */
export default function AiMarkdown({ text, taskList = false }) {
    const blocks = parseBlocks(String(text || ""));
    return (
        <div className={styles.markdown}>
            {blocks.map((block, index) => renderBlock(block, index, taskList))}
        </div>
    );
}

function renderBlock(block, key, taskList) {
    switch (block.type) {
        case "code":
            return <CodeBlock key={key} lang={block.lang} code={block.code} />;
        case "heading": {
            const Tag = block.level <= 2 ? "h3" : "h4";
            return <Tag key={key} className={styles.mdHeading}>{renderInline(block.text)}</Tag>;
        }
        case "hr":
            return <hr key={key} className={styles.mdRule} />;
        case "blockquote":
            return (
                <blockquote key={key} className={styles.mdQuote}>
                    {block.lines.map((line, i) => (
                        <p key={i}>{renderInline(line)}</p>
                    ))}
                </blockquote>
            );
        case "ul":
            return (
                <ul key={key} className={styles.mdList}>
                    {block.items.map((item, i) => {
                        const task = taskList && item.match(/^\[([ xX])\]\s+(.*)$/);
                        if (!task) return <li key={i}>{renderInline(item)}</li>;
                        return (
                            <li key={i}>
                                <input type="checkbox" checked={task[1] !== " "} readOnly tabIndex={-1} aria-label={task[2]} />
                                <span>{renderInline(task[2])}</span>
                            </li>
                        );
                    })}
                </ul>
            );
        case "ol":
            return (
                <ol key={key} className={styles.mdList}>
                    {block.items.map((item, i) => (
                        <li key={i}>{renderInline(item)}</li>
                    ))}
                </ol>
            );
        case "table":
            return (
                <div key={key} className={styles.mdTableWrap}>
                    <table className={styles.mdTable}>
                        <thead>
                            <tr>
                                {block.headers.map((cell, i) => (
                                    <th key={i}>{renderInline(cell)}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {block.rows.map((row, r) => (
                                <tr key={r}>
                                    {block.headers.map((_, c) => (
                                        <td key={c}>{renderInline(row[c] ?? "")}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            );
        case "paragraph":
        default:
            return (
                <p key={key} className={styles.mdParagraph}>
                    {block.lines.map((line, i) => (
                        <Fragment key={i}>
                            {i > 0 && <br />}
                            {renderInline(line)}
                        </Fragment>
                    ))}
                </p>
            );
    }
}

function CodeBlock({ lang, code }) {
    const { t } = useLocale();
    const [copied, setCopied] = useState(false);

    async function copyCode() {
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
        } catch {
            setCopied(false);
        }
    }

    return (
        <div className={styles.mdCodeBlock}>
            <div className={styles.mdCodeHead}>
                <span className={styles.mdCodeLang}>{lang || t("Code")}</span>
                <button type="button" className={styles.mdCodeCopy} onClick={copyCode}>
                    {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                    <span>{t(copied ? "Copied" : "Copy")}</span>
                </button>
            </div>
            <pre className={styles.mdPre}>
                <code>{code}</code>
            </pre>
        </div>
    );
}

function parseBlocks(raw) {
    const lines = raw.replace(/\r\n?/g, "\n").split("\n");
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];

        if (!line.trim()) {
            i += 1;
            continue;
        }

        // Fenced code block ```lang
        const fenceMatch = line.match(/^```([A-Za-z0-9_+.#-]*)\s*$/);
        if (fenceMatch) {
            const lang = fenceMatch[1] || "";
            const codeLines = [];
            i += 1;
            while (i < lines.length && !/^```\s*$/.test(lines[i])) {
                codeLines.push(lines[i]);
                i += 1;
            }
            if (i < lines.length) i += 1; // skip closing fence
            blocks.push({ type: "code", lang, code: codeLines.join("\n") });
            continue;
        }

        // Horizontal rule
        if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
            blocks.push({ type: "hr" });
            i += 1;
            continue;
        }

        // ATX Heading
        const headingMatch = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
        if (headingMatch) {
            blocks.push({ type: "heading", level: headingMatch[1].length, text: headingMatch[2] });
            i += 1;
            continue;
        }

        // Table: header row + separator row (| --- | --- |)
        if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
            const headers = splitTableRow(line);
            const rows = [];
            i += 2;
            while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
                rows.push(splitTableRow(lines[i]));
                i += 1;
            }
            blocks.push({ type: "table", headers, rows });
            continue;
        }

        // Blockquote
        if (/^\s*>\s?/.test(line)) {
            const quoteLines = [];
            while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
                quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
                i += 1;
            }
            blocks.push({ type: "blockquote", lines: quoteLines });
            continue;
        }

        // Unordered list
        if (/^\s*[-*•]\s+/.test(line)) {
            const items = [];
            while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
                items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
                i += 1;
            }
            blocks.push({ type: "ul", items });
            continue;
        }

        // Ordered list
        if (/^\s*\d+[.)]\s+/.test(line)) {
            const items = [];
            while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
                items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
                i += 1;
            }
            blocks.push({ type: "ol", items });
            continue;
        }

        // Paragraph (group consecutive normal lines)
        const paraLines = [];
        while (
            i < lines.length
            && lines[i].trim()
            && !/^```/.test(lines[i])
            && !/^(#{1,4})\s+/.test(lines[i])
            && !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i])
            && !/^\s*>\s?/.test(lines[i])
            && !/^\s*[-*•]\s+/.test(lines[i])
            && !/^\s*\d+[.)]\s+/.test(lines[i])
            && !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
        ) {
            paraLines.push(lines[i]);
            i += 1;
        }
        if (paraLines.length > 0) {
            blocks.push({ type: "paragraph", lines: paraLines });
        } else {
            // Safety fallback to avoid infinite loop on edge line
            blocks.push({ type: "paragraph", lines: [line] });
            i += 1;
        }
    }

    return blocks;
}

function isTableSeparator(line) {
    const trimmed = line.trim();
    if (!trimmed.includes("|") || !trimmed.includes("-")) return false;
    const cells = splitTableRow(trimmed);
    return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

function splitTableRow(line) {
    let trimmed = line.trim();
    if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
    if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
    return trimmed.split("|").map((cell) => cell.trim());
}

const INLINE_PATTERN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))/g;

function renderInline(text) {
    if (!text) return null;
    const nodes = [];
    let lastIndex = 0;
    let match;
    let key = 0;

    INLINE_PATTERN.lastIndex = 0;
    while ((match = INLINE_PATTERN.exec(text)) !== null) {
        if (match.index > lastIndex) {
            nodes.push(text.slice(lastIndex, match.index));
        }
        const token = match[0];
        if (token.startsWith("`")) {
            nodes.push(<code key={key++} className={styles.mdInlineCode}>{token.slice(1, -1)}</code>);
        } else if (token.startsWith("**") || token.startsWith("__")) {
            nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
        } else if (token.startsWith("~~")) {
            nodes.push(<del key={key++}>{token.slice(2, -2)}</del>);
        } else if (token.startsWith("*")) {
            nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
        } else if (match[2] && match[3]) {
            nodes.push(
                <a key={key++} href={match[3]} target="_blank" rel="noopener noreferrer" className={styles.mdLink}>
                    {match[2]}
                </a>,
            );
        } else {
            nodes.push(token);
        }
        lastIndex = match.index + token.length;
    }

    if (lastIndex < text.length) {
        nodes.push(text.slice(lastIndex));
    }
    return nodes.length === 1 ? nodes[0] : nodes;
}
