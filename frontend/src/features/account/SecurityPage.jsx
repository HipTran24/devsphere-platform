"use client";

import { useState } from 'react';
import { Monitor, Shield } from 'lucide-react';
import { useAuth } from '../auth/components/AuthProvider';
import { useLocale } from '../appearance/LocaleProvider';
import EmptyState from '../../components/ui/EmptyState';
import AccountResource from './AccountResource';
import { accountErrorMessage, getSessions, revokeSession } from './account-api';
import { useAccountMounted, useAccountResource } from './useAccountResource';
import styles from './Account.module.css';

export function accountDate(value, locale) {
    if (!value || Number.isNaN(new Date(value).getTime())) return 'Unavailable';
    return new Date(value).toLocaleString(locale);
}

export default function SecurityPage() {
    const { locale, t } = useLocale();
    const resource = useAccountResource(getSessions);
    const mounted = useAccountMounted();
    const { logout } = useAuth();
    const [confirm, setConfirm] = useState(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState(null);
    const [message, setMessage] = useState('');
    async function revoke() {
        setPending(true); setError(null); setMessage('');
        const selected = confirm;
        try {
            await revokeSession(selected.familyId);
            if (!mounted.current) return;
            if (selected.current) { await logout(); return; }
            setConfirm(null); setMessage('Session revoked.'); resource.reload();
        } catch (failure) { if (mounted.current) setError(failure); }
        finally { if (mounted.current) setPending(false); }
    }
    return <><h1>{t("Security")}</h1><p className={styles.intro}>{t("Review your active sessions and end access you no longer need.")}</p>
        <section className={styles.panel}><div className={styles.sectionHeading}><Shield size={21} aria-hidden="true" /><h2>{t("Active sessions")}</h2></div><p className={styles.hint}>{t("Revoking a session ends that sign-in session, including its refreshed tokens.")}</p>
            <AccountResource resource={resource}>{resource.data?.length === 0 ? <EmptyState title={t("No active sessions returned")}
                description={t("Refresh to check the latest session information.")} actionLabel={t("Refresh sessions")}
                onAction={resource.reload} /> : <ul className={styles.sessions}>{resource.data?.map(item => <li key={item.familyId}>
                <Monitor size={21} aria-hidden="true" />
                <div className={styles.sessionDetails}>
                    <strong>{t(item.current ? 'This session' : 'Active session')}</strong>
                    <span>{t("Started {date}", { date: t(accountDate(item.issuedAt, locale)) })}</span>
                    <span>{t("Expires {date}", { date: t(accountDate(item.expiresAt, locale)) })}</span>
                </div>
                <button type="button" disabled={pending} onClick={() => { setConfirm(item); setError(null); }}>
                    {t(item.current ? "Revoke this session" : "Revoke")}
                </button>
            </li>)}</ul>}</AccountResource>
            {confirm && <div className={styles.confirmation} role="group" aria-labelledby="revoke-heading">
                <h3 id="revoke-heading">{t(confirm.current ? 'Revoke this session and sign out?' : 'Revoke this session?')}</h3>
                <p>{t("The person using this session will need to sign in again.")}</p>
                <div className={styles.actions}><button type="button" className={styles.danger} disabled={pending}
                    onClick={revoke}>{t(pending ? 'Revoking…' : 'Confirm revocation')}</button>
                    <button type="button" disabled={pending} onClick={() => setConfirm(null)}>{t("Cancel")}</button></div>
            </div>}
            {error && <p role="alert" className={styles.error}>{t(accountErrorMessage(error))}</p>}<p role="status" className={styles.success}>{t(message)}</p>
        </section>
        <section className={styles.note}><h2>{t("Password recovery")}</h2><p>{t("To reset your password, sign out and use “Forgot password” on the sign-in page.")}</p></section>
    </>;
}
