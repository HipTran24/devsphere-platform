"use client";

import { useMemo, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { useAuth } from "../../auth/components/AuthProvider";
import {
    ActionFeedback, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { displayDate } from "./delivery-model";
import { hasMilestoneVersion, isEditableMilestone, isRevisableMilestone, projectMilestoneApi } from "./milestone-api";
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
    const action = useDeliveryAction();
    const data = useDeliveryData(api.list, action.revision);
    const [selected, setSelected] = useState(null);
    const [mode, setMode] = useState(null);

    function open(id) {
        setSelected(id);
        setMode(null);
    }

    return (
        <>
            <div className={styles.toolbar}>
                <button type="button" className={styles.primary} disabled={action.pending} onClick={() => setMode("create")}>New milestone</button>
            </div>
            <ActionFeedback action={action} />
            <DataView result={data} noun="milestones">
                {(items) => {
                    const current = items.find((item) => item.id === selected);
                    const editing = mode === "edit" && current && isEditableMilestone(current);
                    return (
                        <div className={styles.columns}>
                            {items.length === 0 ? <NoRecords title="No milestones yet" />
                                : <section className={styles.panel} aria-label="Project milestones">
                                    <ul className={styles.list}>{items.map((item) => (
                                        <li key={item.id}>
                                            <button type="button" className={styles.rowButton} disabled={action.pending}
                                                aria-pressed={selected === item.id && mode !== "create"} onClick={() => open(item.id)}>
                                                <span><span className={styles.identity}>{item.code} · {displayDate(item.dueDate)}</span>{item.name}</span>
                                                <span className={styles.subtle}>{item.publishedToClient ? "Published" : "Private"}</span>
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
    const revision = item && isRevisableMilestone(item);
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
            }, revision ? t("Milestone revision saved.") : item ? "Milestone draft updated." : "Private milestone created.")) onSave(saved.id);
        }}>
            <h2>{revision ? t("Revise milestone") : item ? "Edit milestone draft" : "New milestone"}</h2>
            {revision && item.latestClientFeedback && <p className={styles.text}>{item.latestClientFeedback}</p>}
            {!item && <Field label="Milestone code" name="code" pattern="[A-Z0-9]+(-[A-Z0-9]+)*" maxLength={24}
                placeholder="M-RELEASE" required onInput={(event) => { event.currentTarget.value = event.currentTarget.value.toUpperCase(); }} />}
            <Field label="Milestone name" name="name" defaultValue={item?.name} maxLength={160} readOnly={revision || false} required />
            <TextField label="Client-facing description" name="description" defaultValue={item?.description ?? ""} maxLength={2000} />
            <Field label="Due date" name="dueDate" type="date" defaultValue={item?.dueDate} readOnly={revision || false} required />
            {nameError && <p role="alert">{nameError}</p>}
            <div className={styles.actions}>
                <Submit pending={action.pending}>{revision ? t("Save revision") : item ? "Save draft" : "Create private milestone"}</Submit>
                <button type="button" className={styles.button} disabled={action.pending} onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}

function MilestoneDetails({ item, mode, setMode, api, action }) {
    const { t } = useLocale();
    const canPublish = !item.publishedToClient && hasMilestoneVersion(item);
    const canSubmit = item.publishedToClient && hasMilestoneVersion(item) &&
        ["NOT_SUBMITTED", "CHANGES_REQUESTED"].includes(item.acceptanceStatus);
    return (
        <section className={styles.panel} aria-label="Milestone details">
            <span className={styles.identity}>{item.code}</span>
            <h2>{item.name}</h2>
            {item.description && <p className={styles.text}>{item.description}</p>}
            <dl className={styles.metrics}>
                <div><dt>Due date</dt><dd>{displayDate(item.dueDate)}</dd></div>
                <div><dt>Visibility</dt><dd>{item.publishedToClient ? "Visible in Client Portal" : "Private"}</dd></div>
                <div><dt>Milestone status</dt><dd><Status value={item.status} /></dd></div>
                <div><dt>Client review</dt><dd><Status value={item.acceptanceStatus} /></dd></div>
            </dl>
            {item.latestClientFeedback && <div>
                <h3>{t("Latest client feedback")}</h3>
                <p className={styles.text}>{item.latestClientFeedback}</p>
            </div>}
            {((mode === "publish" && canPublish) || (mode === "submit" && canSubmit)) ? (
                <form className={styles.fields} aria-busy={action.pending} onSubmit={async (event) => {
                    event.preventDefault();
                    if (await action.run(() => api.publish(item, mode === "submit"),
                        mode === "submit" ? "Milestone sent for client review." : "Milestone published to Client Portal.")) setMode(null);
                }}>
                    <p>{mode === "submit" ? "The client will be able to accept this milestone or request changes."
                        : "The milestone name, description, and due date will be visible in Client Portal."}</p>
                    <div className={styles.actions}>
                        <Submit pending={action.pending}>{mode === "submit" ? "Confirm review request" : "Confirm publish"}</Submit>
                        <button type="button" className={styles.button} disabled={action.pending} onClick={() => setMode(null)}>Cancel</button>
                    </div>
                </form>
            ) : (
                <div className={styles.actions}>
                    {isEditableMilestone(item) && <button className={styles.button} type="button"
                        disabled={action.pending} onClick={() => setMode("edit")}>{isRevisableMilestone(item) ? t("Revise milestone") : "Edit draft"}</button>}
                    {canPublish && <button className={styles.primary} type="button"
                        disabled={action.pending} onClick={() => setMode("publish")}>Publish to Client Portal</button>}
                    {canSubmit && <button className={styles.primary} type="button"
                        disabled={action.pending} onClick={() => setMode("submit")}>Send for client review</button>}
                </div>
            )}
        </section>
    );
}
