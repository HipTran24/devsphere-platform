"use client";

import { useRef, useState } from "react";
import { CalendarClock, CheckCircle2, ChevronRight, Clock3, Cpu, Layers, Sparkles } from "lucide-react";
import EdgeDetailDrawer, { EdgeDetailStage } from "../../components/ui/EdgeDetailDrawer";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import useAction from "./useAction";
import useResource from "./useResource";
import { deadlineReviewHref, manualProposalPayload } from "./deadline-review-api";
import { ActionResult, displayDate, displayStatus, projectPath, ResourceState } from "./WorkflowState";
import ProjectAIAction from "../project/ai/ProjectAIAction";
import ProjectAiAccess, { RequestAiPermission } from "../project/ai/ProjectAiAccess";
import ProjectPlanImport from "./ProjectPlanImport";
import ProjectRoadmap from "../project/ai/ProjectRoadmap";
import styles from "./Governance.module.css";

const feasible = ["OPTIMAL", "FEASIBLE"];

function statusTone(status) {
    if (status === "APPLIED") return "good";
    if (status === "APPROVED") return "brand";
    if (status === "PENDING_APPROVAL") return "warn";
    if (status === "REJECTED") return "danger";
    return undefined;
}

function solverTone(solverStatus) {
    if (solverStatus === "OPTIMAL") return "good";
    if (solverStatus === "FEASIBLE") return "brand";
    if (["INFEASIBLE", "ERROR"].includes(solverStatus)) return "danger";
    if (solverStatus === "UNKNOWN") return "warn";
    return undefined;
}

function ProposalKindIcon({ kind }) {
    if (kind === "AI_REQUIREMENT") return <Sparkles size={17} aria-hidden="true" />;
    if (kind === "AUTO_REPLAN") return <Cpu size={17} aria-hidden="true" />;
    return <CalendarClock size={17} aria-hidden="true" />;
}

function PlanDetail({ proposal, project, path, scope, roles, refresh, slug, members }) {
    const { locale, t, formatNumber } = useLocale();
    const action = useAction();
    const [fullAccessNeeded, setFullAccessNeeded] = useState(false);
    const dialog = useRef(null);
    const isPm = roles.includes("PM");
    const current = proposal.baseProjectVersion === project.version;
    const solved = feasible.includes(proposal.solverStatus);
    const preview = useResource(solved || proposal.status === "APPLIED" ? path + "/preview" : null);
    const consent = useResource(isPm && proposal.changesCommittedDeadline && ["APPROVED", "APPLIED"].includes(proposal.status)
        ? path + "/deadline-consent" : null);
    const versions = { expectedProposalVersion: proposal.version, expectedProjectVersion: project.version };
    const roadmap = Number.isInteger(proposal.proposalPayload?.roadmapPhase);
    const recommendations = new Map((proposal.proposalPayload?.items ?? []).map((item) => [item.tempKey, item]));
    const imported = proposal.proposalPayload?.importedPlan === true;
    const scheduleJob = useResource(imported && isPm && proposal.status === "DRAFT"
        ? scope + "/ai/roadmaps/import/" + proposal.id + "/schedule" : null,
    { interval: 2500, staleTime: 2000 });
    const jobStatus = scheduleJob.data?.status;
    const scheduling = imported && proposal.status === "DRAFT"
        && (scheduleJob.pending || ["QUEUED", "RUNNING", "RETRYING"].includes(jobStatus));
    const conflicts = proposal.proposalPayload?.planConflicts ?? [];
    const predecessors = new Map();
    if (imported) {
        for (const edge of proposal.proposalPayload?.dependencies ?? []) {
            const previous = predecessors.get(edge.successorKey) ?? [];
            const title = recommendations.get(edge.predecessorKey)?.title;
            if (title) predecessors.set(edge.successorKey, [...previous, title]);
        }
    }
    const names = new Map(members.map((member) => [member.userId ?? member.id, member.displayName]));

    async function change(operation) {
        return action.run(async () => {
            try {
                await apiFetch(path + "/" + operation, {
                    method: "POST",
                    body: operation === "solve" ? { ...versions, solverLimitSeconds: 15 } : versions,
                });
                setFullAccessNeeded(false);
            } catch (error) {
                setFullAccessNeeded(error.code === "AI_ACCESS_REQUIRED");
                throw error;
            }
            refresh();
        }, "Proposal updated.");
    }

    return <section className={styles.panel} aria-label={t("Selected proposal")}>
        <div className={styles.capacityHeader}>
            <div className={styles.proposalLead}>
                <span className={styles.proposalIcon} data-kind={proposal.kind}>
                    <ProposalKindIcon kind={proposal.kind} />
                </span>
                <div>
                    <h2>{t(displayStatus(proposal.kind))} · {displayDate(proposal.createdAt, locale)}</h2>
                </div>
            </div>
            <span className={styles.toneBadge} data-tone={statusTone(proposal.status)}>
                {t(displayStatus(proposal.status))}
            </span>
        </div>

        {isPm && <ProjectAIAction scope={scope} type="AI_CRITIQUE" targetId={proposal.id} />}
        {fullAccessNeeded && <RequestAiPermission scope={scope} capability="FULL_ACCESS" />}

        {imported && <div className={styles.detailBlock}>
            <h3>{t("Imported project plan")}</h3>
            <p>{proposal.proposalPayload.planSummary}</p>
            {conflicts.length > 0 && <>
                <strong>{t("Differences from the approved plan")}</strong>
                <ul>{conflicts.map((item, i) => <li key={i}>{item}</li>)}</ul>
            </>}
            {proposal.assumptions?.length > 0 && <>
                <strong>{t("Estimates and assumptions to review")}</strong>
                <ul>{proposal.assumptions.map((item, i) => <li key={i}>{item}</li>)}</ul>
            </>}
        </div>}

        <dl className={styles.metricTiles}>
            <div className={styles.metricTile}>
                <dt>{t("Source revision")}</dt>
                <dd>{formatNumber(proposal.baseProjectVersion)}</dd>
            </div>
            <div className={styles.metricTile}>
                <dt>{t("Solver")}</dt>
                <dd>
                    <span className={styles.toneBadge} data-tone={solverTone(proposal.solverStatus)}>
                        {t(displayStatus(proposal.solverStatus))}
                    </span>
                </dd>
            </div>
            <div className={styles.metricTile}>
                <dt>{t("Current project revision")}</dt>
                <dd>{formatNumber(project.version)}</dd>
            </div>
        </dl>

        {!current && proposal.status !== "APPLIED" && <p className={styles.error}>{t("Project data changed. Create a new proposal to use the current revision.")}</p>}
        {scheduling && <p role="status">{t("Scheduling work and choosing assignees…")}</p>}
        {imported && jobStatus === "FAILED" && <p role="alert" className={styles.error}>
            {t("The proposal is saved. Check project dates and capacity, then retry scheduling.")}
        </p>}
        {["INFEASIBLE", "UNKNOWN", "ERROR"].includes(proposal.solverStatus) && <p role="status">{t("No ready schedule. Check dependencies, capacity and dates before solving again.")}</p>}

        {(solved || proposal.status === "APPLIED") && <ResourceState resource={preview}>
            {preview.data && <div className={styles.stack}>
                <dl className={styles.metricTiles} style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                    <div className={styles.metricTile}>
                        <dt>{t("Scheduled tasks")}</dt>
                        <dd>{formatNumber(preview.data.proposedTaskCount)}</dd>
                    </div>
                    <div className={styles.metricTile}>
                        <dt>{t("Forecast finish")}</dt>
                        <dd>{t(displayDate(preview.data.forecastFinish, locale))}</dd>
                    </div>
                </dl>
                {preview.data.tasks?.length > 0 && <div className={styles.tableFrame}><table className={styles.table} aria-label={t("Proposed dates")}>
                    <thead><tr><th scope="col">{t("Task")}</th>{roadmap && <><th scope="col">{t("Sprint")}</th><th scope="col">{t("Suggested assignee")}</th></>}<th scope="col">{t("Start")}</th><th scope="col">{t("Finish")}</th></tr></thead>
                    <tbody>{preview.data.tasks.map((task) => {
                        const item = recommendations.get(task.tempKey);
                        return <tr key={task.tempKey || task.workItemId}>
                        <td>
                            {task.title}
                            {imported && item && <div>
                                <small>{t("{minutes} min", { minutes: formatNumber(item.estimateMinutes) })}</small>
                                {predecessors.has(task.tempKey) && <div><small>{t("After {tasks}", {
                                    tasks: predecessors.get(task.tempKey).join(", "),
                                })}</small></div>}
                            </div>}
                        </td>
                        {roadmap && <><td>{item?.sprintName || "—"}</td><td>
                            <strong>{names.get(item?.developerId) || t("Unassigned")}</strong>
                            {item?.recommendation && <small>{t("Level {level} · {count} accepted tasks", {
                                level: formatNumber(item.recommendation.skillLevel), count: formatNumber(item.recommendation.acceptedWork),
                            })}</small>}
                        </td></>}
                        <td>{t(displayDate(task.startAt, locale))}</td><td>{t(displayDate(task.finishAt, locale))}</td>
                        </tr>;
                    })}</tbody>
                </table></div>}
            </div>}
        </ResourceState>}

        {isPm && proposal.changesCommittedDeadline && (
            consent.pending || consent.data || consent.error ? <ResourceState resource={consent}>
                {consent.data && <DeadlineConsentSummary consent={consent} slug={slug}
                    canShare={current && proposal.status === "APPROVED"} />}
            </ResourceState> : <div className={styles.detailBlock}><p>{t("Proposed deadline {date}", { date: displayDate(proposal.proposedCommittedDeadline, locale) })}</p></div>
        )}

        {isPm && current && <div className={styles.row}>
            {proposal.status === "DRAFT" && <button type="button" className={styles.govBtnPrimary}
                disabled={action.pending || scheduling} onClick={() => change("solve")}>{t(action.pending ? "Solving…" : "Solve schedule")}</button>}
            {proposal.status === "PENDING_APPROVAL" && solved && preview.data && <button type="button" className={styles.govBtnPrimary}
                disabled={action.pending} onClick={() => change("approve")}>{t(roadmap ? "Approve and apply schedule" : "Approve proposal")}</button>}
            {proposal.status === "APPROVED" && solved && preview.data && (!proposal.changesCommittedDeadline || consent.data?.confirmed) && <button type="button" className={styles.govBtnPrimary}
                disabled={action.pending} onClick={() => dialog.current.showModal()}>{t("Apply plan")}</button>}
        </div>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
        <dialog className={styles.dialog} ref={dialog} aria-labelledby="apply-plan-title" onCancel={(event) => { if (action.pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={async (event) => { event.preventDefault(); if (await change("apply")) dialog.current?.close(); }}>
                <h2 id="apply-plan-title">{t("Apply plan")}</h2>
                <p>{t("Apply the approved schedule for {count} tasks.", { count: formatNumber(preview.data?.proposedTaskCount ?? 0) })}</p>
                <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                <div className={styles.row}>
                    <button type="button" className={styles.govBtn} disabled={action.pending} onClick={() => dialog.current.close()}>{t("Cancel")}</button>
                    <button type="submit" className={styles.govBtnPrimary} disabled={action.pending}>{t("Confirm apply")}</button>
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
    return <section className={styles.detailBlock} aria-label={t("Client deadline consent")}>
        <h3>{t("Client deadline consent")}</h3>
        <p>{t("Proposed deadline {date}", { date: displayDate(data.proposedCommittedDeadline, locale) })}</p>
        <p>{data.confirmed ? t("Confirmed on {date}", { date: displayDate(data.confirmedAt, locale) })
            : t(data.deadlineApproverUserId ? "Awaiting client confirmation" : "Choose a deadline approver in Project Settings.")}</p>
        <div className={styles.row}>
            {reviewPath && canShare && !data.confirmed && data.deadlineApproverUserId && (
                <button type="button" className={styles.govBtn} disabled={copy.pending} onClick={() =>
                    copy.run(() => navigator.clipboard.writeText(new URL(reviewPath, window.location.origin).href), "Review link copied.")}>{t("Copy client review link")}</button>
            )}
            <button type="button" className={styles.govBtn} onClick={consent.reload}>{t("Refresh consent")}</button>
        </div>
        <ActionResult action={copy} className={styles.status} errorClassName={styles.error}/>
    </section>;
}

export default function ProjectPlanning({ workspaceId, projectId, workspace, roles, requestedProposal, members = [] }) {
    const { locale, t, formatNumber } = useLocale();
    const path = projectPath(workspaceId, projectId);
    const access = roles.includes("PM");
    const plans = useResource(access ? path + "/plan-proposals" : null);
    const project = useResource(access ? path : null);
    const action = useAction();
    const [selected, setSelected] = useState(requestedProposal ?? null);
    const fromHistory = selected ? plans.data?.find((row) => row.id === selected) : null;
    const trackingImport = fromHistory?.status === "DRAFT" && fromHistory.proposalPayload?.importedPlan === true;
    const liveProposal = useResource(trackingImport ? path + "/plan-proposals/" + selected : null, {
        interval: 2500, staleTime: 2000,
    });
    const proposal = liveProposal.data ?? fromHistory;

    function refresh() {
        plans.reload();
        project.reload();
        liveProposal.reload();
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

    const detailOpen = Boolean(proposal && project.data);
    const list = plans.data ?? [];
    const appliedProposal = list.find((item) => item.status === "APPLIED");
    const pendingCount = list.filter((item) => item.status === "PENDING_APPROVAL").length;
    const solvedCount = list.filter((item) => feasible.includes(item.solverStatus)).length;

    return <main className={styles.page} data-planning="" id="main-content" tabIndex={-1}>
        <EdgeDetailStage open={detailOpen}>
            <header className={styles.top}>
                <div>
                    <h1>{t("AI Planning")}</h1>
                    <p className={styles.muted}>{t("Compare schedule proposals and solver results.")}</p>
                </div>
                {project.data && (
                    <span className={styles.toneBadge} data-tone="brand">
                        {t("Revision #{version}", { version: formatNumber(project.version ?? project.data.version ?? 0) })}
                    </span>
                )}
            </header>

            {!access ? <p>{t("Planning access is restricted.")}</p> : (
                <div className={styles.stack}>
                    <ProjectPlanImport scope={path} onPrepared={(id) => { setSelected(id); refresh(); }} />
                    <ProjectRoadmap scope={path} canGenerate={access} onPrepared={(id) => { setSelected(id); refresh(); }} />
                    <ProjectAiAccess scope={path} />
                    {roles.includes("PM") && (
                        <form className={styles.planningToolbar} onSubmit={create}>
                            <div className={styles.planningToolbarLead}>
                                <span className={styles.formIcon} aria-hidden="true"><CalendarClock size={18} /></span>
                                <div>
                                    <h2>{t("Create manual proposal")}</h2>
                                    <p>{t("Draft a new schedule snapshot from current work items or test an updated target deadline.")}</p>
                                </div>
                            </div>
                            <div className={styles.planningToolbarControls}>
                                <label>
                                    {t("Proposed committed deadline (optional)")}
                                    <input name="proposedDeadline" type="date" disabled={action.pending || !project.data} />
                                </label>
                                <button type="submit" className={styles.govBtnPrimary}
                                    disabled={action.pending || !project.data}>{t("Create manual proposal")}</button>
                            </div>
                        </form>
                    )}

                    {plans.data && (
                        <section className={styles.summaryGrid} aria-label={t("AI Planning")}>
                            <article className={styles.summaryTile}>
                                <span className={styles.summaryLabel}>{t("Total proposals")}<Layers size={16} aria-hidden="true" /></span>
                                <strong className={styles.summaryValue}>{formatNumber(list.length)}</strong>
                                <span className={styles.summarySub}>{t("Proposal history")}</span>
                            </article>
                            <article className={styles.summaryTile} data-accent={appliedProposal ? "good" : undefined}>
                                <span className={styles.summaryLabel}>{t("Applied plan")}<CheckCircle2 size={16} aria-hidden="true" /></span>
                                <strong className={styles.summaryValue} style={{ fontSize: "1.18rem" }}>
                                    {appliedProposal ? displayDate(appliedProposal.createdAt, locale) : t("None applied")}
                                </strong>
                                <span className={styles.summarySub}>
                                    {appliedProposal ? t(displayStatus(appliedProposal.kind)) : t("Saved proposals appear here.")}
                                </span>
                            </article>
                            <article className={styles.summaryTile} data-accent={pendingCount > 0 ? "warn" : undefined}>
                                <span className={styles.summaryLabel}>{t("Pending approval")}<Clock3 size={16} aria-hidden="true" /></span>
                                <strong className={styles.summaryValue}>{formatNumber(pendingCount)}</strong>
                                <span className={styles.summarySub}>{t("Approve proposal")}</span>
                            </article>
                            <article className={styles.summaryTile}>
                                <span className={styles.summaryLabel}>{t("Optimal / Feasible")}<Cpu size={16} aria-hidden="true" /></span>
                                <strong className={styles.summaryValue}>{formatNumber(solvedCount)}</strong>
                                <span className={styles.summarySub}>{t("Solver")}</span>
                            </article>
                        </section>
                    )}

                    <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
                    {selected && plans.data && !proposal && <p role="status">{t("This proposal is no longer available. Choose a proposal from history.")}</p>}

                    <ResourceState resource={plans} empty={plans.data?.length === 0} emptyTitle="No proposals yet">
                        <section className={styles.stack} aria-label={t("Proposal history")}>
                            <div className={styles.sectionTitleRow}>
                                <h2>{t("Proposal history")}</h2>
                            </div>
                            {list.length ? (
                                <ul className={styles.proposalList}>
                                    {list.map((item) => (
                                        <li key={item.id}>
                                            <button
                                                type="button"
                                                className={styles.proposalRow}
                                                aria-pressed={item.id === proposal?.id}
                                                onClick={() => setSelected((prev) => (prev === item.id ? null : item.id))}
                                            >
                                                <span className={styles.proposalLead}>
                                                    <span className={styles.proposalIcon} data-kind={item.kind}>
                                                        <ProposalKindIcon kind={item.kind} />
                                                    </span>
                                                    <span className={styles.proposalMeta}>
                                                        <strong>{t(displayStatus(item.kind))} · {displayDate(item.createdAt, locale)}</strong>
                                                        <span className={styles.proposalSubRow}>
                                                            <small>{t("Solver")}:</small>
                                                            <span className={styles.toneBadge} data-tone={solverTone(item.solverStatus)}>
                                                                {t(displayStatus(item.solverStatus))}
                                                            </span>
                                                            {item.baseProjectVersion != null && (
                                                                <small>· {t("Revision #{version}", { version: formatNumber(item.baseProjectVersion) })}</small>
                                                            )}
                                                            {item.proposedCommittedDeadline && (
                                                                <small>· {t("Proposed deadline {date}", { date: displayDate(item.proposedCommittedDeadline, locale) })}</small>
                                                            )}
                                                        </span>
                                                    </span>
                                                </span>
                                                <span className={styles.proposalTrail}>
                                                    <span className={styles.toneBadge} data-tone={statusTone(item.status)}>
                                                        {t(displayStatus(item.status))}
                                                    </span>
                                                    <ChevronRight size={16} className={styles.proposalChevron} aria-hidden="true" />
                                                </span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className={styles.muted}>{t("Saved proposals appear here.")}</p>}
                        </section>
                    </ResourceState>

                    <EdgeDetailDrawer
                        open={detailOpen}
                        onClose={() => setSelected(null)}
                        badge={t("AI Planning")}
                        caption={proposal ? `${t(displayStatus(proposal.kind))} · ${displayDate(proposal.createdAt, locale)}` : t("Selected proposal")}
                        ariaLabel="Proposal details panel"
                    >
                        {proposal && project.data && (
                            <PlanDetail
                                members={members}
                                key={`${proposal.id}-${proposal.version}`}
                                scope={path}
                                path={path + "/plan-proposals/" + encodeURIComponent(proposal.id)}
                                proposal={proposal}
                                project={project.data}
                                roles={roles}
                                refresh={refresh}
                                slug={workspace?.slug}
                            />
                        )}
                    </EdgeDetailDrawer>
                </div>
            )}
        </EdgeDetailStage>
    </main>;
}
