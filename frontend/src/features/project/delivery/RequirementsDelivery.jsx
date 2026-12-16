"use client";

import { useCallback, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status,
    Submit, TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { displayDate } from "./delivery-model";
import styles from "./Delivery.module.css";

export default function RequirementsDelivery({ api, access, initialTab }) {
    const { t } = useLocale();
    const [tab, setTab] = useState(initialTab);
    const canManageChanges = access.pm || access.po;
    const showChanges = canManageChanges && tab === "Change Requests";
    return (
        <>
            <SectionHeader title="Requirements" />
            {canManageChanges && <nav className={styles.toolbar} aria-label={t("Requirements views")}>
                {["Requirements", "Change Requests"].map((name) => (
                    <button key={name} type="button" className={styles.button} aria-pressed={tab === name}
                        onClick={() => setTab(name)}>{t(name)}</button>
                ))}
            </nav>}
            {showChanges ? <ChangeRequests api={api} /> : <Requirements api={api} access={access} />}
        </>
    );
}

function Requirements({ api, access }) {
    const { t } = useLocale();
    const [mode, setMode] = useState(null);
    const [selectedId, setSelectedId] = useState(null);
    const action = useDeliveryAction();
    const data = useDeliveryData(api.requirements, action.revision);

    return (
        <>
            {(access.pm || access.po || access.ba) && <div className={styles.toolbar}><button type="button" className={styles.primary}
                onClick={() => { setSelectedId(null); setMode("create"); }}>{t("New requirement")}</button></div>}
            <ActionFeedback action={action} />
            <DataView result={data} noun="requirements">
                {(items) => (
                    <div className={styles.columns}>
                        {items.length ? (
                            <section className={styles.panel} aria-label={t("Requirements list")}>
                                <ul className={styles.list}>
                                    {items.map((item) => (
                                        <li key={item.id}>
                                            <button type="button" className={styles.rowButton} aria-pressed={selectedId === item.id}
                                                onClick={() => { setSelectedId(item.id); setMode(null); }}>
                                                <span><span className={styles.identity}>{item.code}</span>{item.title}</span>
                                                <Status value={item.status} />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ) : <NoRecords title="No requirements yet" />}
                        {mode === "create" ? <RequirementForm items={items} action={action}
                            onCancel={() => setMode(null)} submit={async (fields) => {
                                let created;
                                if (await action.run(async () => { created = await api.createRequirement(fields); }, "Requirement created.")) {
                                    setSelectedId(created.id);
                                    setMode(null);
                                }
                            }} />
                            : selectedId && <RequirementDetail key={selectedId} id={selectedId} items={items}
                                api={api} access={access} action={action} editing={mode === "edit"} setMode={setMode} />}
                    </div>
                )}
            </DataView>
        </>
    );
}

function RequirementDetail({ id, items, api, access, action, editing, setMode }) {
    const { locale, t } = useLocale();
    const load = useCallback((signal) => api.requirement(id, signal), [api, id]);
    const data = useDeliveryData(load, action.revision, editing);
    return (
        <DataView result={data} noun="requirement details">
            {(item) => editing ? (
                <RequirementForm key={item.version} item={item} action={action} onCancel={() => setMode(null)}
                    submit={async (fields) => {
                        if (await action.run(() => api.updateRequirement(item, fields), "Draft version saved.")) setMode(null);
                    }} />
            ) : (
                <section className={styles.panel} aria-label={t("Requirement details")}>
                    <h2>{item.title}</h2>
                    <div className={styles.toolbar}><span className={styles.identity}>{item.code}</span><Status value={item.status} /></div>
                    {item.description && <p className={styles.text}>{item.description}</p>}
                    {item.acceptanceSummary && <><h3>{t("Acceptance summary")}</h3><p className={styles.text}>{item.acceptanceSummary}</p></>}
                    {item.parentRequirementId && <p className={styles.subtle}>{t("Parent requirement")} {items.find(({ id }) => id === item.parentRequirementId)?.code}</p>}
                    {(access.pm || access.po || access.ba) && (
                        <div className={styles.actions}>
                            <button type="button" className={styles.button} disabled={action.pending} onClick={() => setMode("edit")}>{t("Edit requirement")}</button>
                            {(access.pm || access.po) && item.status === "DRAFT" && <button type="button" className={styles.primary} disabled={action.pending}
                                onClick={() => action.run(() => api.approveRequirement(item.id), "Requirement approved.")}>{t("Approve requirement")}</button>}
                        </div>
                    )}
                    {item.versions?.length > 0 && (
                        <div>
                            <h3>{t("Version history")}</h3>
                            <ol className={styles.history}>
                                {item.versions.map((version) => (
                                    <li key={version.id}>
                                        <details>
                                            <summary>{t("Version {version}", { version: version.versionNo })} · {t(version.approvedAt ? "Approved" : "Draft")} · {displayDate(version.createdAt, locale)}</summary>
                                            {version.changeReason && <p className={styles.subtle}>{version.changeReason}</p>}
                                            {version.description && <p className={styles.text}>{version.description}</p>}
                                            {version.acceptanceSummary && <p className={styles.text}>{version.acceptanceSummary}</p>}
                                        </details>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    )}
                </section>
            )}
        </DataView>
    );
}

function RequirementForm({ item, items = [], action, onCancel, submit }) {
    const { t } = useLocale();
    return (
        <form className={styles.panel} aria-busy={action.pending} onSubmit={(event) => {
            const { parentRequirementId, ...fields } = formValues(event);
            if (!fields.title) return;
            submit({ ...fields, parentRequirementId: parentRequirementId || undefined });
        }}>
            <h2>{t(item ? "Edit requirement" : "New requirement")}</h2>
            <Field label="Title" name="title" defaultValue={item?.title} maxLength={220} required />
            <label className={styles.field}>{t("Description")}<textarea name="description" rows={4} defaultValue={item?.description} /></label>
            <label className={styles.field}>{t("Acceptance summary")}<textarea name="acceptanceSummary" rows={3} defaultValue={item?.acceptanceSummary} /></label>
            {item ? <label className={styles.field}>{t("Reason for revision")}<input name="changeReason" /></label>
                : items.length > 0 && (
                    <label className={styles.field}>{t("Parent requirement")}
                        <select name="parentRequirementId"><option value="">{t("None")}</option>
                            {items.map((parent) => <option key={parent.id} value={parent.id}>{parent.code} {parent.title}</option>)}
                        </select>
                    </label>
                )}
            <div className={styles.actions}>
                <Submit pending={action.pending}>{item ? "Save draft version" : "Create requirement"}</Submit>
                <button className={styles.button} type="button" disabled={action.pending} onClick={onCancel}>{t("Cancel")}</button>
            </div>
        </form>
    );
}

function ChangeRequests({ api }) {
    const { t } = useLocale();
    const action = useDeliveryAction();
    const data = useDeliveryData(api.changeRequests, action.revision);
    const requirements = useDeliveryData(api.requirements);
    const [selected, setSelected] = useState(null);
    const [creating, setCreating] = useState(false);
    return (
        <>
            <div className={styles.toolbar}><button type="button" className={styles.primary}
                onClick={() => { setCreating(true); setSelected(null); }}>{t("New change request")}</button></div>
            <ActionFeedback action={action} />
            <DataView result={data} noun="change requests">
                {(items) => {
                    const request = items.find(({ id }) => id === selected);
                    return (
                        <div className={styles.columns}>
                            {items.length ? (
                                <section className={styles.panel} aria-label={t("Change requests")}>
                                    <ul className={styles.list}>
                                        {items.map((item) => <li key={item.id}>
                                            <button className={styles.rowButton} type="button" aria-pressed={selected === item.id}
                                                onClick={() => { setSelected(item.id); setCreating(false); }}>
                                                <span><span className={styles.identity}>{item.code}</span>{item.title}</span>
                                                <Status value={item.changeRequestStatus} />
                                            </button>
                                        </li>)}
                                    </ul>
                                </section>
                            ) : <NoRecords title="No change requests yet" />}
                            {creating ? (
                                <DataView result={requirements} noun="requirements">
                                    {(targets) => <form className={styles.panel} onSubmit={async (event) => {
                                        const { targetRequirementId, ...fields } = formValues(event);
                                        if (!fields.title) return;
                                        let accepted;
                                        if (await action.run(async () => {
                                            accepted = await api.createChangeRequest({ ...fields, targetRequirementId: targetRequirementId || undefined });
                                        }, "Change request created.")) {
                                            setSelected(accepted.id);
                                            setCreating(false);
                                        }
                                    }}>
                                        <h2>{t("New change request")}</h2>
                                        <Field label="Title" name="title" maxLength={220} required />
                                        <TextField label="Description" name="description" />
                                        <Choice label="Target requirement" name="targetRequirementId">
                                            <option value="">{t("None")}</option>
                                            {targets.map((target) => <option key={target.id} value={target.id}>{target.code} {target.title}</option>)}
                                        </Choice>
                                        <div className={styles.actions}>
                                            <Submit pending={action.pending}>Create change request</Submit>
                                            <button type="button" disabled={action.pending} className={styles.button} onClick={() => setCreating(false)}>{t("Cancel")}</button>
                                        </div>
                                    </form>}
                                </DataView>
                            ) : request && (
                                <section className={styles.panel} aria-label={t("Change request details")}>
                                    <h2>{request.title}</h2>
                                    <Status value={request.changeRequestStatus} />
                                    {request.description && <p className={styles.text}>{request.description}</p>}
                                    {request.targetRequirementId && <p className={styles.subtle}>
                                        {t("Target requirement")} {requirements.value?.find(({ id }) => id === request.targetRequirementId)?.code ?? t("unavailable")}
                                    </p>}
                                    {request.decisionReason && <p className={styles.text}>{request.decisionReason}</p>}
                                    {request.proposalId && <p className={styles.subtle}>{t("A draft planning proposal was created.")}</p>}
                                    {request.changeRequestStatus === "PENDING" && (
                                        <form className={styles.fields} key={request.id} onSubmit={(event) => {
                                            const fields = formValues(event);
                                            action.run(() => api.decideChangeRequest(request, fields), "Decision saved.");
                                        }}>
                                            <Choice label="Decision" name="decision" required defaultValue="">
                                                <option value="" disabled>{t("Choose decision")}</option>
                                                <option value="APPROVED">{t("Approve")}</option><option value="REJECTED">{t("Reject")}</option>
                                                <option value="DEFERRED">{t("Defer")}</option>
                                            </Choice>
                                            <TextField label="Decision reason" name="decisionReason" />
                                            <Submit pending={action.pending}>Save decision</Submit>
                                        </form>
                                    )}
                                </section>
                            )}
                        </div>
                    );
                }}
            </DataView>
        </>
    );
}
