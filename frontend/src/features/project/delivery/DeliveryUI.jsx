"use client";

import { useEffect, useState } from "react";
import LoadingState from "../../../components/ui/LoadingState";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import { formatUiError } from "../../../components/ui/uiStateHelpers";
import { useLocale } from "../../appearance/LocaleProvider";
import { label } from "./delivery-model";
import styles from "./Delivery.module.css";

export function useDeliveryData(load, refresh = 0) {
    const [result, setResult] = useState(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let active = true;
        load().then(
            (value) => { if (active) setResult({ load, refresh, attempt, value }); },
            (error) => { if (active) setResult({ load, refresh, attempt, error }); },
        );
        return () => { active = false; };
    }, [load, refresh, attempt]);

    const current = result?.load === load && result.refresh === refresh && result.attempt === attempt;
    return {
        value: current ? result.value : undefined,
        error: current ? result.error : undefined,
        loading: !current,
        retry: () => setAttempt((previous) => previous + 1),
    };
}

export function useDeliveryAction() {
    const [revision, setRevision] = useState(0);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState(null);
    const [message, setMessage] = useState("");

    async function run(operation, successMessage) {
        if (pending) return false;
        setPending(true);
        setError(null);
        setMessage("");
        try {
            await operation();
            setMessage(successMessage);
            setRevision((previous) => previous + 1);
            return true;
        } catch (failure) {
            setError(failure);
            if (failure.status === 409) setRevision((previous) => previous + 1);
            return false;
        } finally {
            setPending(false);
        }
    }

    return { revision, pending, error, message, run };
}

export function DataView({ result, noun, children }) {
    const { t } = useLocale();
    if (result.loading) return <LoadingState variant="list" label={t("Loading {resource}…", { resource: t(noun) })} />;
    if (result.error) {
        const { title, message, code } = formatUiError(result.error, t("Unable to load {resource}.", { resource: t(noun) }));
        return <ErrorState title={t(title)} message={t(message)} code={code} retryLabel={t("Try again")}
            onRetry={result.error.status === 403 ? undefined : result.retry} />;
    }
    return children(result.value);
}

export function ActionFeedback({ action }) {
    const { t } = useLocale();
    if (action.error) {
        const { title, message, code } = formatUiError(action.error);
        return <ErrorState compact title={t(title)} message={t(message)} code={code} />;
    }
    return <p className={styles.feedback} role="status">{t(action.message)}</p>;
}

export function SectionHeader({ title, children }) {
    const { t } = useLocale();
    return <header className={styles.heading}><h1>{t(title)}</h1>{children}</header>;
}

export function NoRecords({ title, description }) {
    const { t } = useLocale();
    return <EmptyState compact title={t(title)} description={t(description)} />;
}

export function Status({ value }) {
    const { t } = useLocale();
    return <span className={styles.status} data-state={value}>{t(label(value))}</span>;
}

export function Field({ label, children, ...props }) {
    const { t } = useLocale();
    return <label className={styles.field}>{t(label)}<input {...props} /></label>;
}

export function TextField({ label, ...props }) {
    const { t } = useLocale();
    return <label className={styles.field}>{t(label)}<textarea rows={3} {...props} /></label>;
}

export function Choice({ label, children, ...props }) {
    const { t } = useLocale();
    return <label className={styles.field}>{t(label)}<select {...props}>{children}</select></label>;
}

export function Submit({ children, pending }) {
    const { t } = useLocale();
    const caption = typeof children === "string" ? t(children) : children;
    return <button type="submit" className={styles.primary} disabled={pending}>{pending ? t("Saving…") : caption}</button>;
}

export function formValues(event) {
    event.preventDefault();
    return Object.fromEntries(Array.from(new FormData(event.currentTarget), ([key, value]) => [key, value.trim()]));
}
