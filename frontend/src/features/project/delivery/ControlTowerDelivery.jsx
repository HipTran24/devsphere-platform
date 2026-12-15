"use client";

import { useState } from "react";
import Link from "next/link";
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
                    onClick={() => action.run(() => api.evaluateAlerts(), "Alert evaluation completed.")}>Evaluate alerts</button>}
            </SectionHeader>
            <ActionFeedback action={action} />
            <section className={styles.panel} aria-label="Critical path">
                <div className={styles.toolbar}>
                    <h2>Critical path</h2>
                    <button className={styles.button} type="button" aria-pressed={criticalOnly}
                        onClick={() => setCriticalOnly(!criticalOnly)}>Critical tasks only</button>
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
            <section className={styles.panel} aria-label="Project alerts">
                <div className={styles.toolbar}>
                    <h2>Alerts</h2>
                    <button className={styles.button} type="button" aria-pressed={showResolved}
                        onClick={() => setShowResolved(!showResolved)}>Include resolved</button>
                    <Choice label="Severity" value={severity} onChange={(event) => setSeverity(event.target.value)}>
                        <option value="">All severities</option>
                        <option value="CRITICAL">Critical</option><option value="HIGH">High</option>
                        <option value="MEDIUM">Medium</option><option value="LOW">Low</option>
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
                                        </div>
                                        <p className={styles.subtle}>{label(item.alertCode)} · {displayDate(item.detectedAt)}</p>
                                        {access.pm && (
                                            <div className={styles.actions}>
                                                {alertActions[item.status]?.map(([target, caption]) => (
                                                    <button className={styles.button} type="button" key={target} disabled={action.pending}
                                                        onClick={() => action.run(() => api.updateAlert(item, target), "Alert updated.")}>{caption}</button>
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

function CriticalPath({ graph, criticalOnly, slug }) {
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
                <div><dt>Critical tasks</dt><dd>{graph.criticalTasksCount}</dd></div>
                <div><dt>Completed tasks</dt><dd>{graph.completedTasks} of {graph.totalTasks}</dd></div>
                <div><dt>Modeled duration</dt><dd>{graph.projectMakespanMinutes} min</dd></div>
            </dl>
            {nodes.length === 0 ? <NoRecords title={criticalOnly ? "No critical tasks" : "No linked project tasks"} />
                : <div className={styles.tableWrap} role="region" aria-label="Dependency schedule" tabIndex={0}>
                    <table className={styles.table}>
                        <thead><tr>
                            <th scope="col">Work item</th><th scope="col">Status</th><th scope="col">Early start</th>
                            <th scope="col">Total slack</th><th scope="col">Predecessors</th><th scope="col">Modeled schedule</th>
                        </tr></thead>
                        <tbody>{nodes.map((node) => (
                            <tr key={node.workItemId}>
                                <th scope="row" data-critical={node.critical}><span className={styles.identity}>{node.itemKey}</span>
                                    <Link href={projectHref(slug, "backlog", { task: node.workItemId })}>{node.title}</Link>
                                    {node.critical && <span className={styles.identity}>Critical</span>}
                                </th>
                                <td><Status value={node.isBlocked ? "BLOCKED" : node.status} /></td>
                                <td>{node.earlyStartMinutes} min</td><td>{node.totalSlackMinutes} min</td>
                                <td>{predecessors.get(node.workItemId)?.map((edge) => keyed.get(edge.predecessorId)).filter(Boolean).join(", ") || "None"}</td>
                                <td>
                                    <div aria-hidden="true" className={styles.scheduleTrack}>
                                        <span className={styles.scheduleBar} data-critical={node.critical} style={{
                                            insetInlineStart: `${node.earlyStartMinutes * 100 / Math.max(1, graph.projectMakespanMinutes)}%`,
                                            width: `${(node.earlyFinishMinutes - node.earlyStartMinutes) * 100 / Math.max(1, graph.projectMakespanMinutes)}%`,
                                        }} />
                                    </div>
                                    <span className={styles.identity}>{node.earlyStartMinutes}–{node.earlyFinishMinutes} min</span>
                                </td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>}
        </>
    );
}

function ImpactAnalysis({ api, nodes }) {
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
        <section className={styles.fields} aria-label="Schedule impact analysis">
            <h3>Schedule impact analysis</h3>
            <form className={styles.toolbar} onSubmit={analyze} aria-busy={action.pending}>
                <Choice label="Work item" name="workItemId" defaultValue="" required>
                    <option disabled value="">Choose a task</option>
                    {nodes.map((node) => <option key={node.workItemId} value={node.workItemId}>{node.itemKey} {node.title}</option>)}
                </Choice>
                <Field label="Delay in minutes" name="delayMinutes" type="number" min="1" max="2147483647" step="1" required />
                <Submit pending={action.pending}>Analyze impact</Submit>
            </form>
            <ActionFeedback action={action} />
            {analysis && (
                <div className={styles.fields}>
                    <h3>{analysis.targetItemKey} · {analysis.delayMinutes} minute delay</h3>
                    <dl className={styles.metrics}>
                        <div><dt>Task slack</dt><dd>{analysis.targetTotalSlackMinutes} min</dd></div>
                        <div><dt>Project finish delay</dt><dd>{analysis.projectEtaDelayMinutes} min</dd></div>
                        <div><dt>Shifts deadline</dt><dd>{analysis.shiftsProjectDeadline ? "Yes" : "No"}</dd></div>
                    </dl>
                    {analysis.affectedTasks.length ? (
                        <div className={styles.tableWrap} role="region" aria-label="Affected tasks" tabIndex={0}>
                            <table className={styles.table}>
                                <thead><tr><th scope="col">Affected task</th><th scope="col">Current start</th>
                                    <th scope="col">Modeled start</th><th scope="col">Delay</th></tr></thead>
                                <tbody>{analysis.affectedTasks.map((task) => (
                                    <tr key={task.workItemId}>
                                        <th scope="row" data-critical={task.onCriticalPath}>{task.itemKey} {task.title}</th>
                                        <td>{task.originalEarlyStart} min</td><td>{task.delayedEarlyStart} min</td><td>{task.delayMinutes} min</td>
                                    </tr>
                                ))}</tbody>
                            </table>
                        </div>
                    ) : <p className={styles.subtle}>No affected downstream tasks.</p>}
                </div>
            )}
        </section>
    );
}

function RescheduleProposal({ api, slug }) {
    const action = useDeliveryAction();
    const [confirming, setConfirming] = useState(false);
    const [proposal, setProposal] = useState(null);

    return (
        <section className={styles.panel} aria-label="Reschedule proposal">
            <h2>Reschedule proposal</h2>
            <p className={styles.subtle}>Generate a draft schedule proposal for review.</p>
            <ActionFeedback action={action} />
            {!confirming ? <div>
                <button className={styles.button} type="button" onClick={() => setConfirming(true)}>Request reschedule</button>
            </div> : (
                <form className={styles.toolbar} aria-busy={action.pending} onSubmit={async (event) => {
                    event.preventDefault();
                    if (await action.run(async () => { setProposal(await api.reschedule()); }, "Reschedule proposal created.")) {
                        setConfirming(false);
                    }
                }}>
                    <Submit pending={action.pending}>Generate draft proposal</Submit>
                    <button className={styles.button} type="button" disabled={action.pending} onClick={() => setConfirming(false)}>Cancel</button>
                </form>
            )}
            {proposal && <>
                <dl className={styles.metrics}>
                    <div><dt>Proposal status</dt><dd><Status value={proposal.proposalStatus} /></dd></div>
                    <div><dt>Solver status</dt><dd><Status value={proposal.solverStatus} /></dd></div>
                    <div><dt>Forecast finish</dt><dd>{displayDate(proposal.forecastFinish)}</dd></div>
                    <div><dt>Frozen tasks</dt><dd>{proposal.frozenTasks} of {proposal.totalTasks}</dd></div>
                </dl>
                <Link className={styles.button} href={projectHref(slug, "planning", { proposal: proposal.proposalId })}>Open schedule proposal</Link>
            </>}
        </section>
    );
}
