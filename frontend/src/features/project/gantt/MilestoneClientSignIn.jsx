import { useLocale } from "../../appearance/LocaleProvider";
import { useEffect, useId, useState } from "react";
import { Diamond, Eye, EyeOff, Loader2, Lock, Mail } from "lucide-react";
import BrandMark from "../../../components/ui/BrandMark";
import styles from "./MilestoneClientSignIn.module.css";

export default function MilestoneClientSignIn({ failure, pending, onSubmit }) {
    const { t, translateError } = useLocale();
    const emailId = useId();
    const passwordId = useId();
    const errorId = useId();
    const [showPassword, setShowPassword] = useState(false);
    const [ready, setReady] = useState(false);
    const PasswordIcon = showPassword ? EyeOff : Eye;
    const invalidCredentials = failure?.invalidCredentials;
    useEffect(() => setReady(true), []);

    return <main className={styles.page}>
        <div className={styles.card}>
            <div className={styles.identity}>
                <div>
                    <p className={styles.brand}><BrandMark size={24} /> DevSphere</p>
                    <h1>{t("Milestone review")}</h1>
                </div>
                <div className={styles.timeline} aria-hidden="true">
                    <span className={styles.firstBar} />
                    <span className={styles.secondBar} />
                    <Diamond className={styles.marker} size={18} fill="currentColor" />
                </div>
            </div>
            <form className={styles.form} method="post" onSubmit={onSubmit} aria-busy={pending}>
                <h2>{t("Client sign-in")}</h2>
                <div className={styles.field}>
                    <label htmlFor={emailId}>Email</label>
                    <div className={styles.control}>
                        <Mail size={18} aria-hidden="true" />
                        <input id={emailId} type="email" name="email" placeholder="name@company.com"
                            maxLength={254} autoComplete="username" aria-invalid={invalidCredentials}
                            aria-describedby={invalidCredentials ? errorId : undefined} disabled={!ready || pending} required />
                    </div>
                </div>
                <div className={styles.field}>
                    <label htmlFor={passwordId}>{t("Password")}</label>
                    <div className={styles.control}>
                        <Lock size={18} aria-hidden="true" />
                        <input id={passwordId} type={showPassword ? "text" : "password"} name="password"
                            placeholder="••••••••••••" maxLength={512} autoComplete="current-password"
                            aria-invalid={invalidCredentials} aria-describedby={invalidCredentials ? errorId : undefined} disabled={!ready || pending} required />
                        <button type="button" className={styles.visibility} aria-controls={passwordId}
                            aria-label={t(showPassword ? "Hide password" : "Show password")}
                            onClick={() => setShowPassword((shown) => !shown)}>
                            <PasswordIcon size={18} aria-hidden="true" />
                        </button>
                    </div>
                </div>
                {failure && <p id={errorId} className={styles.error} role="alert">{translateError(failure.message)}</p>}
                <button type="submit" className={styles.submit} disabled={!ready || pending}>
                    {pending && <Loader2 size={17} className={styles.spinner} aria-hidden="true" />}
                    <span aria-live="polite">{t(pending ? "Signing in…" : "Sign in")}</span>
                </button>
            </form>
        </div>
    </main>;
}
