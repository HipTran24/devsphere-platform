"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
    ArrowDown,
    CircuitBoard,
    Globe2,
    LockKeyhole,
    ShieldAlert,
    ShieldCheck,
    ShieldOff,
    SlidersHorizontal,
    UserRound,
    UsersRound,
} from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import { useActiveAiName } from "../../ai/active-ai";
import useResource from "../../governance/useResource";
import styles from "./ProjectAiWorkspace.module.css";

const PersonalProviderSettings = dynamic(() => import("../../ai/PersonalProviderSettings"));
const UserAiUsagePanel = dynamic(() => import("../../ai/UserAiUsagePanel"));
const WorkspaceAI = dynamic(() => import("../../governance/WorkspaceAI"));

export const policyErrors = {
    AI_PROJECT_DISABLED: "AI is off for this project. Choose Auto or Workspace in AI settings.",
    AI_ACCESS_NONE: "AI data access is disabled in AI permissions. Choose Limited or Full workspace access to use Mi.",
    AI_PROVIDER_BLOCKED: "The administrator disabled this provider. Choose another provider in AI settings.",
    AI_LOCAL_REQUIRED: "This workspace requires an approved self-hosted connection. Select Workspace in AI settings.",
    AI_ROUTE_CHANGED: "The AI connection changed. Please try again.",
    AI_SYSTEM_DAILY_QUOTA_EXCEEDED: "You reached your daily System AI token limit. It resets tomorrow (UTC), or switch to a personal AI key.",
    AI_SYSTEM_TOTAL_QUOTA_EXCEEDED: "Your 30-day System AI token quota is exhausted. Switch to a personal AI key or contact an administrator.",
    AI_SYSTEM_QUOTA_EXPIRED: "Your 30-day System AI quota window has expired. Switch to a personal AI key or contact an administrator.",
};

export const AI_ACCESS_LEVELS = [
    {
        value: "NONE",
        label: "No data access",
        help: "AI cannot access project data, workspace data, or connected repository source.",
        Icon: ShieldOff,
    },
    {
        value: "LIMITED_ASK",
        label: "Limited access — ask when more data is needed",
        help: "AI reads basic project summary data only. If a question needs broader workspace data or repository code, AI asks you in chat (allow once, allow without asking again, or stay limited).",
        Icon: ShieldAlert,
    },
    {
        value: "FULL_WORKSPACE",
        label: "Full workspace & repository access (Default)",
        help: "AI can automatically scan the connected repository and search all data strictly inside this workspace.",
        Icon: Globe2,
    },
];

export function RequestAiPermission({ scope, capability, statusUpdate }) {
    const { t } = useLocale();
    const [pending, setPending] = useState(false);
    const [status, setStatus] = useState("");
    const [error, setError] = useState("");

    async function enableFullAccess() {
        setPending(true);
        setError("");
        setStatus("Updating AI permissions…");
        try {
            await apiFetch(scope + "/ai/access/level", {
                method: "PUT",
                body: { accessLevel: "FULL_WORKSPACE" },
            });
            setStatus("Full workspace access enabled. You can run this action now.");
            statusUpdate?.();
        } catch {
            setStatus("");
            setError("Could not update AI permissions. Refresh and try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <div className={styles.permissionRequest}>
            <button type="button" onClick={enableFullAccess} disabled={pending}>
                <LockKeyhole size={14} aria-hidden="true" />
                {t(capability === "FULL_ACCESS"
                    ? "Enable full workspace access"
                    : "Allow workspace & repository access")}
            </button>
            {status && <p role="status">{t(status)}</p>}
            {error && <p role="alert">{t(error)}</p>}
        </div>
    );
}

function PolicyForm({ mode, scope, reload }) {
    const { t } = useLocale();
    const [pending, setPending] = useState(false);
    const [selection, setSelection] = useState(null);
    const choice = selection ?? mode;
    const [message, setMessage] = useState(null);

    async function save(event) {
        event.preventDefault();
        setPending(true);
        try {
            await apiFetch(scope + "/ai/access/policy", { method: "PUT", body: { mode: choice } });
            setSelection(null);
            setMessage({ text: "AI policy saved." });
            reload();
        } catch {
            setMessage({ error: true, text: "Could not update AI access. Refresh and try again." });
        } finally {
            setPending(false);
        }
    }

    return (
        <form className={styles.policy} onSubmit={save}>
            <h2><SlidersHorizontal size={19} aria-hidden="true" />{t("Project AI connection")}</h2>
            <fieldset disabled={pending} aria-label={t("Project AI connection")}>
                {[
                    ["AUTO", "Auto", "Use my personal provider if configured. Otherwise use the workspace connection."],
                    ["WORKSPACE", "Workspace", "Always use the provider selected by the workspace owner."],
                    ["OFF", "Off", "Stop my AI requests in this project."],
                ].map(([value, label, help]) => (
                    <label key={value}>
                        <input
                            type="radio"
                            name="mode"
                            value={value}
                            checked={choice === value}
                            onChange={() => {
                                setSelection(value);
                                setMessage(null);
                            }}
                        />
                        <span><strong>{t(label)}</strong>{t(help)}</span>
                    </label>
                ))}
            </fieldset>
            <div className={styles.actions}>
                <button type="submit" disabled={pending || choice === mode}>{t("Save AI policy")}</button>
                {message && <p role={message.error ? "alert" : "status"}>{t(message.text)}</p>}
            </div>
        </form>
    );
}

function AccessLevelForm({ scope, access }) {
    const { t } = useLocale();
    const { name: aiName } = useActiveAiName();
    const currentLevel = access.data?.accessLevel || "FULL_WORKSPACE";
    const chatAutoExpand = Boolean(access.data?.chatAutoExpand);
    const [selection, setSelection] = useState(null);
    const [pending, setPending] = useState(false);
    const [togglingAuto, setTogglingAuto] = useState(false);
    const [message, setMessage] = useState(null);
    const choice = selection ?? currentLevel;

    async function saveLevel(event) {
        event.preventDefault();
        setPending(true);
        setMessage(null);
        try {
            await apiFetch(scope + "/ai/access/level", {
                method: "PUT",
                body: { accessLevel: choice },
            });
            setSelection(null);
            setMessage({ text: "AI permissions saved." });
            access.reload();
        } catch {
            setMessage({ error: true, text: "Could not update AI permissions. Refresh and try again." });
        } finally {
            setPending(false);
        }
    }

    async function resetChatAutoExpand() {
        setTogglingAuto(true);
        setMessage(null);
        try {
            await apiFetch(scope + "/ai/access/chat-auto-expand", {
                method: "PUT",
                body: { enabled: false },
            });
            setMessage({ text: "AI will ask again before expanding data in chat." });
            access.reload();
        } catch {
            setMessage({ error: true, text: "Could not update AI permissions. Refresh and try again." });
        } finally {
            setTogglingAuto(false);
        }
    }

    if (access.pending && !access.data) {
        return <p role="status">{t("Loading…")}</p>;
    }

    if (access.error && !access.data) {
        return (
            <div className={styles.actions}>
                <p role="alert">{t("Could not load AI permissions.")}</p>
                <button type="button" onClick={access.reload}>{t("Retry")}</button>
            </div>
        );
    }

    return (
        <form className={styles.levelForm} onSubmit={saveLevel}>
            <p className={styles.levelIntro}>
                {t("Choose how much workspace and repository data {name} can access for you in this project.", { name: aiName })}
            </p>
            <fieldset disabled={pending} aria-label={t("AI permissions")}>
                {AI_ACCESS_LEVELS.map(({ value, label, help, Icon }) => (
                    <label key={value} className={styles.levelOption}>
                        <input
                            type="radio"
                            name="accessLevel"
                            value={value}
                            checked={choice === value}
                            onChange={() => {
                                setSelection(value);
                                setMessage(null);
                            }}
                        />
                        <span className={styles.levelText}>
                            <strong className={styles.levelTitle}>
                                <Icon size={15} aria-hidden="true" />
                                {t(label)}
                            </strong>
                            <span>{t(help)}</span>
                        </span>
                    </label>
                ))}
            </fieldset>

            {currentLevel === "LIMITED_ASK" && chatAutoExpand && (
                <div className={styles.autoExpandNotice}>
                    <span>{t("Auto-search workspace in AI chat is currently on (don't ask again).")}</span>
                    <button
                        type="button"
                        className={styles.secondaryInlineBtn}
                        disabled={togglingAuto || pending}
                        onClick={resetChatAutoExpand}
                    >
                        {t("Ask again in chat")}
                    </button>
                </div>
            )}

            <div className={styles.actions}>
                <button type="submit" className={styles.saveLevelBtn} disabled={pending || choice === currentLevel}>
                    {t(pending ? "Saving…" : "Save AI permissions")}
                </button>
                {message && <p role={message.error ? "alert" : "status"}>{t(message.text)}</p>}
            </div>
        </form>
    );
}

export function ProjectAiSettings({
    workspace,
    project = null,
    roles = [],
    isOwner = false,
    initialTab = "connections",
}) {
    const { t } = useLocale();
    const workspacePath = isOwner && workspace?.id
        ? "/api/v1/workspaces/" + encodeURIComponent(workspace.id)
        : null;
    const projectScope = workspace?.id && project?.id
        ? `/api/v1/workspaces/${encodeURIComponent(workspace.id)}/projects/${encodeURIComponent(project.id)}`
        : null;
    const hasInternalRole = roles.some((role) => role !== "CLIENT");
    const canViewPolicyTab = Boolean(projectScope && (isOwner || hasInternalRole));
    const [activeTab, setActiveTab] = useState(
        canViewPolicyTab && initialTab === "policy" ? "policy" : "connections",
    );
    const connectionsTabRef = useRef(null);
    const policyTabRef = useRef(null);

    useEffect(() => {
        setActiveTab(canViewPolicyTab && initialTab === "policy" ? "policy" : "connections");
    }, [canViewPolicyTab, initialTab]);

    const access = useResource(canViewPolicyTab ? projectScope + "/ai/access" : null);

    function handleTabKeyDown(event) {
        if (!canViewPolicyTab) return;
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            event.preventDefault();
            const next = activeTab === "connections" ? "policy" : "connections";
            setActiveTab(next);
            (next === "connections" ? connectionsTabRef : policyTabRef).current?.focus();
        } else if (event.key === "Home") {
            event.preventDefault();
            setActiveTab("connections");
            connectionsTabRef.current?.focus();
        } else if (event.key === "End") {
            event.preventDefault();
            setActiveTab("policy");
            policyTabRef.current?.focus();
        }
    }

    return (
        <main className={styles.settingsPage} id="main-content" tabIndex={-1}>
            <header className={styles.settingsHeader}>
                <div>
                    <h1>{t("AI settings")}</h1>
                    <p className={styles.settingsSubtitle}>
                        {project ? `${workspace.name} · ${project.name}` : workspace.name}
                    </p>
                </div>
            </header>

            {canViewPolicyTab && (
                <div className={styles.tabBar} role="tablist" aria-label={t("AI settings views")}>
                    <button
                        ref={connectionsTabRef}
                        type="button"
                        role="tab"
                        id="ai-tab-connections"
                        aria-selected={activeTab === "connections"}
                        aria-controls="ai-panel-connections"
                        tabIndex={activeTab === "connections" ? 0 : -1}
                        className={styles.tabButton}
                        onClick={() => setActiveTab("connections")}
                        onKeyDown={handleTabKeyDown}
                    >
                        <CircuitBoard size={16} aria-hidden="true" />
                        <span>{t("Connections & routing")}</span>
                    </button>
                    <button
                        ref={policyTabRef}
                        type="button"
                        role="tab"
                        id="ai-tab-policy"
                        aria-selected={activeTab === "policy"}
                        aria-controls="ai-panel-policy"
                        tabIndex={activeTab === "policy" ? 0 : -1}
                        className={styles.tabButton}
                        onClick={() => setActiveTab("policy")}
                        onKeyDown={handleTabKeyDown}
                    >
                        <ShieldCheck size={16} aria-hidden="true" />
                        <span>{t("Policy & permissions")}</span>
                    </button>
                </div>
            )}

            <div
                id="ai-panel-connections"
                role={canViewPolicyTab ? "tabpanel" : undefined}
                aria-labelledby={canViewPolicyTab ? "ai-tab-connections" : undefined}
                hidden={canViewPolicyTab && activeTab !== "connections"}
                className={styles.tabPanel}
            >
                <div className={styles.connectionSections}>
                    <section className={styles.connection} aria-labelledby="personal-ai-heading">
                        <header className={styles.connectionHeader}>
                            <span className={styles.connectionIcon}><UserRound size={19} aria-hidden="true" /></span>
                            <div className={styles.connectionTitle}>
                                <h2 id="personal-ai-heading">{t("Personal AI settings")}</h2>
                                <p>{t("Manage your AI source, personal keys and usage.")}</p>
                            </div>
                            {workspacePath && (
                                <a className={styles.workspaceJump} href="#workspace-ai-settings">
                                    {t("Workspace AI settings")}
                                    <ArrowDown size={15} aria-hidden="true" />
                                </a>
                            )}
                        </header>
                        <div className={styles.connectionBody}>
                            <PersonalProviderSettings onChanged={access.reload} />
                            <UserAiUsagePanel />
                        </div>
                    </section>
                    {workspacePath && (
                        <section
                            id="workspace-ai-settings"
                            tabIndex={-1}
                            className={styles.connection}
                            aria-labelledby="workspace-ai-heading"
                        >
                            <header className={styles.connectionHeader}>
                                <span className={styles.connectionIcon}><UsersRound size={19} aria-hidden="true" /></span>
                                <div className={styles.connectionTitle}>
                                    <h2 id="workspace-ai-heading">{t("Workspace AI settings")}</h2>
                                    <p>{t("Manage the shared provider, task routing and privacy for this workspace.")}</p>
                                </div>
                            </header>
                            <div className={styles.connectionBody}>
                                <WorkspaceAI path={workspacePath} embedded onChanged={access.reload} />
                            </div>
                        </section>
                    )}
                </div>
            </div>

            {canViewPolicyTab && (
                <div
                    id="ai-panel-policy"
                    role="tabpanel"
                    aria-labelledby="ai-tab-policy"
                    hidden={activeTab !== "policy"}
                    className={styles.tabPanel}
                >
                    <div className={hasInternalRole ? styles.policyGrid : styles.access}>
                        {hasInternalRole && access.data && (
                            <PolicyForm mode={access.data.mode || "AUTO"} scope={projectScope} reload={access.reload} />
                        )}
                        <section
                            id="ai-permissions"
                            className={styles.permissionsPanel}
                            aria-labelledby="ai-permissions-heading"
                        >
                            <h2 id="ai-permissions-heading">
                                <ShieldCheck size={19} aria-hidden="true" />
                                {t("AI permissions")}
                            </h2>
                            <AccessLevelForm scope={projectScope} access={access} />
                        </section>
                    </div>
                </div>
            )}
        </main>
    );
}

export default function ProjectAiAccess({ scope }) {
    const { t } = useLocale();
    const [open, setOpen] = useState(false);
    const access = useResource(open ? scope + "/ai/access" : null);
    return (
        <div className={styles.access}>
            <details open={open} className={styles.card} onToggle={(event) => setOpen(event.currentTarget.open)}>
                <summary><ShieldCheck size={17} aria-hidden="true" />{t("AI permissions")}</summary>
                <div className={styles.body}>
                    <AccessLevelForm scope={scope} access={access} />
                </div>
            </details>
        </div>
    );
}
