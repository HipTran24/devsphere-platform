"use client";

import { useRef, useState } from "react";
import {
    Activity,
    CheckCircle2,
    CircleAlert,
    CircuitBoard,
    FileText,
    GitCommitHorizontal,
    GitPullRequest,
    KeyRound,
    ListTree,
    MessageSquare,
    Radio,
    ScanText,
    ShieldCheck,
} from "lucide-react";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import useResource from "./useResource";
import { ResourceState } from "./WorkflowState";
import styles from "./WorkspaceAI.module.css";

const tasks = [
    ["CHAT_ANSWER", "Project chat", MessageSquare],
    ["REQUIREMENT_PLAN", "Requirement planning", ListTree],
    ["PUSH_REVIEW", "Push review", GitCommitHorizontal],
    ["PR_REVIEW", "Pull request review", GitPullRequest],
    ["PROGRESS_EXPLAIN", "Progress analysis", Activity],
    ["ALERT_EXPLAIN", "Alert analysis", Radio],
    ["REPORT_SUMMARY", "Report summary", FileText],
    ["AI_CRITIQUE", "Proposal critique", ScanText],
];
const flash = "deepseek-flash";

export default function WorkspaceAI({ path }) {
    const url = path + "/ai/config";
    const config = useResource(url, { interval: 0 });
    return <ResourceState resource={config}>
        {config.data && <DeepSeekPanel key={url} url={url} initial={config.data} />}
    </ResourceState>;
}

function DeepSeekPanel({ initial, url }) {
    const { t, formatNumber } = useLocale();
    const [config, setConfig] = useState(initial);
    const [editing, setEditing] = useState(false);
    const [pending, setPending] = useState("");
    const [result, setResult] = useState(null);
    const busy = useRef(false);
    const localOnly = config.privacyPolicy === "SELF_HOST_ONLY";
    const connection = config.connections.find((c) => c.id === flash && c.model === flash
        && c.provider === "OPENAI" && c.baseUrl === "https://api.deepseek.com");
    const ready = Boolean(!localOnly && connection?.enabled && connection.apiKeyConfigured);
    const routed = tasks.filter(([id]) => config.routes[id] === flash).length;
    const verified = result?.ok && ready;
    const stateTone = localOnly ? "locked" : verified ? "verified" : ready ? "ready" : "setup";

    async function request(event, save = false) {
        event.preventDefault();
        if (busy.current || localOnly) return;
        const form = event.currentTarget;
        const key = save ? form.elements.apiKey.value.trim() : null;
        if (save) form.reset();
        busy.current = true;
        setPending(save ? "save" : "test");
        setResult(null);
        const start = performance.now();
        try {
            const updated = await apiFetch(url + (save ? "/deepseek" : "/deepseek/test"),
                save ? { method: "PUT", body: { apiKey: key } } : { method: "POST" });
            if (save) {
                setConfig(updated);
                setEditing(false);
            }
            setResult({ ok: true, elapsed: Math.round(performance.now() - start) });
        } catch (error) {
            setResult({ ok: false, message: error.status === 403 ? "Only a workspace owner with cloud access can connect DeepSeek."
                : error.status === 400 ? "Enter a valid DeepSeek API key."
                : "Connection failed. Check the key, DeepSeek balance and network, then retry." });
        } finally {
            busy.current = false;
            setPending("");
        }
    }

    return <div className={styles.layout}>
        <section className={styles.panel} aria-labelledby="ai-connection">
            <div className={styles.identity}>
                <span className={styles.mark}><CircuitBoard aria-hidden="true" size={26} /></span>
                <div className={styles.identityText}>
                    <h2 id="ai-connection">DeepSeek V4.1 Flash</h2>
                    <p>api.deepseek.com · {flash}</p>
                </div>
                <span className={styles.state} data-verified={!!verified} data-state={stateTone}>
                    {verified ? <CheckCircle2 size={15} /> : <ShieldCheck size={15} />}
                    {t(localOnly ? "Self-hosted only" : verified ? "Connection verified" : ready ? "Key saved" : "Setup required")}
                </span>
            </div>

            <dl className={styles.telemetryGrid}>
                <div className={styles.telemetryTile}>
                    <dt>{t("Provider")}</dt>
                    <dd>{t("OpenAI-compatible")}</dd>
                </div>
                <div className={styles.telemetryTile}>
                    <dt>{t("Privacy policy")}</dt>
                    <dd>{t(localOnly ? "Self-hosted only" : "Cloud allowed")}</dd>
                </div>
                <div className={styles.telemetryTile}>
                    <dt>{t("Active routes")}</dt>
                    <dd>{formatNumber(routed)} / 8</dd>
                </div>
            </dl>

            <div className={styles.body}>
                {localOnly ? (
                    <div className={styles.noteBox}>
                        <p>{t("Cloud AI is disabled for this workspace.")}</p>
                    </div>
                ) : <>
                    {ready && !editing ? (
                        <div className={styles.controls}>
                            <button type="button" className={styles.primaryBtn} onClick={(event) => request(event)} disabled={!!pending}>
                                <Activity size={16} aria-hidden="true" />
                                {t(pending ? "Checking…" : "Test connection")}
                            </button>
                            <button type="button" className={styles.secondaryBtn} disabled={!!pending}
                                onClick={() => { setResult(null); setEditing(true); }}>
                                <KeyRound size={15} aria-hidden="true" />
                                {t("Replace API key")}
                            </button>
                        </div>
                    ) : (
                        <form onSubmit={(event) => request(event, true)} className={styles.setup}>
                            <label>{t("DeepSeek API key")}
                                <input type="password" name="apiKey" autoComplete="off" required spellCheck={false} maxLength={160}
                                    placeholder="sk-…" aria-describedby="key-use" disabled={!!pending} />
                            </label>
                            <p id="key-use">{t("Saving tests the key and routes all eight tasks to DeepSeek. Existing connections are kept.")}</p>
                            <div className={styles.controls}>
                                <button type="submit" className={styles.primaryBtn} disabled={!!pending}>
                                    {t(pending ? "Checking…" : "Verify and save")}
                                </button>
                                {editing && (
                                    <button type="button" className={styles.secondaryBtn} disabled={!!pending}
                                        onClick={() => { setEditing(false); setResult(null); }}>
                                        {t("Cancel")}
                                    </button>
                                )}
                            </div>
                        </form>
                    )}

                    {result && (result.ok
                        ? <p role="status" className={styles.good}><CheckCircle2 size={16} aria-hidden="true" />{t("DeepSeek replied in {ms} ms.", { ms: formatNumber(result.elapsed) })}</p>
                        : <p role="alert" className={styles.bad}><CircleAlert size={17} aria-hidden="true" />{t(result.message)}</p>)}

                    <div className={styles.noteBox}>
                        <p>{t("Tests use a short sample without project data. DeepSeek may charge for this request.")}</p>
                    </div>
                </>}
            </div>
        </section>

        <section className={styles.routingCard} aria-labelledby="ai-task-routing">
            <div className={styles.routingHead}>
                <h3 id="ai-task-routing">{t("Task routing")}</h3>
                <span className={styles.routingCount}>{t("{count} of 8 assigned to Flash", { count: formatNumber(routed) })}</span>
            </div>
            <ul className={styles.routeGrid}>
                {tasks.map(([id, label, Icon]) => {
                    const target = config.connections.find((item) => item.id === config.routes[id]);
                    const blocked = target && (!target.enabled || (localOnly && target.provider === "OPENAI"));
                    const active = Boolean(ready && target === connection && !blocked);
                    return <li key={id} className={styles.routeItem} data-active={active}>
                        <span className={styles.routeIcon} aria-hidden="true"><Icon size={17} /></span>
                        <span className={styles.routeLabel}>{t(label)}</span>
                        <span className={styles.route} data-active={active}>
                            {blocked ? t("Disabled") : target?.model || t("Workspace default")}
                        </span>
                    </li>;
                })}
            </ul>
        </section>
    </div>;
}
