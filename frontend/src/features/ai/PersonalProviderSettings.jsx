"use client";

import { useState } from "react";
import { apiFetch } from "../../lib/api-client";
import ProviderConnectionForm from "./ProviderConnectionForm";
import { isProviderAllowed, providers } from "./providers";
import { useLocale } from "../appearance/LocaleProvider";
import ProviderLogo from "./ProviderLogo";
import useResource from "../governance/useResource";
import { ResourceState } from "../governance/WorkflowState";
import styles from "./ProviderConnectionForm.module.css";

const path = "/api/v1/users/me/ai/provider";

export default function PersonalProviderSettings({ onChanged }) {
    const resource = useResource(path, { interval: 0 });
    return <ResourceState resource={resource}>
        {resource.data && <ConnectionSettings initial={resource.data} onChanged={onChanged} />}
    </ResourceState>;
}

function ConnectionSettings({ initial, onChanged }) {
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
            if (test) await apiFetch(path + "/test", { method: "POST", body: payload });
            else {
                setSettings(await apiFetch(path, { method: "PUT", body: payload }));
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
            await apiFetch(path, { method: "DELETE" });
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
