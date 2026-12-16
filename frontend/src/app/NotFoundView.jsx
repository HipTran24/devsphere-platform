"use client";

import Link from "next/link";
import { useLocale } from "../features/appearance/LocaleProvider";
import uiStyles from "../components/ui/UiStates.module.css";
import styles from "./StatePages.module.css";

export default function NotFoundView() {
    const { t } = useLocale();
    return (
        <main id="main-content" tabIndex={-1} className={styles.page}>
            <section className={`${styles.panel} ${styles.notFoundCard}`} aria-labelledby="not-found-title">
                <span className={styles.statusBadge}>{t("Error 404")}</span>
                <h1 id="not-found-title">{t("Page not found")}</h1>
                <p>
                    {t("The page you requested doesn’t exist or may have been moved. Choose a destination below to continue.")}
                </p>
                <nav className={styles.navLinks} aria-label={t("Recovery links")}>
                    <Link href="/workspaces" className={uiStyles.primaryAction}>
                        {t("My Workspaces")}
                    </Link>
                    <Link href="/workspace-home" className={uiStyles.secondaryAction}>
                        {t("Workspace Home")}
                    </Link>
                    <Link href="/login" className={uiStyles.secondaryAction}>
                        {t("Sign In")}
                    </Link>
                </nav>
            </section>
        </main>
    );
}
