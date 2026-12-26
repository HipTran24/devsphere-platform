"use client";

import { Plus, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { apiFetch } from "../../lib/api-client";
import ProviderLogo from "../ai/ProviderLogo";
import { modelsForProvider, providers } from "../ai/providers";
import { useLocale } from "../appearance/LocaleProvider";
import { ResourceState } from "./WorkflowState";
import useResource from "./useResource";
import styles from "./Administration.module.css";

const path = "/api/v1/admin/ai/providers";

function initialCatalog(policy) {
    return Object.fromEntries(
        Object.keys(providers).map((id) => [id, modelsForProvider(id, policy)])
    );
}

function defaultCatalog() {
    return Object.fromEntries(
        Object.entries(providers).map(([id, preset]) => [id, [...(preset.models ?? [])]])
    );
}

function PolicyForm({ policy, onPolicySaved }) {
    const { t } = useLocale();
    const [draft, setDraft] = useState(policy);
    const [pending, setPending] = useState(false);
    const [feedback, setFeedback] = useState(null);

    async function save(event) {
        event.preventDefault();
        setPending(true);
        setFeedback(null);
        try {
            const payload = policy.models
                ? { officialOnly: draft.officialOnly, enabled: draft.enabled, models: policy.models }
                : { officialOnly: draft.officialOnly, enabled: draft.enabled };
            const saved = await apiFetch(path, { method: "PUT", body: payload });
            setDraft(saved);
            onPolicySaved(saved);
            setFeedback(true);
        } catch {
            setFeedback(false);
        } finally {
            setPending(false);
        }
    }

    function update(next) {
        setDraft(next);
        setFeedback(null);
    }

    return <form onSubmit={save}>
        <fieldset className={styles.providerPolicy} disabled={pending}>
            <legend>{t("Allowed providers")}</legend>
            <label className={styles.officialOnly}>
                <input type="checkbox" checked={draft.officialOnly}
                    onChange={(event) => update({ ...draft, officialOnly: event.target.checked })} />
                {t("Official providers only")}
            </label>
            <p>{t("Restrict connections to official endpoints for DeepSeek, Codex, Gemini and Claude.")}</p>
            <div className={styles.providerOptions}>
                {Object.entries(providers).map(([id, provider]) => {
                    const blocked = draft.officialOnly && !provider.baseUrl;
                    return <label key={id}>
                        <input type="checkbox" disabled={blocked} checked={!blocked && !!draft.enabled[id]}
                            onChange={(event) => update({ ...draft, enabled: { ...draft.enabled, [id]: event.target.checked } })} />
                        <ProviderLogo provider={id} />{t(provider.label)}
                    </label>;
                })}
            </div>
            <button type="submit" className={styles.primaryButton}>{t(pending ? "Saving…" : "Save changes")}</button>
        </fieldset>
        {feedback === true && <p role="status" className={styles.status}>{t("Provider policy saved.")}</p>}
        {feedback === false && <p role="alert" className={styles.error}>{t("Could not save the provider policy. Try again.")}</p>}
    </form>;
}

function ModelCatalogSection({ policy, onPolicySaved }) {
    const { t, formatNumber } = useLocale();
    const [models, setModels] = useState(() => initialCatalog(policy));
    const [inputs, setInputs] = useState({});
    const [pending, setPending] = useState(false);
    const [feedback, setFeedback] = useState(null);

    function addModel(providerId) {
        const value = (inputs[providerId] || "").trim();
        if (!value) return;
        const current = models[providerId] || [];
        if (!current.includes(value)) {
            setModels({ ...models, [providerId]: [...current, value] });
        }
        setInputs({ ...inputs, [providerId]: "" });
        setFeedback(null);
    }

    function removeModel(providerId, targetModel) {
        const current = models[providerId] || [];
        setModels({ ...models, [providerId]: current.filter((item) => item !== targetModel) });
        setFeedback(null);
    }

    function resetDefaults() {
        setModels(defaultCatalog());
        setInputs({});
        setFeedback(null);
    }

    async function saveCatalog(event) {
        event.preventDefault();
        setPending(true);
        setFeedback(null);
        try {
            const nextModels = { ...models };
            for (const [providerId, raw] of Object.entries(inputs)) {
                const pendingValue = (raw || "").trim();
                if (pendingValue && !(nextModels[providerId] || []).includes(pendingValue)) {
                    nextModels[providerId] = [...(nextModels[providerId] || []), pendingValue];
                }
            }
            const saved = await apiFetch(path, {
                method: "PUT",
                body: { officialOnly: policy.officialOnly, enabled: policy.enabled, models: nextModels },
            });
            setModels(initialCatalog(saved));
            setInputs({});
            onPolicySaved(saved);
            setFeedback(true);
        } catch {
            setFeedback(false);
        } finally {
            setPending(false);
        }
    }

    return (
        <section className={styles.panel} aria-labelledby="ai-model-catalog">
            <div className={styles.panelHeader}>
                <div>
                    <h2 id="ai-model-catalog">{t("AI model catalog")}</h2>
                    <p>{t("Manage suggested model IDs shown to users for each provider. Users can still enter any model ID manually.")}</p>
                </div>
            </div>
            <form onSubmit={saveCatalog} className={styles.modelCatalogForm}>
                <fieldset className={styles.modelCatalogFieldset} disabled={pending}>
                    <div className={styles.modelCatalogGrid}>
                        {Object.entries(providers).map(([id, provider]) => {
                            const items = models[id] || [];
                            const providerLabel = t(provider.label);
                            return (
                                <div key={id} className={styles.modelCatalogCard}>
                                    <div className={styles.modelCatalogHead}>
                                        <span className={styles.modelCatalogTitle}>
                                            <ProviderLogo provider={id} size={20} />
                                            <strong>{providerLabel}</strong>
                                        </span>
                                        <span className={styles.badge} data-tone="blue">
                                            {formatNumber(items.length)}
                                        </span>
                                    </div>
                                    {items.length > 0 ? (
                                        <ul className={styles.modelTagList} aria-label={t("Models for {provider}", { provider: providerLabel })}>
                                            {items.map((model) => (
                                                <li key={model} className={styles.modelTag}>
                                                    <span>{model}</span>
                                                    <button
                                                        type="button"
                                                        className={styles.modelTagRemove}
                                                        aria-label={t("Remove model {model}", { model })}
                                                        onClick={() => removeModel(id, model)}
                                                    >
                                                        <X size={13} aria-hidden="true" />
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    ) : (
                                        <p className={styles.modelEmptyNote}>{t("No suggested models configured.")}</p>
                                    )}
                                    <div className={styles.modelAddRow}>
                                        <input
                                            type="text"
                                            maxLength={140}
                                            spellCheck={false}
                                            value={inputs[id] || ""}
                                            placeholder={t("Add model ID…")}
                                            aria-label={t("New model ID for {provider}", { provider: providerLabel })}
                                            onChange={(event) => {
                                                setInputs({ ...inputs, [id]: event.target.value });
                                                setFeedback(null);
                                            }}
                                            onKeyDown={(event) => {
                                                if (event.key === "Enter") {
                                                    event.preventDefault();
                                                    addModel(id);
                                                }
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className={styles.secondaryButton}
                                            onClick={() => addModel(id)}
                                        >
                                            <Plus size={14} aria-hidden="true" />
                                            {t("Add")}
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <div className={styles.modelCatalogActions}>
                        <button type="submit" className={styles.primaryButton}>
                            {t(pending ? "Saving…" : "Save model catalog")}
                        </button>
                        <button type="button" className={styles.secondaryButton} onClick={resetDefaults}>
                            <RotateCcw size={14} aria-hidden="true" />
                            {t("Reset default models")}
                        </button>
                    </div>
                </fieldset>
                {feedback === true && <p role="status" className={styles.status}>{t("Model catalog saved.")}</p>}
                {feedback === false && <p role="alert" className={styles.error}>{t("Could not save the model catalog. Check the model IDs and try again.")}</p>}
            </form>
        </section>
    );
}

function ProvidersEditor({ initial }) {
    const { t } = useLocale();
    const [policy, setPolicy] = useState(initial);
    return (
        <>
            <section className={styles.panel} aria-labelledby="ai-provider-policy">
                <div className={styles.panelHeader}>
                    <div>
                        <h2 id="ai-provider-policy">{t("AI provider policy")}</h2>
                        <p>{t("Choose which providers people can use for personal and workspace connections.")}</p>
                    </div>
                </div>
                <PolicyForm policy={policy} onPolicySaved={setPolicy} />
            </section>
            <ModelCatalogSection policy={policy} onPolicySaved={setPolicy} />
        </>
    );
}

export default function AdministrationAiProviders() {
    const { t } = useLocale();
    const resource = useResource(path, { interval: 0 });
    if (!resource.data) {
        return (
            <section className={styles.panel} aria-labelledby="ai-provider-policy">
                <div className={styles.panelHeader}>
                    <div>
                        <h2 id="ai-provider-policy">{t("AI provider policy")}</h2>
                        <p>{t("Choose which providers people can use for personal and workspace connections.")}</p>
                    </div>
                </div>
                <ResourceState resource={resource} />
            </section>
        );
    }
    return <ProvidersEditor initial={resource.data} />;
}
