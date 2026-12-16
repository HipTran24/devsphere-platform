"use client";

import { useState } from "react";
import { Download, FileText, Plus } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import EmptyState from "../../../components/ui/EmptyState";
import {
    displayDate, downloadReport, enumLabel, projectToolsAccess, projectToolsPath, REPORT_TYPES, reportTitle, saveReportDownload, toolsPost,
} from "./tools-api.js";
import {
    StructuredValue, ToolsActionError, ToolsDenied, ToolsHeading, ToolsResource, ToolsStatus, useToolsAction, useToolsResource,
} from "./tools-ui";
import styles from "./Tools.module.css";

export default function ProjectReports(props) {
    const access = projectToolsAccess(props.roles, props.workspaceId, props.projectId, props.userId);
    if (!access.read) return <ToolsDenied />;
    return <Reports key={access.key} scope={projectToolsPath(props.workspaceId, props.projectId)} access={access} />;
}

function Reports({ scope, access }) {
    const { locale, t } = useLocale();
    const [type, setType] = useState("");
    const [periodDate, setPeriodDate] = useState("");
    const [selected, setSelected] = useState(null);
    const [creating, setCreating] = useState(false);
    const [revisions, setRevisions] = useState({});
    const reports = useToolsResource(scope, type ? `/reports?type=${type}` : "/reports");
    const visible = (reports.data ?? []).filter((entry) => !periodDate || (
        entry.periodStart <= periodDate && entry.periodEnd >= periodDate
    ));

    function afterCreate(report) {
        setCreating(false);
        setType("");
        setPeriodDate("");
        setSelected(report.id);
        reports.refresh();
    }

    return (
        <main className={styles.tools} id="main-content" tabIndex={-1}>
            <ToolsHeading title="Reports" description="Draft, review and publish project reports."
                actions={access.contribute && !creating && <button className={styles.primary} type="button" onClick={() => setCreating(true)}><Plus size={16} /> {t("Create report")}</button>} />
            {creating && access.contribute && <ReportForm scope={scope} onCancel={() => setCreating(false)} onSuccess={afterCreate} />}
            <div className={styles.reportIndex}>
                <div className={styles.sectionHeading}>
                    <h2>{t("Report index")}</h2>
                    <div className={styles.actions}>
                        <label className={styles.inlineField}>{t("Report type")}
                            <select value={type} onChange={(event) => { setType(event.target.value); setSelected(null); }}>
                                <option value="">{t("All types")}</option>
                                {REPORT_TYPES.map((value) => <option key={value} value={value}>{t(enumLabel(value))}</option>)}
                            </select>
                        </label>
                        <label className={styles.inlineField}>{t("Period includes")}
                            <input type="date" value={periodDate} onChange={(event) => { setPeriodDate(event.target.value); setSelected(null); }} />
                        </label>
                    </div>
                </div>
                <ToolsResource resource={reports} label="reports">
                    {() => visible.length ? (
                        <div className={styles.tableScroll} role="region" aria-label={t("Report index")} tabIndex={0}>
                            <table className={styles.table}>
                                <thead><tr><th scope="col">{t("Title")}</th><th scope="col">{t("Period")}</th><th scope="col">{t("State")}</th><th scope="col">{t("Updated")}</th></tr></thead>
                                <tbody>{visible.map((entry) => {
                                    const report = revisions[entry.id]?.version >= entry.version ? revisions[entry.id] : entry;
                                    return (
                                        <tr key={report.id} data-selected={selected === report.id}>
                                            <th scope="row"><button className={styles.textButton} type="button" aria-pressed={selected === report.id} onClick={() => setSelected(report.id)}>{reportTitle(report)}</button></th>
                                            <td><Period report={report} /></td>
                                            <td><ToolsStatus value={report.status} /></td>
                                            <td>{displayDate(report.updatedAt || report.createdAt, locale)}</td>
                                        </tr>
                                    );
                                })}</tbody>
                            </table>
                        </div>
                    ) : (type || periodDate) ? (
                        <EmptyState compact title="No matching reports" description="Change the report type or period filter." />
                    ) : (
                        <EmptyState icon={FileText} compact title="No reports yet"
                            description={access.contribute ? "Create a draft for a reporting period." : "Drafts and published reports appear here."} />
                    )}
                </ToolsResource>
            </div>
            {selected && visible.some((report) => report.id === selected) && (
                <ReportDetail key={selected} scope={scope} reportId={selected} access={access} onChange={(report) => setRevisions((previous) => ({ ...previous, [report.id]: report }))} />
            )}
        </main>
    );
}

function ReportForm({ scope, onSuccess, onCancel }) {
    const { t } = useLocale();
    const action = useToolsAction();
    const [periodStart, setPeriodStart] = useState("");

    function create(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const title = String(fields.get("title")).trim();
        const summary = String(fields.get("summary")).trim();
        const clientSummary = String(fields.get("clientSummary")).trim();
        const payload = {
            type: fields.get("type"),
            periodStart: fields.get("periodStart"),
            periodEnd: fields.get("periodEnd"),
            content: { schemaVersion: 1, ...(title && { title }), ...(summary && { summary }), ...(clientSummary && { clientSummary }) },
        };
        action.run((signal) => toolsPost(scope, "/reports", payload, signal), onSuccess);
    }

    return (
        <form className={styles.form} onSubmit={create}>
            <h2>{t("Create draft")}</h2>
            <div className={styles.formGrid}>
                <label>{t("Report type")}
                    <select name="type" defaultValue="WEEKLY">
                        {REPORT_TYPES.map((value) => <option key={value} value={value}>{t(enumLabel(value))}</option>)}
                    </select>
                </label>
                <label>{t("Title")} <span>({t("optional")})</span><input name="title" maxLength={200} /></label>
                <label>{t("Period start")}<input name="periodStart" type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} required /></label>
                <label>{t("Period end")}<input name="periodEnd" type="date" min={periodStart || undefined} required /></label>
                <label className={styles.wide}>{t("Internal summary")} <span>({t("optional")})</span><textarea name="summary" rows={4} /></label>
                <label className={styles.wide}>{t("Client summary")} <span>({t("visible when shared")})</span><textarea name="clientSummary" rows={3} maxLength={4000} /></label>
            </div>
            <ToolsActionError error={action.error} fallback="Could not create this draft. Check the report index before submitting again." />
            <div className={styles.actions}>
                <button className={styles.primary} type="submit" disabled={action.pending}>{t(action.pending ? "Creating draft…" : "Create draft")}</button>
                <button type="button" disabled={action.pending} onClick={onCancel}>{t("Cancel")}</button>
            </div>
        </form>
    );
}

function Period({ report }) {
    const { locale, t } = useLocale();
    const start = displayDate(report.periodStart, locale);
    return report.periodStart === report.periodEnd ? start : <>{start} {t("to")} {displayDate(report.periodEnd, locale)}</>;
}

function ReportDetail({ scope, reportId, access, onChange }) {
    const { locale, t } = useLocale();
    const path = `/reports/${reportId}`;
    const detail = useToolsResource(scope, path);
    const action = useToolsAction();
    const [showPublish, setShowPublish] = useState(false);
    const [notice, setNotice] = useState("");
    const [updated, setUpdated] = useState(null);
    const shown = updated && (!detail.data || updated.version >= detail.data.version) ? updated : detail.data;

    function update(operation) {
        setNotice("");
        action.run((signal) => toolsPost(scope, `${path}/${operation}`, undefined, signal),
            (report) => {
                setUpdated(report);
                setShowPublish(false);
                setNotice(operation === "publish" ? "Report published." : "Draft approved.");
                onChange(report);
            },
            (error) => {
                if (error.status === 409 || error.status === 404 || error.status === 403) {
                    setUpdated(null);
                    setShowPublish(false);
                    detail.refresh();
                }
            },
        );
    }

    function download(format) {
        setNotice("");
        action.run((signal) => downloadReport(scope, reportId, format, signal), (file) => {
            saveReportDownload(file);
            setNotice(t("{format} download started.", { format }));
        });
    }

    return (
        <section className={styles.reportDetail} aria-label={t("Report detail")}>
            <ToolsResource resource={detail} label="report detail">
                {() => shown && (
                    <article>
                        <header className={styles.documentHeader}>
                            <div>
                                <ToolsStatus value={shown.status} />
                                <h2>{reportTitle(shown)}</h2>
                                <p><Period report={shown} /></p>
                                {shown.publishedAt && <p>{t("Published")} {displayDate(shown.publishedAt, locale)}{shown.visibleToClient && ` · ${t("Visible to clients")}`}</p>}
                            </div>
                            <div className={styles.actions}>
                                {access.manage && shown.status === "DRAFT" && (
                                    <button type="button" className={styles.primary} disabled={action.pending} onClick={() => update("approve")}>{t("Approve draft")}</button>
                                )}
                                {access.manage && shown.status === "APPROVED" && !showPublish && (
                                    <button type="button" className={styles.primary} disabled={action.pending} onClick={() => setShowPublish(true)}>{t("Publish")}</button>
                                )}
                            </div>
                        </header>
                        {showPublish && access.manage && shown.status === "APPROVED" && (
                            <div className={styles.confirmBox}>
                                <p>{t("Publishing makes this report visible to project clients.")}</p>
                                <div className={styles.actions}>
                                    <button className={styles.primary} type="button" disabled={action.pending} onClick={() => update("publish")}>{t("Confirm publication")}</button>
                                    <button type="button" disabled={action.pending} onClick={() => setShowPublish(false)}>{t("Cancel")}</button>
                                </div>
                            </div>
                        )}
                        <ReportContent value={shown.content} />
                        <footer className={styles.documentFooter}>
                            <h3>{t("Download report")}</h3>
                            <div className={styles.actions}>
                                <button type="button" disabled={action.pending} onClick={() => download("PDF")}><Download size={16} /> PDF</button>
                                <button type="button" disabled={action.pending} onClick={() => download("XLSX")}><Download size={16} /> XLSX</button>
                            </div>
                        </footer>
                    </article>
                )}
            </ToolsResource>
            <ToolsActionError error={action.error} fallback="Could not finish this report action. Try again." />
            <p aria-live="polite" className={styles.notice}>{action.pending ? t("Working on the report…") : t(notice)}</p>
        </section>
    );
}

function ReportContent({ value }) {
    const { t } = useLocale();
    const { title, summary, executive_summary, executiveSummary, schemaVersion, ...sections } = value ?? {};
    const abstract = summary ?? executive_summary ?? executiveSummary;
    return (
        <div className={styles.reportContent}>
            {abstract != null && <section><h3>{t("Summary")}</h3><div className={styles.prose}><StructuredValue value={abstract} /></div></section>}
            {Object.keys(sections).length > 0 && <section><h3>{t("Report sections")}</h3><StructuredValue value={sections} /></section>}
            {abstract == null && Object.keys(sections).length === 0 && <p>{t("No content has been recorded for this report.")}</p>}
        </div>
    );
}
