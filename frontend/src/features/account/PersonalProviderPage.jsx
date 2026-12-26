"use client";

import PersonalProviderSettings from "../ai/PersonalProviderSettings";
import { useLocale } from "../appearance/LocaleProvider";
import styles from "./Account.module.css";

export default function PersonalProviderPage() {
    const { t } = useLocale();
    return <>
        <h1>{t("AI provider")}</h1>
        <p className={styles.intro}>{t("In each project, Auto uses your personal connection when configured. Workspace uses the workspace provider. Off disables AI for you in that project. Workspace privacy rules apply to every connection.")}</p>
        <section className={styles.panel} aria-label={t("Personal AI settings")}>
            <PersonalProviderSettings />
        </section>
    </>;
}
