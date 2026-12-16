"use client";

import Link from "next/link";
import { useLocale } from "../../features/appearance/LocaleProvider";
import styles from "./UiStates.module.css";

export default function EmptyState({
    icon: Icon,
    title,
    description,
    actionLabel,
    actionHref,
    onAction,
    compact = false,
    headingLevel = "h2",
    className = "",
}) {
    const { t } = useLocale();
    const Heading = headingLevel === "h1" ? "h1" : headingLevel === "h3" ? "h3" : "h2";

    return (
        <div
            className={`${styles.stateCard} ${styles.emptyCard} ${compact ? styles.stateCardCompact : ""} ${className}`.trim()}
            role="status"
            aria-live="polite"
        >
            {Icon && (
                <span className={styles.stateIconWrap} aria-hidden="true">
                    <Icon size={compact ? 18 : 22} strokeWidth={1.6} />
                </span>
            )}
            {title && <Heading className={styles.stateTitle}>{t(title)}</Heading>}
            {description && <p className={styles.stateMessage}>{t(description)}</p>}
            {actionLabel && (actionHref || onAction) && (
                <div className={styles.stateActions}>
                    {actionHref ? <Link className={styles.primaryAction} href={actionHref}>{t(actionLabel)}</Link>
                        : <button type="button" className={styles.primaryAction} onClick={onAction}>{t(actionLabel)}</button>}
                </div>
            )}
        </div>
    );
}
