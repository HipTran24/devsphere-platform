"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { useLocale } from "../../features/appearance/LocaleProvider";
import styles from "./EdgeDetailDrawer.module.css";

export function EdgeDetailStage({ open = false, wide = false, className = "", children }) {
    return (
        <div
            className={[styles.stage, className].filter(Boolean).join(" ")}
            data-edge-stage="true"
            data-open={open ? "true" : "false"}
        >
            <div className={styles.centerColumn} data-wide={wide ? "true" : "false"}>
                {children}
            </div>
        </div>
    );
}

export default function EdgeDetailDrawer({
    open,
    onClose,
    badge,
    caption,
    ariaLabel = "Details panel",
    topOffset,
    children,
}) {
    const { t } = useLocale();

    useEffect(() => {
        if (!open || !onClose) return undefined;
        function handleKeyDown(event) {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (document.querySelector("dialog[open]")) return;
            onClose();
        }
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [open, onClose]);

    if (!open) return null;

    const inlineStyle = topOffset ? { "--edge-topbar-offset": topOffset } : undefined;

    return (
        <>
            <div
                className={styles.backdrop}
                style={inlineStyle}
                aria-hidden="true"
                onClick={onClose}
            />
            <aside
                className={styles.drawer}
                style={inlineStyle}
                aria-label={t(ariaLabel)}
            >
                <div className={styles.drawerHeader}>
                    <div className={styles.drawerHeaderMeta}>
                        {badge && <span className={styles.drawerBadge}>{badge}</span>}
                        {caption && <span className={styles.drawerCaption}>{caption}</span>}
                    </div>
                    {onClose && (
                        <button
                            type="button"
                            className={styles.closeButton}
                            onClick={onClose}
                            aria-label={t("Close details")}
                            title={t("Close details")}
                        >
                            <X size={16} aria-hidden="true" />
                        </button>
                    )}
                </div>
                <div className={styles.drawerBody}>
                    {children}
                </div>
            </aside>
        </>
    );
}
