"use client";

import { useRef, useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import useAction from "./useAction";
import useResource from "./useResource";
import { deadlineReviewHref, manualProposalPayload } from "./deadline-review-api";
import { ActionResult, displayDate, displayStatus, projectPath, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

const feasible = ["OPTIMAL", "FEASIBLE"];
const title = (proposal) => displayStatus(proposal.kind) + " · " + displayDate(proposal.createdAt);

function PlanDetail({ proposal, project, path, roles, refresh, slug }) {
    const { locale, t, formatNumber } = useLocale();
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

    return <section className={styles.panel} aria-label={t("Selected proposal")}>
        <div className={styles.row}><h2>{t(displayStatus(proposal.kind))} · {displayDate(proposal.createdAt, locale)}</h2><span className={styles.chip}>{t(displayStatus(proposal.status))}</span></div>
        <dl className={styles.metrics}>
            <div><dt>{t("Source revision")}</dt><dd>{formatNumber(proposal.baseProjectVersion)}</dd></div>
            <div><dt>{t("Solver")}</dt><dd>{t(displayStatus(proposal.solverStatus))}</dd></div>
            <div><dt>{t("Current project revision")}</dt><dd>{formatNumber(project.version)}</dd></div>
        </dl>
        {!current && proposal.status !== "APPLIED" && <p className={styles.error}>{t("Project data changed. Create a new proposal to use the current revision.")}</p>}
        {["INFEASIBLE", "UNKNOWN", "ERROR"].includes(proposal.solverStatus) && <p role="status">{t("No ready schedule. Check dependencies, capacity and dates before solving again.")}</p>}
        {(solved || proposal.status === "APPLIED") && <ResourceState resource={preview}>
            {preview.data && <div className={styles.stack}>
                <dl className={styles.metrics}>
                    <div><dt>{t("Scheduled tasks")}</dt><dd>{formatNumber(preview.data.proposedTaskCount)}</dd></div>
                    <div><dt>{t("Forecast finish")}</dt><dd>{t(displayDate(preview.data.forecastFinish, locale))}</dd></div>
                </dl>
                {preview.data.tasks?.length > 0 && <div className={styles.tableFrame}><table className={styles.table} aria-label={t("Proposed dates")}>
                    <thead><tr><th scope="col">{t("Task")}</th><th scope="col">{t("Start")}</th><th scope="col">{t("Finish")}</th></tr></thead>
                    <tbody>{preview.data.tasks.map((task) => <tr key={task.tempKey || task.workItemId}>
                        <td>{task.title}</td><td>{t(displayDate(task.startAt, locale))}</td><td>{t(displayDate(task.finishAt, locale))}</td>
                    </tr>)}</tbody>
                </table></div>}
            </div>}
        </ResourceState>}
        {isPm && proposal.changesCommittedDeadline && (
            consent.pending || consent.data || consent.error ? <ResourceState resource={consent}>
                {consent.data && <DeadlineConsentSummary consent={consent} slug={slug}
                    canShare={current && proposal.status === "APPROVED"} />}
            </ResourceState> : <p>{t("Proposed deadline {date}", { date: displayDate(proposal.proposedCommittedDeadline, locale) })}</p>
        )}
        {isPm && current && <div className={styles.row}>
            {proposal.status === "DRAFT" && <button type="button" className="devsphere-button devsphere-button-primary"
                disabled={action.pending} onClick={() => change("solve")}>{t(action.pending ? "Solving…" : "Solve schedule")}</button>}
            {proposal.status === "PENDING_APPROVAL" && solved && preview.data && <button type="button" className="devsphere-button devsphere-button-primary"
                disabled={action.pending} onClick={() => change("approve")}>{t("Approve proposal")}</button>}
            {proposal.status === "APPROVED" && solved && preview.data && (!proposal.changesCommittedDeadline || consent.data?.confirmed) && <button type="button" className="devsphere-button devsphere-button-primary"
                disabled={action.pending} onClick={() => dialog.current.showModal()}>{t("Apply plan")}</button>}
        </div>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
        <dialog className={styles.dialog} ref={dialog} aria-labelledby="apply-plan-title" onCancel={(event) => { if (action.pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={async (event) => { event.preventDefault(); if (await change("apply")) dialog.current?.close(); }}>
                <h2 id="apply-plan-title">{t("Apply plan")}</h2>
                <p>{t("Apply the approved schedule for {count} tasks.", { count: formatNumber(preview.data?.proposedTaskCount ?? 0) })}</p>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                <div className={styles.row}>
                    <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => dialog.current.close()}>{t("Cancel")}</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>{t("Confirm apply")}</button>
                </div>
            </form>
        </dialog>
    </section>;
}

function DeadlineConsentSummary({ consent, slug, canShare }) {
    const { locale, t } = useLocale();
    const copy = useAction();
    const { data } = consent;
    const reviewPath = slug && deadlineReviewHref(slug, data.proposalId);
    return <section className={styles.stack} aria-label={t("Client deadline consent")}>
        <h3>{t("Client deadline consent")}</h3>
        <p>{t("Proposed deadline {date}", { date: displayDate(data.proposedCommittedDeadline, locale) })}</p>
        <p>{data.confirmed ? t("Confirmed on {date}", { date: displayDate(data.confirmedAt, locale) })
            : t(data.deadlineApproverUserId ? "Awaiting client confirmation" : "Choose a deadline approver in Project Settings.")}</p>
        <div className={styles.row}>
            {reviewPath && canShare && !data.confirmed && data.deadlineApproverUserId && (
                <button type="button" className="devsphere-button" disabled={copy.pending} onClick={() =>
                    copy.run(() => navigator.clipboard.writeText(new URL(reviewPath, window.location.origin).href), "Review link copied.")}>{t("Copy client review link")}</button>
            )}
            <button type="button" className="devsphere-button" onClick={consent.reload}>{t("Refresh consent")}</button>
        </div>
        <ActionResult action={copy} className={styles.status} errorClassName={styles.error}/>
    </section>;
}

export default function ProjectPlanning({ workspaceId, projectId, workspace, roles, requestedProposal }) {
    const { locale, t } = useLocale();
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
        <header className={styles.top}><div><h1>{t("Planning")}</h1><p className={styles.muted}>{t("Compare schedule proposals and solver results.")}</p></div>
            {roles.includes("PM") && <form className={`${styles.panel} ${styles.row}`} onSubmit={create}>
                <label>{t("Proposed committed deadline (optional)")}<input name="proposedDeadline" type="date"
                    disabled={action.pending || !project.data} /></label>
                <button type="submit" className="devsphere-button devsphere-button-primary"
                    disabled={action.pending || !project.data}>{t("Create manual proposal")}</button>
            </form>}</header>
        {!access ? <p>{t("Planning access is restricted.")}</p> : <div className={styles.split}>
            <div className={styles.stack}>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                {selected && plans.data && !proposal && <p role="status">{t("This proposal is no longer available. Choose a proposal from history.")}</p>}
                <ResourceState resource={plans} empty={plans.data?.length === 0} emptyTitle="No proposals yet">
                    <ResourceState resource={project}>{proposal && project.data && <PlanDetail key={`${proposal.id}-${proposal.version}`} path={path + "/plan-proposals/" + encodeURIComponent(proposal.id)}
                        proposal={proposal} project={project.data} roles={roles} refresh={refresh} slug={workspace?.slug}/>}</ResourceState>
                </ResourceState>
            </div>
            <aside className={styles.panel}>
                <h2>{t("Proposal history")}</h2>
                {plans.data?.length ? plans.data.map((item) => <button key={item.id} type="button" className="devsphere-button"
                    aria-pressed={item.id === proposal?.id} onClick={() => setSelected(item.id)}>{t(displayStatus(item.kind))} · {displayDate(item.createdAt, locale)} · {t(displayStatus(item.status))}</button>)
                    : <p className={styles.muted}>{t("Saved proposals appear here.")}</p>}
            </aside>
        </div>}
    </main>;
}
