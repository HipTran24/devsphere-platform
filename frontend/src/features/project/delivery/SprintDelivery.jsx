"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { projectHref } from "../project-routes";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { displayDate } from "./delivery-model";
import styles from "./Delivery.module.css";

export default function SprintDelivery({ api, access, slug }) {
    const action = useDeliveryAction();
    const data = useDeliveryData(api.sprints, action.revision);
    const [selectedId, setSelectedId] = useState(null);
    const [creating, setCreating] = useState(false);
    return (
        <>
            <SectionHeader title="Sprints">
                {access.pm && <button className={styles.primary} type="button"
                    onClick={() => { setSelectedId(null); setCreating(true); }}>Plan sprint</button>}
            </SectionHeader>
            <ActionFeedback action={action} />
            <DataView result={data} noun="sprints">
                {(sprints) => {
                    const selected = sprints.find(({ id }) => id === selectedId);
                    const active = sprints.find(({ status }) => status === "ACTIVE");
                    return (
                        <div className={styles.columns}>
                            {sprints.length ? (
                                <section className={styles.panel} aria-label="Project sprints">
                                    <ul className={styles.list}>
                                        {sprints.map((sprint) => (
                                            <li key={sprint.id}>
                                                <button type="button" className={styles.rowButton} aria-pressed={selectedId === sprint.id}
                                                    onClick={() => { setCreating(false); setSelectedId(sprint.id); }}>
                                                    <span>{sprint.name}
                                                        <span className={styles.identity}>{displayDate(sprint.startDate)} – {displayDate(sprint.endDate)}</span>
                                                    </span>
                                                    <Status value={sprint.status} />
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            ) : <NoRecords title="No sprints yet" />}
                            {creating ? (
                                <CreateSprint api={api} action={action} onCancel={() => setCreating(false)} onSaved={(sprint) => {
                                    setSelectedId(sprint.id);
                                    setCreating(false);
                                }} />
                            ) : selected && <SprintDetail key={selected.id} sprint={selected} active={active} api={api} access={access} action={action} slug={slug} />}
                        </div>
                    );
                }}
            </DataView>
        </>
    );
}

function CreateSprint({ api, action, onCancel, onSaved }) {
    const [dateError, setDateError] = useState("");
    return (
        <form className={styles.panel} aria-busy={action.pending} onSubmit={async (event) => {
            const fields = formValues(event);
            if (!fields.name || fields.endDate < fields.startDate) {
                setDateError(!fields.name ? "Enter a sprint name." : "End date must be on or after the start date.");
                return;
            }
            setDateError("");
            let saved;
            if (await action.run(async () => { saved = await api.createSprint(fields); }, "Sprint planned.")) onSaved(saved);
        }}>
            <h2>Plan sprint</h2>
            <Field label="Sprint name" name="name" maxLength={120} required />
            <TextField label="Goal" name="goal" />
            <Field label="Start date" name="startDate" type="date" required />
            <Field label="End date" name="endDate" type="date" required />
            {dateError && <p role="alert" className={styles.subtle}>{dateError}</p>}
            <div className={styles.actions}>
                <Submit pending={action.pending}>Create sprint</Submit>
                <button type="button" className={styles.button} disabled={action.pending} onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}

function SprintDetail({ sprint, active, api, access, action, slug }) {
    const [closing, setClosing] = useState(false);
    const load = useCallback(() => api.sprintProgress(sprint.id), [api, sprint.id]);
    const progress = useDeliveryData(load, action.revision);
    return (
        <section className={styles.panel} aria-label="Sprint details">
            <h2>{sprint.name}</h2>
            <div className={styles.toolbar}><Status value={sprint.status} />
                <span className={styles.subtle}>{displayDate(sprint.startDate)} – {displayDate(sprint.endDate)}</span>
                {sprint.status === "ACTIVE" && <Link className={styles.button} href={projectHref(slug, "board")}>Open sprint board</Link>}
            </div>
            {sprint.goal && <p className={styles.text}>{sprint.goal}</p>}
            <DataView result={progress} noun="sprint progress">
                {(value) => (
                    <dl className={styles.metrics}>
                        <div><dt>Completed work</dt><dd>{value.doneItems} of {value.totalItems}</dd></div>
                        <div><dt>Committed points</dt><dd>{value.committedPoints}</dd></div>
                        <div><dt>Completed points</dt><dd>{value.completedPoints}</dd></div>
                        <div><dt>Blocked items</dt><dd>{value.blockedCount}</dd></div>
                    </dl>
                )}
            </DataView>
            {access.pm && sprint.status === "PLANNED" && (active
                ? <p className={styles.subtle}>Close {active.name} before starting this sprint.</p>
                : <button className={styles.primary} type="button" disabled={action.pending}
                    onClick={() => action.run(() => api.startSprint(sprint), "Sprint started.")}>Start sprint</button>)}
            {access.pm && sprint.status === "ACTIVE" && !closing && <button type="button" className={styles.button}
                onClick={() => setClosing(true)}>Close sprint</button>}
            {access.pm && sprint.status === "ACTIVE" && closing && (
                <form className={styles.fields} onSubmit={async (event) => {
                    const fields = formValues(event);
                    if (await action.run(() => api.closeSprint(sprint, fields), "Sprint closed.")) setClosing(false);
                }}>
                    <p className={styles.subtle}>Unfinished items return to the backlog when the sprint closes.</p>
                    <TextField label="Review notes" name="reviewNotes" />
                    <TextField label="Retrospective notes" name="retrospectiveNotes" />
                    <div className={styles.actions}>
                        <Submit pending={action.pending}>Confirm sprint close</Submit>
                        <button className={styles.button} disabled={action.pending} type="button" onClick={() => setClosing(false)}>Cancel</button>
                    </div>
                </form>
            )}
            {sprint.status === "CLOSED" && <>
                {sprint.reviewNotes && <><h3>Review notes</h3><p className={styles.text}>{sprint.reviewNotes}</p></>}
                {sprint.retrospectiveNotes && <><h3>Retrospective notes</h3><p className={styles.text}>{sprint.retrospectiveNotes}</p></>}
            </>}
            <SprintItems api={api} sprint={sprint} access={access} action={action} slug={slug} />
        </section>
    );
}

function SprintItems({ api, sprint, access, action, slug }) {
    const data = useDeliveryData(api.workItems, action.revision);
    const canPlan = (access.pm || access.developer) && sprint.status !== "CLOSED";
    return (
        <>
            <h3>Sprint work items</h3>
            <DataView result={data} noun="sprint work items">
                {(items) => {
                    const sprintItems = items.filter(({ sprintId }) => sprintId === sprint.id);
                    const available = items.filter(({ sprintId, status }) => !sprintId && status !== "DONE");
                    return (
                        <>
                            {sprintItems.length === 0 ? <p className={styles.subtle}>No work items in this sprint.</p> :
                                <ul className={styles.list}>
                                    {sprintItems.map((item) => (
                                        <li key={item.id} className={styles.toolbar}>
                                            <span><span className={styles.identity}>{item.itemKey}</span>
                                                <Link href={projectHref(slug, "backlog", { task: item.id })}>{item.title}</Link>
                                            </span>
                                            <Status value={item.status} />
                                            {canPlan && item.status !== "DONE" && <button type="button" className={styles.button} disabled={action.pending}
                                                aria-label={`Remove ${item.itemKey} from sprint`}
                                                onClick={() => action.run(() => api.removeSprintItem(sprint.id, item.id), "Work item returned to backlog.")}>
                                                Remove
                                            </button>}
                                        </li>
                                    ))}
                                </ul>}
                            {canPlan && available.length > 0 && (
                                <form className={styles.fields} onSubmit={(event) => {
                                    const { itemId } = formValues(event);
                                    action.run(() => api.addSprintItem(sprint.id, itemId), "Work item added to sprint.");
                                }}>
                                    <Choice label="Add from backlog" name="itemId" defaultValue="" required>
                                        <option disabled value="">Choose work item</option>
                                        {available.map((item) => <option key={item.id} value={item.id}>{item.itemKey} {item.title}</option>)}
                                    </Choice>
                                    <Submit pending={action.pending}>Add to sprint</Submit>
                                </form>
                            )}
                        </>
                    );
                }}
            </DataView>
        </>
    );
}
