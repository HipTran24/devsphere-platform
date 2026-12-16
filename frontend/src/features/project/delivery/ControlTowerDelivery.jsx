"use client";

import { useState } from "react";
import Link from "next/link";
import { Activity, ArrowUpRight, Bell, GitFork, RefreshCw, TriangleAlert } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import { projectHref } from "../project-routes";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, Status, Submit,
    useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { label } from "./delivery-model";
import styles from "./Delivery.module.css";
import tower from "./ControlTowerDelivery.module.css";

const alertActions = {
    NEW: [["ACKNOWLEDGED", "Acknowledge"], ["IN_PROGRESS", "Start investigation"], ["RESOLVED", "Resolve"]],
    ACKNOWLEDGED: [["IN_PROGRESS", "Start investigation"], ["RESOLVED", "Resolve"]],
    IN_PROGRESS: [["RESOLVED", "Resolve"]],
};

function useTowerFormat() {
    const { t, locale } = useLocale();
    const number = new Intl.NumberFormat(locale).format;
    const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
    return {
        t, number,
        minutes: (value) => t("{amount} min", { amount: number(value) }),
        formatDate: (value) => value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : t("Not set"),
    };
}

export default function ControlTowerDelivery({ api, access, slug }) {
    const { t } = useLocale();
    const action = useDeliveryAction();
    const graph = useDeliveryData(api.graph, action.revision);
    const alerts = useDeliveryData(api.alerts, action.revision);
    const [criticalOnly, setCriticalOnly] = useState(false);
    return (
        <div className={tower.tower}>
            <header className={tower.heading}>
                <h1><Activity size={22} aria-hidden="true" /> {t("Control Tower")}</h1>
                {(access.pm || access.developer) && <button type="button" className={`${styles.button} ${tower.iconAction}`}
                    disabled={action.pending} onClick={() => action.run(() => api.evaluateAlerts(), "Alert evaluation completed.")}>
                    <RefreshCw size={15} aria-hidden="true" /> {t("Evaluate alerts")}
                </button>}
            </header>
            <ActionFeedback action={action} />
            <TowerMetrics graph={graph.value} alerts={alerts.value} />
            <div className={tower.workspace}>
                <div className={tower.analysis}>
                    <section className={`${styles.panel} ${tower.dependencies}`} aria-labelledby="tower-critical-path">
                        <div className={tower.panelHeading}>
                            <h2 id="tower-critical-path"><GitFork size={16} aria-hidden="true" /> {t("Critical path")}</h2>
                            <button className={styles.button} type="button" aria-pressed={criticalOnly}
                                onClick={() => setCriticalOnly((current) => !current)}>{t("Critical tasks only")}</button>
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
                </div>
                <AlertQueue result={alerts} canManage={access.pm} action={action} api={api} slug={slug} />
            </div>
        </div>
    );
}

function TowerMetrics({ graph, alerts }) {
    const { t, number, minutes } = useTowerFormat();
    const open = alerts?.filter(({ status }) => status !== "RESOLVED");
    const urgent = open?.filter(({ severity }) => severity === "CRITICAL" || severity === "HIGH").length;
    return (
        <dl className={tower.metrics} aria-label={t("Project monitoring summary")}>
            <div>
                <dt>{t("Critical tasks")}</dt>
                <dd>{graph ? number(graph.criticalTasksCount) : "—"}</dd>
            </div>
            <div>
                <dt>{t("Completed tasks")}</dt>
                <dd>{graph ? t("{count} of {total}", { count: number(graph.completedTasks), total: number(graph.totalTasks) }) : "—"}</dd>
            </div>
            <div>
                <dt>{t("Modeled duration")}</dt>
                <dd>{graph ? minutes(graph.projectMakespanMinutes) : "—"}</dd>
            </div>
            <div className={tower.riskMetric} data-urgent={urgent > 0}>
                <dt>{t("Open alerts")}</dt>
                <dd>{open ? number(open.length) : "—"}{urgent > 0 && <small>{t("{count} high or critical", { count: number(urgent) })}</small>}</dd>
            </div>
        </dl>
    );
}

function AlertQueue({ result, canManage, action, api, slug }) {
    const { t, number, formatDate } = useTowerFormat();
    const [severity, setSeverity] = useState("");
    const [status, setStatus] = useState("OPEN");
    const [search, setSearch] = useState("");
    const query = search.trim().toLocaleLowerCase();

    return (
        <section className={`${styles.panel} ${tower.queue}`} aria-label={t("Project alerts")}>
            <div className={tower.panelHeading}>
                <h2><Bell size={16} aria-hidden="true" /> {t("Alerts")}</h2>
                {result.value && <span className={tower.alertTotal}>{t("{count} total", { count: number(result.value.length) })}</span>}
            </div>
            <DataView result={result} noun="alerts">
                {(values) => {
                    const filtered = values.filter((item) => (!severity || item.severity === severity)
                        && (!status || (status === "OPEN" ? item.status !== "RESOLVED" : item.status === status))
                        && (!query || `${item.title} ${t(label(item.alertCode))}`.toLocaleLowerCase().includes(query)));
                    return <>
                        {values.length > 0 && <div className={tower.filters}>
                            <Field label="Find an alert" type="search" value={search}
                                onChange={(event) => setSearch(event.target.value)} />
                            <Choice label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
                                <option value="OPEN">{t("Open alerts")}</option><option value="">{t("All statuses")}</option>
                                <option value="NEW">{t("New")}</option><option value="ACKNOWLEDGED">{t("Acknowledged")}</option>
                                <option value="IN_PROGRESS">{t("In progress")}</option><option value="RESOLVED">{t("Resolved")}</option>
                            </Choice>
                            <Choice label="Severity" value={severity} onChange={(event) => setSeverity(event.target.value)}>
                                <option value="">{t("All severities")}</option>
                                <option value="CRITICAL">{t("Critical")}</option><option value="HIGH">{t("High")}</option>
                                <option value="MEDIUM">{t("Medium")}</option><option value="LOW">{t("Low")}</option>
                            </Choice>
                        </div>}
                        {filtered.length > 0 ? <ul className={tower.alertList}>
                            {filtered.map((item) => <li className={tower.alertCard} key={item.id} data-severity={item.severity}>
                                <div className={tower.alertHeader}>
                                    <TriangleAlert size={16} aria-hidden="true" />
                                    <h3>{item.title}</h3>
                                </div>
                                <div className={tower.alertContext}>
                                    <Status value={item.severity} /><Status value={item.status} />
                                </div>
                                <p className={styles.subtle}>{t(label(item.alertCode))} · {formatDate(item.detectedAt)}</p>
                                {item.workItemId && <Link className={tower.workLink}
                                    href={projectHref(slug, "backlog", { task: item.workItemId })}>
                                    {t("Open work item")} <ArrowUpRight size={13} aria-hidden="true" />
                                </Link>}
                                {canManage && alertActions[item.status] && <div className={styles.actions}>
                                    {alertActions[item.status].map(([target, caption]) => (
                                        <button className={styles.button} type="button" key={target} disabled={action.pending}
                                            onClick={() => action.run(() => api.updateAlert(item, target), "Alert updated.")}>
                                            {t(caption)}
                                        </button>
                                    ))}
                                </div>}
                            </li>)}
                        </ul> : <NoRecords title={values.length ? "No matching alerts" : "No project alerts"}
                            description={values.length ? "Change the status, severity, or search." : undefined} />}
                    </>;
                }}
            </DataView>
        </section>
    );
}

function CriticalPath({ graph, criticalOnly, slug }) {
    const { t, number, minutes } = useTowerFormat();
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
                                <td><Status value={node.isBlocked ? "BLOCKED" : node.status} /></td>
                                <td>{minutes(node.earlyStartMinutes)}</td><td>{minutes(node.totalSlackMinutes)}</td>
                                <td>{predecessors.get(node.workItemId)?.map((edge) => keyed.get(edge.predecessorId)).filter(Boolean).join(", ") || t("None")}</td>
                                <td>
                                    <div aria-hidden="true" className={styles.scheduleTrack}>
                                        <span className={styles.scheduleBar} data-critical={node.critical} style={{
                                            insetInlineStart: `${node.earlyStartMinutes * 100 / Math.max(1, graph.projectMakespanMinutes)}%`,
                                            width: `${(node.earlyFinishMinutes - node.earlyStartMinutes) * 100 / Math.max(1, graph.projectMakespanMinutes)}%`,
                                        }} />
                                    </div>
                                    <span className={styles.identity}>{t("{amount} min", {
                                        amount: `${number(node.earlyStartMinutes)}–${number(node.earlyFinishMinutes)}`,
                                    })}</span>
                                </td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>}
        </>
    );
}

function ImpactAnalysis({ api, nodes }) {
    const { t, number, minutes } = useTowerFormat();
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
                    <h3>{analysis.targetItemKey} · {t("{amount} minute delay", { amount: number(analysis.delayMinutes) })}</h3>
                    <dl className={styles.metrics}>
                        <div><dt>{t("Task slack")}</dt><dd>{minutes(analysis.targetTotalSlackMinutes)}</dd></div>
                        <div><dt>{t("Project finish delay")}</dt><dd>{minutes(analysis.projectEtaDelayMinutes)}</dd></div>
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
                                        <td>{minutes(task.originalEarlyStart)}</td><td>{minutes(task.delayedEarlyStart)}</td><td>{minutes(task.delayMinutes)}</td>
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
    const { t, number, formatDate } = useTowerFormat();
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
                    <div><dt>{t("Forecast finish")}</dt><dd>{formatDate(proposal.forecastFinish)}</dd></div>
                    <div><dt>{t("Frozen tasks")}</dt><dd>{t("{count} of {total}", { count: number(proposal.frozenTasks), total: number(proposal.totalTasks) })}</dd></div>
                </dl>
                <Link className={styles.button} href={projectHref(slug, "planning", { proposal: proposal.proposalId })}>{t("Open schedule proposal")}</Link>
            </>}
        </section>
    );
}
