"use client";

import { useRef, useState } from "react";
import { apiFetch } from "../../lib/api-client";
import useAction from "./useAction";
import useResource from "./useResource";
import { deadlineReviewHref, manualProposalPayload } from "./deadline-review-api";
import { ActionResult, displayDate, displayStatus, projectPath, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

const feasible = ["OPTIMAL", "FEASIBLE"];
const title = (proposal) => displayStatus(proposal.kind) + " · " + displayDate(proposal.createdAt);

function PlanDetail({ proposal, project, path, roles, refresh, slug }) {
    const action = useAction();
    const dialog = useRef(null);
    const isPm = roles.includes("PM");
    const current = proposal.baseProjectVersion === project.version;
    const solved = feasible.includes(proposal.solverStatus);
    const preview = useResource(solved || proposal.status === "APPLIED" ? path + "/preview" : null);
    const consent = useResource(isPm && proposal.changesCommittedDeadline && ["APPROVED", "APPLIED"].includes(proposal.status)
        ? path + "/deadline-consent" : null);
    const versions = { expectedProposalVersion: proposal.version, expectedProjectVersion: project.version };

    async function change(operation) {
        return action.run(async () => {
            await apiFetch(path + "/" + operation, {
                method: "POST",
                body: operation === "solve" ? { ...versions, solverLimitSeconds: 15 } : versions,
            });
            refresh();
        }, "Proposal updated.");
    }

    return <section className={styles.panel} aria-label="Selected proposal">
        <div className={styles.row}><h2>{title(proposal)}</h2><span className={styles.chip}>{displayStatus(proposal.status)}</span></div>
        <dl className={styles.metrics}>
            <div><dt>Source revision</dt><dd>{proposal.baseProjectVersion}</dd></div>
            <div><dt>Solver</dt><dd>{displayStatus(proposal.solverStatus)}</dd></div>
            <div><dt>Current project revision</dt><dd>{project.version}</dd></div>
        </dl>
        {!current && proposal.status !== "APPLIED" && <p className={styles.error}>Project data changed. Create a new proposal to use the current revision.</p>}
        {["INFEASIBLE", "UNKNOWN", "ERROR"].includes(proposal.solverStatus) && <p role="status">No ready schedule. Check dependencies, capacity and dates before solving again.</p>}
        {(solved || proposal.status === "APPLIED") && <ResourceState resource={preview}>
            {preview.data && <div className={styles.stack}>
                <dl className={styles.metrics}>
                    <div><dt>Scheduled tasks</dt><dd>{preview.data.proposedTaskCount}</dd></div>
                    <div><dt>Forecast finish</dt><dd>{displayDate(preview.data.forecastFinish)}</dd></div>
                </dl>
                {preview.data.tasks?.length > 0 && <div className={styles.tableFrame}><table className={styles.table} aria-label="Proposed dates">
                    <thead><tr><th scope="col">Task</th><th scope="col">Start</th><th scope="col">Finish</th></tr></thead>
                    <tbody>{preview.data.tasks.map((task) => <tr key={task.tempKey || task.workItemId}>
                        <td>{task.title}</td><td>{displayDate(task.startAt)}</td><td>{displayDate(task.finishAt)}</td>
                    </tr>)}</tbody>
                </table></div>}
            </div>}
        </ResourceState>}
        {isPm && proposal.changesCommittedDeadline && (
            consent.pending || consent.data || consent.error ? <ResourceState resource={consent}>
                {consent.data && <DeadlineConsentSummary consent={consent} slug={slug}
                    canShare={current && proposal.status === "APPROVED"} />}
            </ResourceState> : <p>Proposed deadline {displayDate(proposal.proposedCommittedDeadline)}</p>
        )}
        {isPm && current && <div className={styles.row}>
            {proposal.status === "DRAFT" && <button type="button" className="devsphere-button devsphere-button-primary"
                disabled={action.pending} onClick={() => change("solve")}>{action.pending ? "Solving…" : "Solve schedule"}</button>}
            {proposal.status === "PENDING_APPROVAL" && solved && preview.data && <button type="button" className="devsphere-button devsphere-button-primary"
                disabled={action.pending} onClick={() => change("approve")}>Approve proposal</button>}
            {proposal.status === "APPROVED" && solved && preview.data && (!proposal.changesCommittedDeadline || consent.data?.confirmed) && <button type="button" className="devsphere-button devsphere-button-primary"
                disabled={action.pending} onClick={() => dialog.current.showModal()}>Apply plan</button>}
        </div>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
        <dialog className={styles.dialog} ref={dialog} aria-labelledby="apply-plan-title" onCancel={(event) => { if (action.pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={async (event) => { event.preventDefault(); if (await change("apply")) dialog.current?.close(); }}>
                <h2 id="apply-plan-title">Apply plan</h2>
                <p>Apply the approved schedule for {preview.data?.proposedTaskCount ?? 0} tasks.</p>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                <div className={styles.row}>
                    <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => dialog.current.close()}>Cancel</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>Confirm apply</button>
                </div>
            </form>
        </dialog>
    </section>;
}

function DeadlineConsentSummary({ consent, slug, canShare }) {
    const copy = useAction();
    const { data } = consent;
    const reviewPath = slug && deadlineReviewHref(slug, data.proposalId);
    return <section className={styles.stack} aria-label="Client deadline consent">
        <h3>Client deadline consent</h3>
        <p>Proposed deadline {displayDate(data.proposedCommittedDeadline)}</p>
        <p>{data.confirmed ? `Confirmed on ${displayDate(data.confirmedAt)}`
            : data.deadlineApproverUserId ? "Awaiting client confirmation" : "Choose a deadline approver in Project Settings."}</p>
        <div className={styles.row}>
            {reviewPath && canShare && !data.confirmed && data.deadlineApproverUserId && (
                <button type="button" className="devsphere-button" disabled={copy.pending} onClick={() =>
                    copy.run(() => navigator.clipboard.writeText(new URL(reviewPath, window.location.origin).href), "Review link copied.")}>Copy client review link</button>
            )}
            <button type="button" className="devsphere-button" onClick={consent.reload}>Refresh consent</button>
        </div>
        <ActionResult action={copy} className={styles.status} errorClassName={styles.error}/>
    </section>;
}

export default function ProjectPlanning({ workspaceId, projectId, workspace, roles, requestedProposal }) {
    const path = projectPath(workspaceId, projectId);
    const access = roles.includes("PM");
    const plans = useResource(access ? path + "/plan-proposals" : null);
    const project = useResource(access ? path : null);
    const action = useAction();
    const [selected, setSelected] = useState(requestedProposal);
    const proposal = selected ? plans.data?.find((row) => row.id === selected) : plans.data?.[0];

    function refresh() {
        plans.reload();
        project.reload();
    }

    function create(event) {
        event.preventDefault();
        if (!roles.includes("PM") || project.data?.version == null) return;
        const deadline = new FormData(event.currentTarget).get("proposedDeadline");
        void action.run(async () => {
            const result = await apiFetch(path + "/plan-proposals", {
                method: "POST", body: manualProposalPayload(project.data, deadline),
            });
            setSelected(result.id);
            refresh();
        }, "Draft proposal created.");
    }

    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}><div><h1>Planning</h1><p className={styles.muted}>Compare schedule proposals and solver results.</p></div>
            {roles.includes("PM") && <form className={`${styles.panel} ${styles.row}`} onSubmit={create}>
                <label>Proposed committed deadline (optional)<input name="proposedDeadline" type="date"
                    disabled={action.pending || !project.data} /></label>
                <button type="submit" className="devsphere-button devsphere-button-primary"
                    disabled={action.pending || !project.data}>Create manual proposal</button>
            </form>}</header>
        {!access ? <p>Planning access is restricted.</p> : <div className={styles.split}>
            <div className={styles.stack}>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                {selected && plans.data && !proposal && <p role="status">This proposal is no longer available. Choose a proposal from history.</p>}
                <ResourceState resource={plans} empty={plans.data?.length === 0} emptyTitle="No proposals yet">
                    <ResourceState resource={project}>{proposal && project.data && <PlanDetail key={`${proposal.id}-${proposal.version}`} path={path + "/plan-proposals/" + encodeURIComponent(proposal.id)}
                        proposal={proposal} project={project.data} roles={roles} refresh={refresh} slug={workspace?.slug}/>}</ResourceState>
                </ResourceState>
            </div>
            <aside className={styles.panel}>
                <h2>Proposal history</h2>
                {plans.data?.length ? plans.data.map((item) => <button key={item.id} type="button" className="devsphere-button"
                    aria-pressed={item.id === proposal?.id} onClick={() => setSelected(item.id)}>{title(item)} · {displayStatus(item.status)}</button>)
                    : <p className={styles.muted}>Saved proposals appear here.</p>}
            </aside>
        </div>}
    </main>;
}
