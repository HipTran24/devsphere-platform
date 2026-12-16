"use client";

import { useLocale } from "../appearance/LocaleProvider";
import styles from "./Account.module.css";

export default function LanguagePage() {
    const { locale, setLocale, t } = useLocale();

    return <>
        <h1>{t("Language")}</h1>
        <p className={styles.intro}>{t("Choose the language DevSphere displays on this browser.")}</p>
        <div className={styles.panel}>
            <div className={styles.form}>
                <label htmlFor="display-language">{t("Display language")}</label>
                <select id="display-language" className={styles.languageSelect} value={locale}
                    onChange={(event) => setLocale(event.target.value)}>
                    <option value="en" lang="en">English</option>
                    <option value="vi" lang="vi">Tiếng Việt</option>
                </select>
            </div>
        </div>
    </>;
}
