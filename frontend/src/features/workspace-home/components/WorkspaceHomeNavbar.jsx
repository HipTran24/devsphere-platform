import styles from "../styles/WorkspaceHomeNavbar.module.css";
import Link from "next/link";
import WorkspaceAccountDropdown from "./WorkspaceAccountDropdown";

export default function WorkspaceHomeNavbar({ onSetupPage = false }) {
    const homePrefix = onSetupPage ? "/workspace-home" : "";

    return (
        <header className={styles.header}>
            <nav className={onSetupPage ? `${styles.navbar} ${styles.setupNavbar}` : styles.navbar} aria-label="Main navigation">
                <Link href="/workspace-home" className="devsphere-brand" aria-label="DevSphere Workspace Home">
                    <span className="devsphere-logo-frame" aria-hidden="true" />
                    <span>DEVSPHERE</span>
                </Link>
                <ul className={styles.navLinks}>
                    <li>
                        <Link href="/workspace-home" className={styles.navLink}>
                            Home
                        </Link>
                    </li>

                    <li>
                        <a href={`${homePrefix}#my-workspaces`} className={styles.navLink}>Workspaces</a>
                    </li>
                    <li>
                        <a href={`${homePrefix}#invitations`} className={styles.navLink}>Invitations</a>
                    </li>

                    <li>
                        <a href={`${homePrefix}#lien-he`} className={styles.navLink}>
                            Contact
                        </a>
                    </li>
                </ul>

                <WorkspaceAccountDropdown notificationsHref={`${homePrefix}#notifications`} />
            </nav>
        </header>
    );
}
