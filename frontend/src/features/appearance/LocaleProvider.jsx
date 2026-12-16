"use client";

import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { defaultLocale, localeEvent, localeKey, normalizeLocale, translate } from "./locale";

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

const readLocale = () => normalizeLocale(document.documentElement.lang);
const readServerLocale = () => defaultLocale;
const LocaleContext = createContext(null);

export function LocaleProvider({ children }) {
    const locale = useSyncExternalStore(subscribe, readLocale, readServerLocale);
    const value = useMemo(() => ({
        locale,
        setLocale,
        t: (message, values) => translate(locale, message, values),
    }), [locale]);
    return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
    return useContext(LocaleContext);
}
