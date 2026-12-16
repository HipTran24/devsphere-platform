"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { finishProviderCallback } from "../provider-oauth";
import styles from "../../governance/Governance.module.css";

export default function ProviderCallback({ provider }) {
    const { t, translateError } = useLocale();
    const operation = useRef(null);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        operation.current ??= finishProviderCallback(provider);
        operation.current.then(
            (destination) => { if (active) window.location.replace(destination); },
            (failure) => { if (active) setError(failure.message || "Unable to finish provider sign-in."); },
        );
        return () => { active = false; };
    }, [provider]);

    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <section className={styles.panel}>
            <h1>{t("Finishing account connection")}</h1>
            {error ? <>
                <p className={styles.error} role="alert">{translateError(error)}</p>
                <Link className="devsphere-button" href={provider === "github" ? "/account/github" : "/login"}>{t("Back to DevSphere")}</Link>
            </> : <p role="status">{t("Waiting for confirmation…")}</p>}
        </section>
    </main>;
}
