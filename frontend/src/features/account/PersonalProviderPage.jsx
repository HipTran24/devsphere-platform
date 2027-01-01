"use client";

import { useState } from "react";
import PersonalProviderSettings from "../ai/PersonalProviderSettings";
import UserAiUsagePanel from "../ai/UserAiUsagePanel";
import { useLocale } from "../appearance/LocaleProvider";
import styles from "./Account.module.css";

export default function PersonalProviderPage() {
    const { t } = useLocale();
    const [refreshKey, setRefreshKey] = useState(0);
    return <>
        <h1>{t("AI provider")}</h1>
        <p className={styles.intro}>{t("By default, your account uses System AI with a daily token allowance and 30-day quota. Plug in personal AI keys to switch freely between System AI and your own providers.")}</p>
        <section className={styles.panel} aria-label={t("Personal AI settings")}>
            <PersonalProviderSettings onChanged={() => setRefreshKey((k) => k + 1)} />
        </section>
        <UserAiUsagePanel refreshKey={refreshKey} />
    </>;
}
