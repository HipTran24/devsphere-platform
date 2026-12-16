"use client";

import Link from "next/link";
import { useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import { useAuth } from "../auth/components/AuthProvider";
import useAction from "./useAction";
import { ActionResult } from "./WorkflowState";
import styles from "./Governance.module.css";

export default function WorkspaceInvitationReply() {
    const { t } = useLocale();
    const { session } = useAuth();
    const [done, setDone] = useState(false);
    const action = useAction();
    function respond(event) {
        event.preventDefault();
        if (!session?.isReal) return;
        const decision = event.nativeEvent.submitter?.value === "decline" ? "decline" : "accept";
        const form = event.currentTarget;
        const token = new FormData(form).get("token").trim();
        if (!token) return;
        void action.run(async () => {
            await apiFetch("/api/v1/workspaces/invitations/" + decision, { method: "POST", body: { token } });
            form.reset();
            setDone(true);
        }, decision === "accept" ? "Invitation accepted. Your workspace is now available." : "Invitation declined.");
    }
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}><h1>{t("Workspace invitation")}</h1><Link href="/workspace-home" className="devsphere-button">{t("Workspaces")}</Link></header>
        {session?.isReal && !done && <form className={styles.panel} onSubmit={respond}>
            <label>{t("Invitation code")}<input type="password" name="token" autoComplete="off" required maxLength={512}/></label>
            <div className={styles.row}>
                <button type="submit" value="accept" className="devsphere-button devsphere-button-primary" disabled={action.pending}>{t("Accept invitation")}</button>
                <button type="submit" value="decline" className="devsphere-button" disabled={action.pending}>{t("Decline")}</button>
            </div>
        </form>}
        {!session?.isReal && <p>{t("Sign in with the verified account the workspace owner invited.")}</p>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
    </main>;
}
