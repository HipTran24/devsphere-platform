"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "../../auth/components/AuthProvider";
import { displayRole, recipientInvitation } from "./project-invitations-api";
import styles from "../ProjectPage.module.css";

export default function ProjectInvitationRecipient({ id }) {
    const { ready, session, logout } = useAuth();
    const userId = session?.user.id;
    const [result, setResult] = useState(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const key = JSON.stringify([id, userId]);
    const invite = result?.key === key ? result.invite : null;
    const loadError = result?.key === key ? result.error : null;

    useEffect(() => {
        if (!session?.isReal) return;
        let active = true;
        recipientInvitation(id).then(
            (data) => { if (active) setResult({ key, invite: data }); },
            (failure) => { if (active) setResult({ key, error: failure.message }); },
        );
        return () => { active = false; };
    }, [id, key, session?.isReal]);

    async function respond(response) {
        setPending(true);
        setError("");
        try {
            setResult({ key, invite: await recipientInvitation(id, response) });
        } catch (failure) {
            setError(failure.message);
        } finally {
            setPending(false);
        }
    }

    return (
        <main className={styles.page}>
            <section className={styles.panel} aria-labelledby="project-invitation-title">
                <h1 id="project-invitation-title">Project invitation</h1>
                {!ready ? <p role="status">Loading session…</p> : !session?.isReal ? (
                    <>
                        <p>Sign in with the verified email address that received this invitation.</p>
                        <Link href={`/login?invitation=${id}`} className="devsphere-button devsphere-button-primary">Sign in</Link>
                        <p>Need an account? <Link href="/register">Create an account</Link>, verify your email, then reopen the invitation.</p>
                    </>
                ) : loadError ? (
                    <>
                        <p role="alert">{loadError}</p>
                        <button className="devsphere-button" type="button" onClick={logout}>Sign out to switch accounts</button>
                    </>
                ) : !invite ? <p role="status">Loading invitation…</p> : (
                    <>
                        <p>Project <strong>{invite.projectName}</strong> · Workspace <strong>{invite.workspaceSlug}</strong></p>
                        <p>Invited role {displayRole(invite.role)} · Status {invite.status.toLowerCase()}</p>
                        {invite.status === "PENDING" && (
                            <div className={styles.actions}>
                                <button type="button" disabled={pending} className="devsphere-button devsphere-button-primary"
                                    onClick={() => respond("accept")}>Accept invitation</button>
                                <button type="button" disabled={pending} className="devsphere-button"
                                    onClick={() => respond("decline")}>Decline invitation</button>
                            </div>
                        )}
                        {invite.status === "ACCEPTED" && (
                            <Link className="devsphere-button devsphere-button-primary"
                                href={`/w/${encodeURIComponent(invite.workspaceSlug)}/projects?section=members`}>Open project members</Link>
                        )}
                        {error && <p role="alert">{error}</p>}
                    </>
                )}
            </section>
        </main>
    );
}
