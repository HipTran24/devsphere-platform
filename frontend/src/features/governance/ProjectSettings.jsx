"use client";

import { useRef, useState } from "react";
import { apiFetch } from "../../lib/api-client";
import useAction from "./useAction";
import useResource from "./useResource";
import { ActionResult, displayStatus, projectPath, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

function SettingsContent({ data, path, workspace, userId, roles, reload, onAccepted }) {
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
                objective: values.get("objective").trim(), timezone: values.get("timezone").trim(),
                ...(values.get("plannedStart") ? { plannedStart: values.get("plannedStart") } : {}),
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
            <h2>Project details</h2>
            <form key={data.version} className={styles.stack} onSubmit={save}>
                <fieldset disabled={!canEdit || action.pending} className={styles.stack}>
                    <label>Project name<input name="name" defaultValue={data.name} maxLength={160} required/></label>
                    <label>Description<textarea name="description" defaultValue={data.description || ""}/></label>
                    <label>Objective<textarea name="objective" defaultValue={data.objective || ""}/></label>
                    <label>Time zone<input name="timezone" defaultValue={data.timezone} required/></label>
                    <label>Planned start<input name="plannedStart" type="date" defaultValue={data.plannedStart || ""}/></label>
                    <label>Sprint length (days)<input name="sprintLengthDays" type="number" min={1} max={90} defaultValue={data.sprintLengthDays} required/></label>
                    {canEdit && <ResourceState resource={projectMembers}>
                        <ResourceState resource={candidates}>
                            <label>Deadline approver
                                <select name="deadlineApproverId" defaultValue={data.deadlineApproverId || ""} disabled={clients.length === 0}>
                                    <option value="" disabled>Select an active client</option>
                                    {clients.map(({ userId }) => <option key={userId} value={userId}>
                                        {profiles.get(userId)?.displayName || profiles.get(userId)?.email || "Client member"}
                                    </option>)}
                                </select>
                            </label>
                            {clients.length === 0 && <p className={styles.muted}>Add a client project member before choosing an approver.</p>}
                        </ResourceState>
                    </ResourceState>}
                    {canEdit && <div><button className="devsphere-button devsphere-button-primary" type="submit">Save changes</button></div>}
                </fieldset>
            </form>
            <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
        </section>
        <div className={styles.stack}>
            <section className={styles.panel}>
                <h2>Project lifecycle</h2><p>{displayStatus(data.status)}</p>
                {(isPm || isOwner) && <div className={styles.row}>{(transitions[data.status] || [])
                    .filter((key) => key === "archive" ? isOwner : isPm).map((key) => <button key={key} type="button" className="devsphere-button"
                        onClick={() => { setOperation(key); dialog.current.showModal(); }}>{displayStatus(key)}</button>)}</div>}
            </section>
            <section className={styles.panel}>
                <h2>Project manager assignment</h2>
                <ResourceState resource={assignment}>
                    <p>{assignment.data ? displayStatus(assignment.data.status) : "No pending assignment."}</p>
                    {assignment.data?.status === "PENDING" && assignment.data.candidateUserId === userId && <div className={styles.row}>
                        <button type="button" className="devsphere-button devsphere-button-primary" disabled={action.pending} onClick={() => respond(true)}>Accept</button>
                        <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => respond(false)}>Decline</button>
                    </div>}
                </ResourceState>
                {isOwner && <ResourceState resource={candidates}><form onSubmit={propose} className={styles.stack}>
                    <label>Active workspace member<select name="candidate" defaultValue="" required><option value="">Choose a member</option>
                        {candidates.data?.filter((candidate) => candidate.status === "ACTIVE").map((candidate) =>
                            <option key={candidate.userId} value={candidate.userId}>{candidate.displayName || candidate.email}</option>)}
                    </select></label>
                    <button type="submit" className="devsphere-button" disabled={action.pending}>Nominate PM</button>
                </form></ResourceState>}
            </section>
        </div>
        <dialog ref={dialog} className={styles.dialog} aria-labelledby="project-transition-title" onCancel={(event) => { if (action.pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={transition}>
                <h2 id="project-transition-title">{displayStatus(operation)} project</h2>
                <p>Confirm this change for {data.name}.</p>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                <div className={styles.row}>
                    <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => dialog.current.close()}>Cancel</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>Confirm</button>
                </div>
            </form>
        </dialog>
    </div>;
}

export default function ProjectSettings({ workspaceId, projectId, roles, workspace, userId, onAccepted }) {
    const path = projectPath(workspaceId, projectId);
    const resource = useResource(path);
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}><h1>Project settings</h1></header>
        <ResourceState resource={resource}>{resource.data && <SettingsContent data={resource.data} path={path} roles={roles}
            workspace={workspace} userId={userId} reload={resource.reload} onAccepted={onAccepted}/>}</ResourceState>
    </main>;
}
