"use client";

import { useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import useRefreshableResource from "../../../hooks/useRefreshableResource";
import LoadingState from "../../../components/ui/LoadingState";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import { formatUiError } from "../../../components/ui/uiStateHelpers";
import { label } from "./delivery-model";
import styles from "./Delivery.module.css";

export function useDeliveryData(load, revision = 0, paused = false) {
    const { data, reload, ...resource } = useRefreshableResource(load, { revision, paused });
    return { ...resource, value: data, retry: reload };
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
    if (result.loading) return <LoadingState variant="list" label={t("Loading {noun}…", { noun: t(noun) })} />;
    if (result.error) return <ErrorState {...formatUiError(result.error, t("Unable to load {noun}.", { noun: t(noun) }))}
        onRetry={result.error.status === 403 ? undefined : result.retry} />;
    return children(result.value);
}

export function ActionFeedback({ action }) {
    const { t } = useLocale();
    if (action.error) return <ErrorState compact {...formatUiError(action.error)} />;
    return <p className={styles.feedback} role="status">{t(action.message)}</p>;
}

export function SectionHeader({ title, children }) {
    const { t } = useLocale();
    return <header className={styles.heading}><h1>{t(title)}</h1>{children}</header>;
}

export function NoRecords({ title, description }) {
    return <EmptyState compact title={title} description={description} />;
}

export function Status({ value }) {
    const { t } = useLocale();
    return <span className={styles.status} data-state={value}>{t(label(value))}</span>;
}

export function Field({ label, children, ...props }) {
    const { t } = useLocale();
    return <label className={styles.field}>{t(label)}{children}<input {...props} /></label>;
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
    return <button type="submit" className={styles.primary} disabled={pending}>{pending ? t("Saving…") : typeof children === "string" ? t(children) : children}</button>;
}

export function formValues(event) {
    event.preventDefault();
    return Object.fromEntries(Array.from(new FormData(event.currentTarget), ([key, value]) => [key, value.trim()]));
}
