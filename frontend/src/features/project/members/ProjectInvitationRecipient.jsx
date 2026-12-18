"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale } from "../../appearance/LocaleProvider";
import { useAuth } from "../../auth/components/AuthProvider";
import { PROJECT_SPECIALTY_PRESETS, defaultSpecialtyForRole } from "../shared/project-specialties";
import { displayRole, recipientInvitation } from "./project-invitations-api";
import styles from "../ProjectPage.module.css";

export default function ProjectInvitationRecipient({ id }) {
    const { t, translateError } = useLocale();
    const { ready, session, logout } = useAuth();
    const userId = session?.user.id;
    const [result, setResult] = useState(null);
    const [specialty, setSpecialty] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const key = JSON.stringify([id, userId]);
    const invite = result?.key === key ? result.invite : null;
    const loadError = result?.key === key ? result.error : null;

    useEffect(() => {
        if (!session?.isReal) return;
        let active = true;
        recipientInvitation(id).then(
            (data) => {
                if (!active) return;
                setResult({ key, invite: data });
                setSpecialty(data?.position || defaultSpecialtyForRole(data?.role) || "");
            },
            (failure) => { if (active) setResult({ key, error: failure.message }); },
        );
        return () => { active = false; };
    }, [id, key, session?.isReal]);

    const canSelectSpecialty = Boolean(invite && invite.status === "PENDING" && invite.role !== "CLIENT" && invite.role !== "PM");

    async function respond(response) {
        setPending(true);
        setError("");
        try {
            const trimmedSpecialty = specialty.trim();
            const payload = response === "accept" && canSelectSpecialty && trimmedSpecialty
                ? { position: trimmedSpecialty }
                : undefined;
            setResult({ key, invite: await recipientInvitation(id, response, payload) });
        } catch (failure) {
            setError(failure.message);
        } finally {
            setPending(false);
        }
    }

    return (
        <main className={styles.page}>
            <section className={styles.panel} aria-labelledby="project-invitation-title">
                <h1 id="project-invitation-title">{t("Project invitation")}</h1>
                {!ready ? <p role="status">{t("Loading session…")}</p> : !session?.isReal ? (
                    <>
                        <p>{t("Sign in with the verified email address that received this invitation.")}</p>
                        <Link href={`/login?invitation=${id}`} className="devsphere-button devsphere-button-primary">{t("Sign in")}</Link>
                        <p>{t("Need an account?")} <Link href="/register">{t("Create an account")}</Link></p>
                    </>
                ) : loadError ? (
                    <>
                        <p role="alert">{translateError(loadError)}</p>
                        <button className="devsphere-button" type="button" onClick={logout}>{t("Sign out to switch accounts")}</button>
                    </>
                ) : !invite ? <p role="status">{t("Loading invitation…")}</p> : (
                    <>
                        <p>{t("Project")} <strong>{invite.projectName}</strong> · {t("Workspace")} <strong>{invite.workspaceSlug}</strong></p>
                        <p>{t("Invited role")} {invite.position ? `${invite.position} (${t(displayRole(invite.role))})` : t(displayRole(invite.role))} · {t("Status")} {t(invite.status)}</p>
                        {canSelectSpecialty && (
                            <div className={styles.specialtyBox}>
                                <span className={styles.specialtyHeading}>{t("Choose your specialty when joining this project (optional)")}</span>
                                <div className={styles.specialtyChips} role="group" aria-label={t("Project specialty")}>
                                    {PROJECT_SPECIALTY_PRESETS.map((preset) => (
                                        <button
                                            key={preset}
                                            type="button"
                                            className={styles.specialtyChip}
                                            aria-pressed={specialty.trim() === preset}
                                            disabled={pending}
                                            onClick={() => setSpecialty((prev) => (prev.trim() === preset ? "" : preset))}
                                        >
                                            {t(preset)}
                                        </button>
                                    ))}
                                </div>
                                <label className={styles.specialtyInputLabel}>
                                    <span>{t("Custom specialty (optional)")}</span>
                                    <input
                                        type="text"
                                        maxLength={80}
                                        value={specialty}
                                        disabled={pending}
                                        onChange={(event) => setSpecialty(event.target.value)}
                                        className={styles.specialtyInput}
                                    />
                                </label>
                            </div>
                        )}
                        {invite.status === "PENDING" && (
                            <div className={styles.actions}>
                                <button type="button" disabled={pending} className="devsphere-button devsphere-button-primary"
                                    onClick={() => respond("accept")}>{t("Accept invitation")}</button>
                                <button type="button" disabled={pending} className="devsphere-button"
                                    onClick={() => respond("decline")}>{t("Decline invitation")}</button>
                            </div>
                        )}
                        {invite.status === "ACCEPTED" && (
                            <Link className="devsphere-button devsphere-button-primary"
                                href={`/w/${encodeURIComponent(invite.workspaceSlug)}/projects?section=members`}>{t("Open project members")}</Link>
                        )}
                        {error && <p role="alert">{translateError(error)}</p>}
                    </>
                )}
            </section>
        </main>
    );
}
