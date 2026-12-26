"use client";

import { useLocale } from "../appearance/LocaleProvider";
import { useRef, useState } from "react";
import { apiFetch } from "../../lib/api-client";
import { normalizeProjectTimezone, projectTimezoneOptions, resolveDefaultProjectTimezone } from "../../lib/project-timezones";
import useAction from "./useAction";
import useResource from "./useResource";
import { ActionResult, displayStatus, projectPath, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

function SettingsContent({ data, path, workspace, userId, roles, reload, onAccepted, onEdit }) {
    const { t } = useLocale();
    const isPm = roles.includes("PM");
    const isOwner = workspace?.ownerId === userId;
    const canEdit = isPm && ["PLANNING", "ACTIVE", "ON_HOLD"].includes(data.status);
    const candidates = useResource(isOwner || canEdit ? "/api/v1/workspaces/" + encodeURIComponent(workspace.id) + "/members" : null);
    const assignment = useResource(path + "/pm-assignments/current");
    const projectMembers = useResource(canEdit ? path + "/members" : null);
    const clients = projectMembers.data?.filter((member) => member.status === "ACTIVE" && member.roles.includes("CLIENT")) ?? [];
    const profiles = new Map((candidates.data ?? []).map((member) => [member.userId, member]));
    const action = useAction();
    const [operation, setOperation] = useState("");
    const dialog = useRef(null);
    const transitions = {
        PLANNING: ["activate"], ACTIVE: ["hold", "complete"], ON_HOLD: ["activate", "complete"],
        COMPLETED: isOwner ? ["archive"] : [],
    };

    function save(event) {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        if (!canEdit) return;
        void action.run(async () => {
            await apiFetch(path, { method: "PATCH", body: {
                name: values.get("name").trim(), description: values.get("description").trim(),
                objective: values.get("objective").trim(), timezone: normalizeProjectTimezone(values.get("timezone")),
                ...(values.get("plannedStart") ? { plannedStart: values.get("plannedStart") }
                    : data.plannedStart ? { clearPlannedStart: true } : {}),
                ...(values.get("deadlineApproverId") && values.get("deadlineApproverId") !== data.deadlineApproverId
                    ? { deadlineApproverId: values.get("deadlineApproverId") } : {}),
                sprintLengthDays: Number(values.get("sprintLengthDays")), expectedVersion: data.version,
            } });
            reload();
        }, "Project settings saved.");
    }

    async function transition(event) {
        event.preventDefault();
        if (await action.run(async () => {
            await apiFetch(path + "/" + operation, { method: "POST", body: { expectedVersion: data.version } });
            reload();
        }, "Project status updated.")) dialog.current.close();
    }

    function propose(event) {
        event.preventDefault();
        const candidateUserId = new FormData(event.currentTarget).get("candidate");
        if (!candidateUserId || !isOwner) return;
        void action.run(async () => {
            await apiFetch(path + "/pm-assignments", { method: "POST", body: { candidateUserId, expectedVersion: data.version } });
            assignment.reload();
        }, "PM nomination sent.");
    }

    function respond(accept) {
        const current = assignment.data;
        if (!current || current.candidateUserId !== userId) return;
        void action.run(async () => {
            await apiFetch(path + "/pm-assignments/" + encodeURIComponent(current.id) + (accept ? "/accept" : "/decline"),
                { method: "POST", body: { expectedVersion: data.version } });
            assignment.reload();
            reload();
            if (accept) onAccepted?.();
        }, accept ? "PM nomination accepted." : "PM nomination declined.");
    }

    return <div className={styles.split}>
        <section className={styles.panel}>
            <h2>{t("Project details")}</h2>
            <form key={data.version} className={styles.stack} onSubmit={save} onChange={onEdit}>
                <fieldset disabled={!canEdit || action.pending} className={styles.stack}>
                    <label>{t("Project name")}<input name="name" defaultValue={data.name} maxLength={160} required/></label>
                    <label>{t("Description")}<textarea name="description" defaultValue={data.description || ""}/></label>
                    <label>{t("Objective")}<textarea name="objective" defaultValue={data.objective || ""}/></label>
                    <label>{t("Time zone")}
                        <select name="timezone" defaultValue={normalizeProjectTimezone(data.timezone) || resolveDefaultProjectTimezone()} required>
                            {projectTimezoneOptions(data.timezone).map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </select>
                    </label>
                    <label>{t("Planned start")}<input name="plannedStart" type="date" required={data.status === "ACTIVE"} defaultValue={data.plannedStart || ""}/></label>
                    {data.status === "ACTIVE" && <small>{t("Active projects require a planned start date.")}</small>}
                    <label>{t("Sprint length (days)")}<input name="sprintLengthDays" type="number" min={1} max={90} defaultValue={data.sprintLengthDays} required/></label>
                    {canEdit && <ResourceState resource={projectMembers}>
                        <ResourceState resource={candidates}>
                            <label>{t("Deadline approver")}
                                <select name="deadlineApproverId" defaultValue={data.deadlineApproverId || ""} disabled={clients.length === 0}>
                                    <option value="" disabled>{t("Select an active client")}</option>
                                    {clients.map(({ userId }) => <option key={userId} value={userId}>
                                        {profiles.get(userId)?.displayName || profiles.get(userId)?.email || t("Client member")}
                                    </option>)}
                                </select>
                            </label>
                            {clients.length === 0 && <p className={styles.muted}>{t("Add a client project member before choosing an approver.")}</p>}
                        </ResourceState>
                    </ResourceState>}
                    {canEdit && <div><button className="devsphere-button devsphere-button-primary" type="submit">{t("Save changes")}</button></div>}
                </fieldset>
            </form>
            <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
        </section>
        <div className={styles.stack}>
            <section className={styles.panel}>
                <h2>{t("Project lifecycle")}</h2><p>{t(displayStatus(data.status))}</p>
                {(isPm || isOwner) && <div className={styles.row}>{(transitions[data.status] || [])
                    .filter((key) => key === "archive" ? isOwner : isPm).map((key) => <button key={key} type="button" className="devsphere-button"
                        onClick={() => { setOperation(key); dialog.current.showModal(); }}>{t(displayStatus(key))}</button>)}</div>}
            </section>
            <section className={styles.panel}>
                <h2>{t("Project manager assignment")}</h2>
                <ResourceState resource={assignment}>
                    <p>{t(assignment.data ? displayStatus(assignment.data.status) : "No pending assignment.")}</p>
                    {assignment.data?.status === "PENDING" && assignment.data.candidateUserId === userId && <div className={styles.row}>
                        <button type="button" className="devsphere-button devsphere-button-primary" disabled={action.pending} onClick={() => respond(true)}>{t("Accept")}</button>
                        <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => respond(false)}>{t("Decline")}</button>
                    </div>}
                </ResourceState>
                {isOwner && <ResourceState resource={candidates}><form onSubmit={propose} className={styles.stack}>
                    <label>{t("Active workspace member")}<select name="candidate" defaultValue="" required><option value="">{t("Choose a member")}</option>
                        {candidates.data?.filter((candidate) => candidate.status === "ACTIVE").map((candidate) =>
                            <option key={candidate.userId} value={candidate.userId}>{candidate.displayName || candidate.email}</option>)}
                    </select></label>
                    <button type="submit" className="devsphere-button" disabled={action.pending}>{t("Nominate PM")}</button>
                </form></ResourceState>}
            </section>
        </div>
        <dialog ref={dialog} className={styles.dialog} aria-labelledby="project-transition-title" onCancel={(event) => { if (action.pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={transition}>
                <h2 id="project-transition-title">{t("{action} project", { action: t(displayStatus(operation)) })}</h2>
                <p>{t("Confirm this change for {name}.", { name: data.name })}</p>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                <div className={styles.row}>
                    <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => dialog.current.close()}>{t("Cancel")}</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>{t("Confirm")}</button>
                </div>
            </form>
        </dialog>
    </div>;
}

export default function ProjectSettings({ workspaceId, projectId, roles, workspace, userId, onAccepted }) {
    const { t } = useLocale();
    const path = projectPath(workspaceId, projectId);
    const [editing, setEditing] = useState(false);
    const resource = useResource(path, { paused: editing });
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}><h1>{t("Project settings")}</h1></header>
        <ResourceState resource={resource}>{resource.data && <SettingsContent data={resource.data} path={path} roles={roles}
            workspace={workspace} userId={userId} onEdit={() => setEditing(true)} reload={() => {
                setEditing(false);
                resource.reload();
            }} onAccepted={onAccepted}/>}</ResourceState>
    </main>;
}
