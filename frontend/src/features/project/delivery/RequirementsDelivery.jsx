"use client";

import { useCallback, useState } from "react";
import EdgeDetailDrawer, { EdgeDetailStage } from "../../../components/ui/EdgeDetailDrawer";
import { useLocale } from "../../appearance/LocaleProvider";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status,
    Submit, TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { displayDate } from "./delivery-model";
import ProjectAIAction from "../ai/ProjectAIAction";
import RequirementPlanReview from "../ai/RequirementPlanReview";
import styles from "./Delivery.module.css";

export default function RequirementsDelivery({ api, access, initialTab }) {
    const { t } = useLocale();
    const [tab, setTab] = useState(initialTab);
    const canManageChanges = access.pm || access.po;
    const showChanges = canManageChanges && tab === "Change Requests";
    const switcher = canManageChanges && (
        <nav className={styles.toolbar} aria-label={t("Requirements views")}>
            {["Requirements", "Change Requests"].map((name) => (
                <button key={name} type="button" className={styles.button} aria-pressed={tab === name}
                    onClick={() => setTab(name)}>{t(name)}</button>
            ))}
        </nav>
    );
    return showChanges
        ? <ChangeRequests api={api} switcher={switcher} />
        : <Requirements api={api} access={access} switcher={switcher} />;
}

function Requirements({ api, access, switcher }) {
    const { t } = useLocale();
    const [mode, setMode] = useState(null);
    const [selectedId, setSelectedId] = useState(null);
    const action = useDeliveryAction();
    const data = useDeliveryData(api.requirements, action.revision);
    const drawerOpen = Boolean(mode === "create" || selectedId);

    function closeDrawer() {
        setSelectedId(null);
        setMode(null);
    }

    return (
        <EdgeDetailStage open={drawerOpen}>
            <SectionHeader title="Requirements">
                {(access.pm || access.po || access.ba) && (
                    <button type="button" className={styles.primary}
                        onClick={() => { setSelectedId(null); setMode("create"); }}>{t("New requirement")}</button>
                )}
            </SectionHeader>
            {switcher}
            <ActionFeedback action={action} />
            <DataView result={data} noun="requirements">
                {(items) => {
                    const selectedItem = items.find((entry) => entry.id === selectedId);
                    const detailPane = mode === "create"
                        ? <RequirementForm items={items} action={action}
                            onCancel={closeDrawer} submit={async (fields) => {
                                let created;
                                if (await action.run(async () => { created = await api.createRequirement(fields); }, "Requirement created.")) {
                                    setSelectedId(created.id);
                                    setMode(null);
                                }
                            }} />
                        : selectedId && <RequirementDetail key={selectedId} id={selectedId} items={items}
                            api={api} access={access} action={action} editing={mode === "edit"} setMode={setMode} />;
                    return (
                        <>
                            <div className={styles.columns}>
                                {items.length ? (
                                    <section className={styles.panel} aria-label={t("Requirements list")}>
                                        <ul className={styles.list}>
                                            {items.map((item) => (
                                                <li key={item.id}>
                                                    <button type="button" className={styles.rowButton} aria-pressed={selectedId === item.id}
                                                        onClick={() => {
                                                            if (selectedId === item.id && mode !== "create") closeDrawer();
                                                            else { setSelectedId(item.id); setMode(null); }
                                                        }}>
                                                        <span><span className={styles.identity}>{item.code}</span>{item.title}</span>
                                                        <Status value={item.status} />
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                ) : <NoRecords title="No requirements yet" />}
                            </div>
                            <EdgeDetailDrawer
                                open={Boolean(detailPane)}
                                onClose={closeDrawer}
                                badge={mode === "create" ? t("Create") : (selectedItem?.code || t("Requirement"))}
                                caption={t(mode === "create" ? "New requirement" : "Requirement details")}
                                ariaLabel="Requirement details panel"
                            >
                                {detailPane}
                            </EdgeDetailDrawer>
                        </>
                    );
                }}
            </DataView>
        </EdgeDetailStage>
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
                    <div className={styles.detailHeaderCard}>
                        <h2>{item.title}</h2>
                        <div className={styles.toolbar}><span className={styles.identity}>{item.code}</span><Status value={item.status} /></div>
                    </div>
                    {(item.description || item.parentRequirementId) && (
                        <div className={styles.detailCard}>
                            {item.description && <p className={styles.text}>{item.description}</p>}
                            {item.parentRequirementId && <p className={styles.subtle}>{t("Parent requirement")} {items.find(({ id }) => id === item.parentRequirementId)?.code}</p>}
                        </div>
                    )}
                    {item.acceptanceSummary && <div className={styles.detailCard}><h3>{t("Acceptance summary")}</h3><p className={styles.text}>{item.acceptanceSummary}</p></div>}
                    {access.pm && item.kind === "REQUIREMENT" && !["ARCHIVED", "REJECTED"].includes(item.status) && (
                        <ProjectAIAction key={item.version} scope={api.scope} type="REQUIREMENT_PLAN" targetId={item.id}
                            renderActions={(job, close) => (
                                <RequirementPlanReview key={job.id} scope={api.scope} job={job} close={close} />
                            )} />
                    )}
                    {(access.pm || access.po || access.ba) && (
                        <div className={styles.actions}>
                            <button type="button" className={styles.button} disabled={action.pending} onClick={() => setMode("edit")}>{t("Edit requirement")}</button>
                            {(access.pm || access.po) && item.status === "DRAFT" && <button type="button" className={styles.primary} disabled={action.pending}
                                onClick={() => action.run(() => api.approveRequirement(item.id), "Requirement approved.")}>{t("Approve requirement")}</button>}
                        </div>
                    )}
                    {item.versions?.length > 0 && (
                        <section className={styles.fields}>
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
                        </section>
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

function ChangeRequests({ api, switcher }) {
    const { t } = useLocale();
    const action = useDeliveryAction();
    const data = useDeliveryData(api.changeRequests, action.revision);
    const requirements = useDeliveryData(api.requirements);
    const [selected, setSelected] = useState(null);
    const [creating, setCreating] = useState(false);

    function closeDrawer() {
        setSelected(null);
        setCreating(false);
    }

    return (
        <EdgeDetailStage open={Boolean(creating || selected)}>
            <SectionHeader title="Requirements">
                <button type="button" className={styles.primary}
                    onClick={() => { setCreating(true); setSelected(null); }}>{t("New change request")}</button>
            </SectionHeader>
            {switcher}
            <ActionFeedback action={action} />
            <DataView result={data} noun="change requests">
                {(items) => {
                    const request = items.find(({ id }) => id === selected);
                    const detailPane = creating ? (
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
                                    <button type="button" disabled={action.pending} className={styles.button} onClick={closeDrawer}>{t("Cancel")}</button>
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
                    );

                    return (
                        <>
                            <div className={styles.columns}>
                                {items.length ? (
                                    <section className={styles.panel} aria-label={t("Change requests")}>
                                        <ul className={styles.list}>
                                            {items.map((item) => <li key={item.id}>
                                                <button className={styles.rowButton} type="button" aria-pressed={selected === item.id}
                                                    onClick={() => {
                                                        if (selected === item.id && !creating) closeDrawer();
                                                        else { setSelected(item.id); setCreating(false); }
                                                    }}>
                                                    <span><span className={styles.identity}>{item.code}</span>{item.title}</span>
                                                    <Status value={item.changeRequestStatus} />
                                                </button>
                                            </li>)}
                                        </ul>
                                    </section>
                                ) : <NoRecords title="No change requests yet" />}
                            </div>
                            <EdgeDetailDrawer
                                open={Boolean(detailPane)}
                                onClose={closeDrawer}
                                badge={creating ? t("Create") : (request?.code || t("Change Requests"))}
                                caption={t(creating ? "New change request" : "Change request details")}
                                ariaLabel="Change request details panel"
                            >
                                {detailPane}
                            </EdgeDetailDrawer>
                        </>
                    );
                }}
            </DataView>
        </EdgeDetailStage>
    );
}
