import { ArrowUpRight, Diamond, Globe, Pencil, Plus } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { usesTaskReview } from "../backlog/task-review";
import backlogStyles from "../backlog/ProjectBacklogTree.module.css";
import GanttMilestoneForm from "./GanttMilestoneForm";
import GanttMilestoneReview from "./GanttMilestoneReview";
import { animateGanttPress } from "./GanttTableActions";
import { linkedMilestoneTaskIds, milestoneTransfers } from "./gantt-milestones";
import { dateDay, dayLabel } from "./gantt-schedule";
import styles from "./ProjectGantt.module.css";
import formStyles from "./GanttMilestoneForm.module.css";

function groupMilestonesByColumn(entries, start, step) {
    const groups = new Map();
    for (const entry of entries) {
        const col = Math.floor((dateDay(entry.dueDate) - start) / step);
        const list = groups.get(col);
        if (list) list.push(entry);
        else groups.set(col, [entry]);
    }
    return groups;
}

function isLiveMilestoneEditable(milestone) {
    return !milestone.publishedToClient
        && (milestone.status ?? "PLANNED") === "PLANNED"
        && (milestone.acceptanceStatus ?? "NOT_SUBMITTED") === "NOT_SUBMITTED";
}

function MilestoneMenu({
    milestones,
    items,
    keyFor,
    onTask,
    onEdit,
    onPublish,
    live = false,
    autoOpen = false,
    label,
    marker = false,
    reviewSlug,
    children,
}) {
    const { locale, t } = useLocale();
    const id = useId();
    const popup = useRef(null);
    const autoOpened = useRef(false);
    const [selectedId, setSelectedId] = useState(null);
    const [open, setOpen] = useState(false);
    const [publishing, setPublishing] = useState(false);
    const [publishError, setPublishError] = useState("");
    const selected = milestones.length === 1 ? milestones[0] : milestones.find((entry) => entry.id === selectedId);
    const linkedTasks = selected ? items.filter((item) => item.milestoneId === selected.id) : [];
    const forecast = dateDay(selected?.forecastDate);
    const allowEdit = Boolean(onEdit && selected && (!live || isLiveMilestoneEditable(selected)));

    useEffect(() => {
        if (!autoOpen || autoOpened.current || milestones.length === 0) return;
        autoOpened.current = true;
        const element = popup.current;
        if (element && !element.matches(":popover-open")) {
            try {
                element.showPopover();
            } catch {
                // Ignore if popover API throws when detached.
            }
        }
    }, [autoOpen, milestones.length]);

    function choose(event, action) {
        animateGanttPress(event.currentTarget);
        popup.current.hidePopover();
        action();
    }

    async function edit(event) {
        const animation = animateGanttPress(event.currentTarget);
        if (animation) {
            try {
                await animation.finished;
            } catch {
                return;
            }
        }
        if (!popup.current?.matches(":popover-open")) return;
        popup.current.hidePopover();
        onEdit(selected);
    }

    async function publishSelected() {
        if (!onPublish || !selected || publishing) return;
        setPublishing(true);
        setPublishError("");
        try {
            const problem = await onPublish(selected);
            if (problem) setPublishError(problem);
        } catch (err) {
            setPublishError(err?.message || t("Could not publish milestone."));
        } finally {
            setPublishing(false);
        }
    }

    return (
        <>
            <button
                type="button"
                popoverTarget={id}
                aria-haspopup="dialog"
                aria-label={label}
                className={`devsphere-button ${marker ? styles.milestoneMarker : styles.milestoneButton}`}
                onClick={(event) => animateGanttPress(event.currentTarget)}
            >
                {children}
            </button>
            <div
                id={id}
                ref={popup}
                popover="auto"
                role="dialog"
                aria-label={selected?.name ?? t("Milestones")}
                className={selected ? styles.milestonePopup
                    : `${backlogStyles.itemOptionMenu} ${backlogStyles.workDetailPickerMenu} ${styles.milestoneDropdown}`}
                onToggle={(event) => {
                    setOpen(event.newState === "open");
                    if (event.newState === "closed") {
                        setSelectedId(null);
                        setPublishError("");
                    }
                }}
            >
                {selected ? (
                    <>
                        <header className={styles.milestoneDetailHeader}>
                            <div className={styles.milestoneDetailIdentity}>
                                <span className={styles.milestoneDetailIcon}>
                                    <Diamond size={12} fill="currentColor" aria-hidden="true" />
                                </span>
                                <div>
                                    <small>{selected.code}</small>
                                    <h2>{selected.name}</h2>
                                </div>
                            </div>
                            {allowEdit && (
                                <button
                                    type="button"
                                    className={`devsphere-button ${styles.milestoneButton} ${styles.milestoneEdit}`}
                                    onClick={edit}
                                >
                                    <Pencil size={12} aria-hidden="true" /> {t("Edit")}
                                </button>
                            )}
                        </header>
                        <dl className={styles.milestoneDates}>
                            <div>
                                <dt>{t("Due date")}</dt>
                                <dd className={styles.milestoneDue}>{dayLabel(dateDay(selected.dueDate), true, locale)}</dd>
                            </div>
                            <div>
                                <dt>{t("Forecast")}</dt>
                                <dd className={Number.isFinite(forecast) ? undefined : styles.milestoneUnavailable}>
                                    {Number.isFinite(forecast)
                                        ? dayLabel(forecast, true, locale)
                                        : t(selected.forecastIncomplete ? "Incomplete schedule" : "Not available")}
                                </dd>
                            </div>
                        </dl>
                        {selected.description && <p className={styles.milestoneDescription}>{selected.description}</p>}
                        {live && (
                            <>
                                <div className={styles.milestonePortalBar}>
                                    <span className={styles.milestonePortalStatus}>
                                        {t(selected.publishedToClient ? "Visible in Client Portal" : "Private draft")}
                                    </span>
                                    {onPublish && !selected.publishedToClient && (
                                        <button
                                            type="button"
                                            className={`devsphere-button ${styles.milestoneButton} ${styles.milestonePublishBtn}`}
                                            disabled={publishing}
                                            onClick={publishSelected}
                                        >
                                            <Globe size={12} aria-hidden="true" />
                                            {t(publishing ? "Publishing…" : "Publish to Client Portal")}
                                        </button>
                                    )}
                                </div>
                                {publishError && <p role="alert" className={styles.milestonePortalError}>{publishError}</p>}
                            </>
                        )}
                        <section className={styles.milestoneLinkedTasks}>
                            <h3>{t("Linked tasks")} <small>· {linkedTasks.length}</small></h3>
                            {linkedTasks.length ? (
                                <ul className={styles.milestoneTaskLinks}>
                                    {linkedTasks.map((item) => (
                                        <li key={item.id}>
                                            <button
                                                type="button"
                                                className={`devsphere-button ${styles.milestoneListButton} ${styles.milestoneTaskLink}`}
                                                title={item.title}
                                                onClick={(event) => choose(event, () => onTask(item.id))}
                                            >
                                                <small>{keyFor(item)}</small> <span>{item.title}</span>
                                                <ArrowUpRight size={12} aria-hidden="true" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p>{t("No linked tasks.")}</p>
                            )}
                        </section>
                        {open && reviewSlug && (
                            <GanttMilestoneReview
                                key={selected.id}
                                slug={reviewSlug}
                                id={selected.id}
                                linkedTasks={linkedTasks}
                                keyFor={keyFor}
                            />
                        )}
                        {milestones.length > 1 && (
                            <button
                                type="button"
                                className={`devsphere-button ${styles.milestoneButton}`}
                                onClick={(event) => {
                                    animateGanttPress(event.currentTarget);
                                    setSelectedId(null);
                                }}
                            >
                                {t("Back to milestones")}
                            </button>
                        )}
                    </>
                ) : (
                    <div className={backlogStyles.workDetailPickerList}>
                        {milestones.map((entry) => (
                            <button
                                key={entry.id}
                                type="button"
                                title={entry.name}
                                onClick={(event) => {
                                    animateGanttPress(event.currentTarget);
                                    setSelectedId(entry.id);
                                }}
                            >
                                <span className={backlogStyles.workDetailPickerLabel}>{entry.name}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </>
    );
}

export function GanttMilestoneHeading({
    milestones,
    items,
    keyFor,
    onTask,
    onEdit,
    onCreate,
    onPublish,
    live = false,
    autoOpen = false,
    id,
    reviewSlug,
}) {
    const { t } = useLocale();
    return (
        <div id={id} className={styles.milestoneHeading}>
            {milestones.length > 0 ? (
                <MilestoneMenu
                    milestones={milestones}
                    items={items}
                    keyFor={keyFor}
                    onTask={onTask}
                    onEdit={onEdit}
                    onPublish={onPublish}
                    live={live}
                    autoOpen={autoOpen}
                    reviewSlug={reviewSlug}
                    label={t("Browse milestones")}
                >
                    {t("Milestones")} <span className={styles.groupCount}>{milestones.length}</span>
                </MilestoneMenu>
            ) : (
                <span>{t("Milestones")}</span>
            )}
            {onCreate && (
                <button
                    type="button"
                    className={`devsphere-button ${styles.milestoneButton}`}
                    aria-label={t("Add milestone")}
                    onClick={(event) => {
                        animateGanttPress(event.currentTarget);
                        onCreate();
                    }}
                >
                    <Plus size={13} aria-hidden="true" /> {t("Add")}
                </button>
            )}
        </div>
    );
}

export function GanttMilestoneTrack({
    milestones,
    items,
    keyFor,
    onTask,
    onEdit,
    onPublish,
    live = false,
    start,
    days,
    step,
    reviewSlug,
}) {
    const { locale, t } = useLocale();
    const visible = milestones.filter((entry) => {
        const day = dateDay(entry.dueDate);
        return day >= start && day < start + days;
    });
    const groups = groupMilestonesByColumn(visible, start, step);
    return (
        <div className={styles.milestoneTrack} role="group" aria-label={t("Milestone timeline")}>
            {[...groups].map(([column, entries]) => {
                const position = entries.length === 1 ? dateDay(entries[0].dueDate) - start + 0.5 : (column + 0.5) * step;
                const label = entries.length === 1
                    ? `${entries[0].name}, due ${dayLabel(dateDay(entries[0].dueDate), true, locale)}`
                    : `${entries.length} milestones, ${dayLabel(start + column * step, true, locale)}`;
                return (
                    <div key={column} className={styles.milestoneMarkerSlot} style={{ left: `${(position / days) * 100}%` }}>
                        <MilestoneMenu
                            milestones={entries}
                            items={items}
                            keyFor={keyFor}
                            onTask={onTask}
                            onEdit={onEdit}
                            onPublish={onPublish}
                            live={live}
                            reviewSlug={reviewSlug}
                            label={label}
                            marker
                        >
                            <Diamond size={13} fill="currentColor" aria-hidden="true" />
                            {entries.length > 1 && <span>{entries.length}</span>}
                        </MilestoneMenu>
                    </div>
                );
            })}
        </div>
    );
}

export function GanttMilestoneDialog({ milestone, milestones, items, keyFor, onSave, onClose }) {
    const { t } = useLocale();
    const titleId = useId();
    const dialog = useRef(null);
    const [original] = useState(() => ({ milestone, taskIds: linkedMilestoneTaskIds(items, milestone?.id) }));
    const [name, setName] = useState(milestone?.name ?? "");
    const [dueDate, setDueDate] = useState(milestone?.dueDate ?? "");
    const [description, setDescription] = useState(milestone?.description ?? "");
    const [taskIds, setTaskIds] = useState(original.taskIds);
    const [query, setQuery] = useState("");
    const [acknowledgedTransfers, setAcknowledgedTransfers] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [saved, setSaved] = useState(false);
    const [closing, setClosing] = useState(false);
    const tasks = items.filter(usesTaskReview);
    const search = query.trim().toLowerCase();
    const matching = tasks.filter((item) => `${keyFor(item)} ${item.title}`.toLowerCase().includes(search));
    const names = new Map(milestones.map((entry) => [entry.id, entry.name]));
    const transfers = milestoneTransfers(tasks, taskIds, milestone?.id);
    const transferKey = JSON.stringify(transfers);
    const needsApproval = transfers.length > 0 && acknowledgedTransfers !== transferKey;

    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    useEffect(() => {
        if (!saved) return undefined;
        const timeout = window.setTimeout(() => setClosing(true), 540);
        return () => window.clearTimeout(timeout);
    }, [saved]);

    useEffect(() => {
        if (!closing) return undefined;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const timeout = window.setTimeout(onClose, reduced ? 0 : 180);
        return () => window.clearTimeout(timeout);
    }, [closing, onClose]);

    function close() {
        if (pending || closing) return;
        setClosing(true);
    }

    async function submit(event) {
        event.preventDefault();
        if (pending || saved || closing || needsApproval || !name.trim() || !dueDate) return;
        setPending(true);
        setError("");
        try {
            const problem = await onSave(original, { name, dueDate, description, taskIds, acknowledgedTransfers });
            if (problem) setError(problem);
            else setSaved(true);
        } finally {
            setPending(false);
        }
    }

    function changeTask(id, checked) {
        setTaskIds((previous) => (checked ? [...previous, id] : previous.filter((value) => value !== id)));
    }

    const transferNotice = transfers.length > 0 && (
        <section className={formStyles.transfers} aria-label={t("Tasks to move")}>
            <ul>
                {transfers.map(({ id, from }) => (
                    <li key={id}>
                        {keyFor(tasks.find((item) => item.id === id))} · {names.get(from) ?? t("Another milestone")} → {name.trim() || t("New milestone")}
                    </li>
                ))}
            </ul>
            <label>
                <input
                    type="checkbox"
                    checked={!needsApproval}
                    onChange={(event) => setAcknowledgedTransfers(event.target.checked ? transferKey : "")}
                />{" "}
                {t("Confirm task transfers")}
            </label>
        </section>
    );

    return (
        <dialog
            ref={dialog}
            className={`${styles.dialog} ${formStyles.dialog}`}
            data-closing={closing}
            aria-labelledby={titleId}
            onCancel={(event) => {
                event.preventDefault();
                close();
            }}
        >
            <GanttMilestoneForm
                titleId={titleId}
                milestoneId={milestone?.id}
                values={{ name, dueDate, description, query }}
                onChange={{ name: setName, dueDate: setDueDate, description: setDescription, query: setQuery }}
                matching={matching}
                taskIds={taskIds}
                keyFor={keyFor}
                names={names}
                onTaskChange={changeTask}
                onClearTasks={() => setTaskIds([])}
                transferNotice={transferNotice}
                needsApproval={needsApproval}
                error={error}
                pending={pending}
                saved={saved}
                closing={closing}
                onClose={close}
                onSubmit={submit}
            />
        </dialog>
    );
}
