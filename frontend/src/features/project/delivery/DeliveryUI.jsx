"use client";

import { useEffect, useState } from "react";
import LoadingState from "../../../components/ui/LoadingState";
import EmptyState from "../../../components/ui/EmptyState";
import ErrorState from "../../../components/ui/ErrorState";
import { formatUiError } from "../../../components/ui/uiStateHelpers";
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
    if (result.loading) return <LoadingState variant="list" label={`Loading ${noun}…`} />;
    if (result.error) return <ErrorState {...formatUiError(result.error, `Unable to load ${noun}.`)}
        onRetry={result.error.status === 403 ? undefined : result.retry} />;
    return children(result.value);
}

export function ActionFeedback({ action }) {
    if (action.error) return <ErrorState compact {...formatUiError(action.error)} />;
    return <p className={styles.feedback} role="status">{action.message}</p>;
}

export function SectionHeader({ title, children }) {
    return <header className={styles.heading}><h1>{title}</h1>{children}</header>;
}

export function NoRecords({ title, description }) {
    return <EmptyState compact title={title} description={description} />;
}

export function Status({ value }) {
    return <span className={styles.status} data-state={value}>{label(value)}</span>;
}

export function Field({ label, children, ...props }) {
    return <label className={styles.field}>{label}<input {...props} /></label>;
}

export function TextField({ label, ...props }) {
    return <label className={styles.field}>{label}<textarea rows={3} {...props} /></label>;
}

export function Choice({ label, children, ...props }) {
    return <label className={styles.field}>{label}<select {...props}>{children}</select></label>;
}

export function Submit({ children, pending }) {
    return <button type="submit" className={styles.primary} disabled={pending}>{pending ? "Saving…" : children}</button>;
}

export function formValues(event) {
    event.preventDefault();
    return Object.fromEntries(Array.from(new FormData(event.currentTarget), ([key, value]) => [key, value.trim()]));
}
