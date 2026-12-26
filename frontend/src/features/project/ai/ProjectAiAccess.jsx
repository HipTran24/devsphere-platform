"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Cable, CircuitBoard, LockKeyhole, ShieldCheck, SlidersHorizontal, UserRound, UsersRound } from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import useResource from "../../governance/useResource";
import styles from "./ProjectAiWorkspace.module.css";

const PersonalProviderSettings = dynamic(() => import("../../ai/PersonalProviderSettings"));
const WorkspaceAI = dynamic(() => import("../../governance/WorkspaceAI"));

export const policyErrors = {
    AI_PROJECT_DISABLED: "AI is off for this project. Choose Auto or Workspace in AI settings.",
    AI_PROVIDER_BLOCKED: "The administrator disabled this provider. Choose another provider in AI settings.",
    AI_LOCAL_REQUIRED: "This workspace requires an approved self-hosted connection. Select Workspace in AI settings.",
    AI_ROUTE_CHANGED: "The AI connection changed. Please try again.",
};

export function RequestAiPermission({ scope, capability, statusUpdate }) {
    const { t } = useLocale();
    const [status, setStatus] = useState("");
    async function request() {
        setStatus("Sending access request…");
        try {
            await apiFetch(scope + "/ai/access", {
                method: "POST",
                body: {
                    capability,
                    reason: capability === "FULL_ACCESS"
                        ? "Apply the approved AI schedule and assignments."
                        : "Scan the connected repository and share relevant source excerpts for the requested analysis.",
                },
            });
            setStatus("Access requested. A workspace owner or PM can approve it in AI permissions.");
            statusUpdate?.();
        } catch {
            setStatus("Could not request AI access.");
        }
    }
    return (
        <div className={styles.permissionRequest}>
            <button type="button" onClick={request} disabled={status === "Sending access request…"}>
                <LockKeyhole size={14} aria-hidden="true" />
                {t(capability === "FULL_ACCESS" ? "Request Full Access" : "Request repository access")}
            </button>
            {status && <p role="status">{t(status)}</p>}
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
                    ["OFF", "Off", "Stop my AI requests and revoke my project AI permissions."],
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
            {choice !== mode && (
                <p>{t("Changing the connection revokes your repository access. Request access again before sharing source.")}</p>
            )}
            <div className={styles.actions}>
                <button type="submit" disabled={pending || choice === mode}>{t("Save AI policy")}</button>
                {message && <p role={message.error ? "alert" : "status"}>{t(message.text)}</p>}
            </div>
        </form>
    );
}

function PermissionsList({ scope, roles = [], access, showRequestsToolbar = false }) {
    const { t, formatDateTime } = useLocale();
    const [message, setMessage] = useState(null);
    const [active, setActive] = useState(null);

    async function decide(id, decision, date) {
        setActive(id);
        setMessage(null);
        try {
            const expiresAt = date ? new Date(date).toISOString() : undefined;
            await apiFetch(scope + "/ai/access/" + id + "/decision", { method: "POST", body: { decision, expiresAt } });
            access.reload();
            setMessage({ text: "AI access decision saved." });
        } catch {
            setMessage({ error: true, text: "Could not update AI access. Refresh and try again." });
        } finally {
            setActive(null);
        }
    }

    const requests = access.data?.requests || [];
    const canRequest = (capability) => access.data?.mode !== "OFF"
        && !requests.some((item) => item.requesterId === access.data.userId && item.capability === capability
            && (item.status === "PENDING" || (item.status === "APPROVED" && !(item.oneRun && item.usedAt))));

    return (
        <div className={styles.body}>
            <p>{t("Review repository access and permission to apply approved AI plans.")}</p>
            {showRequestsToolbar && access.data?.mode === "OFF" && (
                <p>{t("AI is off for this project. Choose Auto or Workspace in AI settings.")}</p>
            )}
            {showRequestsToolbar && access.data && (
                <div className={styles.requests}>
                    {roles.some((role) => role === "PM" || role === "DEVELOPER") && canRequest("REPOSITORY_CONTEXT")
                        && <RequestAiPermission scope={scope} capability="REPOSITORY_CONTEXT" statusUpdate={access.reload} />}
                    {roles.includes("PM") && canRequest("FULL_ACCESS")
                        && <RequestAiPermission scope={scope} capability="FULL_ACCESS" statusUpdate={access.reload} />}
                </div>
            )}
            {access.pending && <p role="status">{t("Loading…")}</p>}
            {access.error && (
                <div className={styles.actions}>
                    <p role="alert">{t("Could not load AI permissions.")}</p>
                    <button type="button" onClick={access.reload}>{t("Retry")}</button>
                </div>
            )}
            {message && <p role={message.error ? "alert" : "status"}>{t(message.text)}</p>}
            {access.data && !requests.length && <p>{t("No AI access requests.")}</p>}
            {requests.map((item) => (
                <article key={item.id} className={styles.entry}>
                    <header>
                        <strong>{t(item.capability === "FULL_ACCESS" ? "Full Access" : "Repository source access")}</strong>
                        <small data-status={item.oneRun && item.usedAt ? "USED" : item.status}>
                            {t(item.status === "APPROVED" && item.oneRun && item.usedAt ? "Used" : item.status)}
                        </small>
                    </header>
                    <p>
                        {item.requesterName} · {[
                            "Apply the approved AI schedule and assignments.",
                            "Scan the connected repository and share relevant source excerpts for the requested analysis.",
                        ].includes(item.reason)
                            ? t(item.reason)
                            : item.reason}
                    </p>
                    {item.oneRun && <p>{t("One run")}</p>}
                    {item.expiresAt && <p>{t("Expires {date}", { date: formatDateTime(item.expiresAt) })}</p>}
                    {access.data.canDecide && item.status === "PENDING" && (
                        <form
                            className={styles.actions}
                            onSubmit={(event) => {
                                event.preventDefault();
                                const date = new FormData(event.currentTarget).get("expiresAt");
                                void decide(item.id, "APPROVE_UNTIL", date);
                            }}
                        >
                            <button type="button" disabled={Boolean(active)} onClick={() => decide(item.id, "APPROVE_ONCE")}>
                                {t("Approve one run")}
                            </button>
                            <label>{t("Expires at")}<input type="datetime-local" name="expiresAt" required /></label>
                            <button type="submit" disabled={Boolean(active)}>{t("Approve until then")}</button>
                            <button type="button" disabled={Boolean(active)} onClick={() => decide(item.id, "DENY")}>
                                {t("Deny")}
                            </button>
                        </form>
                    )}
                    {(access.data.canDecide || item.requesterId === access.data.userId)
                        && item.status === "APPROVED" && !(item.oneRun && item.usedAt) && (
                            <div className={styles.actions}>
                                <button type="button" disabled={Boolean(active)} onClick={() => decide(item.id, "REVOKE")}>
                                    {t("Revoke AI access")}
                                </button>
                            </div>
                        )}
                </article>
            ))}
        </div>
    );
}

export function ProjectAiSettings({
    workspace,
    project = null,
    roles = [],
    isOwner = false,
    initialTab = "connections",
}) {
    const { t, formatNumber } = useLocale();
    const workspacePath = isOwner && workspace?.id
        ? "/api/v1/workspaces/" + encodeURIComponent(workspace.id)
        : null;
    const projectScope = workspace?.id && project?.id
        ? `/api/v1/workspaces/${encodeURIComponent(workspace.id)}/projects/${encodeURIComponent(project.id)}`
        : null;
    const hasInternalRole = roles.some((role) => role !== "CLIENT");
    const canViewPolicyTab = Boolean(projectScope && (isOwner || hasInternalRole));
    const [activeTab, setActiveTab] = useState(
        canViewPolicyTab && initialTab === "policy" ? "policy" : "connections"
    );
    const [connectionScope, setConnectionScope] = useState(workspacePath ? "workspace" : "personal");
    const connectionsTabRef = useRef(null);
    const policyTabRef = useRef(null);

    useEffect(() => {
        setActiveTab(canViewPolicyTab && initialTab === "policy" ? "policy" : "connections");
    }, [canViewPolicyTab, initialTab]);

    const access = useResource(canViewPolicyTab ? projectScope + "/ai/access" : null);
    const pendingCount = (access.data?.requests || []).filter((item) => item.status === "PENDING").length;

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
                        {pendingCount > 0 && (
                            <span className={styles.tabBadge}>{formatNumber(pendingCount)}</span>
                        )}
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
                {workspacePath && (
                    <div className={styles.scopeBar}>
                        <div className={styles.switcher} role="group" aria-label={t("Connection scope")}>
                            <button
                                type="button"
                                aria-pressed={connectionScope === "workspace"}
                                onClick={() => setConnectionScope("workspace")}
                            >
                                <UsersRound size={16} aria-hidden="true" />
                                {t("Workspace")}
                            </button>
                            <button
                                type="button"
                                aria-pressed={connectionScope === "personal"}
                                onClick={() => setConnectionScope("personal")}
                            >
                                <UserRound size={16} aria-hidden="true" />
                                {t("Personal")}
                            </button>
                        </div>
                    </div>
                )}

                {workspacePath && connectionScope === "workspace" ? (
                    <WorkspaceAI path={workspacePath} onChanged={access.reload} />
                ) : (
                    <section className={styles.connection} aria-labelledby="configuration-title">
                        <h2 id="configuration-title">
                            <Cable size={20} aria-hidden="true" />
                            {t("AI configuration")}
                        </h2>
                        <PersonalProviderSettings onChanged={access.reload} />
                    </section>
                )}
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
                            <PermissionsList
                                scope={projectScope}
                                roles={roles}
                                access={access}
                                showRequestsToolbar={hasInternalRole}
                            />
                        </section>
                    </div>
                </div>
            )}
        </main>
    );
}

export default function ProjectAiAccess({ scope, roles = [] }) {
    const { t } = useLocale();
    const [open, setOpen] = useState(false);
    const access = useResource(open ? scope + "/ai/access" : null);
    return (
        <div className={styles.access}>
            <details open={open} className={styles.card} onToggle={(event) => setOpen(event.currentTarget.open)}>
                <summary><ShieldCheck size={17} aria-hidden="true" />{t("AI permissions")}</summary>
                <PermissionsList scope={scope} roles={roles} access={access} showRequestsToolbar={false} />
            </details>
        </div>
    );
}
