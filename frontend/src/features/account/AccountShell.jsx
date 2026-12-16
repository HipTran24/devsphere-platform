"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, GitFork, Shield, UserRound } from 'lucide-react';
import RequireSession from '../auth/components/RequireSession';
import { useAuth } from '../auth/components/AuthProvider';
import WorkspaceAccountDropdown from '../workspace-home/components/WorkspaceAccountDropdown';
import styles from './Account.module.css';

const sections = [
    ['/account/profile', 'Profile', UserRound],
    ['/account/security', 'Security', Shield],
    ['/account/github', 'GitHub identity', GitFork],
    ['/notifications', 'Notifications', Bell],
];

export default function AccountShell({ children }) {
    const pathname = usePathname();
    const { session } = useAuth();
    return <RequireSession>
        <div className={styles.shell}>
            <header className={styles.header}>
                <Link href="/workspace-home" className={styles.brand}>DEVSPHERE</Link>
                <div className={styles.headerActions}><Link href="/workspace-home">Workspace home</Link><WorkspaceAccountDropdown /></div>
            </header>
            <div className={styles.layout}>
                <aside className={styles.sidebar}>
                    <p className={styles.menuTitle}>Your account</p>
                    <nav aria-label="Account settings">{sections.map(([href, label, Icon]) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}><Icon size={17} aria-hidden="true" />{label}</Link>)}</nav>
                </aside>
                <main id="main-content" className={styles.main}>
                    {session?.isReal ? <div key={session.user?.id || session.user?.userId}>{children}</div> : <section className={styles.panel}><h1>Account settings need a real session</h1><p>This preview has no server profile, active sessions or notification inbox.</p><Link href="/workspace-home">Return to workspace home</Link></section>}
                </main>
            </div>
        </div>
    </RequireSession>;
}
