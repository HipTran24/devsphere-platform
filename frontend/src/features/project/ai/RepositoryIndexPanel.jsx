"use client";

import { useState } from "react";
import { GitBranch, RefreshCw } from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import useResource from "../../governance/useResource";
import { useLocale } from "../../appearance/LocaleProvider";
import { RequestAiPermission, policyErrors } from "./ProjectAiAccess";
import styles from "./ProjectAIAssistant.module.css";

export const sourceErrors = {
    SOURCE_TOO_LARGE: "This repository is too large to analyze in source mode.",
    SOURCE_EMPTY: "The connected repository has no readable source files.",
    SOURCE_UNAVAILABLE: "Could not read source from the connected GitHub repository.",
    SOURCE_UNVERIFIED: "Verify the GitHub App connection before reading private source.",
    SOURCE_BUSY: "Other repositories are being indexed. Try again shortly.",
    SOURCE_CONNECTION_CHANGED: "The repository connection changed. Try again.",
    SOURCE_INDEX_INVALID: "Could not load the repository index.",
    SOURCE_INDEX_PENDING: "Finish the branch scan before comparing results.",
    SOURCE_BRANCH_MISSING: "This branch has been deleted. Refresh the index.",
    SOURCE_TIMED_ACCESS: "Auto-refresh requires time-limited access. Disable it for a single scan.",
    AI_ACCESS_REQUIRED: "Repository access is required for a full scan.",
};

const STATES = {
    IDLE: "Not indexed yet", QUEUED: "Queued", RUNNING: "Scanning branches",
    READY: "Scan finished", PARTIAL: "Some branches could not be indexed", FAILED: "Scan stopped",
};

function Relationships({ endpoint, commit }) {
    const { t, formatNumber } = useLocale();
    const [filter, setFilter] = useState("");
    const { data, error } = useResource(`${endpoint}/${commit}?filter=${encodeURIComponent(filter)}`, { interval: 0 });
    return <div className={styles.relations}>
        <form onSubmit={(event) => {
            event.preventDefault();
            setFilter(new FormData(event.currentTarget).get("query").trim());
        }}>
            <input type="search" name="query" maxLength={200} aria-label={t("File or symbol")} placeholder={t("File or symbol")} />
            <button type="submit" className={styles.secondaryButton}>{t("Search")}</button>
        </form>
        {error && <p role="alert">{t("Could not load the repository index.")}</p>}
        {data && <>
            {data.inventory && <p>{t("{tests} test files by name · {pairs} possible two-way dependencies", {
                tests: formatNumber(data.inventory.testFilesByName), pairs: formatNumber(data.inventory.structure.possibleReciprocalPairs),
            })}</p>}
            <p>{t("Possible references, up to 50 matches. Verify them in the source.")}</p>
            <ul>{data.references.map((link) => <li key={JSON.stringify(link)}>
                <strong>{link.symbol}</strong>
                <div>{link.file}:{link.line} → {link.target}:{link.declaration}</div>
            </li>)}</ul>
            {!data.references.length && <p>{t("No matching references.")}</p>}
        </>}
    </div>;
}

export default function RepositoryIndexPanel({ scope, branch, onBranch, onReview, compare, onCompare, disabled }) {
    const { t, formatDateTime, formatNumber: fmt } = useLocale();
    const endpoint = scope + "/ai/repository-index";
    const [automatic, setAutomatic] = useState(null);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState(null);
    const [confirm, setConfirm] = useState(false);
    const [showLinks, setShowLinks] = useState(false);
    const { data, error, reload } = useResource(endpoint, { interval: 5000, staleTime: 4500, paused: busy });
    const branches = data?.branches ?? [];
    const selected = branches.find((item) => branch ? item.branch === branch : item.primary);
    const done = branches.filter((item) => item.indexedFiles != null || item.error).length;
    const running = data?.state === "QUEUED" || data?.state === "RUNNING";
    const problem = failure || error;
    const code = problem?.code || data?.error;
    const auto = automatic ?? data?.automatic ?? false;
    async function update(method) {
        setBusy(true);
        setFailure(null);
        try {
            await apiFetch(endpoint, { method, ...(method === "POST" && { body: { automatic: auto } }) });
            setConfirm(false);
            setAutomatic(null);
            setShowLinks(false);
            onBranch("");
            onCompare(false);
            reload();
        } catch (err) {
            setFailure(err);
        } finally {
            setBusy(false);
        }
    }
    return <section className={`${styles.railCard} ${styles.indexPanel}`} aria-label={t("Repository index")}>
        <div className={styles.railHead}>
            <GitBranch size={16} aria-hidden="true" />
            <h2>{t("Repository index")}</h2>
            <button type="button" className={styles.iconButton} aria-label={t("Refresh scan status")}
                onClick={() => { setFailure(null); reload(); }}><RefreshCw size={14} /></button>
        </div>
        <p>{t("Scan all branches locally. Only a question sends the inventory and selected excerpts to AI.")}</p>
        {(problem || code) && <p role="alert" className={styles.inlineError}>
            {t(sourceErrors[code] || policyErrors[code] || (problem?.status === 404
                ? "Connect a GitHub repository in this project first." : "Could not load the repository index."))}
        </p>}
        {code === "AI_ACCESS_REQUIRED" && <RequestAiPermission scope={scope} capability="REPOSITORY_CONTEXT" />}
        {data && <p role="status"><strong>{t(STATES[data.state])}</strong>
            {branches.length > 0 && <> · {t("{done}/{total} branches processed", { done: fmt(done), total: fmt(branches.length) })}</>}
            {data.finishedAt && <time dateTime={data.finishedAt}>{formatDateTime(data.finishedAt)}</time>}
        </p>}
        {data?.automatic && <p>{t("Auto-refresh is active. Scan again with the option off to stop it.")}</p>}
        {running && <progress aria-label={t("Scanning branches")} max={branches.length || 1}
            value={branches.length ? done : undefined} />}
        {branches.length > 0 && <>
            <label>{t("Branch for AI questions")}
                <select value={branch} disabled={disabled} onChange={(event) => onBranch(event.target.value)}>
                    {branches.map((head) => <option key={head.branch} value={head.primary ? "" : head.branch}>
                        {head.branch} · {head.commit.slice(0, 7)}{head.error ? " ⚠" : ""}
                    </option>)}
                </select>
            </label>
            {!selected && <button type="button" className={styles.secondaryButton} onClick={() => onBranch("")}>
                {t("Use default branch")}
            </button>}
            {selected?.error && <p role="alert">{t(sourceErrors[selected.error] || "Could not load the repository index.")}</p>}
            {selected?.indexedFiles != null && <>
                <dl>{[["Indexed files", selected.indexedFiles], ["Excluded files", selected.omittedFiles],
                    ["Lines", selected.lines], ["Symbols", selected.symbols], ["Possible links", selected.links]].map(([label, value]) =>
                    <div key={label}><dt>{t(label)}</dt><dd>{fmt(value)}</dd></div>)}</dl>
                {selected.truncated && <p className={styles.inlineError}>{t("Some symbols or links exceeded analysis limits.")}</p>}
                <button type="button" className={styles.secondaryButton} aria-expanded={showLinks}
                    onClick={() => setShowLinks(!showLinks)}>{t("Explore references")}</button>
                {showLinks && <Relationships key={selected.commit} endpoint={endpoint} commit={selected.commit} />}
                <button type="button" className={styles.sendButton} disabled={disabled}
                    onClick={() => onReview(t("Review this branch across modules. State coverage and exclusions, cite evidence for risks and recommend tests."))}>
                    {t("Prepare project review")}
                </button>
            </>}
        </>}
        {(compare || branches.length > 1) && <label className={styles.sourceToggle}>
            <input type="checkbox" checked={compare} disabled={disabled || (!compare && running)}
                onChange={(event) => onCompare(event.target.checked)} />
            {t("Include current branch statistics in AI questions")}
        </label>}
        <label className={styles.sourceToggle}>
            <input type="checkbox" checked={auto} disabled={busy || running} onChange={(event) => setAutomatic(event.target.checked)} />
            {t("Refresh after pushes while this session and access are valid")}
        </label>
        <div className={styles.headerActions}>
            <button type="button" className={styles.secondaryButton} disabled={busy || running || disabled || (!data && !error)}
                onClick={() => update("POST")}>{t("Scan all branches")}</button>
            {((data?.state && data.state !== "IDLE") || (!data && code === "AI_ACCESS_REQUIRED")) && <button type="button"
                className={styles.secondaryButton} disabled={busy} onClick={() => setConfirm(!confirm)}>
                {t(confirm ? "Cancel" : "Remove index")}
            </button>}
            {confirm && <button type="button" className={styles.dangerButton} disabled={busy}
                onClick={() => update("DELETE")}>{t("Stop and delete index")}</button>}
        </div>
    </section>;
}
