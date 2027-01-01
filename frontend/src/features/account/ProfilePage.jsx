"use client";

import { useLocale } from "../appearance/LocaleProvider";
import { useRef, useState } from "react";
import { Camera, Trash2, Upload } from "lucide-react";
import UserAvatar from "../../components/ui/UserAvatar";
import { clearUserAvatarCache, primeAvatarCache } from "../../lib/avatar-cache";
import { useAuth } from "../auth/components/AuthProvider";
import AccountResource from "./AccountResource";
import {
    AVATAR_ACCEPT,
    accountErrorMessage,
    avatarFileProblem,
    deleteAvatar,
    getProfile,
    updateProfile,
    uploadAvatar,
} from "./account-api";
import { useAccountMounted, useAccountResource } from "./useAccountResource";
import styles from "./Account.module.css";

export default function ProfilePage() {
    const { t } = useLocale();
    const resource = useAccountResource(getProfile);
    return (
        <>
            <h1>{t("Profile")}</h1>
            <p className={styles.intro}>{t("Manage your profile photo and how your name appears across DevSphere.")}</p>
            <AccountResource resource={resource}>
                {resource.data && <ProfileForm key={resource.data.version} profile={resource.data} reload={resource.reload} />}
            </AccountResource>
        </>
    );
}

function ProfileForm({ profile, reload }) {
    const { t } = useLocale();
    const { updateSessionUser } = useAuth();
    const [displayName, setDisplayName] = useState(profile.displayName || "");
    const [saving, setSaving] = useState(false);
    const [uploadingAvatar, setUploadingAvatar] = useState(false);
    const [message, setMessage] = useState("");
    const [avatarNotice, setAvatarNotice] = useState("");
    const [avatarError, setAvatarError] = useState(null);
    const [error, setError] = useState(null);
    const [saved, setSaved] = useState(profile);
    const fileInputRef = useRef(null);
    const mounted = useAccountMounted();

    async function save(event) {
        event.preventDefault();
        setSaving(true);
        setError(null);
        setMessage("");
        try {
            const result = await updateProfile(displayName, saved.version);
            if (!mounted.current) return;
            setSaved(result);
            setDisplayName(result.displayName);
            updateSessionUser?.({ displayName: result.displayName, avatarKey: result.avatarKey ?? null });
            setMessage("Profile saved.");
        } catch (failure) {
            if (mounted.current) setError(failure);
        } finally {
            if (mounted.current) setSaving(false);
        }
    }

    async function handleAvatarChange(event) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        const problem = avatarFileProblem(file);
        if (problem) {
            setAvatarError({ message: problem });
            setAvatarNotice("");
            return;
        }
        setUploadingAvatar(true);
        setAvatarError(null);
        setAvatarNotice("");
        try {
            const result = await uploadAvatar(file);
            if (!mounted.current) return;
            if (result?.userId && result?.avatarKey) {
                primeAvatarCache(result.userId, result.avatarKey, file);
            }
            setSaved(result);
            updateSessionUser?.({ displayName: result.displayName, avatarKey: result.avatarKey ?? null });
            setAvatarNotice("Profile photo updated.");
        } catch (failure) {
            if (mounted.current) setAvatarError(failure);
        } finally {
            if (mounted.current) setUploadingAvatar(false);
        }
    }

    async function handleRemoveAvatar() {
        if (uploadingAvatar || !saved.avatarKey) return;
        setUploadingAvatar(true);
        setAvatarError(null);
        setAvatarNotice("");
        try {
            const result = await deleteAvatar();
            if (!mounted.current) return;
            clearUserAvatarCache(result.userId || saved.userId);
            setSaved(result);
            updateSessionUser?.({ displayName: result.displayName, avatarKey: null });
            setAvatarNotice("Profile photo removed.");
        } catch (failure) {
            if (mounted.current) setAvatarError(failure);
        } finally {
            if (mounted.current) setUploadingAvatar(false);
        }
    }

    return (
        <section className={styles.panel}>
            <div className={styles.identity}>
                <div className={styles.avatarUploader}>
                    <UserAvatar
                        userId={saved.userId}
                        displayName={saved.displayName || saved.email}
                        email={saved.email}
                        avatarKey={saved.avatarKey}
                        size={76}
                        className={styles.portraitAvatar}
                    />
                    <button
                        type="button"
                        className={styles.avatarTrigger}
                        aria-label={t("Upload profile photo")}
                        disabled={uploadingAvatar || saving}
                        onClick={() => fileInputRef.current?.click()}
                    >
                        <Camera size={14} aria-hidden="true" />
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept={AVATAR_ACCEPT}
                        className={styles.srOnlyInput}
                        aria-label={t("Choose profile photo")}
                        disabled={uploadingAvatar || saving}
                        onChange={handleAvatarChange}
                    />
                </div>
                <div className={styles.identityBody}>
                    <h2>{saved.displayName || t("Your profile")}</h2>
                    <p>{saved.email}</p>
                    <div className={styles.avatarActions}>
                        <button
                            type="button"
                            className={styles.avatarButton}
                            disabled={uploadingAvatar || saving}
                            onClick={() => fileInputRef.current?.click()}
                        >
                            <Upload size={14} aria-hidden="true" />
                            {t(uploadingAvatar ? "Uploading…" : (saved.avatarKey ? "Change photo" : "Upload photo"))}
                        </button>
                        {saved.avatarKey && (
                            <button
                                type="button"
                                className={`${styles.avatarButton} ${styles.danger}`}
                                disabled={uploadingAvatar || saving}
                                onClick={handleRemoveAvatar}
                            >
                                <Trash2 size={14} aria-hidden="true" />
                                {t("Remove photo")}
                            </button>
                        )}
                    </div>
                    <p className={styles.avatarHint}>{t("PNG, JPEG, WebP, or GIF up to 5 MB. Shown in project chat and AI messages.")}</p>
                    {avatarError && <p role="alert" className={styles.avatarError}>{t(accountErrorMessage(avatarError))}</p>}
                    {avatarNotice && !avatarError && <p role="status" className={styles.avatarSuccess}>{t(avatarNotice)}</p>}
                </div>
            </div>

            <form className={styles.form} onSubmit={save}>
                <label htmlFor="display-name">{t("Display name")}</label>
                <input
                    id="display-name"
                    name="displayName"
                    required
                    maxLength={120}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    disabled={saving}
                    autoComplete="name"
                />
                <p className={styles.hint}>{t("1–120 characters. Your email address stays the same.")}</p>
                <label htmlFor="account-email">{t("Email address")}</label>
                <input id="account-email" type="email" value={saved.email || ""} readOnly aria-describedby="email-state" />
                <p id="email-state" className={styles.hint}>{t(saved.emailVerifiedAt ? "Email verified" : "Email not verified")}</p>
                {error && (
                    <div role="alert" className={styles.error}>
                        {accountErrorMessage(error)}
                        {error.status === 409 && <button type="button" onClick={reload}>{t("Reload profile")}</button>}
                    </div>
                )}
                <div className={styles.actions}>
                    <button
                        type="submit"
                        className={styles.primary}
                        disabled={saving || error?.status === 409 || displayName.trim() === saved.displayName}
                    >
                        {t(saving ? "Saving…" : "Save changes")}
                    </button>
                    <span role="status" className={styles.success}>{t(message)}</span>
                </div>
            </form>
        </section>
    );
}
