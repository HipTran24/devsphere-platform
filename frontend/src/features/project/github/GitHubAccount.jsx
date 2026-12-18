"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { GitFork } from "lucide-react";
import { apiFetch } from "../../../lib/api-client.js";
import { useLocale } from "../../appearance/LocaleProvider";
import styles from "./ProjectGitHub.module.css";

export default function GitHubAccount({ live = true, demoLogin = "kieutien" }) {
    const { t } = useLocale();
    const [profile, setProfile] = useState(null);
    const [checked, setChecked] = useState(!live);

    useEffect(() => {
        if (!live) return undefined;
        const controller = new AbortController();
        apiFetch("/api/v1/users/me", { signal: controller.signal, cache: "no-store" })
            .then((data) => {
                if (!controller.signal.aborted) {
                    setProfile(data);
                    setChecked(true);
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) {
                    setProfile(null);
                    setChecked(true);
                }
            });
        return () => controller.abort();
    }, [live]);

    const githubAccount = live
        ? profile?.oauthAccounts?.find((entry) => entry.provider?.toUpperCase() === "GITHUB")
        : { providerLogin: demoLogin };
    const login = githubAccount?.providerLogin;

    return (
        <section className={styles.health} aria-label={t("GitHub reviewer account")}>
            <div>
                <strong>
                    <GitFork size={13} aria-hidden="true" style={{ verticalAlign: "-2px", marginInlineEnd: "5px" }} />
                    {t("GitHub reviewer account")}
                </strong>
                <span>
                    {login
                        ? t("Linked as @{login}", { login })
                        : checked
                            ? t("Link your GitHub identity in Account settings to verify independent pull request reviews.")
                            : t("Checking linked account…")}
                </span>
            </div>
            <div className={styles.healthActions}>
                <Link className={`devsphere-button ${styles.smallAction}`} href="/account/github">
                    {t("GitHub account settings")}
                </Link>
            </div>
        </section>
    );
}
