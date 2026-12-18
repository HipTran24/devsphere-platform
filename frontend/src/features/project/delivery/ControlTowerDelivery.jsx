"use client";

import ProjectAIAction from "../ai/ProjectAIAction";

import { useState } from "react";
import Link from "next/link";
import { useLocale } from "../../appearance/LocaleProvider";
import { projectHref } from "../project-routes";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { displayDate, label } from "./delivery-model";
import styles from "./Delivery.module.css";

const alertActions = {
    NEW: [["ACKNOWLEDGED", "Acknowledge"], ["IN_PROGRESS", "Start investigation"], ["RESOLVED", "Resolve"]],
    ACKNOWLEDGED: [["IN_PROGRESS", "Start investigation"], ["RESOLVED", "Resolve"]],
    IN_PROGRESS: [["RESOLVED", "Resolve"]],
};

export default function ControlTowerDelivery({ api, access, slug }) {
    const { locale, t } = useLocale();
    const action = useDeliveryAction();
    const graph = useDeliveryData(api.graph, action.revision);
    const alerts = useDeliveryData(api.alerts, action.revision);
    const [criticalOnly, setCriticalOnly] = useState(false);
    const [severity, setSeverity] = useState("");
    const [showResolved, setShowResolved] = useState(false);
    return (
        <>
            <SectionHeader title="Control Tower">
                {(access.pm || access.developer) && <button type="button" className={styles.button} disabled={action.pending}
                    onClick={() => action.run(() => api.evaluateAlerts(), "Alert evaluation completed.")}>{t("Evaluate alerts")}</button>}
            </SectionHeader>
            <ActionFeedback action={action} />
            <section className={styles.panel} aria-label={t("Critical path")}>
                <div className={styles.toolbar}>
                    <h2>{t("Critical path")}</h2>
                    <button className={styles.button} type="button" aria-pressed={criticalOnly}
                        onClick={() => setCriticalOnly(!criticalOnly)}>{t("Critical tasks only")}</button>
                </div>
                <DataView result={graph} noun="project dependencies">
                    {(value) => (
                        <>
                            <CriticalPath graph={value} criticalOnly={criticalOnly} slug={slug} />
                            {access.pm && value.nodes.length > 0 && <ImpactAnalysis api={api} nodes={value.nodes} />}
                        </>
                    )}
                </DataView>
            </section>
            {access.pm && <RescheduleProposal api={api} slug={slug} />}
            <section className={styles.panel} aria-label={t("Project alerts")}>
                <div className={styles.toolbar}>
                    <h2>{t("Alerts")}</h2>
                    <button className={styles.button} type="button" aria-pressed={showResolved}
                        onClick={() => setShowResolved(!showResolved)}>{t("Include resolved")}</button>
                    <Choice label="Severity" value={severity} onChange={(event) => setSeverity(event.target.value)}>
                        <option value="">{t("All severities")}</option>
                        <option value="CRITICAL">{t("Critical")}</option><option value="HIGH">{t("High")}</option>
                        <option value="MEDIUM">{t("Medium")}</option><option value="LOW">{t("Low")}</option>
                    </Choice>
                </div>
                <DataView result={alerts} noun="alerts">
                    {(values) => {
                        const filtered = values.filter((item) => (showResolved || item.status !== "RESOLVED")
                            && (!severity || item.severity === severity));
                        if (!filtered.length) return <NoRecords title="No matching alerts" />;
                        return (
                            <ul className={styles.history}>
                                {filtered.map((item) => (
                                    <li key={item.id}>
                                        <div className={styles.toolbar}>
                                            <h3>{item.title}</h3><Status value={item.severity} /><Status value={item.status} />
                                            {(access.pm || access.developer) && <ProjectAIAction scope={api.scope} type="ALERT_EXPLAIN" targetId={item.id} />}
                                        </div>
                                        <p className={styles.subtle}>{t(label(item.alertCode))} · {displayDate(item.detectedAt, locale)}</p>
                                        {access.pm && (
                                            <div className={styles.actions}>
                                                {alertActions[item.status]?.map(([target, caption]) => (
                                                    <button className={styles.button} type="button" key={target} disabled={action.pending}
                                                        onClick={() => action.run(() => api.updateAlert(item, target), "Alert updated.")}>{t(caption)}</button>
                                                ))}
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        );
                    }}
                </DataView>
            </section>
        </>
    );
}

function ScheduleCell({ label, children }) {
    return (
        <td>
            <span className={styles.columnLabel} aria-hidden="true">{label}</span>
            {children}
        </td>
    );
}

function CriticalPath({ graph, criticalOnly, slug }) {
    const { t, formatNumber } = useLocale();
    const nodes = graph.nodes.filter(({ critical }) => !criticalOnly || critical);
    const keyed = new Map(graph.nodes.map((node) => [node.workItemId, node.itemKey]));
    const predecessors = new Map();
    for (const edge of graph.edges) {
        const links = predecessors.get(edge.successorId) ?? [];
        links.push(edge);
        predecessors.set(edge.successorId, links);
    }
    return (
        <>
            <dl className={styles.metrics}>
                <div><dt>{t("Critical tasks")}</dt><dd>{formatNumber(graph.criticalTasksCount)}</dd></div>
                <div><dt>{t("Completed tasks")}</dt><dd>{formatNumber(graph.completedTasks)} / {formatNumber(graph.totalTasks)}</dd></div>
                <div><dt>{t("Modeled duration")}</dt><dd>{formatNumber(graph.projectMakespanMinutes)} min</dd></div>
            </dl>
            {nodes.length === 0 ? <NoRecords title={criticalOnly ? "No critical tasks" : "No linked project tasks"} />
                : <div className={styles.tableWrap} role="region" aria-label={t("Dependency schedule")} tabIndex={0}>
                    <table className={styles.table}>
                        <thead><tr>
                            <th scope="col">{t("Work item")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Early start")}</th>
                            <th scope="col">{t("Total slack")}</th><th scope="col">{t("Predecessors")}</th><th scope="col">{t("Modeled schedule")}</th>
                        </tr></thead>
                        <tbody>{nodes.map((node) => (
                            <tr key={node.workItemId}>
                                <th scope="row" data-critical={node.critical}><span className={styles.identity}>{node.itemKey}</span>
                                    <Link href={projectHref(slug, "backlog", { task: node.workItemId })}>{node.title}</Link>
                                    {node.critical && <span className={styles.identity}>{t("Critical")}</span>}
                                </th>
                                <ScheduleCell label={t("Status")}><Status value={node.isBlocked ? "BLOCKED" : node.status} /></ScheduleCell>
                                <ScheduleCell label={t("Early start")}>{formatNumber(node.earlyStartMinutes)} min</ScheduleCell>
                                <ScheduleCell label={t("Total slack")}>{formatNumber(node.totalSlackMinutes)} min</ScheduleCell>
                                <ScheduleCell label={t("Predecessors")}>
                                    {predecessors.get(node.workItemId)?.map((edge) => keyed.get(edge.predecessorId)).filter(Boolean).join(", ") || t("None")}
                                </ScheduleCell>
                                <ScheduleCell label={t("Modeled schedule")}>
                                    <div aria-hidden="true" className={styles.scheduleTrack}>
                                        <span className={styles.scheduleBar} data-critical={node.critical} style={{
                                            insetInlineStart: `${node.earlyStartMinutes * 100 / Math.max(1, graph.projectMakespanMinutes)}%`,
                                            width: `${(node.earlyFinishMinutes - node.earlyStartMinutes) * 100 / Math.max(1, graph.projectMakespanMinutes)}%`,
                                        }} />
                                    </div>
                                    <span className={styles.identity}>{formatNumber(node.earlyStartMinutes)}–{formatNumber(node.earlyFinishMinutes)} min</span>
                                </ScheduleCell>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>}
        </>
    );
}

function ImpactAnalysis({ api, nodes }) {
    const { t, formatNumber } = useLocale();
    const action = useDeliveryAction();
    const [analysis, setAnalysis] = useState(null);

    async function analyze(event) {
        const { workItemId, delayMinutes } = formValues(event);
        const minutes = Number(delayMinutes);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 2147483647 || !nodes.some((task) => task.workItemId === workItemId)) return;
        setAnalysis(null);
        await action.run(async () => {
            setAnalysis(await api.analyzeImpact(workItemId, minutes));
        }, "Impact analysis completed.");
    }

    return (
        <section className={styles.fields} aria-label={t("Schedule impact analysis")}>
            <h3>{t("Schedule impact analysis")}</h3>
            <form className={styles.toolbar} onSubmit={analyze} aria-busy={action.pending}>
                <Choice label="Work item" name="workItemId" defaultValue="" required>
                    <option disabled value="">{t("Choose a task")}</option>
                    {nodes.map((node) => <option key={node.workItemId} value={node.workItemId}>{node.itemKey} {node.title}</option>)}
                </Choice>
                <Field label="Delay in minutes" name="delayMinutes" type="number" min="1" max="2147483647" step="1" required />
                <Submit pending={action.pending}>Analyze impact</Submit>
            </form>
            <ActionFeedback action={action} />
            {analysis && (
                <div className={styles.fields}>
                    <h3>{analysis.targetItemKey} · {t("{minutes} minute delay", { minutes: formatNumber(analysis.delayMinutes) })}</h3>
                    <dl className={styles.metrics}>
                        <div><dt>{t("Task slack")}</dt><dd>{formatNumber(analysis.targetTotalSlackMinutes)} min</dd></div>
                        <div><dt>{t("Project finish delay")}</dt><dd>{formatNumber(analysis.projectEtaDelayMinutes)} min</dd></div>
                        <div><dt>{t("Shifts deadline")}</dt><dd>{t(analysis.shiftsProjectDeadline ? "Yes" : "No")}</dd></div>
                    </dl>
                    {analysis.affectedTasks.length ? (
                        <div className={styles.tableWrap} role="region" aria-label={t("Affected tasks")} tabIndex={0}>
                            <table className={styles.table}>
                                <thead><tr><th scope="col">{t("Affected task")}</th><th scope="col">{t("Current start")}</th>
                                    <th scope="col">{t("Modeled start")}</th><th scope="col">{t("Delay")}</th></tr></thead>
                                <tbody>{analysis.affectedTasks.map((task) => (
                                    <tr key={task.workItemId}>
                                        <th scope="row" data-critical={task.onCriticalPath}>{task.itemKey} {task.title}</th>
                                        <ScheduleCell label={t("Current start")}>{formatNumber(task.originalEarlyStart)} min</ScheduleCell>
                                        <ScheduleCell label={t("Modeled start")}>{formatNumber(task.delayedEarlyStart)} min</ScheduleCell>
                                        <ScheduleCell label={t("Delay")}>{formatNumber(task.delayMinutes)} min</ScheduleCell>
                                    </tr>
                                ))}</tbody>
                            </table>
                        </div>
                    ) : <p className={styles.subtle}>{t("No affected downstream tasks.")}</p>}
                </div>
            )}
        </section>
    );
}

function RescheduleProposal({ api, slug }) {
    const { locale, t, formatNumber } = useLocale();
    const action = useDeliveryAction();
    const [confirming, setConfirming] = useState(false);
    const [proposal, setProposal] = useState(null);

    return (
        <section className={styles.panel} aria-label={t("Reschedule proposal")}>
            <h2>{t("Reschedule proposal")}</h2>
            <p className={styles.subtle}>{t("Generate a draft schedule proposal for review.")}</p>
            <ActionFeedback action={action} />
            {!confirming ? <div>
                <button className={styles.button} type="button" onClick={() => setConfirming(true)}>{t("Request reschedule")}</button>
            </div> : (
                <form className={styles.toolbar} aria-busy={action.pending} onSubmit={async (event) => {
                    event.preventDefault();
                    if (await action.run(async () => { setProposal(await api.reschedule()); }, "Reschedule proposal created.")) {
                        setConfirming(false);
                    }
                }}>
                    <Submit pending={action.pending}>Generate draft proposal</Submit>
                    <button className={styles.button} type="button" disabled={action.pending} onClick={() => setConfirming(false)}>{t("Cancel")}</button>
                </form>
            )}
            {proposal && <>
                <dl className={styles.metrics}>
                    <div><dt>{t("Proposal status")}</dt><dd><Status value={proposal.proposalStatus} /></dd></div>
                    <div><dt>{t("Solver status")}</dt><dd><Status value={proposal.solverStatus} /></dd></div>
                    <div><dt>{t("Forecast finish")}</dt><dd>{t(displayDate(proposal.forecastFinish, locale))}</dd></div>
                    <div><dt>{t("Frozen tasks")}</dt><dd>{formatNumber(proposal.frozenTasks)} / {formatNumber(proposal.totalTasks)}</dd></div>
                </dl>
                <Link className={styles.button} href={projectHref(slug, "planning", { proposal: proposal.proposalId })}>{t("Open schedule proposal")}</Link>
            </>}
        </section>
    );
}
