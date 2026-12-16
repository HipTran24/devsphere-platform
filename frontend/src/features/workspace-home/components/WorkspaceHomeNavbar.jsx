"use client";

import styles from "../styles/WorkspaceHomeNavbar.module.css";
import Link from "next/link";
import BrandMark from "../../../components/ui/BrandMark";
import WorkspaceAccountDropdown from "./WorkspaceAccountDropdown";
import { useLocale } from "../../appearance/LocaleProvider";

export default function WorkspaceHomeNavbar({ onSetupPage = false }) {
    const { t } = useLocale();
    const homePrefix = onSetupPage ? "/workspace-home" : "";

    return (
        <header className={styles.header}>
            <nav className={onSetupPage ? `${styles.navbar} ${styles.setupNavbar}` : styles.navbar} aria-label={t("Main navigation")}>
                <Link href="/workspace-home" className="devsphere-brand" aria-label={t("DevSphere Workspace Home")}>
                    <BrandMark />
                    <span>DEVSPHERE</span>
                </Link>
                <ul className={styles.navLinks}>
                    <li>
                        <Link href="/workspace-home" className={styles.navLink}>
                            {t("Home")}
                        </Link>
                    </li>

                    <li>
                        <a href={`${homePrefix}#my-workspaces`} className={styles.navLink}>{t("Workspaces")}</a>
                    </li>
                    <li>
                        <a href={`${homePrefix}#invitations`} className={styles.navLink}>{t("Invitations")}</a>
                    </li>

                    <li>
                        <a href={`${homePrefix}#lien-he`} className={styles.navLink}>
                            {t("Contact")}
                        </a>
                    </li>
                </ul>

                <WorkspaceAccountDropdown notificationsHref={`${homePrefix}#notifications`} />
            </nav>
        </header>
    );
}
