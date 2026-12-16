"use client";

import { FileText, Flag, ListChecks, MessageSquare, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import BrandMark from "../../components/ui/BrandMark";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import { dateDay } from "../project/gantt/gantt-schedule";
import { PublishedForecast, ReportDownloads } from "../project/reports/ReportPublication";
import WorkspaceAccountDropdown from "../workspace-home/components/WorkspaceAccountDropdown";
import { displayDate, displayStatus, ResourceState } from "./WorkflowState";
import useResource from "./useResource";
import styles from "./ClientPortal.module.css";

const tabs = [
    ["Roadmap", Flag],
    ["Contract scope", ListChecks],
    ["Reports", FileText],
];

const riskLabels = { ON_TRACK: "On track", AT_RISK: "At risk", DELAYED: "Delayed" };
const milestoneLabels = {
    ACCEPTED: "Accepted", CHANGES_REQUESTED: "Changes requested", PENDING_REVIEW: "Ready for review",
    READY_FOR_ACCEPTANCE: "Ready for review", AT_RISK: "At risk", PLANNED: "Planned",
};

function formatPortalDate(value, t, locale) {
    return value ? displayDate(value, locale === "vi" ? "vi-VN" : "en-GB") : t("Not published");
}

function forecastFrom(overview, publication) {
    if (publication) return publication.forecastFinish ? { date: publication.forecastFinish, source: "Client brief" } : null;
    // Only use comparisons the PM explicitly shared in an already published report.
    const report = overview.reports?.filter((entry) => Number.isFinite(dateDay(entry.content?.forecast?.after?.date)))
        .toSorted((first, second) => Date.parse(second.publishedAt) - Date.parse(first.publishedAt))[0];
    return report ? { date: report.content.forecast.after.date, source: "Published report" } : null;
}

function DeliveryRail({ plannedStart, deadline, forecast }) {
    const commitment = dateDay(deadline);
    const estimate = dateDay(forecast);
    if (!Number.isFinite(commitment) || !Number.isFinite(estimate)) return null;

    const start = dateDay(plannedStart);
    const earliestFinish = Math.min(commitment, estimate);
    const latestFinish = Math.max(commitment, estimate);
    const from = Number.isFinite(start) && start < earliestFinish ? start : earliestFinish - 1;
    const duration = latestFinish - from;
    const position = (day) => 5 + 90 * (day - from) / duration;
    return <div className={styles.comparisonRail} aria-hidden="true">
        <span className={styles.commitmentMarker} style={{ insetInlineStart: position(commitment) + "%" }} />
        <span className={styles.forecastMarker} style={{ insetInlineStart: position(estimate) + "%" }} />
    </div>;
}

function DeliveryOverview({ overview, publication }) {
    const { t, locale } = useLocale();
    const date = (value) => formatPortalDate(value, t, locale);
    const forecast = forecastFrom(overview, publication);
    const deadline = overview.committedDeadline;
    const gap = dateDay(forecast?.date) - dateDay(deadline);
    const numbers = new Intl.NumberFormat(locale);
    const published = overview.publishedMilestonesCount;
    const accepted = overview.acceptedMilestonesCount;
    const status = publication?.riskLevel;
    const shift = !Number.isFinite(gap) ? t("Comparison available once both dates are published.")
        : gap === 0 ? t("Forecast matches the commitment.")
        : t(gap > 0 ? "{days} later than committed" : "{days} earlier than committed", {
            days: new Intl.NumberFormat(locale, { style: "unit", unit: "day", unitDisplay: "long" }).format(Math.abs(gap)),
        });
    return (
        <div className={styles.deliveryOverview}>
            <section className={styles.deliveryDates} aria-label={t("Commitment and forecast")}>
                <h2>{t("Delivery outlook")}</h2>
                <dl className={styles.dateComparison}>
                    <div><dt>{t("Committed deadline")}</dt><dd>{date(deadline)}</dd></div>
                    <div><dt>{t("Forecast completion")}</dt><dd>{date(forecast?.date)}</dd></div>
                </dl>
                <DeliveryRail plannedStart={overview.plannedStart} deadline={deadline} forecast={forecast?.date} />
                <div className={styles.outlookNote}>
                    <p data-late={gap > 0}>{shift}</p>
                    {forecast && <small>{t("Source: {source}", { source: t(forecast.source) })}</small>}
                </div>
                {(status || publication?.riskSummary) && <div className={styles.riskNote}>
                    <span className={styles.statusPill} data-status={status}>{t(riskLabels[status] ?? "Delivery risk")}</span>
                    {publication?.riskSummary && <p>{publication.riskSummary}</p>}
                </div>}
            </section>
            <section className={styles.progressBlock} aria-label={t("Accepted progress")}>
                <h2>{t("Accepted progress")}</h2>
                {published > 0 && <strong className={styles.progressValue}>{new Intl.NumberFormat(locale, {
                    style: "percent", maximumFractionDigits: 0,
                }).format(accepted / published)}</strong>}
                <p>{published > 0 ? t("{accepted} of {published} published milestones accepted", {
                    accepted: numbers.format(accepted), published: numbers.format(published),
                }) : t("Progress appears after milestones are published.")}</p>
                {published > 0 && <progress aria-label={t("Accepted milestones")} value={accepted} max={published} />}
            </section>
        </div>
    );
}

function Roadmap({ milestones, canReview, onReview }) {
    const { t, locale } = useLocale();
    const date = (value) => formatPortalDate(value, t, locale);
    return <section className={styles.section} aria-label={t("Published roadmap")}>
        <header className={styles.sectionHeader}><h2>{t("Published roadmap")}</h2></header>
        {milestones.length ? <ol className={styles.timeline}>
            {milestones.map((milestone) => {
                const status = milestone.acceptanceStatus === "NOT_SUBMITTED" ? milestone.status : milestone.acceptanceStatus;
                const ready = milestone.acceptanceStatus === "PENDING_REVIEW" ||
                    (milestone.status === "READY_FOR_ACCEPTANCE" && milestone.acceptanceStatus === "NOT_SUBMITTED");
                return <li key={milestone.id} data-status={status}>
                    <div className={styles.milestoneDate}>
                        <span>{t("Commitment")}</span>
                        <time dateTime={milestone.dueDate || undefined}>{date(milestone.dueDate)}</time>
                    </div>
                    <article>
                        <div className={styles.milestoneTitle}>
                            <h3>{milestone.name}</h3>
                            <span className={styles.statusPill} data-status={status}>{t(milestoneLabels[status] ?? displayStatus(status))}</span>
                        </div>
                        {milestone.description && <p>{milestone.description}</p>}
                        {milestone.forecastDate && <p className={styles.subtle}>{t("Forecast")} <time dateTime={milestone.forecastDate}>{date(milestone.forecastDate)}</time></p>}
                        {canReview && ready && <div className={styles.actions}>
                            <button type="button" className="devsphere-button devsphere-button-primary" onClick={() => onReview(milestone, "ACCEPTED")}>{t("Accept milestone")}</button>
                            <button type="button" className="devsphere-button" onClick={() => onReview(milestone, "CHANGES_REQUESTED")}>{t("Request changes")}</button>
                        </div>}
                    </article>
                </li>;
            })}
        </ol> : <div className={styles.empty}><Flag aria-hidden="true" /><p>{t("No milestones have been published for this project.")}</p></div>}
    </section>;
}

function ContractScope({ brief }) {
    const { t, locale } = useLocale();
    return <section className={styles.section} aria-label={t("Contract scope")}>
        <header className={styles.sectionHeader}>
            <h2>{t("Contract scope")}</h2>
            {brief.publishedAt && <time dateTime={brief.publishedAt}>{t("Published {date}", {
                date: formatPortalDate(brief.publishedAt, t, locale),
            })}</time>}
        </header>
        {brief.publication ? <>
            <p className={styles.scopeSummary}>{brief.publication.summary}</p>
            {brief.publication.requirements.length > 0 && <ol className={styles.requirements}>
                {brief.publication.requirements.map(({ title, acceptance }, index) => <li key={index}>
                    <h3>{title}</h3><dl><dt>{t("Acceptance criteria")}</dt><dd>{acceptance}</dd></dl>
                </li>)}
            </ol>}
        </> : <div className={styles.empty}><ListChecks aria-hidden="true" /><p>{t("The project manager has not published the contract scope.")}</p></div>}
    </section>;
}

function Reports({ reports, scope }) {
    const { t, locale } = useLocale();
    return <section className={styles.section} aria-label={t("Published reports")}>
        <header className={styles.sectionHeader}><h2>{t("Published reports")}</h2></header>
        {reports.length ? <div className={styles.reportList}>{reports.map((report) => <article className={styles.report} key={report.id}>
            <div className={styles.reportIdentity}>
                <FileText size={20} aria-hidden="true" />
                <div><h3>{t(displayStatus(report.type))}</h3>
                    <p className={styles.subtle}>{formatPortalDate(report.periodStart, t, locale)} – {formatPortalDate(report.periodEnd, t, locale)}</p></div>
            </div>
            {typeof report.content?.summary === "string" && <p>{report.content.summary}</p>}
            {report.content?.forecast && <PublishedForecast forecast={report.content.forecast} />}
            <ReportDownloads scope={scope} id={report.id} clientView />
        </article>)}</div> : <div className={styles.empty}><FileText aria-hidden="true" /><p>{t("No reports have been published.")}</p></div>}
    </section>;
}

function BriefEditor({ brief, dialog, busy, failure, onPublish, onClose }) {
    const { t } = useLocale();
    const title = useId();
    const publication = brief?.publication;
    const [items, setItems] = useState(() => (publication?.requirements ?? []).map((item, index) => ({ ...item, key: String(index) })));

    return <dialog ref={dialog} className={styles.dialog} aria-labelledby={title} onClose={onClose}
        onCancel={(event) => { if (busy) event.preventDefault(); }}>
        <form className={styles.form} onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const requirements = items.map(({ key }) => ({
                title: fields.get("title-" + key), acceptance: fields.get("acceptance-" + key),
            }));
            onPublish({ expectedRevision: brief?.revision, summary: fields.get("summary"),
                forecastFinish: fields.get("forecastFinish") || null, riskLevel: fields.get("riskLevel") || null,
                riskSummary: fields.get("riskSummary") || null, requirements });
        }}>
            <h2 id={title}>{t("Publish client brief")}</h2>
            <p>{t("The client can see everything you publish here.")}</p>
            <label>{t("Scope summary")}<textarea name="summary" maxLength={2000} defaultValue={publication?.summary ?? ""} required disabled={busy} /></label>
            <div className={styles.formGrid}>
                <label>{t("Forecast completion")}<input name="forecastFinish" type="date" defaultValue={publication?.forecastFinish ?? ""} disabled={busy} /></label>
                <label>{t("Delivery risk")}<select name="riskLevel" defaultValue={publication?.riskLevel ?? ""} disabled={busy}>
                    <option value="">{t("Not published")}</option>
                    {Object.entries(riskLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                </select></label>
            </div>
            <label>{t("Client-facing risk note")}<textarea name="riskSummary" maxLength={1000} defaultValue={publication?.riskSummary ?? ""} disabled={busy} /></label>
            <fieldset>
                <legend>{t("Contract requirements")}</legend>
                {items.map(({ key, title: itemTitle, acceptance }) => <div className={styles.requirementFields} key={key}>
                    <label>{t("Requirement")}<input name={"title-" + key} maxLength={150} defaultValue={itemTitle} required disabled={busy} /></label>
                    <label>{t("Acceptance criteria")}<textarea name={"acceptance-" + key} maxLength={600} defaultValue={acceptance} required disabled={busy} /></label>
                    <button type="button" className="devsphere-button" disabled={busy} onClick={() => setItems((current) => current.filter((item) => item.key !== key))}>
                        <Trash2 size={15} aria-hidden="true" /> {t("Remove requirement")}
                    </button>
                </div>)}
                <button type="button" className="devsphere-button" disabled={busy || items.length >= 20}
                    onClick={() => setItems((current) => [...current, { key: crypto.randomUUID(), title: "", acceptance: "" }])}>
                    <Plus size={15} aria-hidden="true" /> {t("Add requirement")}
                </button>
            </fieldset>
            {failure && <p className={styles.error} role="alert">{t(failure)}</p>}
            <div className={styles.actions}>
                <button type="button" className="devsphere-button" onClick={() => dialog.current.close()} disabled={busy}>{t("Cancel")}</button>
                <button type="submit" className="devsphere-button devsphere-button-primary" disabled={busy}>{t(busy ? "Publishing…" : "Publish brief")}</button>
            </div>
        </form>
    </dialog>;
}

function ChangeRequests({ scope }) {
    const { t, locale } = useLocale();
    const requests = useResource(scope + "/change-requests");
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [failure, setFailure] = useState("");
    const requestBusy = useRef(false);

    async function submit(event) {
        event.preventDefault();
        if (requestBusy.current) return;
        const form = event.currentTarget;
        const fields = new FormData(form);
        const title = fields.get("title").trim();
        const description = fields.get("description").trim();
        if (!title || !description) {
            setFailure("Enter a title and describe the requested change.");
            return;
        }
        requestBusy.current = true;
        setPending(true);
        setFailure("");
        setMessage("");
        try {
            await apiFetch(scope + "/change-requests", { method: "POST", body: { title, description } });
            form.reset();
            setMessage("Change request sent to the project manager.");
            requests.reload();
        } catch (error) {
            setFailure(error.message);
        } finally {
            requestBusy.current = false;
            setPending(false);
        }
    }

    return <section className={styles.section} aria-label={t("Change requests")}>
        <header className={styles.sectionHeader}><h2>{t("Change requests")}</h2></header>
        <div className={styles.requestGrid}>
            <form className={styles.form} onSubmit={submit}>
                <h3>{t("New change request")}</h3>
                <label>{t("Title")}<input name="title" maxLength={220} required disabled={pending} /></label>
                <label>{t("Requested change")}<textarea name="description" maxLength={2000} required disabled={pending} /></label>
                {failure && <p className={styles.error} role="alert">{t(failure)}</p>}
                <p className={styles.notice} role="status">{t(message)}</p>
                <div><button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending}>
                    {t(pending ? "Sending…" : "Submit change request")}
                </button></div>
            </form>
            <div className={styles.requestHistory}>
                <h3>{t("Your requests")}</h3>
                <ResourceState resource={requests} empty={requests.data?.length === 0} emptyTitle={t("No change requests yet")}>
                    <ul>{requests.data?.toReversed().map(({ id, code, title, changeRequestStatus, createdAt }) => <li key={id}>
                        <strong>{title}</strong><p className={styles.subtle}>{code} · {formatPortalDate(createdAt, t, locale)}</p>
                        <span className={styles.statusPill}>{t(displayStatus(changeRequestStatus))}</span>
                    </li>)}</ul>
                </ResourceState>
            </div>
        </div>
    </section>;
}

function PortalContent({ overview, base, scope, roles, reload, chatHref, projectHref }) {
    const { t } = useLocale();
    const brief = useResource(base + "/brief");
    const [tab, setTab] = useState("Roadmap");
    const [selection, setSelection] = useState(null);
    const [editing, setEditing] = useState(false);
    const [pending, setPending] = useState(false);
    const [notice, setNotice] = useState("");
    const [failure, setFailure] = useState("");
    const review = useRef(null);
    const editor = useRef(null);
    const lock = useRef(false);
    const reviewTitle = useId();
    const navigation = roles.includes("CLIENT") ? [...tabs, ["Change requests", MessageSquare]] : tabs;

    useEffect(() => {
        if (editing && !editor.current.open) editor.current.showModal();
    }, [editing]);

    function startReview(milestone, decision) {
        setSelection({ milestone, decision });
        setFailure("");
        review.current.showModal();
    }

    function startPublication() {
        setFailure("");
        setEditing(true);
    }

    async function submit(path, method, body, onSuccess) {
        if (lock.current) return;
        lock.current = true;
        setPending(true);
        setFailure("");
        try {
            await apiFetch(path, { method, body });
            onSuccess();
        } catch (error) {
            setFailure(error.message);
        } finally {
            lock.current = false;
            setPending(false);
        }
    }

    return <>
        <header className={styles.topbar}>
            <Link href={projectHref || "/workspace-home"} className={styles.brand}><BrandMark /><span>DevSphere</span></Link>
            <span className={styles.portalName}>{t("Client Portal")}</span>
            <div className={styles.headerActions}>
                {chatHref && <Link className="devsphere-button" href={chatHref}><MessageSquare size={16} aria-hidden="true" /> {t("Project chat")}</Link>}
                {!projectHref && <WorkspaceAccountDropdown notificationsHref="/notifications" />}
            </div>
        </header>
        <div className={styles.body}>
            <div className={styles.hero}>
                <div><p className={styles.projectKey}>{overview.projectKey}</p><h1>{overview.projectName}</h1></div>
                {roles.includes("PM") && <button type="button" className="devsphere-button" disabled={brief.pending || !!brief.error}
                    onClick={startPublication}><FileText size={16} aria-hidden="true" /> {t("Publish client brief")}</button>}
            </div>
            <DeliveryOverview overview={overview} publication={brief.data?.publication} />
            {brief.error && <div className={styles.actions} role="alert">
                <p>{t("The client brief could not be loaded.")}</p>
                <button type="button" className="devsphere-button" onClick={brief.reload}>{t("Retry")}</button>
            </div>}
            <nav className={styles.nav} aria-label={t("Client Portal views")}>
                {navigation.map(([name, Icon]) => <button key={name} type="button" aria-current={tab === name ? "page" : undefined}
                    onClick={() => setTab(name)}><Icon size={17} aria-hidden="true" /> {t(name)}</button>)}
            </nav>
            {tab === "Roadmap" && <Roadmap milestones={overview.milestones} canReview={roles.includes("CLIENT")} onReview={startReview} />}
            {tab === "Contract scope" && <ResourceState resource={brief}>{brief.data && <ContractScope brief={brief.data} />}</ResourceState>}
            {tab === "Reports" && <Reports reports={overview.reports} scope={scope} />}
            {tab === "Change requests" && roles.includes("CLIENT") && <ChangeRequests scope={scope} />}
            <p className={styles.notice} role="status">{t(notice)}</p>
        </div>
        <dialog className={styles.dialog} ref={review} aria-labelledby={reviewTitle} onCancel={(event) => { if (pending) event.preventDefault(); }}>
            <form className={styles.form} key={selection ? selection.milestone.id + selection.decision : "review"} onSubmit={(event) => {
                event.preventDefault();
                if (!selection) return;
                const comments = new FormData(event.currentTarget).get("comments").trim();
                if (selection.decision === "CHANGES_REQUESTED" && !comments) {
                    setFailure("Describe the changes you need.");
                    return;
                }
                void submit(base + "/milestones/" + encodeURIComponent(selection.milestone.id) + "/review",
                    "POST", { decision: selection.decision, comments: comments || null, expectedVersion: selection.milestone.version }, () => {
                        review.current.close();
                        setNotice(selection.decision === "ACCEPTED" ? "Milestone accepted." : "Changes requested.");
                        reload();
                    });
            }}>
                <h2 id={reviewTitle}>{t(selection?.decision === "ACCEPTED" ? "Accept milestone" : "Request changes")}</h2>
                <p>{selection?.milestone.name}</p>
                <label>{t("Comments")}<textarea name="comments" maxLength={1500} required={selection?.decision === "CHANGES_REQUESTED"} disabled={pending} /></label>
                {failure && <p className={styles.error} role="alert">{t(failure)}</p>}
                <div className={styles.actions}>
                    <button type="button" className="devsphere-button" onClick={() => review.current.close()} disabled={pending}>{t("Cancel")}</button>
                    <button type="submit" className="devsphere-button devsphere-button-primary" disabled={pending}>{t(pending ? "Saving…" : "Confirm review")}</button>
                </div>
            </form>
        </dialog>
        {editing && <BriefEditor brief={brief.data} dialog={editor} onClose={() => setEditing(false)}
            busy={pending} failure={failure} onPublish={(body) => submit(base + "/brief", "PUT", body, () => {
            editor.current.close();
            setNotice("Client brief published.");
            brief.reload();
        })} />}
    </>;
}

export default function ClientPortal({ workspaceId, projectId, roles, chatHref, projectHref }) {
    const ids = `/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
    const base = "/api/v1/client-portal" + ids;
    const resource = useResource(base + "/overview", { keepPreviousData: true });
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <ResourceState resource={resource}>{resource.data && <PortalContent overview={resource.data} base={base}
            scope={"/api/v1" + ids} roles={roles} reload={resource.reload} chatHref={chatHref} projectHref={projectHref} />}
        </ResourceState>
    </main>;
}
