"use client";

import { useState } from 'react';
import { GitFork } from 'lucide-react';
import { redirectToProvider } from "../auth/provider-oauth";
import AccountResource from './AccountResource';
import { accountErrorMessage, disconnectGitHub, getProfile } from './account-api';
import { useAccountMounted, useAccountResource } from './useAccountResource';
import { accountDate } from './SecurityPage';
import styles from './Account.module.css';

export default function GitHubIdentityPage() {
    const resource = useAccountResource(getProfile);
    const mounted = useAccountMounted();
    const [confirm, setConfirm] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState(null);
    const [message, setMessage] = useState('');
    const github = resource.data?.oauthAccounts?.find(account => account.provider?.toUpperCase() === 'GITHUB');
    const hasOtherSignIn = resource.data?.hasPassword || resource.data?.oauthAccounts?.some(account => account.provider?.toUpperCase() !== 'GITHUB');
    async function connect() {
        setPending(true); setError(null); setMessage("");
        try { await redirectToProvider("github"); }
        catch (failure) { if (mounted.current) setError(failure); }
        finally { if (mounted.current) setPending(false); }
    }
    async function disconnect() {
        setPending(true); setError(null); setMessage('');
        try {
            await disconnectGitHub();
            if (!mounted.current) return;
            setConfirm(false); setMessage('GitHub identity disconnected.'); resource.reload();
        } catch (failure) { if (mounted.current) setError(failure); }
        finally { if (mounted.current) setPending(false); }
    }
    return <><h1>GitHub identity</h1><p className={styles.intro}>Manage the GitHub account linked to your DevSphere identity.</p>
        <section className={styles.panel}><div className={styles.sectionHeading}><GitFork size={22} aria-hidden="true" /><h2>Linked account</h2></div>
            <AccountResource resource={resource}>{resource.data && (github ? <><dl className={styles.definition}><div><dt>GitHub username</dt><dd>{github.providerLogin || 'Not provided'}</dd></div><div><dt>Linked</dt><dd>{accountDate(github.linkedAt)}</dd></div><div><dt>Status</dt><dd className={styles.success}>Connected</dd></div></dl>
                {!hasOtherSignIn && <p className={styles.hint}>GitHub is your only sign-in method. Add another sign-in method before disconnecting.</p>}
                {!confirm && <button type="button" disabled={!hasOtherSignIn || pending} onClick={() => { setConfirm(true); setError(null); }}>Disconnect GitHub identity</button>}
                {confirm && <div className={styles.confirmation}><h3>Disconnect GitHub identity?</h3><p>You will no longer be able to sign in using this GitHub account.</p><div className={styles.actions}><button type="button" className={styles.danger} disabled={pending} onClick={disconnect}>{pending ? 'Disconnecting…' : 'Confirm disconnect'}</button><button type="button" disabled={pending} onClick={() => setConfirm(false)}>Cancel</button></div></div>}
            </> : <div className={styles.note}><h3>No GitHub identity linked</h3><button type="button" disabled={pending} onClick={connect}>{pending ? "Connecting…" : "Connect GitHub identity"}</button></div>)}</AccountResource>
            {error && <p role="alert" className={styles.error}>{accountErrorMessage(error)}</p>}<p role="status" className={styles.success}>{message}</p>
        </section><section className={styles.note}><h2>Repository connections</h2><p>A linked GitHub identity is separate from a project repository connection. Manage repository access in your project.</p></section>
    </>;
}
