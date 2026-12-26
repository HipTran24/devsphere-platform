"use client";

import { ArrowUpRight } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import styles from "./ProjectGitHub.module.css";

export default function GitHubIdGuide({ owner = "", repoName = "" }) {
    const { t } = useLocale();
    const cleanOwner = String(owner || "").trim().replace(/[\/\s]+/g, "");
    const cleanRepo = String(repoName || "").trim().replace(/[\/\s]+/g, "");
    const hasRepoSlug = Boolean(cleanOwner && cleanRepo);
    const repoSlug = hasRepoSlug ? `${cleanOwner}/${cleanRepo}` : "owner/repository";
    const apiEndpoint = `https://api.github.com/repos/${repoSlug}`;
    const safeApiHref = hasRepoSlug
        ? `https://api.github.com/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}`
        : null;

    return (
        <details className={styles.idGuide} open>
            <summary className={styles.idGuideSummary}>
                {t("How to find Installation ID and Repository ID")}
            </summary>
            <div className={styles.idGuideGrid}>
                <div className={styles.idGuideCard}>
                    <strong>{t("Installation ID")}</strong>
                    <p>{t("Open Installed GitHub Apps on GitHub, click Configure on the app installed for this repository, and copy the number at the end of the browser URL:")}</p>
                    <code className={styles.idGuideCode}>
                        https://github.com/settings/installations/<mark>12345678</mark>
                    </code>
                    <a
                        className={styles.idGuideLink}
                        href="https://github.com/settings/installations"
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {t("Open Installed GitHub Apps")} <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                </div>
                <div className={styles.idGuideCard}>
                    <strong>{t("Repository ID")}</strong>
                    <p>{t("Public repository: open the GitHub REST endpoint below and copy the top-level numeric id value:")}</p>
                    {safeApiHref ? (
                        <a
                            className={styles.idGuideCodeLink}
                            href={safeApiHref}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            <code>{apiEndpoint}</code> <ArrowUpRight size={13} aria-hidden="true" />
                        </a>
                    ) : (
                        <code className={styles.idGuideCode}>{apiEndpoint}</code>
                    )}
                    <p>{t("Private or CLI: run this GitHub CLI command, or view page source on GitHub and search for octolytics-dimension-repository_id:")}</p>
                    <code className={styles.idGuideCode}>gh api repos/{repoSlug} --jq .id</code>
                </div>
            </div>
        </details>
    );
}
