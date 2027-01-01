"use client";

import { CheckCircle2, PauseCircle, Pencil, Plus, RotateCcw, Server, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { apiFetch } from "../../lib/api-client";
import ProviderConnectionForm from "../ai/ProviderConnectionForm";
import AdministrationBoardGrants from "./AdministrationBoardGrants";
import ProviderLogo from "../ai/ProviderLogo";
import { providers as providerPresets } from "../ai/providers";
import { useLocale } from "../appearance/LocaleProvider";
import useResource from "./useResource";
import styles from "./Administration.module.css";

const SYSTEM_AI_PATH = "/api/v1/admin/ai/system";
const ALL_ENABLED = {
    DEEPSEEK: true,
    CODEX: true,
    GEMINI: true,
    CLAUDE: true,
    CUSTOM: true,
    VLLM_SELF_HOST: true,
};

function QuotaEditor({ initialQuota, onSaved }) {
    const { t } = useLocale();
    const [daily, setDaily] = useState(String(initialQuota?.dailyTokenLimit ?? 50000));
    const [total30d, setTotal30d] = useState(String(initialQuota?.total30dTokenLimit ?? 1000000));
    const [windowDays, setWindowDays] = useState(String(initialQuota?.windowDays ?? 30));
    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState(null);

    async function save(event) {
        event.preventDefault();
        setSaving(true);
        setFeedback(null);
        try {
            const payload = {
                dailyTokenLimit: Math.max(0, Number.parseInt(daily, 10) || 0),
                total30dTokenLimit: Math.max(0, Number.parseInt(total30d, 10) || 0),
                windowDays: Math.min(365, Math.max(1, Number.parseInt(windowDays, 10) || 30)),
            };
            const saved = await apiFetch(SYSTEM_AI_PATH + "/quota", { method: "PUT", body: payload });
            setDaily(String(saved.dailyTokenLimit));
            setTotal30d(String(saved.total30dTokenLimit));
            setWindowDays(String(saved.windowDays));
            onSaved?.(saved);
            setFeedback({ ok: true, text: "System AI quota limits saved." });
        } catch (err) {
            setFeedback({ ok: false, text: err?.message || "Could not save System AI quota limits." });
        } finally {
            setSaving(false);
        }
    }

    return (
        <form onSubmit={save} className={styles.quotaForm}>
            <div className={styles.quotaGrid}>
                <label>
                    <span>{t("Daily token limit per user")}</span>
                    <input
                        type="number"
                        min={0}
                        step={1000}
                        required
                        value={daily}
                        disabled={saving}
                        onChange={(e) => { setDaily(e.target.value); setFeedback(null); }}
                    />
                    <small>{t("Automatically resets every day at 00:00 UTC.")}</small>
                </label>
                <label>
                    <span>{t("30-day total token quota")}</span>
                    <input
                        type="number"
                        min={0}
                        step={10000}
                        required
                        value={total30d}
                        disabled={saving}
                        onChange={(e) => { setTotal30d(e.target.value); setFeedback(null); }}
                    />
                    <small>{t("Once exhausted, System AI is locked until reset by an administrator.")}</small>
                </label>
                <label>
                    <span>{t("Quota window (days)")}</span>
                    <input
                        type="number"
                        min={1}
                        max={365}
                        required
                        value={windowDays}
                        disabled={saving}
                        onChange={(e) => { setWindowDays(e.target.value); setFeedback(null); }}
                    />
                    <small>{t("Starts on the user's first System AI request.")}</small>
                </label>
            </div>
            <div className={styles.row}>
                <button type="submit" className={styles.primaryButton} disabled={saving}>
                    {t(saving ? "Saving…" : "Save quota limits")}
                </button>
                {feedback && (
                    <p role={feedback.ok ? "status" : "alert"} className={feedback.ok ? styles.status : styles.error}>
                        {t(feedback.text)}
                    </p>
                )}
            </div>
        </form>
    );
}

function UserQuotasTable() {
    const { t, formatNumber, formatDateTime } = useLocale();
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(0);
    const [busyUser, setBusyUser] = useState(null);
    const [statusMsg, setStatusMsg] = useState("");

    const query = new URLSearchParams({ page: String(page), size: "10" });
    if (search.trim()) query.set("q", search.trim());
    const quotas = useResource(`${SYSTEM_AI_PATH}/quotas?${query}`, { interval: 0 });
    const rows = quotas.data?.items || [];

    async function resetQuota(user) {
        setBusyUser(user.userId);
        setStatusMsg("");
        try {
            await apiFetch(`${SYSTEM_AI_PATH}/quotas/${encodeURIComponent(user.userId)}/reset`, {
                method: "POST",
                body: { bonusTokens: 0 },
            });
            setStatusMsg(t("System AI quota reset for {user}.", { user: user.email }));
            quotas.reload();
        } catch {
            setStatusMsg(t("Could not reset user quota. Try again."));
        } finally {
            setBusyUser(null);
        }
    }

    return (
        <div className={styles.stack}>
            <div className={styles.filters}>
                <label>
                    <span>{t("Search user quotas")}</span>
                    <div className={styles.search}>
                        <input
                            type="search"
                            value={search}
                            placeholder={t("Filter by email or name…")}
                            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                        />
                    </div>
                </label>
                {statusMsg && <p role="status" className={styles.status}>{statusMsg}</p>}
            </div>

            {rows.length > 0 ? (
                <div className={styles.tableFrame}>
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                <th>{t("User")}</th>
                                <th>{t("Daily usage")}</th>
                                <th>{t("30-day total usage")}</th>
                                <th>{t("Window expires")}</th>
                                <th>{t("Status")}</th>
                                <th>{t("Actions")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const tone = row.expired || row.exhausted ? "danger" : "teal";
                                const label = row.expired ? "Expired" : row.exhausted ? "Exhausted" : "Active";
                                return (
                                    <tr key={row.userId}>
                                        <td>
                                            <strong>{row.displayName || row.email}</strong>
                                            <br />
                                            <small>{row.email}</small>
                                        </td>
                                        <td>{formatNumber(row.dailyUsed)} / {formatNumber(row.dailyLimit)}</td>
                                        <td>{formatNumber(row.totalUsed)} / {formatNumber(row.totalLimit)}</td>
                                        <td>{row.expiresAt ? formatDateTime(row.expiresAt) : t("Not started")}</td>
                                        <td>
                                            <span className={styles.badge} data-tone={tone}>
                                                <i aria-hidden="true" />
                                                {t(label)}
                                            </span>
                                        </td>
                                        <td>
                                            <button
                                                type="button"
                                                className={styles.button}
                                                disabled={busyUser === row.userId}
                                                onClick={() => resetQuota(row)}
                                            >
                                                <RotateCcw size={13} aria-hidden="true" />
                                                {t("Reset quota")}
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            ) : (
                <p className={styles.modelEmptyNote}>{t("No user quota records found.")}</p>
            )}

            {quotas.data && quotas.data.totalPages > 1 && (
                <div className={`${styles.row} ${styles.pagination}`}>
                    <span>{t("Page {page} of {total}", { page: page + 1, total: quotas.data.totalPages })}</span>
                    <div className={styles.row}>
                        <button type="button" className={styles.button} disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                            {t("Previous")}
                        </button>
                        <button type="button" className={styles.button} disabled={page + 1 >= quotas.data.totalPages} onClick={() => setPage((p) => p + 1)}>
                            {t("Next")}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

export default function AdministrationSystemAi() {
    const { t } = useLocale();
    const resource = useResource(SYSTEM_AI_PATH, { interval: 0 });
    const [showForm, setShowForm] = useState(false);
    const [editing, setEditing] = useState(null);
    const [busyId, setBusyId] = useState(null);
    const [feedback, setFeedback] = useState(null);

    if (!resource.data) {
        return null;
    }

    const { providers = [], quota, policy } = resource.data;
    const activeProvider = providers.find((item) => item.active) || null;
    const adminPolicy = {
        officialOnly: false,
        enabled: ALL_ENABLED,
        models: policy?.models,
    };

    async function handleTest(payload) {
        const suffix = editing ? `?providerId=${encodeURIComponent(editing.id)}` : "";
        await apiFetch(`${SYSTEM_AI_PATH}/providers/test${suffix}`, {
            method: "POST",
            body: {
                name: payload.id,
                provider: payload.provider,
                baseUrl: payload.baseUrl,
                model: payload.model,
                apiKey: payload.apiKey,
            },
        });
    }

    async function handleSave(payload) {
        const body = {
            name: payload.id,
            provider: payload.provider,
            baseUrl: payload.baseUrl,
            model: payload.model,
            apiKey: payload.apiKey,
            activate: editing ? editing.active : providers.length === 0,
        };
        if (editing) {
            await apiFetch(`${SYSTEM_AI_PATH}/providers/${encodeURIComponent(editing.id)}`, {
                method: "PUT",
                body,
            });
            setFeedback({ ok: true, text: "System AI provider updated." });
        } else {
            await apiFetch(`${SYSTEM_AI_PATH}/providers`, {
                method: "POST",
                body,
            });
            setFeedback({ ok: true, text: "System AI provider added." });
        }
        setShowForm(false);
        setEditing(null);
        resource.reload();
    }

    async function activate(providerId) {
        setBusyId(providerId);
        setFeedback(null);
        try {
            await apiFetch(`${SYSTEM_AI_PATH}/providers/${encodeURIComponent(providerId)}/activate`, { method: "POST" });
            setFeedback({ ok: true, text: "Active System AI provider switched." });
            resource.reload();
        } catch {
            setFeedback({ ok: false, text: "Could not switch the active System AI provider." });
        } finally {
            setBusyId(null);
        }
    }

    async function deactivate() {
        setBusyId("deactivate");
        setFeedback(null);
        try {
            await apiFetch(`${SYSTEM_AI_PATH}/providers/deactivate`, { method: "POST" });
            setFeedback({ ok: true, text: "System AI paused." });
            resource.reload();
        } catch {
            setFeedback({ ok: false, text: "Could not pause System AI." });
        } finally {
            setBusyId(null);
        }
    }

    async function remove(providerId) {
        setBusyId(providerId);
        setFeedback(null);
        try {
            await apiFetch(`${SYSTEM_AI_PATH}/providers/${encodeURIComponent(providerId)}`, { method: "DELETE" });
            if (editing?.id === providerId) {
                setEditing(null);
                setShowForm(false);
            }
            setFeedback({ ok: true, text: "System AI provider removed." });
            resource.reload();
        } catch {
            setFeedback({ ok: false, text: "Could not remove System AI provider." });
        } finally {
            setBusyId(null);
        }
    }

    return (
        <>
            <section className={styles.panel} aria-labelledby="system-ai-providers">
                <div className={styles.panelHeader}>
                    <div>
                        <h2 id="system-ai-providers">{t("System AI providers")}</h2>
                        <p>{t("Configure official, custom, or self-hosted LLM providers for the platform and switch the active default System AI at any time.")}</p>
                    </div>
                    <div className={styles.row}>
                        {activeProvider && (
                            <button
                                type="button"
                                className={styles.button}
                                disabled={busyId === "deactivate"}
                                onClick={deactivate}
                            >
                                <PauseCircle size={14} aria-hidden="true" />
                                {t("Pause System AI")}
                            </button>
                        )}
                        <button
                            type="button"
                            className={styles.primaryButton}
                            onClick={() => {
                                setEditing(null);
                                setShowForm((open) => !open);
                                setFeedback(null);
                            }}
                        >
                            <Plus size={14} aria-hidden="true" />
                            {t(showForm && !editing ? "Close form" : "Add System AI provider")}
                        </button>
                    </div>
                </div>

                <div className={styles.systemAiBanner} data-active={Boolean(activeProvider)}>
                    <div className={styles.row}>
                        <Sparkles size={16} aria-hidden="true" />
                        {activeProvider ? (
                            <span>
                                <strong>{t("Active System AI")}:</strong>{" "}
                                <ProviderLogo provider={activeProvider.provider} size={16} />{" "}
                                {activeProvider.name} · <code>{activeProvider.model}</code>
                            </span>
                        ) : (
                            <span>{t("No active System AI provider. Users will fall back to workspace or personal AI connections.")}</span>
                        )}
                    </div>
                </div>

                {feedback && (
                    <p role={feedback.ok ? "status" : "alert"} className={feedback.ok ? styles.status : styles.error}>
                        {t(feedback.text)}
                    </p>
                )}

                {providers.length > 0 ? (
                    <div className={styles.systemProviderGrid}>
                        {providers.map((item) => {
                            const preset = providerPresets[item.provider];
                            const isSelfHosted = item.provider === "VLLM_SELF_HOST";
                            return (
                                <article
                                    key={item.id}
                                    className={styles.systemProviderCard}
                                    data-active={item.active}
                                >
                                    <div className={styles.systemProviderHead}>
                                        <span className={styles.modelCatalogTitle}>
                                            <ProviderLogo provider={item.provider} size={22} />
                                            <strong>{item.name}</strong>
                                        </span>
                                        {item.active ? (
                                            <span className={styles.badge} data-tone="teal">
                                                <i aria-hidden="true" />
                                                {t("Active")}
                                            </span>
                                        ) : (
                                            <span className={styles.badge} data-tone="blue">
                                                {isSelfHosted ? <Server size={11} aria-hidden="true" /> : null}
                                                {t(preset?.label || item.provider)}
                                            </span>
                                        )}
                                    </div>
                                    <div className={styles.systemProviderMeta}>
                                        <span><strong>{t("Model")}:</strong> {item.model}</span>
                                        <small>{item.baseUrl}</small>
                                    </div>
                                    <div className={styles.systemProviderActions}>
                                        {!item.active && (
                                            <button
                                                type="button"
                                                className={styles.primaryButton}
                                                disabled={busyId === item.id}
                                                onClick={() => activate(item.id)}
                                            >
                                                <CheckCircle2 size={14} aria-hidden="true" />
                                                {t("Set Active")}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className={styles.button}
                                            disabled={busyId === item.id}
                                            onClick={() => {
                                                setEditing(item);
                                                setShowForm(true);
                                                setFeedback(null);
                                            }}
                                        >
                                            <Pencil size={13} aria-hidden="true" />
                                            {t("Edit")}
                                        </button>
                                        <button
                                            type="button"
                                            className={styles.button}
                                            disabled={busyId === item.id}
                                            onClick={() => remove(item.id)}
                                        >
                                            <Trash2 size={13} aria-hidden="true" />
                                            {t("Remove")}
                                        </button>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                ) : (
                    <p className={styles.modelEmptyNote}>
                        {t("No System AI providers configured yet. Add a provider above (including self-hosted vLLM/OpenAI-compatible endpoints).")}
                    </p>
                )}

                {showForm && (
                    <div className={styles.systemProviderEditor}>
                        <div className={styles.panelHeader}>
                            <h3>{t(editing ? "Edit System AI provider" : "Add System AI provider")}</h3>
                            <button
                                type="button"
                                className={styles.button}
                                onClick={() => { setShowForm(false); setEditing(null); }}
                            >
                                {t("Cancel")}
                            </button>
                        </div>
                        <ProviderConnectionForm
                            key={editing ? editing.id : "new-system-provider"}
                            allowCustomName
                            matchConnectionId
                            connection={editing ? {
                                id: editing.name,
                                provider: editing.provider,
                                baseUrl: editing.baseUrl,
                                model: editing.model,
                                apiKeyConfigured: editing.apiKeyConfigured,
                                enabled: editing.enabled,
                            } : null}
                            policy={adminPolicy}
                            onTest={handleTest}
                            onSave={handleSave}
                        />
                    </div>
                )}
            </section>

            <AdministrationBoardGrants />
            <section className={styles.panel} aria-labelledby="system-ai-quota">
                <div className={styles.panelHeader}>
                    <div>
                        <h2 id="system-ai-quota">{t("System AI user quota policy")}</h2>
                        <p>{t("Control the default daily token limit (auto-recovers daily) and 30-day total token allowance for all users.")}</p>
                    </div>
                </div>
                <QuotaEditor
                    initialQuota={quota}
                    onSaved={() => resource.reload()}
                />
                <div className={styles.panelDivider} />
                <UserQuotasTable />
            </section>
        </>
    );
}
