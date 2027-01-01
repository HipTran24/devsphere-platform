"use client";

import { Archive, Check } from "lucide-react";
import { useState } from "react";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import useResource from "./useResource";
import styles from "./Administration.module.css";

const path = "/api/v1/admin/project-file-retention";

export default function FileRetention() {
    const { t } = useLocale();
    const policy = useResource(path, { interval: 0 });
    const [notice, setNotice] = useState("");
    return <section className={styles.panel} aria-labelledby="file-policy-heading">
        <div className={styles.retentionLead}><Archive size={22} aria-hidden />
            <div><h2 id="file-policy-heading">{t("Project file retention")}</h2>
                <p>{t("Applies to files in chat, tasks, reports and CI across all projects. The clock starts on completion or archival. Reopening stops it.")}</p></div>
        </div>
        {policy.error ? <button className={styles.button} onClick={policy.reload}>{t("Retry")}</button> :
            policy.data && <RetentionForm key={policy.data.version} policy={policy.data} notify={setNotice} reload={policy.reload}/>}
        {notice && <p role="status">{t(notice)}</p>}
    </section>;
}

function RetentionForm({ policy, notify, reload }) {
    const { t } = useLocale();
    const [forever, setForever] = useState(policy.days == null);
    const [days, setDays] = useState(String(policy.days ?? 15));
    const [saving, setSaving] = useState(false);
    const value = forever ? null : Number(days);
    async function save(event) {
        event.preventDefault();
        if (saving || value === policy.days) return;
        if (!forever && !window.confirm(t("Files already past this limit will be permanently deleted at the next hourly cleanup. Apply to all projects?"))) return;
        setSaving(true);
        try {
            await apiFetch(path,{ method: "PATCH", body: { days: value, forever, version: policy.version } });
            notify("Retention policy saved.");
            reload();
        } catch {
            notify("Could not save the retention policy. Review the latest settings.");
            reload();
        } finally { setSaving(false); }
    }
    return <form className={styles.retentionForm} onSubmit={save} onChange={() => notify("")}>
        <select aria-label={t("Project file retention")} disabled={saving} value={forever ? "forever" : "days"} onChange={e => setForever(e.target.value === "forever")}>
            <option value="days">{t("Delete after closure")}</option>
            <option value="forever">{t("Keep forever")}</option>
        </select>
        {!forever && <label><input type="number" required min="1" max="36500" step="1" value={days}
            onChange={e => setDays(e.target.value)} disabled={saving}/>{t("Days")}</label>}
        <button className={styles.button} disabled={saving || value === policy.days} type="submit"><Check size={16}/>{t("Save policy")}</button>
    </form>;
}
