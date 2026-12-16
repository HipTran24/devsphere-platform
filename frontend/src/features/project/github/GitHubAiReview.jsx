import { useEffect, useState } from "react";
import { requestGitHub } from "./github-api";
import styles from "./ProjectGitHub.module.css";

function ReviewContext({ slug, number, onSave }) {
    const [view, setView] = useState(null);
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    async function load() {
        setPending(true);
        setError("");
        try { setView(await requestGitHub(slug, { resource: "review-context", number })); }
        catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }
    async function save(event) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setPending(true);
        setError("");
        try {
            const result = await requestGitHub(slug, { resource: "review-context", method: "POST", body: {
                number, context: { revision: view.context.revision, requirement: form.get("requirement"), standards: form.get("standards") },
            } });
            setView(result);
            onSave();
        } catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }
    return <details className={styles.reviewHistory} onToggle={(event) => {
        if (event.currentTarget.open && !view && !pending) void load();
    }}>
        <summary>Requirement and coding standards</summary>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {pending && <p className={styles.meta} role="status">Updating review context…</p>}
        {view?.context && <form className={styles.gateForm} key={view.context.revision} onSubmit={save}>
            <label>Requirement<textarea name="requirement" rows={3} defaultValue={view.context.requirement} maxLength={2000} readOnly={!view.canManage} /></label>
            <label>Coding standards<textarea name="standards" rows={3} defaultValue={view.context.standards} maxLength={2000} readOnly={!view.canManage} /></label>
            {view.canManage && <button type="submit" className="devsphere-button" disabled={pending}>Save review context</button>}
        </form>}
    </details>;
}

export function GitHubAiReview({ slug, activity, onReview }) {
    const [view, setView] = useState(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { resource: "ai-review", activityId: activity.id, signal: controller.signal })
            .then((data) => { if (!controller.signal.aborted) setView(data); })
            .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
        return () => controller.abort();
    }, [slug, activity.id, revision]);

    async function run(method, body, resource = "ai-review") {
        setBusy(true);
        setError("");
        try {
            const data = await requestGitHub(slug, { resource, method, body });
            if (method === "PUT") setView((previous) => ({ ...previous, enabled: data.enabled }));
            else {
                setView((previous) => resource === "ai-resolution" ? data : { ...previous, result: data });
                onReview();
            }
        } catch (failure) { setError(failure.message); }
        finally { setBusy(false); }
    }

    return <section className={styles.detailGroup} aria-label="AI Review">
        <h3>AI Review</h3>
        {activity.kind === "pr" && <ReviewContext slug={slug} number={activity.number} onSave={() => {
            setRevision((value) => value + 1);
            onReview();
        }} />}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {!view && !error && <p className={styles.meta}>Loading AI Review policy…</p>}
        {view && <>
            {!view.available ? <p className={styles.meta}>AI Review is unavailable for this project.</p>
                : !view.enabled ? <p className={styles.meta}>AI Review is disabled by the project policy.</p> : null}
            {view.stale && !view.result && <p className={styles.meta} role="status">Earlier review is stale. Review the current SHA and context.</p>}
            {view.available && view.canManage && <>
                <p className={styles.meta}>Each review request sends a limited source diff to OpenAI.</p>
                <button className="devsphere-button" type="button" disabled={busy}
                    onClick={() => run("PUT", { enabled: !view.enabled })}>{view.enabled ? "Disable AI Review" : "Allow AI Review"}</button>
            </>}
            {view.enabled && !view.result && <button className="devsphere-button" type="button" disabled={busy}
                onClick={() => run("POST", { activityId: activity.id, sha: activity.sha })}>
                {busy ? "Reviewing…" : activity.kind === "commit" ? "Run quick commit review" : "Run pull request review"}
            </button>}
            {view.result && <>
                <p className={styles.meta}>Reviewed <code>{view.result.sha.slice(0, 12)}</code>
                    {view.result.limited && " · Some changes were skipped or exceeded the review limit."}</p>
                {view.result.findings.length ? <ul className={styles.list}>{view.result.findings.map((finding, index) => {
                    const resolution = view.resolutions?.find((entry) => entry.index === index);
                    return <li key={index}>
                    <div className={styles.activity}>
                        <strong>{finding.file}:{finding.line}</strong><span className={styles.badge} data-status={finding.severity === "blocker" ? "failed" : ""}>{finding.severity}</span>
                    </div>
                    <p>{finding.message}</p>
                    <code>{finding.evidence}</code>
                    {resolution ? <p className={styles.meta}>Resolved by {resolution.actor} · {resolution.reason}</p>
                        : view.canManage && finding.severity === "blocker" && <details>
                            <summary>Resolve blocker</summary>
                            <form className={styles.gateForm} onSubmit={(event) => {
                                event.preventDefault();
                                const reason = new FormData(event.currentTarget).get("reason");
                                run("POST", { activityId: activity.id, sha: activity.sha, index, reason }, "ai-resolution");
                            }}>
                                <label>Reason<textarea name="reason" rows={2} required maxLength={1000} /></label>
                                <button type="submit" className="devsphere-button" disabled={busy}>Record resolution</button>
                            </form>
                        </details>}
                </li>;
                })}</ul> : <p className={styles.meta}>No findings on the reviewed lines.</p>}
            </>}
        </>}
    </section>;
}
