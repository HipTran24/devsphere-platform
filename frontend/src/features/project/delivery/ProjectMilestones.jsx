"use client";

import { useMemo, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { useAuth } from "../../auth/components/AuthProvider";
import {
    ActionFeedback, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { displayDate } from "./delivery-model";
import { hasMilestoneVersion, isEditableMilestone, projectMilestoneApi } from "./milestone-api";
import styles from "./Delivery.module.css";

export default function ProjectMilestones({ workspaceId, projectId, userId, roles = [] }) {
    const { session } = useAuth();
    const api = useMemo(() => projectMilestoneApi(workspaceId, projectId), [workspaceId, projectId]);
    const allowed = session?.isReal && session.user.id === userId && workspaceId && projectId && roles.includes("PM");

    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <SectionHeader title="Milestones" />
            {allowed ? <MilestoneWorkspace key={JSON.stringify([userId, workspaceId, projectId])} api={api} />
                : <NoRecords title="Milestone preparation is unavailable" description="An active project manager can prepare and publish milestones." />}
        </main>
    );
}

function MilestoneWorkspace({ api }) {
    const { locale, t } = useLocale();
    const action = useDeliveryAction();
    const [selected, setSelected] = useState(null);
    const [mode, setMode] = useState(null);
    const data = useDeliveryData(api.list, action.revision, mode === "edit");

    function open(id) {
        setSelected(id);
        setMode(null);
    }

    return (
        <>
            <div className={styles.toolbar}>
                <button type="button" className={styles.primary} disabled={action.pending} onClick={() => setMode("create")}>{t("New milestone")}</button>
            </div>
            <ActionFeedback action={action} />
            <DataView result={data} noun="milestones">
                {(items) => {
                    const current = items.find((item) => item.id === selected);
                    const editing = mode === "edit" && current && isEditableMilestone(current);
                    return (
                        <div className={styles.columns}>
                            {items.length === 0 ? <NoRecords title="No milestones yet" />
                                : <section className={styles.panel} aria-label={t("Project milestones")}>
                                    <ul className={styles.list}>{items.map((item) => (
                                        <li key={item.id}>
                                            <button type="button" className={styles.rowButton} disabled={action.pending}
                                                aria-pressed={selected === item.id && mode !== "create"} onClick={() => open(item.id)}>
                                                <span><span className={styles.identity}>{item.code} · {displayDate(item.dueDate, locale)}</span>{item.name}</span>
                                                <span className={styles.subtle}>{t(item.publishedToClient ? "Published" : "Private")}</span>
                                            </button>
                                        </li>
                                    ))}</ul>
                                </section>}
                            {mode === "create" || editing ? (
                                <MilestoneForm key={editing ? `${current.id}-${current.version}` : "new"}
                                    item={editing ? current : null} api={api} action={action}
                                    onCancel={() => setMode(null)} onSave={open} />
                            ) : current && (
                                <MilestoneDetails item={current} mode={mode} setMode={setMode} api={api} action={action} />
                            )}
                        </div>
                    );
                }}
            </DataView>
        </>
    );
}

function MilestoneForm({ item, api, action, onSave, onCancel }) {
    const { t } = useLocale();
    const [nameError, setNameError] = useState("");
    return (
        <form className={styles.panel} aria-busy={action.pending} onSubmit={async (event) => {
            const fields = formValues(event);
            if (!fields.name) {
                setNameError("Enter a milestone name.");
                return;
            }
            setNameError("");
            let saved;
            if (await action.run(async () => {
                saved = await (item ? api.update(item, fields) : api.create(fields));
            }, item ? "Milestone draft updated." : "Private milestone created.")) onSave(saved.id);
        }}>
            <h2>{t(item ? "Edit milestone draft" : "New milestone")}</h2>
            {!item && <Field label="Milestone code" name="code" pattern="[A-Z0-9]+(-[A-Z0-9]+)*" maxLength={24}
                placeholder="M-RELEASE" required onInput={(event) => { event.currentTarget.value = event.currentTarget.value.toUpperCase(); }} />}
            <Field label="Milestone name" name="name" defaultValue={item?.name} maxLength={160} required />
            <TextField label="Client-facing description" name="description" defaultValue={item?.description ?? ""} maxLength={2000} />
            <Field label="Due date" name="dueDate" type="date" defaultValue={item?.dueDate} required />
            {nameError && <p role="alert">{t(nameError)}</p>}
            <div className={styles.actions}>
                <Submit pending={action.pending}>{item ? "Save draft" : "Create private milestone"}</Submit>
                <button type="button" className={styles.button} disabled={action.pending} onClick={onCancel}>{t("Cancel")}</button>
            </div>
        </form>
    );
}

function MilestoneDetails({ item, mode, setMode, api, action }) {
    const { locale, t } = useLocale();
    const canPublish = !item.publishedToClient && hasMilestoneVersion(item);
    return (
        <section className={styles.panel} aria-label={t("Milestone details")}>
            <span className={styles.identity}>{item.code}</span>
            <h2>{item.name}</h2>
            {item.description && <p className={styles.text}>{item.description}</p>}
            <dl className={styles.metrics}>
                <div><dt>{t("Due date")}</dt><dd>{displayDate(item.dueDate, locale)}</dd></div>
                <div><dt>{t("Visibility")}</dt><dd>{t(item.publishedToClient ? "Visible in Client Portal" : "Private")}</dd></div>
                <div><dt>{t("Milestone status")}</dt><dd><Status value={item.status} /></dd></div>
                <div><dt>{t("Client review")}</dt><dd><Status value={item.acceptanceStatus} /></dd></div>
            </dl>
            {mode === "publish" && canPublish ? (
                <form className={styles.fields} aria-busy={action.pending} onSubmit={async (event) => {
                    event.preventDefault();
                    await action.run(() => api.publish(item), "Milestone published to Client Portal.");
                    setMode(null);
                }}>
                    <p>{t("The milestone name, description, and due date will be visible in Client Portal.")}</p>
                    <div className={styles.actions}>
                        <Submit pending={action.pending}>Confirm publish</Submit>
                        <button type="button" className={styles.button} disabled={action.pending} onClick={() => setMode(null)}>{t("Cancel")}</button>
                    </div>
                </form>
            ) : (
                <div className={styles.actions}>
                    {isEditableMilestone(item) && <button className={styles.button} type="button"
                        disabled={action.pending} onClick={() => setMode("edit")}>{t("Edit draft")}</button>}
                    {canPublish && <button className={styles.primary} type="button"
                        disabled={action.pending} onClick={() => setMode("publish")}>{t("Publish to Client Portal")}</button>}
                </div>
            )}
        </section>
    );
}
