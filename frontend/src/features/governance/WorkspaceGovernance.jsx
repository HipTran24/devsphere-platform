"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import useAction from "./useAction";
import useResource from "./useResource";
import { ActionResult, displayDate, displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

const WorkspaceAI = dynamic(() => import("./WorkspaceAI"));

export function WorkspaceAISettings({ workspace, children }) {
    const { t } = useLocale();
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}><div><h1>{t("AI settings")}</h1><p className={styles.muted}>{workspace.name}</p></div></header>
        <div className={styles.stack}>
            <WorkspaceAI key={workspace.id} path={"/api/v1/workspaces/" + encodeURIComponent(workspace.id)} />
            {children}
        </div>
    </main>;
}

export default function WorkspaceGovernance({ workspaceId, userId, onTransfer }) {
    const { locale, t } = useLocale();
    const path = "/api/v1/workspaces/" + encodeURIComponent(workspaceId);
    const info = useResource(path);
    const roster = useResource(info.data ? path + "/members" : null);
    const isOwner = info.data?.ownerId === userId;
    const [view, setView] = useState("Members");
    const invitations = useResource(isOwner && view === "Invitations" ? path + "/invitations" : null);
    const [code, setCode] = useState("");
    const [choice, setChoice] = useState(null);
    const confirm = useRef(null);
    const action = useAction();
    const rosterRows = roster.data ?? [];
    const invitationRows = invitations.data ?? [];

    function invite(event) {
        event.preventDefault();
        if (!isOwner) return;
        const form = event.currentTarget;
        const email = new FormData(form).get("email").trim();
        void action.run(async () => {
            const response = await apiFetch(path + "/invitations", { method: "POST", body: { email } });
            setCode(response.token || "");
            form.reset();
            invitations.reload();
        }, "Invitation issued.");
    }

    function prepare(next) {
        setCode("");
        setChoice(next);
        confirm.current.showModal();
    }

    async function change(event) {
        event.preventDefault();
        if (!isOwner || !choice) return;
        const saved = await action.run(async () => {
            if (choice.operation === "Transfer ownership") {
                await apiFetch(path + "/transfer-ownership", { method: "POST", body: {
                    targetUserId: choice.id, expectedVersion: info.data.version,
                } });
                onTransfer?.();
            } else {
                const resource = choice.operation === "Revoke invitation" ? "invitations" : "members";
                await apiFetch(path + "/" + resource + "/" + encodeURIComponent(choice.id), { method: "DELETE" });
            }
            confirm.current.close();
            roster.reload();
            invitations.reload();
            info.reload();
        }, "Workspace membership updated.");
        if (saved) setChoice(null);
    }

    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}><div><h1>{t("Workspace members")}</h1><p className={styles.muted}>{info.data?.name}</p></div></header>
        <ResourceState resource={info}>
            <nav className={styles.navigation} aria-label={t("Workspace membership views")}>
                {["Members", ...(isOwner ? ["Invitations"] : [])].map((name) => <button type="button" key={name}
                    aria-current={view === name ? "page" : undefined} onClick={() => { setCode(""); setView(name); }}>{t(name)}</button>)}
            </nav>
            {view === "Invitations" && isOwner ? <>
                <form className={styles.panel} onSubmit={invite}>
                    <h2>{t("Invite a workspace member")}</h2>
                    <p className={styles.muted}>{t("Share the single-use invitation code privately. The recipient enters it on the workspace invitation page.")}</p>
                    <label>{t("Email")}<input name="email" required type="email" maxLength={254}/></label>
                    <div><button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>{t("Issue invitation")}</button></div>
                    {code && <label>{t("Invitation code")}<input readOnly value={code} onFocus={(event) => event.currentTarget.select()} autoComplete="off"/></label>}
                </form>
                <ResourceState resource={invitations} empty={invitationRows.length === 0} emptyTitle="No invitations yet">
                    <div className={styles.tableFrame}><table className={styles.table} aria-label={t("Workspace invitations")}>
                        <thead><tr><th>{t("Email")}</th><th>{t("Status")}</th><th>{t("Expires")}</th><th>{t("Actions")}</th></tr></thead>
                        <tbody>{invitationRows.map((row) => <tr key={row.id}>
                            <td>{row.email}</td><td>{t(displayStatus(row.status))}</td><td>{t(displayDate(row.expiresAt, locale))}</td>
                            <td>{row.status === "PENDING" && <button type="button" className="devsphere-button"
                                onClick={() => prepare({ operation: "Revoke invitation", id: row.id, label: row.email })}>{t("Revoke")}</button>}</td>
                        </tr>)}</tbody>
                    </table></div>
                </ResourceState>
            </> : <ResourceState resource={roster} empty={rosterRows.length === 0} emptyTitle="No workspace members found">
                <div className={styles.tableFrame}><table className={styles.table} aria-label={t("Workspace roster")}>
                    <thead><tr><th>{t("Member")}</th><th>{t("Workspace role")}</th><th>{t("Status")}</th><th>{t("Actions")}</th></tr></thead>
                    <tbody>{rosterRows.map((member) => <tr key={member.userId}>
                        <td><strong>{member.displayName}</strong><br/><small>{member.email}</small></td>
                        <td>{t(displayStatus(member.role))}</td><td>{t(displayStatus(member.status))}</td>
                        <td>{isOwner && member.userId !== userId && member.status === "ACTIVE" && <div className={styles.row}>
                            {["Transfer ownership", "Remove member"].map((operation) => <button key={operation} type="button" className="devsphere-button"
                                onClick={() => prepare({ operation, id: member.userId, label: member.displayName || member.email })}>{t(operation)}</button>)}
                        </div>}</td>
                    </tr>)}</tbody>
                </table></div>
            </ResourceState>}
        </ResourceState>
        <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
        <dialog className={styles.dialog} ref={confirm} aria-labelledby="membership-action" onCancel={(event) => { if (action.pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={change}>
                <h2 id="membership-action">{choice?.operation ? t(choice.operation) : ""}</h2><p>{choice?.label}</p>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                <div className={styles.row}>
                    <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => confirm.current.close()}>{t("Cancel")}</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>{t("Confirm")}</button>
                </div>
            </form>
        </dialog>
    </main>;
}
