"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, Copy, RefreshCw, Sparkles, X } from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import { useActiveAiName } from "../../ai/active-ai";
import { policyErrors, RequestAiPermission } from "./ProjectAiAccess";
import styles from "./ProjectAIAction.module.css";

const actions = {
    PROGRESS_EXPLAIN: ["Explain progress", "Review completion, blockers and next steps using current project metrics."],
    ALERT_EXPLAIN: ["Explain alert", "Explore the impact of this alert and what to do next."],
    REPORT_SUMMARY: ["Draft summary", "Summarize activity for the selected period. Only you can add the result to the internal draft."],
    REQUIREMENT_PLAN: ["Plan tasks", "Turn this requirement into estimated tasks. Choose which tasks to add to the backlog."],
    AI_CRITIQUE: ["Critique proposal", "Check this proposal against project data before deciding whether to approve it."],
    PUSH_REVIEW: ["Review changes", "Review the available changes in this push."],
    PR_REVIEW: ["Review pull request", "Check this pull request for issues in the available changes."],
};

const errors = {
    400: "Check the selection and try again.",
    401: "Sign in again to continue.",
    403: "You no longer have access to this analysis.",
    404: "This item is no longer available. Refresh the page.",
    409: "This analysis is already running or the item has changed. Refresh and try again.",
    422: "There is not enough data to run this analysis.",
    429: "Please wait before trying again.",
    503: "{name} is unavailable. Check the AI connection selected for this project.",
};

export default function ProjectAIAction(props) {
    const { scope, type, targetId, periodStart, periodEnd, disabled } = props;
    const { locale, t } = useLocale();
    const [open, setOpen] = useState(false);
    const [label] = actions[type];
    return <>
        <button type="button" className={styles.trigger} data-action={type} disabled={disabled} aria-haspopup="dialog"
            onClick={() => setOpen(true)}><Sparkles size={15} aria-hidden="true" />{t(label)}</button>
        {open && !disabled && createPortal(
            <Analysis key={JSON.stringify([scope, type, targetId, periodStart, periodEnd, locale])}
                {...props} close={() => setOpen(false)} />, document.body)}
    </>;
}

function Analysis({ scope, type, targetId, periodStart, periodEnd, renderActions, close }) {
    const { t, locale } = useLocale();
    const { name: aiName, isPersonal } = useActiveAiName();
    const title = useId();
    const dialog = useRef(null);
    const request = useRef(null);
    const [result, setResult] = useState({});
    const { job, pending, error, needsAccess } = result;
    const [label, description] = actions[type];
    const git = type === "PUSH_REVIEW" || type === "PR_REVIEW";
    const displayAiName = isPersonal ? (job?.modelName || aiName) : "Mi";

    useEffect(() => {
        const node = dialog.current;
        node.showModal();
        return () => {
            request.current?.abort();
            node.close();
        };
    }, []);

    async function run() {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setResult({ pending: true });
        try {
            const response = await apiFetch(scope + "/ai/jobs/run", {
                method: "POST", body: { jobType: type, targetId, locale, periodStart, periodEnd, ...(git && { scanRepository: true }) },
                signal: controller.signal, cache: "no-store", redirect: "error",
            });
            if (controller.signal.aborted) return;
            if (response?.status === "SUCCESS" && response.validationStatus === "VALID"
                && response.jobType === type && response.outputJson) {
                setResult({ job: response });
            } else setResult({ error: "{name} could not verify the result. Try again." });
        } catch (cause) {
            if (!controller.signal.aborted) {
                const needsAccess = git && cause.code === "AI_ACCESS_REQUIRED";
                setResult({ needsAccess, error: needsAccess ? "Repository access is required for a full scan."
                    : policyErrors[cause.code] || errors[cause.status] || "Analysis failed. Please try again." });
            }
        } finally {
            request.current = null;
        }
    }

    return <dialog ref={dialog} className={styles.dialog} data-action={type} aria-labelledby={title}
        onCancel={close} onClick={(event) => event.stopPropagation()}>
        <header className={styles.head}>
            <span className={styles.mark}><Sparkles size={22} aria-hidden="true" /></span>
            <div><span className={styles.brand}>{displayAiName}</span><h2 id={title}>{t(label)}</h2></div>
            <button type="button" aria-label={t("Close")} onClick={close}><X size={18} /></button>
        </header>
        <div className={styles.content} aria-busy={Boolean(pending)}>
            {!job && !pending && <>
                <p>{t(description)}</p>
                <p className={styles.subtle}>{t(git
                    ? "{name} scans the selected revision and sends relevant source excerpts, changes and CI results to the selected AI provider."
                    : "The selected AI provider will receive relevant data from this project.", { name: displayAiName })}</p>
            </>}
            {pending && <div role="status" className={styles.progress}>
                {t("Analyzing project data…")}<span /><span /><span />
            </div>}
            {error && <p role="alert" className={styles.warning}>{t(error, { name: displayAiName })}</p>}
            {needsAccess && <RequestAiPermission scope={scope} capability="REPOSITORY_CONTEXT" />}
            {job && <>
                <Result job={job} />
                {renderActions?.(job, close)}
                <p className={styles.subtle}>{job.modelName && `${job.modelName} · `}{t("Check AI suggestions before using them.")}</p>
            </>}
        </div>
        <footer className={styles.foot}>
            {job && <CopyResult job={job} />}
            <button type="button" className={styles.run} onClick={run} disabled={pending}>
                {t(job ? "Run again" : error ? "Try again" : "Run analysis")}
                {job || error ? <RefreshCw size={15} aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}
            </button>
        </footer>
    </dialog>;
}

const severities = {
    CRITICAL: "Critical",
    HIGH: "High",
    MEDIUM: "Medium",
    LOW: "Low",
    INFO: "Info",
    WARNING: "Warning",
    ERROR: "Error",
};

function severityLabel(value) {
    if (typeof value !== "string" || !value.trim()) return "Info";
    const upper = value.trim().toUpperCase();
    return severities[upper] || value.trim();
}

function Result({ job }) {
    const { t, formatNumber } = useLocale();
    const output = job.outputJson;
    const refs = job.inputRefs;
    const isCodeReview = job.jobType === "PUSH_REVIEW" || job.jobType === "PR_REVIEW";
    const isMetadataOnly = refs?.reviewScope === "metadata";
    const facts = job.jobType === "REPORT_SUMMARY" ? [
        ["Completed in period", refs?.periodActivity?.itemsCompleted],
        ["Alerts raised in period", refs?.periodActivity?.alertsRaised],
        ["Milestones accepted in period", refs?.periodActivity?.milestonesAccepted],
    ] : job.jobType === "PROGRESS_EXPLAIN" ? [
        ["Completed", refs?.scopeTotals?.done],
        ["Blocked", refs?.scopeTotals?.blocked],
        ["Overdue", refs?.scopeTotals?.overdue],
    ] : isCodeReview ? [
        ["Source files scanned", refs?.indexedFiles],
        ["Source files excluded", refs?.omittedFiles],
        ["Changed files returned", refs?.returnedFileCount],
        ["Files with reviewed excerpts", isMetadataOnly ? null : refs?.reviewedFileCount],
    ] : [];
    const measured = facts.filter(([, value]) => Number.isFinite(value));
    return <div className={styles.result}>
        {isMetadataOnly && <p className={styles.warning}>{t(Number.isFinite(refs?.indexedFiles)
            ? "Repository scanned. No reviewable diff was available."
            : "Metadata only. No source code was reviewed.")}</p>}
        {isCodeReview && refs?.headSha && <p className={styles.subtle}>{t("Reviewed revision {commit}", { commit: refs.headSha.slice(0, 12) })}</p>}
        {measured.length > 0 && <section>
            <h3>{t("Recorded data")}</h3>
            <dl className={styles.facts}>
                {measured.map(([label, value]) => <div key={label}>
                    <dt>{t(label)}</dt><dd>{formatNumber(value)}</dd>
                </div>)}
            </dl>
        </section>}
        {output.verdict && (
            <strong className={styles.verdict} data-verdict={output.verdict}>
                {t(output.verdict === "PASS" ? "Looks feasible" : "Revision recommended")}
            </strong>
        )}
        <p>{output.summary || output.critique}</p>
        {[["impact", "Impact"], ["recommendedAction", "Recommended action"], ["blockers", "Blockers"],
            ["nextSteps", "Next steps"], ["recommendations", "Recommendations"]].map(([key, heading]) => {
            const value = output[key];
            if (!value?.length) return null;
            return <section key={key}><h3>{t(heading)}</h3>{Array.isArray(value)
                ? <ul>{value.map((line, index) => <li key={index}>{line}</li>)}</ul> : <p>{value}</p>}</section>;
        })}
        {isCodeReview && !isMetadataOnly && Array.isArray(output.findings) && output.findings.length === 0 && (
            <p className={styles.clean}>{t("No issues found in the reviewed code excerpts.")}</p>
        )}
        {job.reviewExcerpts?.length > 0 && <details className={styles.reviewDiff}>
            <summary>{t("Show reviewed diff")}</summary>
            {job.reviewExcerpts.map((excerpt) => (
                <section key={excerpt.filePath}>
                    <h3>{excerpt.filePath}</h3>
                    <div className={styles.diffLines} role="group" aria-label={excerpt.filePath}>
                        {excerpt.patch.trimEnd().split("\n").map((line, i) => {
                            const match = /^(\d+):(.*)$/.exec(line);
                            const annotations = (output.findings ?? []).filter((finding) =>
                                finding.filePath === excerpt.filePath && finding.line === Number(match?.[1]));
                            return (
                                <div key={i}>
                                    <code data-addition={match?.[2]?.startsWith("+")}>
                                        <span>{match?.[1]}</span>{match?.[2] ?? line}
                                    </code>
                                    {annotations.map((note, index) => (
                                        <p className={styles.diffNote} key={index}>{t(severityLabel(note.severity))} · {note.message}</p>
                                    ))}
                                </div>
                            );
                        })}
                    </div>
                </section>
            ))}
        </details>}
        {output.findings?.map((finding, index) => {
            const tone = typeof finding.severity === "string" ? finding.severity.trim().toUpperCase() : "INFO";
            return <section key={index} className={styles.finding} data-severity={tone}>
                <strong>
                    {t(severityLabel(finding.severity))}
                    {finding.filePath ? ` · ${finding.filePath}${finding.line != null ? `:${formatNumber(finding.line)}` : ""}` : ""}
                </strong>
                <p>{finding.message}</p>
            </section>;
        })}
    </div>;
}

function CopyResult({ job }) {
    const { t } = useLocale();
    const [label, setLabel] = useState("Copy result");
    async function copy() {
        const data = job.outputJson;
        const lines = [data.summary, data.critique, data.impact, data.recommendedAction, data.blockers, data.nextSteps,
            data.recommendations, data.findings?.map((f) => f.filePath + ":" + f.line + " · " + f.message),
            data.items?.map((item) => item.key + " · " + item.title + " — " + item.description)];
        try {
            await navigator.clipboard.writeText(lines.flat().filter(Boolean).join("\n"));
            setLabel("Copied");
        } catch { setLabel("Select text to copy"); }
    }
    return <button type="button" onClick={copy} aria-live="polite">
        {label === "Copied" ? <Check size={15} /> : <Copy size={15} />}{t(label)}
    </button>;
}
