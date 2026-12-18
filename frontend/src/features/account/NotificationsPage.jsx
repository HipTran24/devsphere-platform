"use client";

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Bell, Check } from 'lucide-react';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import uiStyles from '../../components/ui/UiStates.module.css';
import AccountResource from './AccountResource';
import { accountDate } from './SecurityPage';
import { accountErrorMessage, getNotifications, markAllNotificationsRead, markNotificationRead, notificationPageSize, safeNotificationLink } from './account-api';
import { useAccountMounted, useAccountResource } from './useAccountResource';
import styles from './Account.module.css';
import { useAuth } from '../auth/components/AuthProvider';
import { useLocale } from '../appearance/LocaleProvider';
import useNotificationRealtime from './useNotificationRealtime';

export default function NotificationsPage() {
    const { session } = useAuth();
    const userId = session?.user?.id || session?.user?.userId;
    return <AccountInbox key={userId} userId={userId} />;
}

function AccountInbox({ userId }) {
    const { t } = useLocale();
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [revision, setRevision] = useState(0);
    const [denied, setDenied] = useState(null);
    const invalidate = useCallback(() => setRevision(value => value + 1), []);
    const deny = useCallback(error => setDenied(error), []);
    const realtime = useNotificationRealtime({ userId, enabled: !denied, onInvalidate: invalidate, onDenied: deny });
    return <><h1>{t("Notifications")}</h1><p className={styles.intro}>{t("Updates delivered to your account across your workspaces.")}</p>
        {!denied && realtime.status && <p className={styles.hint} role="status">{t(({
            connecting: 'Connecting live updates…', connected: 'Live updates connected', reconnecting: 'Reconnecting live updates…',
            offline: 'Checking for notifications periodically.',
        })[realtime.status])}</p>}
        {denied ? <ErrorState compact title={t('Notification access unavailable')} message={accountErrorMessage(denied)}
            retryLabel={t('Try again')} onRetry={() => setDenied(null)} /> : <>
        <div className={styles.filters} role="group" aria-label={t("Filter notifications")}><button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>{t("All notifications")}</button><button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>{t("Unread")}</button></div>
        <Inbox key={unreadOnly ? 'unread' : 'all'} revision={revision} unreadOnly={unreadOnly} onDenied={deny} onRefresh={realtime.reconnect} />
        </>}
    </>;
}

function Inbox({ unreadOnly, revision, onDenied, onRefresh }) {
    const [page, setPage] = useState(0);
    return <NotificationList key={page} page={page} setPage={setPage} unreadOnly={unreadOnly} revision={revision} onDenied={onDenied} onRefresh={onRefresh} />;
}

function NotificationList({ page, setPage, unreadOnly, revision, onDenied, onRefresh }) {
    const { t, locale, formatNumber } = useLocale();
    const loader = useCallback(options => getNotifications({ ...options, page, unreadOnly }), [page, unreadOnly]);
    const resource = useAccountResource(loader, { revision });
    const mounted = useAccountMounted();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [message, setMessage] = useState('');
    useEffect(() => {
        if ([401, 403, 404].includes(resource.error?.status)) onDenied(resource.error);
    }, [resource.error, onDenied]);
    async function markRead(id) {
        setBusy(true); setError(null); setMessage('');
        try {
            if (id) await markNotificationRead(id); else await markAllNotificationsRead();
            if (!mounted.current) return;
            setMessage(id ? 'Notification marked as read.' : 'All notifications marked as read.'); resource.reload();
        } catch (failure) { if (mounted.current) {
            if ([401, 403].includes(failure.status)) onDenied(failure); else setError(failure);
        } }
        finally { if (mounted.current) setBusy(false); }
    }
    return <section className={styles.inbox} aria-label={t("Notification inbox")}>
        <div className={styles.inboxHeader}><span>{t("Page {page}", { page: formatNumber(page + 1) })}</span><button type="button" disabled={busy || resource.loading || !resource.data?.some(item => !item.readAt)} onClick={() => markRead() }><Check size={16} aria-hidden="true" />{t("Mark all as read")}</button><button type="button" disabled={busy || resource.loading} onClick={() => { resource.reload(); onRefresh(); }}>{t("Refresh")}</button></div>
        {error && <p role="alert" className={styles.error}>{t(accountErrorMessage(error))}</p>}<p className={styles.success} role="status">{t(message)}</p>
        <AccountResource resource={resource}>{resource.data?.length === 0 ? <EmptyState icon={Bell} title={unreadOnly ? 'No unread notifications' : 'No notifications on this page'} description={unreadOnly ? 'New unread updates will appear here. Refresh to check again.' : 'New account updates will appear here when they arrive.'} /> : <ul className={styles.notifications}>{resource.data?.map(item => {
            const href = safeNotificationLink(item.deeplink);
            return <li key={item.id} className={!item.readAt ? styles.unread : undefined}>
                <span className={styles.notificationMarker} aria-hidden="true" />
                <article>
                    <span className={uiStyles.srOnly}>{t(item.readAt ? 'Read' : 'Unread')}</span>
                    <div className={styles.notificationTitle}>
                        <h2>{item.title}</h2><time dateTime={item.createdAt}>{accountDate(item.createdAt, locale)}</time>
                    </div>
                    <p>{item.body}</p>
                    <div className={styles.actions}>
                        {href && <Link href={href}>{t("View update")}</Link>}
                        {!item.readAt && <button type="button" disabled={busy} onClick={() => markRead(item.id)}>{t("Mark as read")}</button>}
                    </div>
                </article>
            </li>;
        })}</ul>}</AccountResource>
        <div className={styles.pagination}><button type="button" disabled={page === 0 || busy || resource.loading} onClick={() => setPage(page - 1)}>{t("Previous")}</button><button type="button" disabled={busy || resource.loading || resource.data?.length !== notificationPageSize} onClick={() => setPage(page + 1)}>{t("Next")}</button></div>
    </section>;
}
