"use client";

import { useLocale } from "./LocaleProvider";
import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { normalizeTheme, themeEvent, themeKey } from "./theme";
import styles from "./ThemeControl.module.css";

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

export default function ThemeControl() {
    const { t } = useLocale();
    const theme = useSyncExternalStore(subscribe,
        () => normalizeTheme(document.documentElement.dataset.theme), () => "dark");
    const light = theme === "light";
    const Icon = light ? Sun : Moon;

    function toggle() {
        const next = light ? "dark" : "light";
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem(themeKey, next); } catch {}
        window.dispatchEvent(new Event(themeEvent));
    }

    return <button type="button" className={styles.control} onClick={toggle}
        aria-label={t("Light appearance")} aria-pressed={light} title={t(light ? "Switch to dark mode" : "Switch to light mode")}>
        <Icon aria-hidden="true" size={17} />
    </button>;
}
