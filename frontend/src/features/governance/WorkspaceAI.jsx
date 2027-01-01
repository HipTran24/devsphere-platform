"use client";

import { useState } from "react";
import {
    Activity,
    CircuitBoard,
    FileText,
    GitCommitHorizontal,
    GitPullRequest,
    ListTree,
    MessageSquare,
    Radio,
    ScanText,
    ShieldCheck,
} from "lucide-react";
import ProviderLogo from "../ai/ProviderLogo";
import ProviderConnectionForm from "../ai/ProviderConnectionForm";
import { isProviderAllowed, providers } from "../ai/providers";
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
function providerOf(item) {
    if (item?.provider !== "OPENAI") return item?.provider;
    if (/^https:\/\/api[.]deepseek[.]com(\/v1)?$/.test(item.baseUrl)) return "DEEPSEEK";
    if (/^https:\/\/api[.]openai[.]com(\/v1)?$/.test(item.baseUrl)) return "CODEX";
    return "CUSTOM";
}

export default function WorkspaceAI({ path, embedded = false, onChanged }) {
    const url = path + "/ai/config";
    const config = useResource(url, { interval: 0 });
    return <ResourceState resource={config}>
        {config.data && <WorkspaceProviders key={url} url={url} initial={config.data} embedded={embedded} onChanged={onChanged} />}
    </ResourceState>;
}

function WorkspaceProviders({ initial, url, embedded, onChanged }) {
    const { t, formatNumber } = useLocale();
    const ProviderHeading = embedded ? "h3" : "h2";
    const [config, setConfig] = useState(initial);
    const [pending, setPending] = useState(false);
    const [failed, setFailed] = useState(false);
    const localOnly = config.privacyPolicy === "SELF_HOST_ONLY";
    const policy = localOnly ? { ...config.policy, enabled: { VLLM_SELF_HOST: config.policy?.enabled?.VLLM_SELF_HOST } } : config.policy;
    const eligible = (item) => item?.enabled && isProviderAllowed(providerOf(item), policy);
    const routes = tasks.map(([id, label, Icon]) => {
        const target = config.routes[id] ? config.connections.find((c) => c.id === config.routes[id])
            : config.connections.find((c) => c.enabled && (!localOnly || c.provider === "VLLM_SELF_HOST"));
        return { id, label, Icon, target, active: Boolean(eligible(target)) };
    });
    const current = routes[0].target;
    const legacy = current?.provider === "OPENAI" && providerOf(current) === "DEEPSEEK" && current.id === "deepseek-flash"
        && current.model === "deepseek-flash" && current.baseUrl === "https://api.deepseek.com";
    // Old OPENAI records covered several vendors. Only the original DeepSeek
    // preset has a backend migration path that can reuse its saved credential.
    const provider = providerOf(current);
    const connection = current?.provider === "OPENAI" ? {
        ...current, provider, baseUrl: providers[provider].baseUrl || current.baseUrl,
        apiKeyConfigured: legacy && current.apiKeyConfigured,
    } : current;
    const activeCount = routes.filter((route) => route.active).length;

    async function request(payload, test) {
        setPending(true);
        try {
            const oldKey = legacy && payload.provider === "DEEPSEEK" && payload.model === current.model && !payload.apiKey;
            if (oldKey && test) return await apiFetch(url + "/deepseek/test", { method: "POST" });
            const updated = await apiFetch(url + (test ? "/provider/test" : "/provider"), {
                method: test ? "POST" : "PUT", body: payload,
            });
            if (!test) {
                setConfig(updated);
                onChanged?.();
            }
        } finally { setPending(false); }
    }

    async function privacy(event) {
        const privacyPolicy = event.target.value;
        setPending(true);
        setFailed(false);
        try {
            setConfig(await apiFetch(url + "/privacy", { method: "PUT", body: { privacyPolicy } }));
            onChanged?.();
        } catch { setFailed(true); }
        finally { setPending(false); }
    }

    return <div className={styles.layout} data-embedded={embedded}>
        <section className={styles.panel} aria-labelledby="ai-connection">
            <div className={styles.identity}>
                {!embedded && <span className={styles.mark}><CircuitBoard aria-hidden="true" size={26} /></span>}
                <div className={styles.identityText}>
                    <ProviderHeading id="ai-connection">{t("Workspace provider")}</ProviderHeading>
                    <p>{t("Saving assigns all eight tasks to this connection.")}</p>
                </div>
            </div>
            <div className={styles.body}>
                <ProviderConnectionForm matchConnectionId key={config.privacyPolicy} connection={connection} policy={policy}
                    disabled={pending} onTest={(payload) => request(payload, true)} onSave={(payload) => request(payload, false)} />
                <div className={styles.noteBox}>
                    <p>{t("Connection checks send a sample without project data. Your provider may charge for each check.")}</p>
                </div>
            </div>
        </section>
        <div className={styles.stack}>
            <section className={styles.routingCard}>
                <label><span><ShieldCheck size={16} aria-hidden="true" /> {t("Privacy policy")}</span>
                    <select value={config.privacyPolicy} onChange={privacy} disabled={pending}>
                        <option value="CLOUD_ALLOWED">{t("Cloud allowed")}</option>
                        <option value="SELF_HOST_ONLY">{t("Self-hosted only")}</option>
                    </select>
                </label>
                {localOnly && <p>{t("Cloud AI is disabled for this workspace.")}</p>}
                {failed && <p role="alert">{t("Could not change workspace privacy.")}</p>}
            </section>
            <section className={styles.routingCard} aria-labelledby="ai-task-routing">
                <div className={styles.routingHead}>
                    <h3 id="ai-task-routing">{t("Task routing")}</h3>
                    <span className={styles.routingCount}>{t("Active routes")} · {formatNumber(activeCount)} / 8</span>
                </div>
                <ul className={styles.routeGrid}>
                    {routes.map(({ id, label, Icon, target, active }) => (
                        <li key={id} className={styles.routeItem} data-active={active}>
                            <span className={styles.routeIcon} aria-hidden="true"><Icon size={17} /></span>
                            <span className={styles.routeLabel}>{t(label)}</span>
                            <span className={styles.route} data-active={active}>
                                {active && <ProviderLogo provider={providerOf(target)} size={16} />}
                                {active ? target.model : t(target ? "Disabled" : "Setup required")}
                            </span>
                        </li>
                    ))}
                </ul>
            </section>
        </div>
    </div>;
}
