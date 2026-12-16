"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/api-client";
import useResource from "./useResource";
import { displayDate, displayStatus, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

function Roadmap({ overview, base, canReview, reload, chatHref, projectHref }) {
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
            <div><h1>{overview.projectName}</h1><p className={styles.muted}>Client portal</p></div>
            <div className={styles.row}>
                {projectHref && <Link className="devsphere-button" href={projectHref}>Project overview</Link>}
                {chatHref && <Link className="devsphere-button" href={chatHref}>Project chat</Link>}
                <Link className="devsphere-button" href="/workspace-home">Workspaces</Link>
            </div>
        </div>
        <div className={styles.split}>
            <section className={styles.stack} aria-label="Published roadmap">
                <h2>Published roadmap</h2>
                {overview.objective && <p className={styles.muted}>{overview.objective}</p>}
                {overview.milestones?.length ? <ol className={styles.timeline}>
                    {overview.milestones.map((milestone) => <li key={milestone.id}>
                        <article className={styles.panel}>
                            <div className={styles.row}><h3>{milestone.name}</h3><span className={styles.chip}>{displayStatus(milestone.acceptanceStatus || milestone.status)}</span></div>
                            {milestone.description && <p>{milestone.description}</p>}
                            <dl className={styles.metrics}>
                                <div><dt>Commitment</dt><dd>{displayDate(milestone.dueDate)}</dd></div>
                                <div><dt>Forecast</dt><dd>{displayDate(milestone.forecastDate)}</dd></div>
                            </dl>
                            {canReview && milestone.acceptanceStatus !== "ACCEPTED" && <div className={styles.row}>
                                <button type="button" className="devsphere-button devsphere-button-primary" onClick={() => start(milestone, "ACCEPTED")}>Accept milestone</button>
                                <button type="button" className="devsphere-button" onClick={() => start(milestone, "CHANGES_REQUESTED")}>Request changes</button>
                            </div>}
                        </article>
                    </li>)}
                </ol> : <p className={styles.muted}>No milestones have been published for this project.</p>}
            </section>
            <aside className={styles.stack} aria-label="Published project summary">
                <section className={styles.panel}><h2>Accepted progress</h2>
                    <p>{overview.acceptedMilestonesCount} of {overview.publishedMilestonesCount} published milestones accepted</p>
                    {overview.publishedMilestonesCount > 0 && <progress aria-label="Accepted milestones" value={overview.acceptedMilestonesCount} max={overview.publishedMilestonesCount}/>}
                    <dl><dt>Committed deadline</dt><dd>{displayDate(overview.committedDeadline)}</dd></dl>
                </section>
                <section className={styles.panel}><h2>Published reports</h2>
                    {overview.reports?.length ? overview.reports.map((report) => <div key={report.id}>
                        <h3>{displayStatus(report.type)}</h3>
                        <p className={styles.muted}>{displayDate(report.periodStart)} to {displayDate(report.periodEnd)}</p>
                        {typeof report.content?.summary === "string" && <p>{report.content.summary}</p>}
                    </div>) : <p className={styles.muted}>No reports have been published.</p>}
                </section>
            </aside>
        </div>
        <p role="status" className={styles.status}>{message}</p>
        <dialog className={styles.dialog} ref={dialog} aria-labelledby="review-milestone-title" onCancel={(event) => { if (pending) event.preventDefault(); }}>
            <form className={styles.stack} onSubmit={send} key={selection ? selection.milestone.id + selection.decision : "empty"}>
                <h2 id="review-milestone-title">{selection?.decision === "ACCEPTED" ? "Accept milestone" : "Request changes"}</h2>
                <p>{selection?.milestone.name}</p>
                <label>Comments<textarea name="comments" maxLength={1500} required={selection?.decision === "CHANGES_REQUESTED"} disabled={pending}/></label>
                {error && <p className={styles.error} role="alert">{error}</p>}
                <div className={styles.row}>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending}>{pending ? "Saving…" : "Confirm review"}</button>
                    <button type="button" className="devsphere-button" onClick={() => dialog.current.close()} disabled={pending}>Cancel</button>
                </div>
            </form>
        </dialog>
    </>;
}

export default function ClientPortal({ workspaceId, projectId, roles, chatHref, projectHref }) {
    const base = "/api/v1/client-portal/workspaces/" + encodeURIComponent(workspaceId) + "/projects/" + encodeURIComponent(projectId);
    const resource = useResource(base + "/overview");
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <ResourceState resource={resource}>{resource.data && <Roadmap overview={resource.data} base={base}
            canReview={roles.includes("CLIENT")} reload={resource.reload} chatHref={chatHref} projectHref={projectHref} />}</ResourceState>
    </main>;
}
