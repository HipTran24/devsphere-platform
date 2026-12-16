"use client";

import { useLocale } from "../appearance/LocaleProvider";
import { useRef, useState } from "react";
import Link from "next/link";
import { PublishedForecast, ReportDownloads } from "../project/reports/ReportPublication";
import milestoneStyles from "../project/gantt/MilestoneReview.module.css";
import { apiFetch } from "../../lib/api-client";
import useResource from "./useResource";
import { displayDate, displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

function Roadmap({ overview, base, scope, canReview, reload, chatHref, projectHref }) {
    const { t, locale } = useLocale();
    const date = (value) => t(displayDate(value, locale === "vi" ? "vi-VN" : "en-GB"));
    const [section, setSection] = useState("Roadmap");
    const [selection, setSelection] = useState(null);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const dialog = useRef(null);
    const busy = useRef(false);

    function start(milestone, decision) {
        setSelection({ milestone, decision });
        setError("");
        dialog.current.showModal();
    }

    async function send(event) {
        event.preventDefault();
        if (busy.current || !selection) return;
        const comments = new FormData(event.currentTarget).get("comments").trim();
        if (selection.decision === "CHANGES_REQUESTED" && !comments) {
            setError("Describe the changes you need.");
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
            setError(failure.message);
        } finally {
            busy.current = false;
            setPending(false);
        }
    }

    return <>
        <div className={styles.top}>
            <div><h1>Client Portal</h1><p className={styles.muted}>{overview.projectName}</p></div>
            <div className={styles.row}>
                {projectHref && <Link className="devsphere-button" href={projectHref}>{t("Project overview")}</Link>}
                {chatHref && <Link className="devsphere-button" href={chatHref}>{t("Project chat")}</Link>}
                <Link className="devsphere-button" href="/workspace-home">{t("Workspaces")}</Link>
            </div>
        </div>
        <nav className={`${styles.navigation} ${milestoneStyles.clientSections}`} aria-label={t("Client Portal views")}>
            {["Roadmap", "Reports"].map((view) => <button key={view} type="button"
                aria-current={section === view ? "page" : undefined} onClick={() => setSection(view)}>{t(view)}</button>)}
        </nav>
        <div className={styles.split}>
            {section === "Roadmap" && <section className={styles.stack} aria-label={t("Published roadmap")}>
                <h2>{t("Published roadmap")}</h2>
                {overview.objective && <p className={styles.muted}>{overview.objective}</p>}
                {overview.milestones?.length ? <ol className={styles.timeline}>
                    {overview.milestones.map((milestone) => <li key={milestone.id}>
                        <article className={styles.panel}>
                            <div className={styles.row}><h3>{milestone.name}</h3><span className={styles.chip}>{t(displayStatus(milestone.acceptanceStatus || milestone.status))}</span></div>
                            {milestone.description && <p>{milestone.description}</p>}
                            <dl className={styles.metrics}>
                                <div><dt>{t("Commitment")}</dt><dd>{date(milestone.dueDate)}</dd></div>
                                <div><dt>{t("Forecast")}</dt><dd>{date(milestone.forecastDate)}</dd></div>
                            </dl>
                            {canReview && milestone.acceptanceStatus !== "ACCEPTED" && <div className={styles.row}>
                                <button type="button" className="devsphere-button devsphere-button-primary" onClick={() => start(milestone, "ACCEPTED")}>{t("Accept milestone")}</button>
                                <button type="button" className="devsphere-button" onClick={() => start(milestone, "CHANGES_REQUESTED")}>Request changes</button>
                            </div>}
                        </article>
                    </li>)}
                </ol> : <p className={styles.muted}>{t("No milestones have been published for this project.")}</p>}
            </section>}
            {section === "Reports" && <section className={styles.stack} aria-label={t("Published reports")}>
                <h2>{t("Published reports")}</h2>
                {overview.reports?.length ? overview.reports.map((report) => <article className={styles.panel} key={report.id}>
                    <h3>{t(displayStatus(report.type))}</h3>
                    <p className={styles.muted}>{date(report.periodStart)} – {date(report.periodEnd)}</p>
                    {typeof report.content?.summary === "string" && <p>{report.content.summary}</p>}
                    {report.content?.forecast && <PublishedForecast forecast={report.content.forecast} />}
                    <ReportDownloads scope={scope} id={report.id} clientView />
                </article>) : <p className={styles.muted} role="status">{t("No reports have been published.")}</p>}
            </section>}
            <aside className={styles.stack} aria-label={t("Published project summary")}>
                <section className={styles.panel}><h2>{t("Accepted progress")}</h2>
                    <p>{t("{accepted} of {published} published milestones accepted", { accepted: overview.acceptedMilestonesCount, published: overview.publishedMilestonesCount })}</p>
                    {overview.publishedMilestonesCount > 0 && <progress aria-label={t("Accepted milestones")} value={overview.acceptedMilestonesCount} max={overview.publishedMilestonesCount}/>}
                    <dl><dt>{t("Committed deadline")}</dt><dd>{date(overview.committedDeadline)}</dd></dl>
                </section>
            </aside>
        </div>
        <p role="status" className={styles.status}>{t(message)}</p>
        <dialog className={styles.dialog} ref={dialog} aria-labelledby="review-milestone-title" onCancel={(event) => { if (pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={send} key={selection ? selection.milestone.id + selection.decision : "empty"}>
                <h2 id="review-milestone-title">{t(selection?.decision === "ACCEPTED" ? "Accept milestone" : "Request changes")}</h2>
                <p>{selection?.milestone.name}</p>
                <label>Comments<textarea name="comments" maxLength={1500} required={selection?.decision === "CHANGES_REQUESTED"} disabled={pending}/></label>
                {error && <p className={styles.error} role="alert">{t(error)}</p>}
                <div className={styles.row}>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending}>{t(pending ? "Saving…" : "Confirm review")}</button>
                    <button type="button" className="devsphere-button" onClick={() => dialog.current.close()} disabled={pending}>{t("Cancel")}</button>
                </div>
            </form>
        </dialog>
    </>;
}

export default function ClientPortal({ workspaceId, projectId, roles, chatHref, projectHref }) {
    const base = "/api/v1/client-portal/workspaces/" + encodeURIComponent(workspaceId) + "/projects/" + encodeURIComponent(projectId);
    const resource = useResource(base + "/overview");
    const scope = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
    return <main className={`${styles.page} ${milestoneStyles.clientPage}`} id="main-content" tabIndex={-1}>
        <ResourceState resource={resource}>{resource.data && <Roadmap overview={resource.data} base={base} scope={scope}
            canReview={roles.includes("CLIENT")} reload={resource.reload} chatHref={chatHref} projectHref={projectHref} />}</ResourceState>
    </main>;
}
