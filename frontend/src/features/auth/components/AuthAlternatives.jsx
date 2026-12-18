"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "./AuthProvider";
import { isAuthMock } from "../api";
import { redirectToProvider } from "../provider-oauth";
import styles from "../styles/AuthForm.module.css";

export default function AuthAlternatives({ mode = "register", disabled = false, onError, getRemember, returnTo }) {
    const { t } = useLocale();
    const isLogin = mode === "login";
    const auth = useAuth();
    const router = useRouter();
    const lock = useRef(false);
    const [pending, setPending] = useState(false);

    useEffect(() => {
        if (isAuthMock || typeof window === "undefined") return;
        const expectedPath = isLogin ? "/login" : "/register";
        if (window.location.pathname !== expectedPath) return;
        if (window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") return;
        const params = new URLSearchParams(window.location.search);
        if (params.get("oauth") !== "google" || lock.current) return;
        const remember = params.get("remember") === "1";
        const destination = returnTo || params.get("returnTo") || undefined;
        params.delete("oauth");
        params.delete("remember");
        const query = params.toString();
        window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
        lock.current = true;
        setPending(true);
        redirectToProvider("google", destination, remember)
            .catch((error) => { onError?.(error); })
            .finally(() => { lock.current = false; setPending(false); });
    }, [isLogin, onError, returnTo]);

    return (
        <>
            <div className={styles.divider}><span>{t("or")}</span></div>
            <button className={styles.google} type="button" disabled={disabled || pending} aria-busy={pending} onClick={async () => {
                if (lock.current) return;
                lock.current = true;
                setPending(true);
                try {
                    if (isAuthMock) {
                        await auth.signInGoogle(getRemember?.() || false);
                        router.replace('/workspace-home');
                    } else {
                        await redirectToProvider("google", returnTo, getRemember?.() || false);
                    }
                } catch (error) { onError?.(error); }
                finally { lock.current = false; setPending(false); }
            }}>
                <img src="/google-g.svg" width="15" height="15" alt="" loading="lazy" decoding="async" />
                {t(pending ? 'Continuing…' : 'Continue with Google')}
            </button>
            <p className={styles.footer}>
                {t(isLogin ? "Don’t have an account?" : "Already have an account?")}{" "}
                <Link href={isLogin ? "/register" : "/login"}>{t(isLogin ? "Sign Up" : "Sign In")}</Link>
            </p>
        </>
    );
}
