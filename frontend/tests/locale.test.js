import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
    formatLocaleDate,
    formatLocaleDateTime,
    formatLocaleNumber,
    formatLocalePercent,
    normalizeLocale,
    translate,
    translateErrorMessage,
} from "../src/features/appearance/locale.js";
import vietnamese from "../src/features/appearance/messages.vi.js";

function walkSourceFiles(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) walkSourceFiles(fullPath, out);
        else if (/\.(js|jsx)$/.test(entry.name)) out.push(fullPath);
    }
    return out;
}

test("normalizeLocale defaults to English unless explicitly Vietnamese", () => {
    assert.equal(normalizeLocale("vi"), "vi");
    assert.equal(normalizeLocale("en"), "en");
    assert.equal(normalizeLocale(undefined), "en");
    assert.equal(normalizeLocale("fr"), "en");
});

test("translate supports English, Vietnamese, interpolation, and curly-quote fallback", () => {
    assert.equal(translate("en", "Account settings"), "Account settings");
    assert.equal(translate("vi", "Account settings"), "Cài đặt tài khoản");
    assert.equal(
        translate("vi", "Confirm this change for {name}.", { name: "Alpha" }),
        "Xác nhận thay đổi này cho Alpha.",
    );
    assert.equal(translate("vi", "Loading workspaces..."), "Đang tải không gian làm việc…");
    assert.equal(translate("vi", "Didn't get it?"), "Chưa nhận được mã?");
});

test("locale formatters format numbers, percentages, dates, and fallbacks accurately", () => {
    assert.equal(formatLocaleNumber("en", 12500), "12,500");
    assert.equal(formatLocaleNumber("vi", 12500), "12.500");
    assert.equal(formatLocalePercent("en", 0.75), "75%");
    assert.equal(formatLocalePercent("vi", 0.75), "75%");

    const sampleIso = "2026-11-24T00:00:00Z";
    assert.equal(formatLocaleDate("en", sampleIso), "24 Nov 2026");
    assert.match(formatLocaleDate("vi", sampleIso), /24/);
    assert.equal(formatLocaleDate("vi", "not-a-date", "medium", "Fallback"), "Fallback");
    assert.notEqual(formatLocaleDateTime("vi", "2026-11-24T10:42:00Z"), "Not set");
    assert.equal(formatLocaleDateTime("vi", null, undefined, "Chưa thiết lập"), "Chưa thiết lập");

    const epochMs = Date.parse("2020-10-13");
    assert.equal(formatLocaleDate("en", epochMs, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC", englishVariant: "US" }), "Oct 13, 2020");
    assert.match(formatLocaleDate("vi", epochMs, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC", englishVariant: "US" }), /13/);
    assert.equal(formatLocaleDate("en", 20800 * 86_400_000, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }), "13 Dec 2026");
    assert.notEqual(formatLocaleDateTime("en", epochMs), "Unavailable");
});

test("translateErrorMessage localizes known copy while keeping unknown details intact", () => {
    assert.equal(translateErrorMessage("vi", "Enter your email."), "Nhập email.");
    assert.equal(translateErrorMessage("en", "Enter your email."), "Enter your email.");
    assert.equal(translateErrorMessage("vi", "PRJ-42: custom backend trace"), "PRJ-42: custom backend trace");
});

test("messages.vi.js contains unique non-empty Vietnamese strings for every static t() key", () => {
    const srcRoot = path.resolve(import.meta.dirname, "../src");
    const dictPath = path.resolve(srcRoot, "features/appearance/messages.vi.js");
    const dictSource = fs.readFileSync(dictPath, "utf8");
    const seenKeys = new Set();
    const duplicates = [];

    for (const line of dictSource.split("\n")) {
        const match = /^\s*"([^"]+)":/.exec(line);
        if (!match) continue;
        if (seenKeys.has(match[1])) duplicates.push(match[1]);
        seenKeys.add(match[1]);
    }
    assert.deepEqual(duplicates, [], `Duplicate keys found in messages.vi.js: ${duplicates.join(", ")}`);

    const missing = [];
    const literalPattern = /\bt\(\s*"([^"\\]+(?:\\.[^"\\]*)*)"/g;
    for (const file of walkSourceFiles(srcRoot)) {
        const content = fs.readFileSync(file, "utf8");
        let match;
        while ((match = literalPattern.exec(content))) {
            const key = match[1].replace(/\\"/g, "\"").replace(/\\n/g, "\n");
            const curly = key.replace(/'/g, "\u2019").replace(/\.\.\./g, "\u2026");
            const resolved = Object.hasOwn(vietnamese, key)
                ? vietnamese[key]
                : (Object.hasOwn(vietnamese, curly) ? vietnamese[curly] : null);
            if (typeof resolved !== "string" || resolved.trim().length === 0) {
                missing.push(`${path.relative(srcRoot, file)} -> ${key}`);
            }
        }
    }
    assert.deepEqual(missing, [], `Missing Vietnamese dictionary entries:\n${missing.join("\n")}`);
});
