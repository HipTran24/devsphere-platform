"use client";

import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import {
    defaultLocale,
    formatLocaleDate,
    formatLocaleDateRange,
    formatLocaleDateTime,
    formatLocaleNumber,
    formatLocalePercent,
    localeEvent,
    localeKey,
    normalizeLocale,
    translate,
    translateErrorMessage,
} from "./locale";

function subscribe(onChange) {
    function syncStorage(event) {
        if (event.storageArea !== window.localStorage || (event.key !== localeKey && event.key !== null)) return;
        document.documentElement.lang = normalizeLocale(event.newValue);
        onChange();
    }

    window.addEventListener("storage", syncStorage);
    window.addEventListener(localeEvent, onChange);
    return () => {
        window.removeEventListener("storage", syncStorage);
        window.removeEventListener(localeEvent, onChange);
    };
}

function setLocale(value) {
    const locale = normalizeLocale(value);
    document.documentElement.lang = locale;
    try { localStorage.setItem(localeKey, locale); } catch {}
    window.dispatchEvent(new Event(localeEvent));
}

function createLocaleApi(locale) {
    return {
        locale,
        setLocale,
        t: (message, values) => translate(locale, message, values),
        formatDate: (value, options, fallback) => formatLocaleDate(locale, value, options, fallback),
        formatDateTime: (value, options, fallback) => formatLocaleDateTime(locale, value, options, fallback),
        formatDateRange: (start, end, options) => formatLocaleDateRange(locale, start, end, options),
        formatNumber: (value, options) => formatLocaleNumber(locale, value, options),
        formatPercent: (ratio, maxDigits) => formatLocalePercent(locale, ratio, maxDigits),
        translateError: (error, fallback) => translateErrorMessage(locale, error, fallback),
    };
}

const defaultLocaleApi = createLocaleApi(defaultLocale);
const readLocale = () => normalizeLocale(document.documentElement.lang);
const readServerLocale = () => defaultLocale;
const LocaleContext = createContext(defaultLocaleApi);

export function LocaleProvider({ children }) {
    const locale = useSyncExternalStore(subscribe, readLocale, readServerLocale);
    const value = useMemo(() => createLocaleApi(locale), [locale]);
    return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
    return useContext(LocaleContext) ?? defaultLocaleApi;
}
