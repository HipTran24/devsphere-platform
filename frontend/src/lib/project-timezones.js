export const DEFAULT_PROJECT_TIMEZONE = "Asia/Ho_Chi_Minh";

export const PROJECT_TIMEZONE_PRESETS = Object.freeze([
    { value: "Asia/Ho_Chi_Minh", label: "Asia/Ho_Chi_Minh (UTC+07:00)" },
    { value: "UTC", label: "UTC (UTC+00:00)" },
    { value: "Asia/Bangkok", label: "Asia/Bangkok (UTC+07:00)" },
    { value: "Asia/Jakarta", label: "Asia/Jakarta (UTC+07:00)" },
    { value: "Asia/Singapore", label: "Asia/Singapore (UTC+08:00)" },
    { value: "Asia/Manila", label: "Asia/Manila (UTC+08:00)" },
    { value: "Asia/Hong_Kong", label: "Asia/Hong_Kong (UTC+08:00)" },
    { value: "Asia/Shanghai", label: "Asia/Shanghai (UTC+08:00)" },
    { value: "Asia/Taipei", label: "Asia/Taipei (UTC+08:00)" },
    { value: "Asia/Seoul", label: "Asia/Seoul (UTC+09:00)" },
    { value: "Asia/Tokyo", label: "Asia/Tokyo (UTC+09:00)" },
    { value: "Asia/Kolkata", label: "Asia/Kolkata (UTC+05:30)" },
    { value: "Asia/Dubai", label: "Asia/Dubai (UTC+04:00)" },
    { value: "Australia/Sydney", label: "Australia/Sydney (UTC+10:00/+11:00)" },
    { value: "Europe/London", label: "Europe/London (UTC+00:00/+01:00)" },
    { value: "Europe/Berlin", label: "Europe/Berlin (UTC+01:00/+02:00)" },
    { value: "Europe/Paris", label: "Europe/Paris (UTC+01:00/+02:00)" },
    { value: "America/New_York", label: "America/New_York (UTC-05:00/-04:00)" },
    { value: "America/Chicago", label: "America/Chicago (UTC-06:00/-05:00)" },
    { value: "America/Denver", label: "America/Denver (UTC-07:00/-06:00)" },
    { value: "America/Los_Angeles", label: "America/Los_Angeles (UTC-08:00/-07:00)" },
    { value: "America/Sao_Paulo", label: "America/Sao_Paulo (UTC-03:00)" },
]);

const PRESET_VALUES = new Set(PROJECT_TIMEZONE_PRESETS.map((option) => option.value));

const LEGACY_TIMEZONE_ALIASES = Object.freeze({
    "Asia/Saigon": "Asia/Ho_Chi_Minh",
    "Asia/Calcutta": "Asia/Kolkata",
    "Asia/Chongqing": "Asia/Shanghai",
    "Asia/Chungking": "Asia/Shanghai",
    "Asia/Harbin": "Asia/Shanghai",
    "Asia/Ujung_Pandang": "Asia/Jakarta",
    "Australia/ACT": "Australia/Sydney",
    "Australia/NSW": "Australia/Sydney",
    "Etc/GMT": "UTC",
    "Etc/GMT+0": "UTC",
    "Etc/GMT-0": "UTC",
    "Etc/GMT0": "UTC",
    "Etc/Greenwich": "UTC",
    "Etc/UCT": "UTC",
    "Etc/UTC": "UTC",
    "Etc/Universal": "UTC",
    "Etc/Zulu": "UTC",
    GMT: "UTC",
    "US/Central": "America/Chicago",
    "US/Eastern": "America/New_York",
    "US/Mountain": "America/Denver",
    "US/Pacific": "America/Los_Angeles",
});

export function normalizeProjectTimezone(rawTimezone) {
    const trimmed = typeof rawTimezone === "string" ? rawTimezone.trim() : "";
    if (!trimmed) return "";
    return Object.hasOwn(LEGACY_TIMEZONE_ALIASES, trimmed)
        ? LEGACY_TIMEZONE_ALIASES[trimmed]
        : trimmed;
}

export function resolveDefaultProjectTimezone(detectedTimezone) {
    const candidate = detectedTimezone !== undefined
        ? detectedTimezone
        : (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "");
    const normalized = normalizeProjectTimezone(candidate);
    return PRESET_VALUES.has(normalized) ? normalized : DEFAULT_PROJECT_TIMEZONE;
}

export function projectTimezoneOptions(currentTimezone) {
    const normalized = normalizeProjectTimezone(currentTimezone);
    if (!normalized || PRESET_VALUES.has(normalized)) {
        return PROJECT_TIMEZONE_PRESETS;
    }
    return [{ value: normalized, label: normalized }, ...PROJECT_TIMEZONE_PRESETS];
}
