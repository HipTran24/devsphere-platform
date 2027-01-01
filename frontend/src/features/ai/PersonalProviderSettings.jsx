"use client";

import { CheckCircle2, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { apiFetch } from "../../lib/api-client";
import ProviderConnectionForm from "./ProviderConnectionForm";
import { isProviderAllowed, providers } from "./providers";
import { useLocale } from "../appearance/LocaleProvider";
import ProviderLogo from "./ProviderLogo";
import useResource from "../governance/useResource";
import { ResourceState } from "../governance/WorkflowState";
import { notifyActiveAiChanged } from "./active-ai";
import styles from "./ProviderConnectionForm.module.css";

const legacyPath = "/api/v1/users/me/ai/provider";
const userAiPath = "/api/v1/users/me/ai";

export default function PersonalProviderSettings({ onChanged }) {
    const resource = useResource(legacyPath, { interval: 0 });
    return <ResourceState resource={resource}>
        {resource.data && <ConnectionSettings initial={resource.data} onChanged={onChanged} />}
    </ResourceState>;
}

function QuotaMeter({ label, used, limit, note, danger = false }) {
    const { formatNumber } = useLocale();
    const safeUsed = Number(used) || 0;
    const safeLimit = Number(limit) || 0;
    const pct = safeLimit > 0 ? Math.min(100, Math.round((safeUsed / safeLimit) * 100)) : 100;
    return (
        <div className={styles.quotaMeter}>
            <div className={styles.quotaMeterHead}>
                <span>{label}</span>
                <strong>{formatNumber(safeUsed)} / {formatNumber(safeLimit)}</strong>
            </div>
            <div className={styles.quotaTrack} data-danger={danger || pct >= 95}>
                <div style={{ width: `${pct}%` }} />
            </div>
            {note && <small>{note}</small>}
        </div>
    );
}

function ConnectionSettings({ initial, onChanged }) {
    const isEnhanced = Array.isArray(initial.connections) || Boolean(initial.systemAi) || Boolean(initial.quota);
    if (!isEnhanced) {
        return <LegacyConnectionSettings initial={initial} onChanged={onChanged} />;
    }
    return <DualConnectionSettings initial={initial} onChanged={onChanged} />;
}

function LegacyConnectionSettings({ initial, onChanged }) {
    const { t } = useLocale();
    const [{ connection, policy }, setSettings] = useState(initial);
    const [removing, setRemoving] = useState(false);
    const [removeError, setRemoveError] = useState(false);
    const [resetCount, setResetCount] = useState(0);
    const [working, setWorking] = useState(false);
    const active = connection?.enabled && isProviderAllowed(connection.provider, policy);

    async function request(payload, test) {
        setWorking(true);
        setRemoveError(false);
        try {
            if (test) await apiFetch(legacyPath + "/test", { method: "POST", body: payload });
            else {
                setSettings(await apiFetch(legacyPath, { method: "PUT", body: payload }));
                onChanged?.();
            }
        } finally {
            setWorking(false);
        }
    }

    async function remove() {
        setRemoving(true);
        setRemoveError(false);
        try {
            await apiFetch(legacyPath, { method: "DELETE" });
            setSettings({ connection: null, policy });
            onChanged?.();
            setResetCount((value) => value + 1);
        } catch {
            setRemoveError(true);
        } finally {
            setRemoving(false);
        }
    }

    return <>
        <div className={styles.providerSummary}>
            <div>
                <h2>{t(active ? "Personal connection" : connection ? "Personal connection unavailable" : "Workspace default")}</h2>
                {connection && <p>
                    <ProviderLogo provider={connection.provider} size={18} />
                    {providers[connection.provider]?.baseUrl ? t(providers[connection.provider].label) : connection.id} · {connection.model}
                </p>}
            </div>
            {connection && <button type="button" disabled={removing || working} onClick={remove}>{t("Use workspace default")}</button>}
        </div>
        <p className={styles.scopeNote}>{t("Changes to your personal provider or endpoint revoke source access in all projects using Auto.")}</p>
        {removeError && <p role="alert" className={styles.error}>{t("Could not remove your connection. Try again.")}</p>}
        <ProviderConnectionForm key={resetCount} connection={connection} policy={policy}
            disabled={removing} onTest={(payload) => request(payload, true)} onSave={(payload) => request(payload, false)} />
    </>;
}

function DualConnectionSettings({ initial, onChanged }) {
    const { t, formatDateTime } = useLocale();
    const [settings, setSettings] = useState(initial);
    const [editing, setEditing] = useState(null);
    const [showAddForm, setShowAddForm] = useState(() => (initial.connections || []).length === 0);
    const [busyAction, setBusyAction] = useState(null);
    const [feedback, setFeedback] = useState(null);

    const { policy, connections = [], activeSource = "SYSTEM", activeConnectionId = null, systemAi, quota } = settings;
    const isSystemActive = activeSource === "SYSTEM";

    async function switchActive(source, connectionId = null) {
        setBusyAction(source === "SYSTEM" ? "system" : connectionId);
        setFeedback(null);
        try {
            const updated = await apiFetch(`${userAiPath}/active`, {
                method: "PUT",
                body: { source, connectionId },
            });
            setSettings(updated);
            notifyActiveAiChanged(updated);
            setFeedback({ ok: true, text: source === "SYSTEM" ? "Switched to System AI." : "Switched active personal AI." });
            onChanged?.();
        } catch (err) {
            setFeedback({ ok: false, text: err?.message || "Could not switch active AI." });
        } finally {
            setBusyAction(null);
        }
    }

    async function handleTest(payload) {
        const suffix = editing ? `?connectionId=${encodeURIComponent(editing.connectionId)}` : "";
        await apiFetch(`${userAiPath}/connections/test${suffix}`, { method: "POST", body: payload });
    }

    async function handleSave(payload) {
        let updated;
        if (editing) {
            updated = await apiFetch(`${userAiPath}/connections/${encodeURIComponent(editing.connectionId)}`, {
                method: "PUT",
                body: payload,
            });
            setFeedback({ ok: true, text: "Personal AI connection updated." });
        } else {
            updated = await apiFetch(`${userAiPath}/connections?activate=true`, {
                method: "POST",
                body: payload,
            });
            setFeedback({ ok: true, text: "Personal AI connection added and activated." });
        }
        setSettings(updated);
        notifyActiveAiChanged(updated);
        setEditing(null);
        setShowAddForm(false);
        onChanged?.();
    }

    async function handleDelete(connectionId) {
        setBusyAction(connectionId);
        setFeedback(null);
        try {
            const updated = await apiFetch(`${userAiPath}/connections/${encodeURIComponent(connectionId)}`, {
                method: "DELETE",
            });
            setSettings(updated);
            notifyActiveAiChanged(updated);
            if (editing?.connectionId === connectionId) {
                setEditing(null);
                setShowAddForm(false);
            }
            setFeedback({ ok: true, text: "Personal AI connection removed." });
            onChanged?.();
        } catch {
            setFeedback({ ok: false, text: "Could not remove your connection. Try again." });
        } finally {
            setBusyAction(null);
        }
    }

    const dailyNote = quota?.dailyExhausted
        ? t("Daily limit reached. Resets at {date}.", { date: formatDateTime(quota.dailyResetsAt) })
        : quota?.dailyResetsAt
            ? t("Resets automatically at {date}.", { date: formatDateTime(quota.dailyResetsAt) })
            : "";
    const totalNote = quota?.expired
        ? t("30-day quota window expired. Switch to a personal AI key or contact an administrator.")
        : quota?.totalExhausted
            ? t("30-day total quota exhausted. Switch to a personal AI key or contact an administrator.")
            : quota?.expiresAt
                ? t("Valid until {date}.", { date: formatDateTime(quota.expiresAt) })
                : t("30-day window starts on your first System AI request.");

    return (
        <div className={styles.dualLayout}>
            <div className={styles.dualHeader}>
                <div>
                    <h2>{t("Active AI mode")}</h2>
                    <p className={styles.scopeNote}>
                        {t("Use the platform System AI with your daily token quota, or plug in one or more personal AI keys and switch freely at any time.")}
                    </p>
                </div>
                <button
                    type="button"
                    className={styles.addKeyButton}
                    onClick={() => {
                        setEditing(null);
                        setShowAddForm((open) => !open);
                        setFeedback(null);
                    }}
                >
                    <Plus size={15} aria-hidden="true" />
                    {t(showAddForm && !editing ? "Hide key form" : "Plug in personal AI key")}
                </button>
            </div>

            {feedback && (
                <p role={feedback.ok ? "status" : "alert"} className={feedback.ok ? styles.statusMsg : styles.error}>
                    {t(feedback.text)}
                </p>
            )}

            <div className={styles.sourceGrid}>
                <article className={styles.sourceCard} data-active={isSystemActive}>
                    <div className={styles.sourceCardHead}>
                        <div className={styles.sourceTitle}>
                            <Sparkles size={18} aria-hidden="true" />
                            <div>
                                <h3>{t("System AI (Default)")}</h3>
                                {systemAi?.configured ? (
                                    <p>
                                        {t("Managed by your administrator")}
                                    </p>
                                ) : (
                                    <p>{t("No System AI configured yet. Falls back to workspace AI.")}</p>
                                )}
                            </div>
                        </div>
                        {isSystemActive ? (
                            <span className={styles.activeBadge}>
                                <CheckCircle2 size={14} aria-hidden="true" />
                                {t("Active")}
                            </span>
                        ) : (
                            <button
                                type="button"
                                className={styles.switchBtn}
                                disabled={Boolean(busyAction)}
                                onClick={() => switchActive("SYSTEM")}
                            >
                                {t("Use System AI")}
                            </button>
                        )}
                    </div>

                    {quota && (
                        <div className={styles.quotaMeters}>
                            <QuotaMeter
                                label={t("Daily tokens")}
                                used={quota.dailyUsed}
                                limit={quota.dailyLimit}
                                note={dailyNote}
                                danger={quota.dailyExhausted}
                            />
                            <QuotaMeter
                                label={t("{days}-day total quota", { days: quota.windowDays || 30 })}
                                used={quota.totalUsed}
                                limit={quota.totalLimit}
                                note={totalNote}
                                danger={quota.totalExhausted || quota.expired}
                            />
                        </div>
                    )}
                </article>

                {connections.map((item) => {
                    const isSelected = !isSystemActive && activeConnectionId === item.connectionId;
                    const allowed = item.enabled && isProviderAllowed(item.provider, policy);
                    return (
                        <article key={item.connectionId} className={styles.sourceCard} data-active={isSelected}>
                            <div className={styles.sourceCardHead}>
                                <div className={styles.sourceTitle}>
                                    <ProviderLogo provider={item.provider} size={22} />
                                    <div>
                                        <h3>{item.id}</h3>
                                        <p>
                                            {t(providers[item.provider]?.label || item.provider)} · {item.model}
                                        </p>
                                    </div>
                                </div>
                                {isSelected ? (
                                    <span className={styles.activeBadge}>
                                        <CheckCircle2 size={14} aria-hidden="true" />
                                        {t("Active")}
                                    </span>
                                ) : (
                                    <button
                                        type="button"
                                        className={styles.switchBtn}
                                        disabled={Boolean(busyAction) || !allowed}
                                        onClick={() => switchActive("PERSONAL", item.connectionId)}
                                    >
                                        {t(allowed ? "Use this AI" : "Unavailable")}
                                    </button>
                                )}
                            </div>
                            <div className={styles.sourceCardFooter}>
                                <small>{item.baseUrl}</small>
                                <div className={styles.sourceCardActions}>
                                    <button
                                        type="button"
                                        className={styles.inlineBtn}
                                        disabled={Boolean(busyAction)}
                                        onClick={() => {
                                            setEditing(item);
                                            setShowAddForm(true);
                                            setFeedback(null);
                                        }}
                                    >
                                        <Pencil size={13} aria-hidden="true" />
                                        {t("Edit")}
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.inlineBtnDanger}
                                        disabled={Boolean(busyAction)}
                                        onClick={() => handleDelete(item.connectionId)}
                                    >
                                        <Trash2 size={13} aria-hidden="true" />
                                        {t("Remove")}
                                    </button>
                                </div>
                            </div>
                        </article>
                    );
                })}
            </div>

            {showAddForm && (
                <div className={styles.editorBox}>
                    <div className={styles.editorHeader}>
                        <h3>{t(editing ? "Edit personal AI key" : "Plug in personal AI key")}</h3>
                        {connections.length > 0 && (
                            <button
                                type="button"
                                className={styles.inlineBtn}
                                onClick={() => { setEditing(null); setShowAddForm(false); }}
                            >
                                {t("Cancel")}
                            </button>
                        )}
                    </div>
                    <ProviderConnectionForm
                        key={editing ? editing.connectionId : `new-personal-${connections.length}`}
                        allowCustomName
                        matchConnectionId
                        connection={editing}
                        policy={policy}
                        disabled={Boolean(busyAction)}
                        onTest={handleTest}
                        onSave={handleSave}
                    />
                </div>
            )}
        </div>
    );
}
