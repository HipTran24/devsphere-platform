"use client";

import { useLocale } from "./LocaleProvider";
import { Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { normalizeTheme, themeEvent, themeKey } from "./theme";
import styles from "./ThemeControl.module.css";

let inlineCount = 0;
const inlineListeners = new Set();

function notifyInlineListeners() {
    for (const listener of inlineListeners) listener();
}

function subscribeInline(onChange) {
    inlineListeners.add(onChange);
    return () => inlineListeners.delete(onChange);
}

function subscribe(onChange) {
    const update = (event) => {
        if (event.type === "storage") {
            if (event.key !== null && event.key !== themeKey) return;
            document.documentElement.dataset.theme = normalizeTheme(event.newValue);
        }
        onChange();
    };
    window.addEventListener("storage", update);
    window.addEventListener(themeEvent, update);
    return () => {
        window.removeEventListener("storage", update);
        window.removeEventListener(themeEvent, update);
    };
}

export default function ThemeControl({ inline = false, className = "" }) {
    const { t } = useLocale();
    const theme = useSyncExternalStore(subscribe,
        () => normalizeTheme(document.documentElement.dataset.theme), () => "dark");
    const activeInlineCount = useSyncExternalStore(subscribeInline, () => inlineCount, () => 0);

    useEffect(() => {
        if (!inline) return undefined;
        inlineCount += 1;
        notifyInlineListeners();
        return () => {
            inlineCount = Math.max(0, inlineCount - 1);
            notifyInlineListeners();
        };
    }, [inline]);

    if (!inline && activeInlineCount > 0) return null;

    const light = theme === "light";
    const Icon = light ? Sun : Moon;
    const buttonClass = [inline ? styles.inlineControl : styles.control, className].filter(Boolean).join(" ");

    function toggle() {
        const next = light ? "dark" : "light";
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem(themeKey, next); } catch {}
        window.dispatchEvent(new Event(themeEvent));
    }

    return <button type="button" className={buttonClass} onClick={toggle}
        aria-label={t("Light appearance")} aria-pressed={light} title={t(light ? "Switch to dark mode" : "Switch to light mode")}>
        <Icon aria-hidden="true" size={inline ? 16 : 17} />
    </button>;
}
