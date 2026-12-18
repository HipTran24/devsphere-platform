"use client";

import {
    ArrowUpRight, CalendarDays, Check, CheckCircle2, ChevronRight, Circle, CornerDownRight,
    GitBranch, Layers, LoaderCircle, Lock, UserRound, X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import backlogStyles from "../backlog/ProjectBacklogTree.module.css";
import { sprintStatus } from "../backlog/sprint-lifecycle";
import { taskStatuses } from "../backlog/task-review";
import WorkDetailPicker from "../backlog/WorkDetailPicker";
import { inspectorValues, isInspectorEditable } from "./inspector-work-item";
import TaskInspectionEvidence from "./TaskInspectionEvidence";
import styles from "./TaskInspector.module.css";

const baseButton = "devsphere-button";
const displayStatus = (item) => item.blockedReason ? "Blocked" : item.status || "To do";

function assigneeAvatar(person, name = person.displayName || person.email || "") {
    return (
        <span className={backlogStyles.workDetailAssigneeAvatar} style={name ? avatarStyle(person) : undefined} aria-hidden="true">
            {name ? avatarInitials(name) : <UserRound size={12} />}
        </span>
    );
}

function RelatedTasks({ title, ids, graph, keyFor, onSelect, downstream }) {
    return (
        <section className={styles.relations} aria-label={title}>
            <h3>{title} <span>{ids.length}</span></h3>
            {ids.length === 0 ? <p>None</p> : <ul>
                {ids.map((id) => {
                    const item = graph.byId.get(id);
                    return <li key={id}>{item ? (
                        <button type="button" className={`${baseButton} ${styles.related}`} onClick={() => onSelect(id)}>
                            <span>
                                <span className={styles.relationMeta}>
                                    {downstream && <CornerDownRight size={12} aria-hidden="true" />}
                                    {keyFor(item)} <span aria-hidden="true">·</span> {displayStatus(item)}
                                </span>
                                <strong>{item.title}</strong>
                            </span>
                            <ChevronRight size={15} aria-hidden="true" />
                        </button>
                    ) : <p>Unavailable work item</p>}</li>;
                })}
            </ul>}
        </section>
    );
}

function InspectorForm({ item, alerts, graph, keyFor, sprints, assignees, members, slug, allowEdit = true, live = false, titleId, onSelect, onSave, onClose }) {
    const { t, formatDate } = useLocale();
    const [original, setOriginal] = useState(() => ({
        ...inspectorValues(item, assignees),
        ...(live ? { status: displayStatus(item) } : {}),
    }));
    const [draft, setDraft] = useState(original);
    const [submitting, setSubmitting] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState("");
    const canEdit = Boolean(allowEdit) && isInspectorEditable(item, sprints);
    const status = live ? (draft.status || displayStatus(item)) : (item.status || "To do");
    const displayedStatuses = taskStatuses.filter((value) => value !== "In review" || value === status);
    const due = draft.dueDate ? new Date(draft.dueDate) : null;
    const changes = Object.fromEntries(Object.entries({ ...draft, title: draft.title.trim() })
        .filter(([field, value]) => value !== original[field]));
    const dirty = Object.keys(changes).length > 0;
    const href = `/w/${encodeURIComponent(slug)}/projects?section=backlog&task=${encodeURIComponent(item.id)}&focus=details`;

    useEffect(() => {
        if (!saved) return;
        const timeout = window.setTimeout(() => setSaved(false), 1600);
        return () => window.clearTimeout(timeout);
    }, [saved]);

    function change(field, value) {
        setDraft((current) => ({ ...current, [field]: value }));
        setError("");
        setSaved(false);
    }

    async function submit(event) {
        event.preventDefault();
        if (!canEdit || !dirty || submitting) return;
        setSubmitting(true);
        const result = await onSave(item.id, original, changes);
        setSubmitting(false);
        if (result.error) {
            setError(result.error);
            return;
        }
        setDraft(result.values);
        setOriginal(result.values);
        setSaved(true);
    }

    return (
        <form className={styles.form} onSubmit={submit} aria-busy={submitting}>
            <header className={styles.header}>
                <div>
                    <p className={styles.key}><GitBranch size={13} aria-hidden="true" /> {keyFor(item)}</p>
                    <h2 id={titleId} aria-label={item.title}>
                        <input aria-label="Task title" value={draft.title} required readOnly={!canEdit}
                            onChange={(event) => change("title", event.target.value)} />
                    </h2>
                </div>
                <button type="button" className={`${baseButton} ${styles.close}`} aria-label="Close task details" onClick={onClose}>
                    <X size={17} aria-hidden="true" />
                </button>
            </header>
            <div className={styles.body}>
                <div className={styles.fields}>
                    <div className={styles.status}>
                        <div><span>Status</span><strong>{status}</strong></div>
                        <ul aria-label="Task status">
                            {[...displayedStatuses, "Blocked"].map((value) => (
                                <li key={value} data-current={status === value}
                                    data-warning={value === "Blocked" && alerts?.blocked}
                                    aria-current={status === value ? "true" : undefined}
                                    style={live && canEdit ? { cursor: "pointer" } : undefined}
                                    onClick={live && canEdit ? () => change("status", value) : undefined}>
                                    {value === "To do" && <Circle size={12} aria-hidden="true" />}
                                    {value === "In progress" && <LoaderCircle size={12} aria-hidden="true" />}
                                    {value === "Done" && <CheckCircle2 size={12} aria-hidden="true" />}
                                    {value === "Blocked" && <Lock size={12} aria-hidden="true" />}
                                    {value}
                                </li>
                            ))}
                        </ul>
                    </div>
                    <div className={styles.field}>
                        <span><UserRound size={14} aria-hidden="true" /> Assignee</span>
                        <div className={`${styles.picker} ${styles.assigneePicker}`}>
                            <WorkDetailPicker label="Assignee" variant="assignee" searchLabel="Search people" value={draft.assigneeId}
                                emptyOption={{
                                    value: "", label: !original.assigneeId && item.assignee ? item.assignee : "Unassigned",
                                    icon: assigneeAvatar({ displayName: !original.assigneeId ? item.assignee : "" }),
                                }}
                                currentOption={draft.assigneeId ? {
                                    value: draft.assigneeId, label: item.assignee || "Unavailable assignee",
                                    icon: assigneeAvatar({ id: draft.assigneeId, displayName: item.assignee }),
                                } : undefined}
                                options={assignees.choices.map((person) => ({
                                    value: person.id, label: person.displayName || person.email, email: person.email,
                                    showEmail: person.showEmail, icon: assigneeAvatar(person),
                                }))}
                                onChange={canEdit ? (value) => change("assigneeId", value) : undefined} />
                        </div>
                    </div>
                    <label className={styles.field}>
                        <span><CalendarDays size={14} aria-hidden="true" /> Due date</span>
                        <span className={styles.date}>
                            <input type="date" value={draft.dueDate} readOnly={!canEdit} aria-label="Due date"
                                onChange={(event) => change("dueDate", event.target.value)} />
                            {due && Number.isFinite(due.getTime()) && <small>{formatDate(due, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</small>}
                        </span>
                    </label>
                    <div className={styles.field}>
                        <span><Layers size={14} aria-hidden="true" /> Sprint</span>
                        <div className={`${styles.picker} ${styles.sprintPicker}`}>
                            <WorkDetailPicker label="Sprint" value={draft.sprint}
                                emptyOption={{ value: "", label: "Outside sprint" }}
                                options={sprints.filter((sprint) => sprint.name === item.sprint || sprintStatus(sprint) !== "COMPLETED")
                                    .map(({ name }) => ({ value: name, label: name }))}
                                onChange={canEdit && item.type !== "Subtask" ? (value) => change("sprint", value) : undefined} />
                        </div>
                    </div>
                </div>
                <div className={styles.dependencies}>
                    {alerts && <section className={styles.alerts} aria-label={t("Alerts")}>
                        <h3>{t("Alerts")}</h3>
                        {alerts.overdue > 0 && <div>
                            <strong>{t("Overdue")} · {alerts.overdue} {t(alerts.overdue === 1 ? "day" : "days")}</strong>
                            <p>{t("Due date")} {formatDate(item.dueDate, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</p>
                        </div>}
                        {alerts.blocked && <div>
                            <strong>{t("Blocked")}</strong>
                            {alerts.reasons.map((reason, index) => <p key={index}>{reason}</p>)}
                        </div>}
                    </section>}
                    <RelatedTasks title={t("Depends on")} ids={[...new Set(item.dependencyIds)]} graph={graph} keyFor={keyFor} onSelect={onSelect} />
                    <RelatedTasks title={t("Blocks")} ids={(graph.dependents.get(item.id) ?? []).map(({ to }) => to)}
                        graph={graph} keyFor={keyFor} onSelect={onSelect} downstream />
                    <TaskInspectionEvidence item={item} people={members} />
                </div>
            </div>
            <footer className={styles.footer}>
                {error && <p role="alert" className={styles.error}>{error}</p>}
                <div>
                    <Link className={styles.link} href={href}>{t("Open in Backlog")} <ArrowUpRight size={14} aria-hidden="true" /></Link>
                    <button type="submit" className={`${baseButton} ${styles.save}`} disabled={!canEdit || !dirty || submitting} data-saved={saved}>
                        {saved && <Check size={14} aria-hidden="true" />}
                        <span aria-live="polite">{t(submitting ? "Saving…" : saved ? "Saved" : "Save changes")}</span>
                    </button>
                </div>
            </footer>
        </form>
    );
}

export default function TaskInspector({ onClose, ...props }) {
    const dialog = useRef(null);
    const titleId = useId();
    const [closing, setClosing] = useState(false);

    useEffect(() => {
        const panel = dialog.current;
        panel.showModal();
        panel.focus({ preventScroll: true });
        return () => panel.close();
    }, []);

    function finishClose() {
        dialog.current.close();
        onClose();
    }

    function requestClose() {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) finishClose();
        else setClosing(true);
    }

    return (
        <dialog ref={dialog} tabIndex={-1} className={styles.dialog} aria-label="Task details" aria-describedby={titleId}
            data-closing={closing}
            onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}
            onCancel={(event) => { event.preventDefault(); requestClose(); }}
            onAnimationEnd={(event) => { if (closing && event.target === event.currentTarget) finishClose(); }}>
            <InspectorForm {...props} key={props.item.id} titleId={titleId} onClose={requestClose} />
        </dialog>
    );
}
