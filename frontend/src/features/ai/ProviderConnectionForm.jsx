"use client";

import { Check, Save, Cable } from "lucide-react";
import ProviderLogo from "./ProviderLogo";
import { useId, useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import { defaultModelForProvider, isProviderAllowed, modelsForProvider, providers } from "./providers";
import styles from "./ProviderConnectionForm.module.css";

function fieldsFor(provider, connection, policy) {
    const preset = providers[provider];
    const saved = connection?.provider === provider ? connection : null;
    return {
        provider,
        id: saved?.id ?? (preset.baseUrl ? provider.toLowerCase() : ""),
        baseUrl: preset.baseUrl || saved?.baseUrl || "",
        model: saved?.model ?? defaultModelForProvider(provider, policy),
    };
}

export default function ProviderConnectionForm({ connection, policy, onTest, onSave, disabled = false, matchConnectionId = false }) {
    const { t } = useLocale();
    const descriptionId = useId();
    const modelListId = useId();
    const allowed = Object.keys(providers).filter((provider) => isProviderAllowed(provider, policy));
    const [draft, setDraft] = useState(() => {
        const provider = allowed.includes(connection?.provider) ? connection.provider : allowed[0];
        return provider ? fieldsFor(provider, connection, policy) : null;
    });
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState(null);
    if (!allowed.length) return <p>{t("No AI providers are allowed by the current policy.")}</p>;
    const fields = draft && allowed.includes(draft.provider) ? draft : fieldsFor(allowed[0], connection, policy);
    const custom = !providers[fields.provider].baseUrl;
    const optionalKey = fields.provider === "VLLM_SELF_HOST";
    const suggestedModels = modelsForProvider(fields.provider, policy);
    const reusable = connection?.apiKeyConfigured && connection.provider === fields.provider &&
        connection.baseUrl === fields.baseUrl.trim().replace(/\/+$/, "") && (!matchConnectionId || connection.id === fields.id.trim());

    function edit(name, value) {
        setResult(null);
        setDraft({ ...fields, [name]: value });
    }

    async function submit(event) {
        event.preventDefault();
        if (busy || disabled) return;
        const input = event.currentTarget.elements.apiKey;
        const testing = event.nativeEvent.submitter?.value === "test";
        const payload = { ...fields, id: fields.id.trim(), baseUrl: fields.baseUrl.trim(), model: fields.model.trim(), apiKey: input.value.trim() };
        setBusy(true);
        setResult(null);
        try {
            if (testing) await onTest(payload);
            else {
                await onSave(payload);
                input.value = "";
            }
            setResult({ ok: true, message: testing ? "Connection verified" : "AI connection saved." });
        } catch (error) {
            if (!testing) input.value = "";
            const message = error.status === 429 ? "Too many connection checks. Try again in a minute."
                : error.status === 403 ? "This connection is blocked by the current policy."
                : "Could not verify the connection. Check the endpoint, model and API key, then try again.";
            setResult({ ok: false, message });
        } finally {
            setBusy(false);
        }
    }

    return <form className={styles.form} onSubmit={submit}>
        <fieldset className={styles.fields} disabled={busy || disabled} aria-label={t("AI connection")}>
            <fieldset className={styles.picker}>
                <legend>{t("Provider")}</legend>
                <div className={styles.options}>
                    {allowed.map((provider) => (
                        <label key={provider} className={styles.option}>
                            <input type="radio" name="provider" value={provider} checked={fields.provider === provider}
                                onChange={() => {
                                    setResult(null);
                                    setDraft(fieldsFor(provider, connection, policy));
                                }} />
                            <ProviderLogo provider={provider} size={26} />
                            {t(providers[provider].label)}
                            {fields.provider === provider && <Check size={15} aria-hidden="true" className={styles.check} />}
                        </label>
                    ))}
                </div>
            </fieldset>
            <div className={styles.inputs}>
                {custom && <label>{t("Provider name")}
                    <input required maxLength={80} value={fields.id} onChange={(event) => edit("id", event.target.value)} />
                </label>}
                <label>{t("API endpoint")}
                    <input type="url" maxLength={1024} readOnly={!custom} required value={fields.baseUrl} spellCheck={false}
                        onChange={(event) => edit("baseUrl", event.target.value)} />
                </label>
                <label>{t("Model ID")}
                    <input required maxLength={140} list={suggestedModels.length > 0 ? modelListId : undefined}
                        placeholder={t("Enter or select a model ID")} value={fields.model} spellCheck={false}
                        onChange={(event) => edit("model", event.target.value)} />
                    {suggestedModels.length > 0 && (
                        <datalist id={modelListId}>
                            {suggestedModels.map((model) => <option key={model} value={model} />)}
                        </datalist>
                    )}
                </label>
                <label>{t(optionalKey ? "API key (optional)" : "API key")}
                    <input key={fields.provider + ":" + fields.baseUrl} name="apiKey" type="password" required={!optionalKey && !reusable}
                        maxLength={4096} autoComplete="off" spellCheck={false} aria-describedby={reusable ? descriptionId : undefined}
                        onChange={() => setResult(null)} />
                </label>
            </div>
            {suggestedModels.length > 0 && (
                <div className={styles.modelPresets} role="group" aria-label={t("Suggested models")}>
                    <span className={styles.modelPresetsLabel}>{t("Suggested models")}:</span>
                    <div className={styles.modelChips}>
                        {suggestedModels.map((model) => (
                            <button
                                key={model}
                                type="button"
                                className={styles.modelChip}
                                aria-pressed={fields.model.trim() === model}
                                onClick={() => edit("model", model)}
                            >
                                {model}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            {reusable && <p id={descriptionId} className={styles.hint}>{t("Leave blank to keep the saved key for this endpoint.")}</p>}
            {custom && <p className={styles.hint}>{t("Use an OpenAI-compatible HTTPS endpoint that supports JSON chat responses.")}</p>}
            {!matchConnectionId && <p className={styles.hint}>{t("Connection checks send a sample without project data. Your provider may charge for each check.")}</p>}
            <div className={styles.actions}>
                <button type="submit" value="save" className={styles.save}><Save size={16} aria-hidden="true" />{t("Verify and save")}</button>
                <button type="submit" value="test"><Cable size={17} aria-hidden="true" />{t("Test connection")}</button>
            </div>
        </fieldset>
        {busy && <p role="status">{t("Checking…")}</p>}
        {result && <p role={result.ok ? "status" : "alert"}>{t(result.message)}</p>}
    </form>;
}
