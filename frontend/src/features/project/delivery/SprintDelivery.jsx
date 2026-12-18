"use client";

import ProjectAIAction from "../ai/ProjectAIAction";

import { useCallback, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronRight, CircleCheck, Timer } from "lucide-react";
import EdgeDetailDrawer, { EdgeDetailStage } from "../../../components/ui/EdgeDetailDrawer";
import { useLocale } from "../../appearance/LocaleProvider";
import { projectHref } from "../project-routes";
import {
    ActionFeedback, Choice, DataView, Field, formValues, NoRecords, SectionHeader, Status, Submit,
    TextField, useDeliveryAction, useDeliveryData,
} from "./DeliveryUI";
import { displayDate } from "./delivery-model";
import styles from "./Delivery.module.css";

export default function SprintDelivery({ api, access, slug }) {
    const { locale, t } = useLocale();
    const action = useDeliveryAction();
    const data = useDeliveryData(api.sprints, action.revision);
    const [selectedId, setSelectedId] = useState(null);
    const [creating, setCreating] = useState(false);

    function closeDrawer() {
        setSelectedId(null);
        setCreating(false);
    }

    return (
        <EdgeDetailStage open={Boolean(creating || selectedId)}>
            <SectionHeader title="Sprints">
                {(access.pm || access.scrumMaster) && <button className={styles.primary} type="button"
                    onClick={() => { setSelectedId(null); setCreating(true); }}>{t("Plan sprint")}</button>}
            </SectionHeader>
            <ActionFeedback action={action} />
            <DataView result={data} noun="sprints">
                {(sprints) => {
                    const selected = sprints.find(({ id }) => id === selectedId);
                    const active = sprints.find(({ status }) => status === "ACTIVE");
                    const detailPane = creating ? (
                        <CreateSprint api={api} action={action} onCancel={closeDrawer} onSaved={(sprint) => {
                            setSelectedId(sprint.id);
                            setCreating(false);
                        }} />
                    ) : selected && <SprintDetail key={selected.id} sprint={selected} active={active} api={api} access={access} action={action} slug={slug} />;

                    return (
                        <>
                            <div className={styles.columns}>
                                {sprints.length ? (
                                    <section className={styles.panel} aria-label={t("Project sprints")}>
                                        <ul className={`${styles.list} ${styles.sprintList}`}>
                                            {sprints.map((sprint) => {
                                                const Icon = sprint.status === "ACTIVE" ? Timer : sprint.status === "CLOSED" ? CircleCheck : CalendarDays;
                                                return <li key={sprint.id}>
                                                    <button type="button" className={styles.rowButton} aria-pressed={selectedId === sprint.id}
                                                        onClick={() => {
                                                            if (selectedId === sprint.id && !creating) closeDrawer();
                                                            else { setCreating(false); setSelectedId(sprint.id); }
                                                        }}>
                                                        <span className={styles.sprintIcon} data-state={sprint.status}><Icon size={20} aria-hidden="true" /></span>
                                                        <span className={styles.sprintName}>{sprint.name}</span>
                                                        <span className={styles.sprintDates}>
                                                            <time dateTime={sprint.startDate}>{displayDate(sprint.startDate, locale)}</time>
                                                            {" – "}<time dateTime={sprint.endDate}>{displayDate(sprint.endDate, locale)}</time>
                                                        </span>
                                                        <Status value={sprint.status} />
                                                        <ChevronRight size={17} aria-hidden="true" />
                                                    </button>
                                                </li>;
                                            })}
                                        </ul>
                                    </section>
                                ) : <NoRecords title="No sprints yet" />}
                            </div>
                            <EdgeDetailDrawer
                                open={Boolean(detailPane)}
                                onClose={closeDrawer}
                                badge={creating ? t("Create") : t("Sprints")}
                                caption={creating ? t("Plan sprint") : (selected?.name || t("Sprint details"))}
                                ariaLabel="Sprint details panel"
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

function CreateSprint({ api, action, onCancel, onSaved }) {
    const { t } = useLocale();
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
            <h2>{t("Plan sprint")}</h2>
            <Field label="Sprint name" name="name" maxLength={120} required />
            <TextField label="Goal" name="goal" />
            <Field label="Start date" name="startDate" type="date" required />
            <Field label="End date" name="endDate" type="date" required />
            {dateError && <p role="alert" className={styles.subtle}>{t(dateError)}</p>}
            <div className={styles.actions}>
                <Submit pending={action.pending}>Create sprint</Submit>
                <button type="button" className={styles.button} disabled={action.pending} onClick={onCancel}>{t("Cancel")}</button>
            </div>
        </form>
    );
}

function SprintDetail({ sprint, active, api, access, action, slug }) {
    const { locale, t, formatNumber } = useLocale();
    const [closing, setClosing] = useState(false);
    const load = useCallback((signal) => api.sprintProgress(sprint.id, signal), [api, sprint.id]);
    const progress = useDeliveryData(load, action.revision);
    return (
        <section className={styles.panel} aria-label={t("Sprint details")}>
            <div className={styles.detailHeaderCard}>
                <h2>{sprint.name}</h2>
                <div className={styles.toolbar}><Status value={sprint.status} />
                    {(access.pm || access.developer) && <ProjectAIAction scope={api.scope} type="PROGRESS_EXPLAIN" targetId={sprint.id} />}
                    <span className={styles.subtle}>{displayDate(sprint.startDate, locale)} – {displayDate(sprint.endDate, locale)}</span>
                    {sprint.status === "ACTIVE" && <Link className={styles.button} href={projectHref(slug, "board")}>{t("Open sprint board")}</Link>}
                </div>
            </div>
            {sprint.goal && <div className={styles.detailCard}><p className={styles.text}>{sprint.goal}</p></div>}
            <DataView result={progress} noun="sprint progress">
                {(value) => (
                    <dl className={styles.metrics}>
                        <div><dt>{t("Completed work")}</dt><dd>{formatNumber(value.doneItems)} / {formatNumber(value.totalItems)}</dd></div>
                        <div><dt>{t("Committed points")}</dt><dd>{formatNumber(value.committedPoints)}</dd></div>
                        <div><dt>{t("Completed points")}</dt><dd>{formatNumber(value.completedPoints)}</dd></div>
                        <div><dt>{t("Blocked items")}</dt><dd>{formatNumber(value.blockedCount)}</dd></div>
                    </dl>
                )}
            </DataView>
            {(access.pm || access.scrumMaster) && sprint.status === "PLANNED" && (active
                ? <p className={styles.subtle}>{t("Close {name} before starting this sprint.", { name: active.name })}</p>
                : <button className={styles.primary} type="button" disabled={action.pending}
                    onClick={() => action.run(() => api.startSprint(sprint), "Sprint started.")}>{t("Start sprint")}</button>)}
            {(access.pm || access.scrumMaster) && sprint.status === "ACTIVE" && !closing && <button type="button" className={styles.button}
                onClick={() => setClosing(true)}>{t("Close sprint")}</button>}
            {(access.pm || access.scrumMaster) && sprint.status === "ACTIVE" && closing && (
                <form className={styles.fields} onSubmit={async (event) => {
                    const fields = formValues(event);
                    if (await action.run(() => api.closeSprint(sprint, fields), "Sprint closed.")) setClosing(false);
                }}>
                    <p className={styles.subtle}>{t("Unfinished items return to the backlog when the sprint closes.")}</p>
                    <TextField label="Review notes" name="reviewNotes" />
                    <TextField label="Retrospective notes" name="retrospectiveNotes" />
                    <div className={styles.actions}>
                        <Submit pending={action.pending}>Confirm sprint close</Submit>
                        <button className={styles.button} disabled={action.pending} type="button" onClick={() => setClosing(false)}>{t("Cancel")}</button>
                    </div>
                </form>
            )}
            {sprint.status === "CLOSED" && <>
                {sprint.reviewNotes && <div className={styles.detailCard}><h3>{t("Review notes")}</h3><p className={styles.text}>{sprint.reviewNotes}</p></div>}
                {sprint.retrospectiveNotes && <div className={styles.detailCard}><h3>{t("Retrospective notes")}</h3><p className={styles.text}>{sprint.retrospectiveNotes}</p></div>}
            </>}
            <SprintItems api={api} sprint={sprint} access={access} action={action} slug={slug} />
        </section>
    );
}

function SprintItems({ api, sprint, access, action, slug }) {
    const { t } = useLocale();
    const data = useDeliveryData(api.workItems, action.revision);
    const canPlan = (access.pm || access.scrumMaster || access.developer) && sprint.status !== "CLOSED";
    return (
        <section className={styles.fields}>
            <h3>{t("Sprint work items")}</h3>
            <DataView result={data} noun="sprint work items">
                {(items) => {
                    const sprintItems = items.filter(({ sprintId }) => sprintId === sprint.id);
                    const available = items.filter(({ sprintId, status }) => !sprintId && status !== "DONE");
                    return (
                        <>
                            {sprintItems.length === 0 ? <p className={styles.subtle}>{t("No work items in this sprint.")}</p> :
                                <ul className={styles.linkedItemList}>
                                    {sprintItems.map((item) => (
                                        <li key={item.id} className={styles.linkedItemRow}>
                                            <span className={styles.linkedItemBody}>
                                                <span className={styles.identity}>{item.itemKey}</span>
                                                <Link className={styles.linkedItemLink} href={projectHref(slug, "backlog", { task: item.id })}>{item.title}</Link>
                                            </span>
                                            <span className={styles.linkedItemActions}>
                                                <Status value={item.status} />
                                                {canPlan && item.status !== "DONE" && <button type="button" className={styles.button} disabled={action.pending}
                                                    aria-label={t("Remove {key} from sprint", { key: item.itemKey })}
                                                    onClick={() => action.run(() => api.removeSprintItem(sprint.id, item.id), "Work item returned to backlog.")}>
                                                    {t("Remove")}
                                                </button>}
                                            </span>
                                        </li>
                                    ))}
                                </ul>}
                            {canPlan && available.length > 0 && (
                                <form className={styles.fields} onSubmit={(event) => {
                                    const { itemId } = formValues(event);
                                    action.run(() => api.addSprintItem(sprint.id, itemId), "Work item added to sprint.");
                                }}>
                                    <Choice label="Add from backlog" name="itemId" defaultValue="" required>
                                        <option disabled value="">{t("Choose work item")}</option>
                                        {available.map((item) => <option key={item.id} value={item.id}>{item.itemKey} {item.title}</option>)}
                                    </Choice>
                                    <Submit pending={action.pending}>Add to sprint</Submit>
                                </form>
                            )}
                        </>
                    );
                }}
            </DataView>
        </section>
    );
}
