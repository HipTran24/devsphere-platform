"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, GitFork, Languages, Shield, UserRound } from 'lucide-react';
import BrandMark from '../../components/ui/BrandMark';
import { useLocale } from '../appearance/LocaleProvider';
import RequireSession from '../auth/components/RequireSession';
import { useAuth } from '../auth/components/AuthProvider';
import WorkspaceAccountDropdown from '../workspace-home/components/WorkspaceAccountDropdown';
import styles from './Account.module.css';

const sections = [
    ['/account/profile', 'Profile', UserRound],
    ['/account/security', 'Security', Shield],
    ['/account/github', 'GitHub identity', GitFork],
    ['/account/language', 'Language', Languages],
    ['/notifications', 'Notifications', Bell],
];

export default function AccountShell({ children }) {
    const pathname = usePathname();
    const { session } = useAuth();
    const { t } = useLocale();
    const localSettings = pathname === '/account/language';
    return <RequireSession>
        <div className={styles.shell}>
            <header className={styles.header}>
                <Link href="/workspace-home" className={styles.brand}><BrandMark /><span>DevSphere</span></Link>
                <div className={styles.headerActions}><Link href="/workspace-home">{t('Workspace home')}</Link><WorkspaceAccountDropdown notificationsHref="/workspace-home#notifications" /></div>
            </header>
            <div className={styles.layout}>
                <aside className={styles.sidebar}>
                    <p className={styles.menuTitle}>{t('Your account')}</p>
                    <nav aria-label={t('Account settings')}>{sections.map(([href, label, Icon]) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}><Icon size={17} aria-hidden="true" />{t(label)}</Link>)}</nav>
                </aside>
                <main id="main-content" tabIndex={-1} className={styles.main}>
                    {session?.isReal || localSettings ? <div key={session?.user?.id || session?.user?.userId}>{children}</div> : <section className={styles.panel}>
                        <h1>{t('Account settings need a real session')}</h1>
                        <p>{t('This preview has no server profile, active sessions or notification inbox.')}</p>
                        <Link href="/workspace-home">{t('Return to workspace home')}</Link>
                    </section>}
                </main>
            </div>
        </div>
    </RequireSession>;
}
