"use client";

import { useState } from "react";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import useResource from "./useResource";
import styles from "./Administration.module.css";

const path = "/api/v1/admin/ai/board-grants";

export default function AdministrationBoardGrants() {
    const { t, locale } = useLocale();
    const [open, setOpen] = useState(false);
    const grants = useResource(open ? path : null);
    const [query, setQuery] = useState("");
    const [busy, setBusy] = useState(null);
    const [error, setError] = useState("");
    const rows = Array.isArray(grants.data) ? grants.data.filter(row =>
        [row.workspace, row.project].some(name => name.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale)))) : [];

    async function change(row) {
        if (busy) return;
        const message = row.granted ? "Revoke this grant and stop automatic moves for {project}?"
            : "Allow the owner to enable AI moves for {project}?";
        if (!window.confirm(t(message, { project: row.workspace + " / " + row.project }))) return;
        setBusy(row.projectId);
        setError("");
        try {
            await apiFetch(path + "/" + row.projectId, {
                method: "PUT", body: { version: row.version, granted: !row.granted },
            });
        } catch (cause) {
            setError(cause.status === 409 ? "Rules changed. Review the latest permissions." : "Could not change board access.");
        } finally {
            grants.reload();
            setBusy(null);
        }
    }

    return <details className={styles.panel} onToggle={e => setOpen(e.currentTarget.open)}>
        <summary className={styles.boardGrantTitle}>{t("AI board permissions")}</summary>
        <p>{t("Grant access per project. The owner must also enable automatic moves in Board rules. Revoking access stops them.")}</p>
        <input className={styles.boardSearch} type="search" aria-label={t("Find a project")}
            placeholder={t("Find a project")} value={query} onChange={e => setQuery(e.target.value)} />
        {error && <p role="alert">{t(error)}</p>}
        {grants.error ? <p role="alert">{t("Cannot load board rules.")} <button type="button" className={styles.button} onClick={grants.reload}>{t("Retry")}</button></p>
            : grants.pending ? <p>{t("Loading…")}</p> : <ul className={styles.boardGrants}>
                {!rows.length && <li>{t("No projects found.")}</li>}
                {rows.map(row => <li key={row.projectId}>
                    <div><strong>{row.project}</strong><small>{row.workspace}</small></div>
                    <span className={styles.badge} data-tone={row.automatic ? "teal" : "blue"}>
                        {t(row.automatic ? "Automatic AI moves" : row.granted ? "Granted" : "Off")}
                    </span>
                    <button className={styles.button} type="button" disabled={Boolean(busy)} onClick={() => change(row)}>
                        {t(row.granted ? "Revoke access" : "Grant access")}
                    </button>
                </li>)}
            </ul>}
    </details>;
}
