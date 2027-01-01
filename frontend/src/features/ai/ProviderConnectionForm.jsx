"use client";

import { Cable, Check, ChevronDown, Save } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "../appearance/LocaleProvider";
import ProviderLogo from "./ProviderLogo";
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

export default function ProviderConnectionForm({
    connection,
    policy,
    onTest,
    onSave,
    disabled = false,
    matchConnectionId = false,
    allowCustomName = false,
}) {
    const { t } = useLocale();
    const descriptionId = useId();
    const modelInputId = useId();
    const listboxId = useId();
    const comboboxRef = useRef(null);
    const allowed = Object.keys(providers).filter((provider) => isProviderAllowed(provider, policy));
    const [draft, setDraft] = useState(() => {
        const provider = allowed.includes(connection?.provider) ? connection.provider : allowed[0];
        return provider ? fieldsFor(provider, connection, policy) : null;
    });
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [filterMode, setFilterMode] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);

    useEffect(() => {
        if (!menuOpen) return;
        function handlePointerDown(event) {
            if (!comboboxRef.current?.contains(event.target)) {
                setMenuOpen(false);
                setFilterMode(false);
                setActiveIndex(-1);
            }
        }
        document.addEventListener("pointerdown", handlePointerDown);
        return () => document.removeEventListener("pointerdown", handlePointerDown);
    }, [menuOpen]);

    if (!allowed.length) return <p>{t("No AI providers are allowed by the current policy.")}</p>;
    const fields = draft && allowed.includes(draft.provider) ? draft : fieldsFor(allowed[0], connection, policy);
    const custom = !providers[fields.provider].baseUrl;
    const optionalKey = fields.provider === "VLLM_SELF_HOST";
    const catalogModels = modelsForProvider(fields.provider, policy);
    const trimmedQuery = fields.model.trim().toLowerCase();
    const visibleModels = filterMode && trimmedQuery
        ? catalogModels.filter((item) => item.toLowerCase().includes(trimmedQuery))
        : catalogModels;
    const showDropdown = menuOpen && visibleModels.length > 0 && !(busy || disabled);
    const reusable = connection?.apiKeyConfigured && connection.provider === fields.provider &&
        connection.baseUrl === fields.baseUrl.trim().replace(/\/+$/, "") && (!matchConnectionId || connection.id === fields.id.trim());

    function edit(name, value) {
        setResult(null);
        setDraft({ ...fields, [name]: value });
    }

    function selectModel(model) {
        edit("model", model);
        setMenuOpen(false);
        setFilterMode(false);
        setActiveIndex(-1);
    }

    function handleModelKeyDown(event) {
        if (!catalogModels.length) return;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            if (!showDropdown) {
                setFilterMode(false);
                setMenuOpen(true);
                const idx = catalogModels.indexOf(fields.model.trim());
                setActiveIndex(idx >= 0 ? idx : 0);
            } else {
                setActiveIndex((prev) => (prev + 1) % visibleModels.length);
            }
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            if (!showDropdown) {
                setFilterMode(false);
                setMenuOpen(true);
                const idx = catalogModels.indexOf(fields.model.trim());
                setActiveIndex(idx >= 0 ? idx : catalogModels.length - 1);
            } else {
                setActiveIndex((prev) => (prev <= 0 ? visibleModels.length - 1 : prev - 1));
            }
        } else if (event.key === "Enter" && showDropdown && activeIndex >= 0 && activeIndex < visibleModels.length) {
            event.preventDefault();
            selectModel(visibleModels[activeIndex]);
        } else if (event.key === "Escape" && menuOpen) {
            event.preventDefault();
            setMenuOpen(false);
            setFilterMode(false);
            setActiveIndex(-1);
        } else if (event.key === "Tab" && menuOpen) {
            setMenuOpen(false);
            setFilterMode(false);
            setActiveIndex(-1);
        }
    }

    async function submit(event) {
        event.preventDefault();
        if (busy || disabled) return;
        setMenuOpen(false);
        setFilterMode(false);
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
                                    setMenuOpen(false);
                                    setFilterMode(false);
                                    setActiveIndex(-1);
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
                {(custom || allowCustomName) && <label>{t("Provider name")}
                    <input required maxLength={80} value={fields.id} onChange={(event) => edit("id", event.target.value)} />
                </label>}
                <label>{t("API endpoint")}
                    <input type="url" maxLength={1024} readOnly={!custom} required value={fields.baseUrl} spellCheck={false}
                        onChange={(event) => edit("baseUrl", event.target.value)} />
                </label>
                <div className={styles.field} ref={comboboxRef}>
                    <label htmlFor={modelInputId}>{t("Model ID")}</label>
                    <div className={styles.combobox} data-has-toggle={catalogModels.length > 0}>
                        <input
                            id={modelInputId}
                            type="text"
                            required
                            maxLength={140}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder={t("Enter or select a model ID")}
                            value={fields.model}
                            aria-expanded={catalogModels.length > 0 ? showDropdown : undefined}
                            aria-controls={showDropdown ? listboxId : undefined}
                            aria-autocomplete={catalogModels.length > 0 ? "list" : undefined}
                            onClick={() => {
                                if (catalogModels.length > 0) {
                                    setFilterMode(false);
                                    setMenuOpen(true);
                                }
                            }}
                            onChange={(event) => {
                                edit("model", event.target.value);
                                if (menuOpen) {
                                    setFilterMode(true);
                                    setActiveIndex(-1);
                                }
                            }}
                            onKeyDown={handleModelKeyDown}
                        />
                        {catalogModels.length > 0 && (
                            <button
                                type="button"
                                className={styles.comboboxToggle}
                                data-open={showDropdown}
                                aria-label={t("Toggle model list")}
                                aria-expanded={showDropdown}
                                tabIndex={-1}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => {
                                    const next = !showDropdown;
                                    setFilterMode(false);
                                    setMenuOpen(next);
                                    setActiveIndex(-1);
                                }}
                            >
                                <ChevronDown size={16} aria-hidden="true" />
                            </button>
                        )}
                        {showDropdown && (
                            <ul
                                id={listboxId}
                                role="listbox"
                                aria-label={t("Model list")}
                                className={styles.comboboxMenu}
                            >
                                {visibleModels.map((model, index) => {
                                    const selected = fields.model.trim() === model;
                                    return (
                                        <li
                                            key={model}
                                            role="option"
                                            aria-selected={selected}
                                            data-highlighted={index === activeIndex}
                                            className={styles.comboboxOption}
                                            onMouseDown={(event) => event.preventDefault()}
                                            onMouseEnter={() => setActiveIndex(index)}
                                            onClick={() => selectModel(model)}
                                        >
                                            <span>{model}</span>
                                            {selected && <Check size={14} aria-hidden="true" className={styles.comboboxCheck} />}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </div>
                <label>{t(optionalKey ? "API key (optional)" : "API key")}
                    <input key={fields.provider + ":" + fields.baseUrl} name="apiKey" type="password" required={!optionalKey && !reusable}
                        maxLength={4096} autoComplete="off" spellCheck={false} aria-describedby={reusable ? descriptionId : undefined}
                        onChange={() => setResult(null)} />
                </label>
            </div>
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
