import vietnamese from "./messages.vi.js";

export const localeKey = "devsphere.locale";
export const localeEvent = "devsphere:locale";
export const defaultLocale = "en";

const formatterCache = new Map();

export function normalizeLocale(value) {
    return value === "vi" ? "vi" : defaultLocale;
}

export const localeBootstrap = `try { if (localStorage.getItem("${localeKey}") === "vi") document.documentElement.lang = "vi"; } catch {}`;

function lookupVietnamese(message) {
    if (typeof message !== "string") return message;
    if (Object.hasOwn(vietnamese, message)) return vietnamese[message];
    const normalized = message
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/\u2026/g, "...");
    if (normalized !== message && Object.hasOwn(vietnamese, normalized)) {
        return vietnamese[normalized];
    }
    const curly = message
        .replace(/'/g, "\u2019")
        .replace(/\.\.\./g, "\u2026");
    if (curly !== message && Object.hasOwn(vietnamese, curly)) {
        return vietnamese[curly];
    }
    return message;
}

export function translate(locale, message, values) {
    const text = locale === "vi" ? lookupVietnamese(message) : message;
    if (!values || typeof text !== "string") return text;
    return text.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);
}

function toEpochMs(value) {
    if (typeof value === "number") return value;
    if (value instanceof Date) return value.getTime();
    return Date.parse(value);
}

function getDateFormatter(locale, options) {
    const { englishVariant, ...intlOptions } = options ?? {};
    const langTag = locale === "vi" ? "vi-VN" : (englishVariant === "US" ? "en-US" : "en-GB");
    const cacheKey = `dt:${langTag}:${JSON.stringify(intlOptions)}`;
    let formatter = formatterCache.get(cacheKey);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat(langTag, intlOptions);
        formatterCache.set(cacheKey, formatter);
    }
    return formatter;
}

function getNumberFormatter(locale, options = {}) {
    const langTag = locale === "vi" ? "vi-VN" : "en-US";
    const cacheKey = `num:${langTag}:${JSON.stringify(options)}`;
    let formatter = formatterCache.get(cacheKey);
    if (!formatter) {
        formatter = new Intl.NumberFormat(langTag, options);
        formatterCache.set(cacheKey, formatter);
    }
    return formatter;
}

function resolveDateOptions(options, fallbackOptions) {
    if (options && typeof options === "object") return options;
    if (typeof options === "string") return { dateStyle: options, timeZone: "UTC" };
    return fallbackOptions;
}

export function formatLocaleDate(locale, value, options, fallback) {
    if (value == null || value === "") return fallback !== undefined ? fallback : translate(locale, "Not set");
    const parsed = toEpochMs(value);
    if (!Number.isFinite(parsed)) return fallback !== undefined ? fallback : String(value);
    return getDateFormatter(locale, resolveDateOptions(options, { dateStyle: "medium", timeZone: "UTC" })).format(parsed);
}

export function formatLocaleDateTime(locale, value, options, fallback) {
    if (value == null || value === "") return fallback !== undefined ? fallback : translate(locale, "Unavailable");
    const parsed = toEpochMs(value);
    if (!Number.isFinite(parsed)) return fallback !== undefined ? fallback : String(value);
    return getDateFormatter(locale, resolveDateOptions(options, { dateStyle: "medium", timeStyle: "short" })).format(parsed);
}

export function formatLocaleDateRange(locale, start, end, options = { month: "short", day: "numeric", timeZone: "UTC" }) {
    const s = toEpochMs(start);
    const e = toEpochMs(end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) return "";
    return getDateFormatter(locale, options).formatRange(s, e);
}

export function formatLocaleNumber(locale, value, options = {}) {
    const num = Number(value);
    if (!Number.isFinite(num)) return "0";
    return getNumberFormatter(locale, options).format(num);
}

export function formatLocalePercent(locale, ratio, maxDigits = 1) {
    const num = Number(ratio);
    if (!Number.isFinite(num)) return formatLocaleNumber(locale, 0, { style: "percent", maximumFractionDigits: maxDigits });
    return getNumberFormatter(locale, { style: "percent", maximumFractionDigits: maxDigits }).format(num);
}

const HTTP_CODE_MESSAGES = {
    400: "The request could not be completed. Check your input and try again.",
    401: "Your session has expired. Sign in again.",
    403: "You do not have permission to perform this action.",
    404: "The requested item was not found.",
    409: "This record changed. Refresh and try again.",
    423: "Account locked. Contact your administrator.",
    429: "Too many attempts. Please try later.",
    500: "Server error. Please try again.",
    503: "Service unavailable. Please try again.",
};

export function translateErrorMessage(locale, error, fallback = "Unable to load this information.") {
    if (!error) return translate(locale, fallback);
    if (typeof error === "string") return translate(locale, error);
    const raw = error.message || error.detail || error.title || "";
    if (raw) {
        const translated = translate(locale, raw);
        if (translated !== raw || locale !== "vi") return translated;
    }
    const status = Number(error.status);
    if (Number.isFinite(status) && HTTP_CODE_MESSAGES[status]) {
        return translate(locale, HTTP_CODE_MESSAGES[status]);
    }
    return raw || translate(locale, fallback);
}
