import vietnamese from "./messages.vi.js";

export const localeKey = "devsphere.locale";
export const localeEvent = "devsphere:locale";
export const defaultLocale = "en";

export function normalizeLocale(value) {
    return value === "vi" ? "vi" : defaultLocale;
}

export const localeBootstrap = `try { if (localStorage.getItem("${localeKey}") === "vi") document.documentElement.lang = "vi"; } catch {}`;

export function translate(locale, message, values) {
    const text = locale === "vi" && Object.hasOwn(vietnamese, message) ? vietnamese[message] : message;
    if (!values || typeof text !== "string") return text;
    return text.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);
}
