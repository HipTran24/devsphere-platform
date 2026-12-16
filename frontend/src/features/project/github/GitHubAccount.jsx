import { useEffect, useState } from "react";
import { requestGitHub } from "./github-api";
import styles from "./ProjectGitHub.module.css";

const results = {
    linked: "GitHub account linked.",
    cancelled: "GitHub authorization was cancelled.",
    session: "Sign in to DevSphere again and retry the GitHub link.",
    conflict: "An account is already linked. Check the account linked in DevSphere and try again.",
    failed: "GitHub could not verify this account. Start the link again.",
};

export default function GitHubAccount({ slug, result }) {
    const [account, setAccount] = useState(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        requestGitHub(slug, { resource: "account", signal: controller.signal }).then((value) => {
            if (controller.signal.aborted) return;
            setAccount(value);
            setError("");
        }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
        return () => controller.abort();
    }, [slug, attempt]);

    async function change(action) {
        setPending(true);
        setError("");
        try {
            const response = await requestGitHub(slug, { resource: "account", method: "POST", body: { action } });
            if (action === "start") {
                const url = new URL(response.url);
                if (url.origin !== "https://github.com" || url.pathname !== "/login/oauth/authorize") throw new Error("GitHub authorization is unavailable.");
                window.location.assign(url.href);
            } else setAccount(response);
        } catch (failure) { setError(failure.message); }
        finally { setPending(false); }
    }

    return <section className={styles.health} aria-label="GitHub reviewer account">
        <div><strong>GitHub reviewer account</strong>
            <span>{account?.login ? `Linked as @${account.login}` : account?.configured ? "Link your account to verify your reviews."
                : account ? "Account linking is not configured." : error ? "Account status is unavailable." : "Checking linked account…"}</span></div>
        {account?.login ? <button type="button" className="devsphere-button" disabled={pending} onClick={() => change("unlink")}>Unlink account</button>
            : account?.configured ? <button type="button" className="devsphere-button" disabled={pending} onClick={() => change("start")}>Link GitHub account</button>
            : error && <button type="button" className="devsphere-button" onClick={() => { setError(""); setAttempt((value) => value + 1); }}>Retry account status</button>}
        {(error || (Object.hasOwn(results, result) && (result !== "linked" || account?.login))) && <p className={error || result !== "linked" ? styles.error : styles.meta}
            role={error ? "alert" : "status"}>{error || results[result]}</p>}
    </section>;
}
