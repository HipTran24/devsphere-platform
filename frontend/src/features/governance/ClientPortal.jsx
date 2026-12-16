"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CalendarCheck2, Download, ShieldCheck, TriangleAlert } from "lucide-react";
import { downloadReport, projectToolsPath, saveReportDownload } from "../project/tools/tools-api";
import { useToolsAction } from "../project/tools/tools-ui";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import { deadlineReviewHref } from "./deadline-review-api";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

function dayDelta(dueDate, forecastDate) {
    const due = Date.parse(dueDate);
    const forecast = Date.parse(forecastDate);
    if (!Number.isFinite(due) || !Number.isFinite(forecast)) return null;
    return Math.round((forecast - due) / 86_400_000);
}

function Roadmap({ overview, base, scope, slug, canReview, reload, chatHref, projectHref }) {
    const { t, formatDate, formatNumber, formatPercent, translateError } = useLocale();
    const deadlines = useResource(canReview ? scope + "/plan-proposals/pending-deadline-reviews" : null);
    const download = useToolsAction();
    const [downloadNotice, setDownloadNotice] = useState("");
    const [selection, setSelection] = useState(null);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const dialog = useRef(null);
    const busy = useRef(false);

    useEffect(() => {
        if (selection) dialog.current.showModal();
    }, [selection]);

    const summary = useMemo(() => {
        const list = overview.milestones || [];
        const published = overview.publishedMilestonesCount || 0;
        const accepted = overview.acceptedMilestonesCount || 0;
        const ratio = published > 0 ? accepted / published : 0;
        const pendingReview = list.filter((m) => (m.acceptanceStatus || m.status) === "PENDING_REVIEW").length;
        const committedTime = Date.parse(overview.committedDeadline);
        const atRisk = list.some((m) => {
            const delta = dayDelta(m.dueDate, m.forecastDate);
            const forecastTime = Date.parse(m.forecastDate);
            return (delta !== null && delta > 0)
                || (Number.isFinite(committedTime) && Number.isFinite(forecastTime) && forecastTime > committedTime);
        });
        return { ratio, pendingReview, atRisk, reportsCount: overview.reports?.length || 0 };
    }, [overview]);

    function start(milestone, decision) {
        setSelection({ milestone, decision });
        setError("");
    }

    function downloadPublishedReport(report, format) {
        setDownloadNotice(t("Downloading {format}…", { format }));
        download.run((signal) => downloadReport(scope, report.id, format, signal, { clientView: true }), (file) => {
            saveReportDownload(file);
            setDownloadNotice(t("{format} download started.", { format }));
        }, () => setDownloadNotice(""));
    }

    async function send(event) {
        event.preventDefault();
        if (busy.current || !selection) return;
        const comments = new FormData(event.currentTarget).get("comments").trim();
        if (selection.decision === "CHANGES_REQUESTED" && !comments) {
            setError(t("Describe the changes you need."));
            return;
        }
        busy.current = true;
        setPending(true);
        setError("");
        try {
            await apiFetch(base + "/milestones/" + encodeURIComponent(selection.milestone.id) + "/review", {
                method: "POST", body: { decision: selection.decision, comments: comments || null },
            });
            dialog.current.close();
            setMessage(selection.decision === "ACCEPTED" ? "Milestone accepted." : "Changes requested.");
            reload();
        } catch (failure) {
            setError(translateError(failure, failure.message));
        } finally {
            busy.current = false;
            setPending(false);
        }
    }

    return <>
        <div className={styles.top}>
            <div>
                <div className={styles.row}>
                    {overview.projectKey && <span className={styles.chip}>{overview.projectKey}</span>}
                    {overview.status && <span className={styles.chip}>{t(displayStatus(overview.status))}</span>}
                    <span className={styles.healthBadge} data-health={summary.atRisk ? "at-risk" : "on-track"}>
                        {summary.atRisk ? <TriangleAlert size={14} aria-hidden="true"/> : <ShieldCheck size={14} aria-hidden="true"/>}
                        {t(summary.atRisk ? "Schedule attention needed" : "Contract on track")}
                    </span>
                </div>
                <h1>{overview.projectName}</h1>
                <p className={styles.muted}>{t("Client portal")}{overview.committedDeadline ? ` · ${t("Committed deadline")}: ${formatDate(overview.committedDeadline)}` : ""}</p>
            </div>
            <div className={styles.row}>
                {projectHref && <Link className="devsphere-button" href={projectHref}>{t("Project overview")}</Link>}
                {chatHref && <Link className="devsphere-button" href={chatHref}>{t("Project chat")}</Link>}
                <Link className="devsphere-button" href="/workspace-home">{t("Workspaces")}</Link>
            </div>
        </div>
        <dl className={styles.clientKpis} aria-label={t("Contract summary")}>
            <div className={styles.clientKpi}>
                <dt>{t("Contract completion")}</dt>
                <dd>{formatPercent(summary.ratio, 0)}</dd>
                <div className={styles.clientProgressTrack} aria-hidden="true">
                    <div className={styles.clientProgressFill} style={{ width: `${Math.round(summary.ratio * 100)}%` }}/>
                </div>
            </div>
            <div className={styles.clientKpi}>
                <dt>{t("Accepted milestones")}</dt>
                <dd>{formatNumber(overview.acceptedMilestonesCount)} / {formatNumber(overview.publishedMilestonesCount)}</dd>
            </div>
            <div className={styles.clientKpi}>
                <dt>{t("Pending client review")}</dt>
                <dd>{formatNumber(summary.pendingReview)}</dd>
            </div>
            <div className={styles.clientKpi}>
                <dt>{t("Published reports")}</dt>
                <dd>{formatNumber(summary.reportsCount)}</dd>
            </div>
        </dl>
        <div className={styles.split}>
            <section className={styles.stack} aria-label={t("Published roadmap")}>
                <h2>{t("Published roadmap")}</h2>
                {overview.objective && <p className={styles.muted}>{overview.objective}</p>}
                {overview.milestones?.length ? <ol className={styles.timeline}>
                    {overview.milestones.map((milestone) => {
                        const delta = dayDelta(milestone.dueDate, milestone.forecastDate);
                        const milestoneStatus = milestone.acceptanceStatus || milestone.status;
                        return <li key={milestone.id}>
                            <article className={styles.panel}>
                                <div className={styles.row}>
                                    <h3>{milestone.name}</h3>
                                    <span className={styles.chip}>{t(displayStatus(milestoneStatus))}</span>
                                    {delta !== null && (
                                        <span className={styles.varianceTag} data-late={delta > 0}>
                                            <CalendarCheck2 size={12} style={{ verticalAlign: "-2px", marginInlineEnd: 4 }} aria-hidden="true"/>
                                            {delta === 0 ? t("On schedule")
                                                : delta > 0 ? t("+{days}d forecast", { days: formatNumber(delta) })
                                                : t("{days}d ahead", { days: formatNumber(Math.abs(delta)) })}
                                        </span>
                                    )}
                                </div>
                                {milestone.description && <p>{milestone.description}</p>}
                                <dl className={styles.metrics}>
                                    <div><dt>{t("Commitment")}</dt><dd>{formatDate(milestone.dueDate)}</dd></div>
                                    <div><dt>{t("Forecast")}</dt><dd>{formatDate(milestone.forecastDate)}</dd></div>
                                </dl>
                                {canReview && milestone.acceptanceStatus !== "ACCEPTED" && <div className={styles.row}>
                                    <button type="button" className="devsphere-button devsphere-button-primary" onClick={() => start(milestone, "ACCEPTED")}>{t("Accept milestone")}</button>
                                    <button type="button" className="devsphere-button" onClick={() => start(milestone, "CHANGES_REQUESTED")}>{t("Request changes")}</button>
                                </div>}
                            </article>
                        </li>;
                    })}
                </ol> : <p className={styles.muted}>{t("No milestones have been published for this project.")}</p>}
            </section>
            <aside className={styles.stack} aria-label={t("Published project summary")}>
                <section className={styles.panel}><h2>{t("Accepted progress")}</h2>
                    <p>{t("{accepted} of {published} published milestones accepted", { accepted: formatNumber(overview.acceptedMilestonesCount), published: formatNumber(overview.publishedMilestonesCount) })}</p>
                    {overview.publishedMilestonesCount > 0 && <progress aria-label={t("Accepted milestones")} value={overview.acceptedMilestonesCount} max={overview.publishedMilestonesCount}/>}
                    <dl><dt>{t("Committed deadline")}</dt><dd>{formatDate(overview.committedDeadline)}</dd></dl>
                </section>
                {(deadlines.error || deadlines.data?.length > 0) && <section className={styles.panel}>
                    <h2>{t("Deadline confirmation")}</h2>
                    <ResourceState resource={deadlines}>
                        {deadlines.data?.map(({ proposalId, proposedDeadline }) => <div key={proposalId}>
                            <Link className="devsphere-button" href={deadlineReviewHref(slug, proposalId)}>
                                {t("Review proposed deadline for {date}", { date: formatDate(proposedDeadline) })}
                            </Link>
                        </div>)}
                    </ResourceState>
                </section>}
                <section className={styles.panel}><h2>{t("Published reports")}</h2>
                    {overview.reports?.length ? overview.reports.map((report) => <article className={styles.report} key={report.id}>
                        <h3>{t(displayStatus(report.type))}</h3>
                        <p className={styles.muted}>{formatDate(report.periodStart)} – {formatDate(report.periodEnd)}</p>
                        {typeof report.content?.summary === "string" && <p>{report.content.summary}</p>}
                        <div className={styles.row}>{["PDF", "XLSX"].map((format) => <button key={format}
                            type="button" className="devsphere-button" disabled={download.pending}
                            aria-label={t("Download {report} report as {format} ({start} to {end})", {
                                report: t(displayStatus(report.type)), format,
                                start: formatDate(report.periodStart), end: formatDate(report.periodEnd),
                            })}
                            onClick={() => downloadPublishedReport(report, format)}>
                            <Download size={14} aria-hidden="true"/>{format}
                        </button>)}</div>
                    </article>) : <p className={styles.muted}>{t("No reports have been published.")}</p>}
                    {download.error && <p className={styles.error} role="alert">{translateError(download.error, download.error.message)}</p>}
                    <p className={styles.status} role="status">{downloadNotice}</p>
                </section>
            </aside>
        </div>
        {canReview && <ClientChangeRequests scope={scope}/>}
        <p role="status" className={styles.status}>{t(message)}</p>
        <dialog className={styles.dialog} ref={dialog} aria-labelledby="review-milestone-title" aria-describedby="review-milestone-name"
            onClose={() => setSelection(null)} onCancel={(event) => { if (pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={send} key={selection ? selection.milestone.id + selection.decision : "empty"}>
                <h2 id="review-milestone-title">{t(selection?.decision === "ACCEPTED" ? "Accept milestone" : "Request changes")}</h2>
                <p id="review-milestone-name">{selection?.milestone.name}</p>
                <label>{t("Comments")}<textarea name="comments" maxLength={1500} required={selection?.decision === "CHANGES_REQUESTED"} disabled={pending}/></label>
                {error && <p className={styles.error} role="alert">{error}</p>}
                <div className={styles.row}>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending}>{t(pending ? "Saving…" : "Confirm review")}</button>
                    <button type="button" className="devsphere-button" onClick={() => dialog.current.close()} disabled={pending}>{t("Cancel")}</button>
                </div>
            </form>
        </dialog>
    </>;
}

function ClientChangeRequests({ scope }) {
    const { t } = useLocale();
    const path = scope + "/change-requests";
    const requests = useResource(path);
    const action = useToolsAction();
    const [composing, setComposing] = useState(false);
    const [notice, setNotice] = useState("");
    const titleField = useRef(null);
    const composeButton = useRef(null);
    const restoreFocus = useRef(false);

    useEffect(() => {
        if (composing) titleField.current.focus();
        else if (restoreFocus.current) {
            composeButton.current.focus();
            restoreFocus.current = false;
        }
    }, [composing]);

    function closeForm() {
        restoreFocus.current = true;
        setComposing(false);
    }

    function submit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        const title = String(fields.get("title")).trim();
        const description = String(fields.get("description")).trim();
        if (!description) {
            form.elements.description.setCustomValidity(t("Enter a description."));
            form.reportValidity();
            return;
        }
        action.run((signal) => apiFetch(path, { method: "POST", body: { title, description }, signal }), () => {
            closeForm();
            setNotice("Change request submitted.");
            requests.reload();
        });
    }

    return <section className={`${styles.panel} ${styles.clientRequests}`} aria-label={t("Change requests")}>
        <div className={styles.requestHeading}>
            <h2>{t("Change requests")}</h2>
            {!composing && <button type="button" ref={composeButton} className="devsphere-button devsphere-button-primary" onClick={() => {
                setComposing(true);
                setNotice("");
            }}>{t("New change request")}</button>}
        </div>
        {composing && <form className={styles.stack} onSubmit={submit} aria-busy={Boolean(action.pending)}>
            <label>{t("Title")}<input ref={titleField} name="title" maxLength={220} pattern={String.raw`.*\S.*`} required disabled={action.pending}/></label>
            <label>{t("Description")}<textarea name="description" maxLength={4000} required disabled={action.pending}
                onChange={(event) => event.currentTarget.setCustomValidity("")}/></label>
            {action.error && <p className={styles.error} role="alert">{action.error.message}</p>}
            <div className={styles.row}>
                <button type="submit" className="devsphere-button devsphere-button-primary" disabled={action.pending}>{t("Submit change request")}</button>
                <button type="button" className="devsphere-button" disabled={action.pending} onClick={() => {
                    action.clear();
                    closeForm();
                }}>{t("Cancel")}</button>
            </div>
        </form>}
        <ResourceState resource={requests} empty={requests.data?.length === 0} emptyTitle="No change requests yet">
            {requests.data?.map((request) => <article className={styles.report} key={request.id}>
                <div className={styles.row}><h3>{request.code} · {request.title}</h3>
                    <span className={styles.chip}>{t(displayStatus(request.changeRequestStatus))}</span></div>
                {request.description && <p>{request.description}</p>}
                {request.decisionReason && <p className={styles.muted}>{request.decisionReason}</p>}
            </article>)}
        </ResourceState>
        {notice && <p role="status" className={styles.status}>{t(notice)}</p>}
    </section>;
}

export default function ClientPortal({ workspaceId, projectId, slug, roles, chatHref, projectHref }) {
    const base = "/api/v1/client-portal/workspaces/" + encodeURIComponent(workspaceId) + "/projects/" + encodeURIComponent(projectId);
    const resource = useResource(base + "/overview");
    const scope = projectToolsPath(workspaceId, projectId);
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <ResourceState resource={resource}>{resource.data && <Roadmap overview={resource.data} base={base} scope={scope} slug={slug}
            canReview={roles.includes("CLIENT")} reload={resource.reload} chatHref={chatHref} projectHref={projectHref} />}</ResourceState>
    </main>;
}
