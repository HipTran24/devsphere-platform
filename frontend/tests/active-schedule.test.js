import test from "node:test";
import assert from "node:assert/strict";
import {
    activeScheduleAxis, browserScheduleTimeZone, filterScheduleEntries, scheduleBar, scheduleDate, scheduleRole, scheduleStatus,
} from "../src/features/project/gantt/active-schedule.js";
import {
    DEFAULT_PROJECT_TIMEZONE,
    PROJECT_TIMEZONE_PRESETS,
    normalizeProjectTimezone,
    projectTimezoneOptions,
    resolveDefaultProjectTimezone,
} from "../src/lib/project-timezones.js";

const entries = [
    { title: "Prepare", itemKey: "DEV-1", status: "TO_DO", frozen: false, startAt: "2026-12-11T07:00:00Z", finishAt: "2026-12-11T11:00:00Z" },
    { title: "Ship", itemKey: "DEV-2", status: "DONE", frozen: true, startAt: "2026-12-13T07:00:00Z", finishAt: "2026-12-13T07:00:00Z" },
];

test("schedule access resolves multiple roles while requiring PM or Developer", () => {
    assert.equal(scheduleRole(["ADMIN", "CLIENT", "VIEWER"]), null);
    assert.equal(scheduleRole(["CLIENT", "DEVELOPER"]), "DEVELOPER");
    assert.equal(scheduleRole(["DEVELOPER", "PM"]), "PM");
});

test("time scale preserves overlap and separates simultaneous tasks from bands", () => {
    const axis = activeScheduleAxis(entries);
    const first = scheduleBar(entries[0], axis);
    const second = scheduleBar(entries[1], axis);
    assert.equal(axis.ticks.length, 5);
    assert.ok(first.left >= 0 && first.width > 0 && first.left + first.width < second.left);
    assert.equal(first.point, false);
    assert.equal(second.point, true);
    assert.equal(second.width, 0);
    assert.ok(second.left < 100);
    assert.ok(activeScheduleAxis([entries[1]]).width > 0);
    assert.equal(activeScheduleAxis([{ startAt: "unknown", finishAt: "unknown" }]), null);
});

test("filters preserve actual dates and match task keys and names", () => {
    assert.deepEqual(filterScheduleEntries(entries, "FROZEN", "  SHIP "), [entries[1]]);
    assert.deepEqual(filterScheduleEntries(entries, "TO_DO", "dev-1"), [entries[0]]);
    assert.deepEqual(filterScheduleEntries(entries, "IN_REVIEW", ""), []);
    assert.equal(scheduleStatus("DONE"), "Done");
    assert.equal(scheduleStatus("UNRECOGNIZED"), "Unknown");
});

test("invalid browser timezone safely falls back to explicitly selectable UTC", () => {
    const zone = browserScheduleTimeZone("Invalid/Test");
    const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
    assert.equal(zone, "UTC");
    assert.equal(scheduleDate(entries[0].startAt, formatter), "07:00");
    assert.equal(scheduleDate(null, formatter), "Unavailable");
});

test("project timezone presets normalize legacy Asia/Saigon alias and preserve custom canonical zones", () => {
    assert.equal(normalizeProjectTimezone("Asia/Saigon"), "Asia/Ho_Chi_Minh");
    assert.equal(normalizeProjectTimezone("  Etc/UTC "), "UTC");
    assert.equal(resolveDefaultProjectTimezone("Asia/Saigon"), "Asia/Ho_Chi_Minh");
    assert.equal(resolveDefaultProjectTimezone("UTC"), "UTC");
    assert.equal(resolveDefaultProjectTimezone("Invalid/Zone"), DEFAULT_PROJECT_TIMEZONE);
    assert.equal(projectTimezoneOptions("Asia/Saigon"), PROJECT_TIMEZONE_PRESETS);
    const extended = projectTimezoneOptions("Europe/Amsterdam");
    assert.equal(extended[0].value, "Europe/Amsterdam");
    assert.equal(extended.length, PROJECT_TIMEZONE_PRESETS.length + 1);
});
