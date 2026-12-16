"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import LoadingState from "../../../components/ui/LoadingState";
import { enumLabel, toolsRead } from "./tools-api.js";
import styles from "./Tools.module.css";

export function ToolsHeading({ title, description, actions }) {
    const { t } = useLocale();
    return (
        <header className={styles.heading}>
            <div><h1>{t(title)}</h1>{description && <p>{t(description)}</p>}</div>
            {actions && <div className={styles.actions}>{actions}</div>}
        </header>
    );
}

export function useToolsResource(scope, path, options) {
    const load = useCallback((signal) => toolsRead(scope, path, signal), [scope, path]);
    const { reload, ...resource } = useRefreshableResource(path ? load : null, options);
    return { ...resource, refresh: reload };
}

export function useToolsAction() {
    const inFlight = useRef(null);
    const [state, setState] = useState({});

    useEffect(() => () => {
        inFlight.current?.abort();
        inFlight.current = null;
    }, []);

    function clear() {
        if (!inFlight.current) setState({});
    }

    async function run(operation, onSuccess, onError) {
        if (inFlight.current) return;
        const controller = new AbortController();
        inFlight.current = controller;
        setState({ pending: true });
        try {
            const result = await operation(controller.signal);
            if (!controller.signal.aborted) {
                setState({});
                onSuccess?.(result);
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                setState({ error });
                onError?.(error);
            }
        } finally {
            if (inFlight.current === controller) inFlight.current = null;
        }
    }
    return { ...state, run, clear };
}

function describeError(error, fallback) {
    if (error.code === "GITHUB_API_UNAVAILABLE") return "GitHub sync is unavailable. Check the GitHub App configuration before trying again.";
    switch (error.status) {
        case 400: return "Review the details and try again.";
        case 401: return "Your session has expired. Sign in to continue.";
        case 403: return "Your current access does not allow this request.";
        case 404: return "This record is no longer available.";
        case 409: return "The current project state conflicts with this request. Refresh the list before trying again.";
        case 429: return error.retryAfterSeconds > 0
            ? `Too many requests. Try again in ${error.retryAfterSeconds} seconds.`
            : "Too many requests. Wait briefly before trying again.";
        default: return fallback;
    }
}

export function ToolsActionError({ error, fallback }) {
    const { t, translateError } = useLocale();
    if (!error) return null;
    if (error.status === 429 && error.retryAfterSeconds > 0) {
        return <p className={styles.error} role="alert">{t("Too many requests. Try again in {seconds} seconds.", { seconds: error.retryAfterSeconds })}</p>;
    }
    const text = error.status === 400 || error.status === 401 || error.status === 403 || error.status === 404 || error.status === 409 || error.status === 429 || error.code === "GITHUB_API_UNAVAILABLE"
        ? t(describeError(error, fallback))
        : translateError(describeError(error, t(fallback)));
    return <p className={styles.error} role="alert">{text}</p>;
}

export function ToolsResource({ resource, label, children }) {
    const { t } = useLocale();
    if (resource.loading) return <LoadingState variant="inline" label={t("Loading {noun}…", { noun: t(label) })} />;
    if (resource.error) {
        const status = resource.error.status;
        const retry = status === 0 || status === 408 || status === 409 || status === 429 || status >= 500;
        const fallback = "Check your connection and try again.";
        const message = status === 429 && resource.error.retryAfterSeconds > 0
            ? t("Too many requests. Try again in {seconds} seconds.", { seconds: resource.error.retryAfterSeconds })
            : t(describeError(resource.error, fallback));
        return (
            <ErrorState
                compact
                headingLevel="h3"
                title={status === 403 ? t("Access denied") : t("Could not load {noun}", { noun: t(label) })}
                message={message}
                onRetry={retry ? resource.refresh : undefined}
            />
        );
    }
    return children(resource.data);
}

export function ToolsDenied() {
    const { t } = useLocale();
    return <EmptyState compact title={t("Project access required")} description={t("This page is available to internal project members.")} />;
}

export function ToolsStatus({ value, tone }) {
    const { t } = useLocale();
    const label = tone || ({
        APPROVED: "good", PUBLISHED: "good", PASSED: "good", SUCCESS: "good", PASS: "good",
        FAILED: "bad", FAIL: "bad", FAILURE: "bad", CHANGES_REQUESTED: "bad", REQUIRES_CHANGES: "bad",
        TIMED_OUT: "bad", ACTION_REQUIRED: "bad", STARTUP_FAILURE: "bad",
        PENDING: "warn", PENDING_EVIDENCE: "warn", IN_PROGRESS: "warn", RUNNING: "warn", QUEUED: "warn",
        STALE: "warn", STALE_EVIDENCE: "warn", UNAVAILABLE: "warn",
    }[value] ?? "neutral");
    return <span className={styles.status} data-tone={label}>{t(enumLabel(value))}</span>;
}

function structuredLabel(key) {
    return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll("_", " ");
}

export function StructuredValue({ value }) {
    const { t } = useLocale();
    if (value == null) return <span>{t("Unavailable")}</span>;
    if (typeof value === "boolean") return t(value ? "Yes" : "No");
    if (typeof value === "number" || typeof value === "string") {
        return <span className={styles.textValue}>{value}</span>;
    }
    if (Array.isArray(value)) {
        return value.length ? (
            <ul className={styles.dataList}>{value.map((item, index) => <li key={index}><StructuredValue value={item} /></li>)}</ul>
        ) : <span>{t("No entries")}</span>;
    }
    const properties = Object.entries(value);
    return properties.length ? (
        <dl className={styles.data}>
            {properties.map(([key, child]) => (
                <div key={key}><dt>{structuredLabel(key)}</dt><dd><StructuredValue value={child} /></dd></div>
            ))}
        </dl>
    ) : <span>{t("No entries")}</span>;
}
