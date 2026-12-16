"use client";

import { useState } from 'react';
import { Monitor, Shield } from 'lucide-react';
import { useAuth } from '../auth/components/AuthProvider';
import EmptyState from '../../components/ui/EmptyState';
import AccountResource from './AccountResource';
import { accountErrorMessage, getSessions, revokeSession } from './account-api';
import { useAccountMounted, useAccountResource } from './useAccountResource';
import styles from './Account.module.css';

export function accountDate(value) {
    if (!value || Number.isNaN(new Date(value).getTime())) return 'Unavailable';
    return new Date(value).toLocaleString();
}

export default function SecurityPage() {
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
    return <><h1>Security</h1><p className={styles.intro}>Review your active sessions and end access you no longer need.</p>
        <section className={styles.panel}><div className={styles.sectionHeading}><Shield size={21} aria-hidden="true" /><h2>Active sessions</h2></div><p className={styles.hint}>Revoking a session ends that sign-in session, including its refreshed tokens.</p>
            <AccountResource resource={resource}>{resource.data?.length === 0 ? <EmptyState title="No active sessions returned" description="Refresh to check the latest session information." actionLabel="Refresh sessions" onAction={resource.reload} /> : <ul className={styles.sessions}>{resource.data?.map(item => <li key={item.familyId}>
                <Monitor size={21} aria-hidden="true" /><div className={styles.sessionDetails}><strong>{item.current ? 'This session' : 'Active session'}</strong><span>Started {accountDate(item.issuedAt)}</span><span>Expires {accountDate(item.expiresAt)}</span></div><button type="button" disabled={pending} onClick={() => { setConfirm(item); setError(null); }}>Revoke{item.current ? ' this session' : ''}</button>
            </li>)}</ul>}</AccountResource>
            {confirm && <div className={styles.confirmation} role="group" aria-labelledby="revoke-heading"><h3 id="revoke-heading">{confirm.current ? 'Revoke this session and sign out?' : 'Revoke this session?'}</h3><p>The person using this session will need to sign in again.</p><div className={styles.actions}><button type="button" className={styles.danger} disabled={pending} onClick={revoke}>{pending ? 'Revoking…' : 'Confirm revocation'}</button><button type="button" disabled={pending} onClick={() => setConfirm(null)}>Cancel</button></div></div>}
            {error && <p role="alert" className={styles.error}>{accountErrorMessage(error)}</p>}<p role="status" className={styles.success}>{message}</p>
        </section>
        <section className={styles.note}><h2>Password recovery</h2><p>To reset your password, sign out and use “Forgot password” on the sign-in page.</p></section>
    </>;
}
