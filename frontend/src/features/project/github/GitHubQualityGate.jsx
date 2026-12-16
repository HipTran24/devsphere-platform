import { useEffect, useState } from "react";
import { requestGitHub } from "./github-api";
import styles from "./ProjectGitHub.module.css";

export function GitHubQualityGate({ slug, number, sha }) {
    const [view, setView] = useState(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { resource: "gate", number, signal: controller.signal }).then(setView)
            .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
        return () => controller.abort();
    }, [slug, number, revision]);

    async function run(action, body) {
        setError("");
        setNotice("");
        setBusy(true);
        try {
            await requestGitHub(slug, { resource: "gate", method: action, body });
            setNotice(action === "PUT" ? "Quality Gate policy saved." : "Check published to GitHub.");
            setRevision((value) => value + 1);
        } catch (failure) { setError(failure.message); }
        finally { setBusy(false); }
    }

    return <section className={styles.detailGroup} aria-label="Quality Gate">
        <h3>Quality Gate</h3>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {notice && <p className={styles.meta} role="status">{notice}</p>}
        {!view && !error && <p className={styles.meta} role="status">Checking the policy for this SHA…</p>}
        {view && <>
            {view.result.status === "not_configured" ? <p className={styles.meta}>The PM has not configured a Quality Gate.</p>
                : <ul className={styles.list}>{view.result.conditions.map((condition, index) => <li key={index}>
                    <div className={styles.activity}>
                        <div><strong>{condition.name}</strong><span className={styles.meta}>{condition.detail}</span></div>
                        <span className={styles.badge} data-status={condition.status === "passed" ? "success" : condition.status}>{condition.status}</span>
                    </div>
                </li>)}</ul>}
            {view.canManage && <details className={styles.detailGroup}>
                <summary>Configure project policy</summary>
                <form className={styles.gateForm} key={revision} onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    run("PUT", {
                        approvals: Number(form.get("approvals")), minimumCoverage: Number(form.get("coverage")),
                        requireAi: form.get("requireAi") === "on",
                        requiredJobs: form.get("jobs").split("\n").map((name) => name.trim()).filter(Boolean),
                    });
                }}>
                    <label>Required Developer approvals<input name="approvals" type="number" min="0" max="10" required defaultValue={view.policy?.approvals ?? 1} /></label>
                    <label>Required workflow jobs, one name per line<textarea name="jobs" rows={3} defaultValue={view.policy?.requiredJobs.join("\n") ?? ""} /></label>
                    <label>Minimum line coverage %, 0 to skip<input name="coverage" type="number" min="0" max="100" required defaultValue={view.policy?.minimumCoverage ?? 0} /></label>
                    <label className={styles.gateCheckbox}><input name="requireAi" type="checkbox" defaultChecked={view.policy?.requireAi} /> Require AI Review</label>
                    <button className="devsphere-button" type="submit" disabled={busy}>Save policy</button>
                </form>
            </details>}
            {view.canManage && view.policy && view.result.sha === sha &&
                <button className="devsphere-button" type="button" disabled={busy}
                    onClick={() => run("POST", { number, sha })}>Publish check to GitHub</button>}
        </>}
        {error && <button type="button" className="devsphere-button"
            onClick={() => { setError(""); setRevision((value) => value + 1); }}>Refresh Quality Gate</button>}
    </section>;
}
