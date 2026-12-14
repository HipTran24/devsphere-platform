import styles from "../styles/WorkspaceHomeNavbar.module.css";
import Link from "next/link";
import WorkspaceAccountDropdown from "./WorkspaceAccountDropdown";

export default function WorkspaceHomeNavbar({ onSetupPage = false }) {
    const homePrefix = onSetupPage ? "/workspace-home" : "";

    return (
        <header className={styles.header}>
            <nav className={onSetupPage ? `${styles.navbar} ${styles.setupNavbar}` : styles.navbar} aria-label="Main navigation">
                <div className="devsphere-brand">
                    <span className="devsphere-logo-frame" aria-hidden="true" />
                    <span>DEVSPHERE</span>
                </div>
                <ul className={styles.navLinks}>
                    <li>
                        <Link href="/workspace-home" className={styles.navLink}>
                            Home
                        </Link>
                    </li>

                    <li>
                        <a href={`${homePrefix}#gioi-thieu`} className={styles.navLink}>About</a>
                    </li>
                    <li>
                        <a href={`${homePrefix}#huong-dan`} className={styles.navLink}>Instructions</a>
                    </li>

                    <li>
                        <a href="#lien-he" className={styles.navLink}>
                            Contact
                        </a>
                    </li>
                </ul>

                <WorkspaceAccountDropdown notificationsHref={`${homePrefix}#notifications`} />
            </nav>
        </header>
    );
}
