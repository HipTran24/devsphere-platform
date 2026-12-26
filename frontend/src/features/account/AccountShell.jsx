"use client";

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ArrowLeft, Bell, GitFork, Languages, LogOut, Shield, Sparkles, UserRound } from 'lucide-react';
import ThemeControl from '../appearance/ThemeControl';
import BrandMark from '../../components/ui/BrandMark';
import { useLocale } from '../appearance/LocaleProvider';
import RequireSession from '../auth/components/RequireSession';
import { useAuth } from '../auth/components/AuthProvider';
import { isSystemAdminSession } from '../auth/sign-in-destination';
import WorkspaceAccountDropdown from '../workspace-home/components/WorkspaceAccountDropdown';
import styles from './Account.module.css';

const userSections = [
    ['/account/profile', 'Profile', UserRound],
    ['/account/security', 'Security', Shield],
    ['/account/github', 'GitHub identity', GitFork],
    ['/account/ai', 'AI provider', Sparkles],
    ['/account/language', 'Language', Languages],
    ['/notifications', 'Notifications', Bell],
];

const adminSections = [
    ['/account/profile', 'Profile', UserRound],
    ['/account/security', 'Security', Shield],
    ['/account/ai', 'AI provider', Sparkles],
    ['/account/language', 'Language', Languages],
];

export default function AccountShell({ children }) {
    const pathname = usePathname();
    const router = useRouter();
    const { session, logout } = useAuth();
    const { t } = useLocale();
    const isAdmin = isSystemAdminSession(session);
    const localSettings = pathname === '/account/language';
    const workspaceOnlyRoute = pathname === '/account/github' || pathname === '/notifications';
    const sections = isAdmin ? adminSections : userSections;
    const homeHref = isAdmin ? '/admin' : '/workspace-home';
    const homeLabel = isAdmin ? t('Administration') : t('Workspace home');

    useEffect(() => {
        if (isAdmin && workspaceOnlyRoute) router.replace('/admin');
    }, [isAdmin, router, workspaceOnlyRoute]);

    async function handleAdminSignOut() {
        await logout();
        router.replace('/login');
    }

    if (isAdmin && workspaceOnlyRoute) return null;

    return <RequireSession allowAdmin>
        <div className={styles.shell}>
            <header className={styles.header}>
                <Link href={homeHref} className={styles.brand}><BrandMark /><span>DevSphere</span></Link>
                <div className={styles.headerActions}>
                    <Link href={homeHref}><ArrowLeft size={15} aria-hidden="true" style={{ verticalAlign: '-2px', marginInlineEnd: 6 }} />{homeLabel}</Link>
                    <ThemeControl inline />
                    {isAdmin ? (
                        <button type="button" onClick={handleAdminSignOut} className={styles.signOutButton} style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px',
                            borderRadius: 8, border: '1px solid var(--line-subtle)', background: 'var(--surface-panel)',
                            color: 'var(--text-main)', cursor: 'pointer', font: 'inherit', fontSize: 13, fontWeight: 600,
                        }}>
                            <LogOut size={15} aria-hidden="true" />{t('Sign out')}
                        </button>
                    ) : (
                        <WorkspaceAccountDropdown notificationsHref="/workspace-home#notifications" />
                    )}
                </div>
            </header>
            <div className={styles.layout}>
                <aside className={styles.sidebar}>
                    <p className={styles.menuTitle}>{t(isAdmin ? 'Administrator account' : 'Your account')}</p>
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
