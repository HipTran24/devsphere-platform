"use client";

import { useRef, useState } from "react";
import { LockKeyhole, ShieldCheck, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import styles from "./ProjectBoard.module.css";

const results = {
    SCANNING: "Checking the active sprint…",
    MOVED: "AI moved eligible cards.",
    NO_CHANGE: "No eligible changes.",
    ACCESS_REQUIRED: "Full workspace access is required.",
    ERROR: "AI review failed. Check the provider and quota.",
};

function WorkflowForm({ rules, path, reload, close }) {
    const { t, locale } = useLocale();
    const [lock, setLock] = useState(rules.doneLocked);
    const [automatic, setAutomatic] = useState(rules.automatic);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const eligible = rules.owner && rules.manager && rules.fullAccess && rules.aiGranted;
    const changed = lock !== rules.doneLocked || automatic !== rules.automatic;
    async function save(event) {
        event.preventDefault();
        if (!rules.owner || !changed || pending) return;
        setPending(true);
        try {
            await apiFetch(path, { method: "PUT", body: { doneLocked: lock, automatic, version: rules.version } });
            reload();
            close();
        } catch (cause) {
            setError(cause.status === 409 ? "Rules changed. Reopen this panel to review them." : "Could not save board rules. Check your access.");
            reload();
        } finally { setPending(false); }
    }
    return <form onSubmit={save}>
        <div className={styles.workflowSteps}>
            {["To do", "In progress", "In review", "Done"].map((status) => <span key={status}>
                {status === "Done" && lock && <LockKeyhole size={13} aria-hidden="true"/>}{t(status)}
            </span>)}
        </div>
        <label className={styles.ruleRow}>
            <LockKeyhole size={18} aria-hidden="true"/>
            <span><strong>{t("Lock Done")}</strong>
                <small>{t("Only the workspace owner with the PM role can approve a card from In review.")}</small>
            </span>
            <input type="checkbox" role="switch" aria-label={t("Lock Done")} checked={lock}
                disabled={!rules.owner || pending} onChange={(e) => {
                    setLock(e.target.checked);
                    if (!e.target.checked) setAutomatic(false);
                }}/>
        </label>
        {lock && <div className={styles.ruleNote}>
            <ShieldCheck size={17} aria-hidden="true"/>
            <span>{t("Verify every acceptance criterion and finish dependencies and subtasks. Code also needs a passing CI run and human review on the latest PR head.")}</span>
        </div>}
        {lock && rules.owner && !rules.manager && <p role="status">{t("No one can move cards to Done until the owner has the PM role or unlocks Done.")}</p>}
        <label className={styles.ruleRow}>
            <Sparkles size={18} aria-hidden="true"/>
            <span><strong>{t("Automatic AI moves")}</strong>
                <small>{t("Check the active sprint every minute. AI can move a card forward one column at a time, never reopen it.")}</small>
            </span>
            <input type="checkbox" role="switch" aria-label={t("Automatic AI moves")} checked={automatic}
                disabled={pending || !rules.owner || (!automatic && (!lock || !eligible))} onChange={e => setAutomatic(e.target.checked)}/>
        </label>
        <div className={styles.ruleNote}>
            <span>{!rules.owner ? t("Only the workspace owner can edit these rules.")
                : !rules.aiGranted ? t("An Admin must grant this project access under System AI.")
                    : !rules.manager ? t("The workspace owner needs the PM role.")
                        : !rules.fullAccess ? t("Full workspace access is required.")
                            : !lock ? t("Lock Done to enable automatic moves.")
                                : t("The owner’s AI provider receives card text, criteria and column counts. Usage may incur charges.")}</span>
        </div>
        {automatic && <p>{t("Start with logged time or verified progress. Move to review at 100% with no remaining effort. Done requires verified evidence.")}</p>}
        {rules.automatic && rules.lastScanAt && <p role="status">
            {new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(rules.lastScanAt))}
            {" · "}{t(results[rules.lastResult] ?? "Checking the active sprint…")}</p>}
        {error && <p role="alert">{t(error)}</p>}
        <footer>
            <button className="devsphere-button" type="button" onClick={close}>{t(rules.owner ? "Cancel" : "Close")}</button>
            {rules.owner && <button type="submit" className="devsphere-button devsphere-button-primary" disabled={!changed || pending}>
                {t(pending ? "Saving…" : "Save rules")}</button>}
        </footer>
    </form>;
}

export default function BoardRules({ resource, path }) {
    const dialog = useRef(null);
    const { t } = useLocale();
    const rules = resource.data;
    const [open, setOpen] = useState(false);
    return <>
        <button className={styles.ruleButton} data-locked={rules?.doneLocked} type="button" aria-haspopup="dialog"
            onClick={() => {
                setOpen(true);
                resource.reload();
                dialog.current.showModal();
            }}>
            {rules?.doneLocked ? <LockKeyhole size={15}/> : <SlidersHorizontal size={15}/>}
            {t(rules?.doneLocked ? "Done locked" : "Board rules")}
            {rules?.automatic && <Sparkles aria-label={t("Automatic AI moves")} size={15}/>}
        </button>
        <dialog ref={dialog} className={styles.rulesDialog} aria-label={t("Board rules")} onClose={() => setOpen(false)}>
            <header><h2>{t("Board rules")}</h2>
                <button type="button" aria-label={t("Close")} onClick={() => dialog.current.close()}><X size={19}/></button>
            </header>
            {resource.error ? <p role="alert">{t("Cannot load board rules.")} <button type="button" onClick={resource.reload}>{t("Retry")}</button></p>
                : open && rules ? <WorkflowForm rules={rules} key={rules.version}
                    reload={resource.reload} path={path} close={() => dialog.current.close()}/>
                    : <p>{t("Loading…")}</p>}
        </dialog>
    </>;
}
