import { useEffect, useState } from "react";
import { requestGitHub } from "./github-api";
import { GitHubActivityList } from "./ProjectGitHub";
import styles from "./ProjectGitHub.module.css";

export default function TaskLiveGitHub({ slug, taskId }) {
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { taskId, signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            setData(result);
            setError("");
        }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
        return () => controller.abort();
    }, [slug, taskId, attempt]);

    return <div className={styles.taskPanel}>
        <button className="devsphere-button" type="button" onClick={() => setAttempt((value) => value + 1)}>Refresh GitHub checks</button>
        {error ? <p className={styles.error} role="alert">{error}</p> : !data ? <p role="status">Loading GitHub checks…</p>
            : !data.repository ? <p>Connect a repository in GitHub &amp; CI.</p>
            : data.items.length ? <GitHubActivityList items={data.items} repository={data.repository} slug={slug} />
            : <p>No GitHub activity linked to this task yet.</p>}
    </div>;
}
