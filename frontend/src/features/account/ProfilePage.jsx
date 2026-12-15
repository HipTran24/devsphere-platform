"use client";

import { useState } from 'react';
import { UserRound } from 'lucide-react';
import AccountResource from './AccountResource';
import { accountErrorMessage, getProfile, updateProfile } from './account-api';
import { useAccountMounted, useAccountResource } from './useAccountResource';
import styles from './Account.module.css';

export default function ProfilePage() {
    const resource = useAccountResource(getProfile);
    return <><h1>Profile</h1><p className={styles.intro}>Manage how your name appears across DevSphere.</p><AccountResource resource={resource}>{resource.data && <ProfileForm key={resource.data.version} profile={resource.data} reload={resource.reload} />}</AccountResource></>;
}

function ProfileForm({ profile, reload }) {
    const [displayName, setDisplayName] = useState(profile.displayName || '');
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState(null);
    const [saved, setSaved] = useState(profile);
    const mounted = useAccountMounted();
    async function save(event) {
        event.preventDefault();
        setSaving(true); setError(null); setMessage('');
        try {
            const result = await updateProfile(displayName, saved.version);
            if (!mounted.current) return;
            setSaved(result); setDisplayName(result.displayName); setMessage('Profile saved.');
        } catch (failure) { if (mounted.current) setError(failure); }
        finally { if (mounted.current) setSaving(false); }
    }
    return <section className={styles.panel}>
        <div className={styles.identity}><span className={styles.portrait}><UserRound size={26} aria-hidden="true" /></span><div><h2>{saved.displayName || 'Your profile'}</h2><p>{saved.email}</p></div></div>
        <form className={styles.form} onSubmit={save}>
            <label htmlFor="display-name">Display name</label><input id="display-name" name="displayName" required maxLength={120} value={displayName} onChange={event => setDisplayName(event.target.value)} disabled={saving} autoComplete="name" />
            <p className={styles.hint}>1–120 characters. Your email address stays the same.</p>
            <label htmlFor="account-email">Email address</label><input id="account-email" type="email" value={saved.email || ''} readOnly aria-describedby="email-state" />
            <p id="email-state" className={styles.hint}>{saved.emailVerifiedAt ? 'Email verified' : 'Email not verified'}</p>
            {error && <div role="alert" className={styles.error}>{accountErrorMessage(error)}{error.status === 409 && <button type="button" onClick={reload}>Reload profile</button>}</div>}
            <div className={styles.actions}><button type="submit" className={styles.primary} disabled={saving || error?.status === 409 || displayName.trim() === saved.displayName}>{saving ? 'Saving…' : 'Save changes'}</button><span role="status" className={styles.success}>{message}</span></div>
        </form>
    </section>;
}
