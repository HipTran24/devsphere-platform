"use client";

import { useState } from "react";
import { Calendar, CalendarOff, Clock, Gauge, Sparkles, UserCheck, Users } from "lucide-react";
import { avatarInitials } from "../../lib/avatar";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import { resolveMemberPosition, resolveRoleBadgeLabel } from "../project/shared/project-specialties";
import useAction from "./useAction";
import useResource from "./useResource";
import { ActionResult, displayDate, projectPath, ResourceState } from "./WorkflowState";
import { formatLocaleDate } from "../appearance/locale";
import styles from "./Governance.module.css";

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const shortWeekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function minute(value) {
    const [hours, minutes] = value.split(":").map(Number);
    return hours * 60 + minutes;
}

function formatClock(totalMinutes) {
    if (!Number.isFinite(totalMinutes)) return "";
    const clamped = Math.max(0, Math.min(1440, Math.round(totalMinutes)));
    const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
    const mm = String(clamped % 60).padStart(2, "0");
    return `${hh}:${mm}`;
}

function summarizeSlotWindow(slots = []) {
    if (!Array.isArray(slots) || !slots.length) return "";
    const starts = slots.map((slot) => slot.startMinute).filter(Number.isFinite);
    const ends = slots.map((slot) => slot.endMinute).filter(Number.isFinite);
    if (!starts.length || !ends.length) return "";
    return `${formatClock(Math.min(...starts))} – ${formatClock(Math.max(...ends))}`;
}

function CapacityForm({ path, project, developers, refresh }) {
    const { t } = useLocale();
    const action = useAction();
    const [validation, setValidation] = useState("");
    function save(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const start = minute(values.get("start"));
        const end = minute(values.get("end"));
        const days = values.getAll("weekday").map(Number);
        if (!days.length || start >= end) {
            setValidation("Choose working dates and an end time after the start.");
            return;
        }
        setValidation("");
        void action.run(async () => {
            const skill = values.get("skill").trim();
            await apiFetch(path + "/resources", { method: "PUT", body: {
                developerId: values.get("developer"),
                effectiveFrom: values.get("effectiveFrom"),
                minutesPerDay: Number(values.get("minutes")),
                allocationPct: Number(values.get("allocation")),
                expectedProjectVersion: project.version,
                weeklySlots: days.map((dayOfWeek) => ({ dayOfWeek, startMinute: start, endMinute: end })),
                skillLevels: skill ? [{ skill, level: Number(values.get("level")) }] : [],
            } });
            form.reset();
            refresh();
        }, "Capacity saved.");
    }
    return <form className={styles.panel} onSubmit={save}>
        <div className={styles.formCardHead}>
            <span className={styles.formIcon} aria-hidden="true"><Gauge size={18} /></span>
            <h2>{t("Add capacity period")}</h2>
        </div>
        <fieldset className={styles.stack} disabled={action.pending}>
            <label>{t("Developer")}<select name="developer" required defaultValue=""><option value="">{t("Select")}</option>
                {developers.map(({ userId, displayName, email }) => <option key={userId} value={userId}>{displayName || email || userId}</option>)}
            </select></label>
            <label>{t("Effective from")}<input name="effectiveFrom" required type="date"/></label>
            <div className={styles.formGrid2}>
                <label>{t("Minutes per working day")}<input type="number" name="minutes" defaultValue="480" min="1" max="1440" required/></label>
                <label>{t("Allocation percent")}<input type="number" name="allocation" defaultValue="100" min="0.01" max="100" step="0.01" required/></label>
            </div>
            <fieldset className={styles.stack}><legend style={{ fontSize: "0.85rem", fontWeight: 600, marginBottom: "6px" }}>{t("Working days")}</legend>
                <div className={styles.dayPickerGrid}>
                    {weekdays.map((day, index) => (
                        <label key={day} className={styles.dayToggle}>
                            <input type="checkbox" name="weekday" value={index + 1} defaultChecked={index < 5}/>
                            {t(day)}
                        </label>
                    ))}
                </div>
            </fieldset>
            <div className={styles.formGrid2}>
                <label>{t("Local start")}<input name="start" type="time" defaultValue="09:00" required/></label>
                <label>{t("Local end")}<input name="end" type="time" defaultValue="17:00" required/></label>
            </div>
            <div className={styles.formGrid2}>
                <label>{t("Skill")}<input name="skill" maxLength={60} placeholder="java, react…"/></label>
                <label>{t("Skill level")}<input name="level" type="number" min="1" max="5" defaultValue="3" required/></label>
            </div>
            <div><button type="submit" className={styles.govBtnPrimary}>{t("Save capacity")}</button></div>
        </fieldset>
        {validation && <p role="alert" className={styles.error}>{t(validation)}</p>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
    </form>;
}

function TimeOffForm({ path, project, developers, records, refresh }) {
    const { t } = useLocale();
    const action = useAction();
    const [validation, setValidation] = useState("");
    const eligible = developers.filter(({ userId }) => records.some(({ developerId }) => developerId === userId));
    function save(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const start = new Date(values.get("startAt") + "Z");
        const end = new Date(values.get("endAt") + "Z");
        if (!(end > start)) {
            setValidation("Enter an end date and time after the start.");
            return;
        }
        setValidation("");
        const developerId = values.get("developer");
        void action.run(async () => {
            await apiFetch(path + "/time-off", { method: "POST", body: {
                developerId,
                startAt: start.toISOString(),
                endAt: end.toISOString(),
                expectedProjectVersion: project.version,
                capacityVersions: records.filter((record) => record.developerId === developerId)
                    .map(({ id, version }) => ({ id, expectedVersion: version })),
            } });
            form.reset();
            refresh();
        }, "Time off recorded.");
    }
    return <form className={styles.panel} onSubmit={save}>
        <div className={styles.formCardHead}>
            <span className={styles.formIcon} aria-hidden="true"><CalendarOff size={18} /></span>
            <h2>{t("Record time off")}</h2>
        </div>
        <fieldset className={styles.stack} disabled={action.pending || !eligible.length}>
            <label>{t("Developer")}<select name="developer" required defaultValue=""><option value="">{t("Select")}</option>
                {eligible.map(({ userId, displayName, email }) => (
                    <option key={userId} value={userId}>{displayName || email || userId}</option>
                ))}
            </select></label>
            <div className={styles.formGrid2}>
                <label>{t("Start date and time (UTC)")}<input name="startAt" required type="datetime-local" /></label>
                <label>{t("End date and time (UTC)")}<input name="endAt" required type="datetime-local" /></label>
            </div>
            <div><button type="submit" className={styles.govBtnPrimary}>{t("Record time off")}</button></div>
        </fieldset>
        {!eligible.length && <p className={styles.muted}>{t("Add a developer capacity period first.")}</p>}
        {validation && <p role="alert" className={styles.error}>{t(validation)}</p>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error} />
    </form>;
}

export default function ProjectCapacity({ workspaceId, projectId, userId, roles, members }) {
    const { locale, t, formatNumber } = useLocale();
    const path = projectPath(workspaceId, projectId);
    const isPm = roles.includes("PM");
    const developers = members.filter((member) => member.roles.includes("DEVELOPER"));
    const records = useResource(path + "/resources" + (isPm ? "" : "?developerId=" + encodeURIComponent(userId)));
    const project = useResource(isPm ? path : null);
    const roster = useResource(isPm ? "/api/v1/workspaces/" + encodeURIComponent(workspaceId) + "/members" : null);
    const [person, setPerson] = useState("");
    const calendar = useResource(person ? path + "/resources/" + encodeURIComponent(person) + "/calendar" : null);
    const people = developers.map((member) => {
        const profile = roster.data?.find((item) => item.userId === member.userId);
        return {
            ...member,
            displayName: member.displayName || profile?.displayName,
            email: member.email || profile?.email,
        };
    });

    function refreshCapacity() {
        records.reload();
        project.reload();
        if (person) calendar.reload();
    }

    const rows = records.data ?? [];
    const configuredDeveloperIds = new Set(rows.map((item) => item.developerId));
    const totalEffectiveMinutes = Math.round(
        rows.reduce((sum, item) => sum + (Number(item.minutesPerDay || 0) * Number(item.allocationPct || 0)) / 100, 0),
    );
    const totalEffectiveHours = Math.round((totalEffectiveMinutes / 60) * 10) / 10;
    const avgAllocation = rows.length
        ? Math.round(rows.reduce((sum, item) => sum + Number(item.allocationPct || 0), 0) / rows.length)
        : 0;
    const totalTimeOff = rows.reduce((sum, item) => sum + (item.timeOff?.length || 0), 0);
    const activeCalendarPerson = people.find((entry) => entry.userId === person);

    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}>
            <div>
                <h1>{t("Capacity")}</h1>
                <p className={styles.muted}>{t("Working time and availability used in scheduling.")}</p>
            </div>
        </header>

        {records.data && (
            <section className={styles.summaryGrid} aria-label={t("Capacity")}>
                <article className={styles.summaryTile} data-accent="brand">
                    <span className={styles.summaryLabel}>{t("Scheduled developers")}<Users size={16} aria-hidden="true" /></span>
                    <strong className={styles.summaryValue}>
                        {formatNumber(configuredDeveloperIds.size)} / {formatNumber(Math.max(people.length, configuredDeveloperIds.size))}
                    </strong>
                    <span className={styles.summarySub}>{t("Eligible for scheduling")}</span>
                </article>
                <article className={styles.summaryTile}>
                    <span className={styles.summaryLabel}>{t("Daily team capacity")}<Clock size={16} aria-hidden="true" /></span>
                    <strong className={styles.summaryValue}>{t("{hours}h / day", { hours: formatNumber(totalEffectiveHours) })}</strong>
                    <span className={styles.summarySub}>{t("{minutes} min / day", { minutes: formatNumber(totalEffectiveMinutes) })}</span>
                </article>
                <article className={styles.summaryTile} data-accent="good">
                    <span className={styles.summaryLabel}>{t("Average allocation")}<UserCheck size={16} aria-hidden="true" /></span>
                    <strong className={styles.summaryValue}>{formatNumber(avgAllocation)}%</strong>
                    <div className={styles.miniBarTrack} aria-hidden="true">
                        <div className={styles.miniBarFill} style={{ width: `${Math.min(100, avgAllocation)}%` }} />
                    </div>
                </article>
                <article className={styles.summaryTile} data-accent={totalTimeOff > 0 ? "warn" : undefined}>
                    <span className={styles.summaryLabel}>{t("Scheduled time off")}<CalendarOff size={16} aria-hidden="true" /></span>
                    <strong className={styles.summaryValue}>{formatNumber(totalTimeOff)}</strong>
                    <span className={styles.summarySub}>{t("{count} windows", { count: formatNumber(totalTimeOff) })}</span>
                </article>
            </section>
        )}

        <div className={styles.capacitySplit}>
            <div className={styles.stack}>
                <ResourceState resource={records} empty={records.data?.length === 0} emptyTitle="No capacity records yet">
                    {rows.map((item) => {
                        const profile = people.find(({ userId: id }) => id === item.developerId);
                        const name = profile?.displayName || profile?.email || t("Developer capacity");
                        const specialty = resolveRoleBadgeLabel(
                            { roles: profile?.roles ?? ["DEVELOPER"], position: resolveMemberPosition(profile) },
                            t,
                        );
                        const activeDays = new Set((item.weeklySlots ?? []).map((slot) => slot.dayOfWeek));
                        const slotWindow = summarizeSlotWindow(item.weeklySlots);
                        const dailyHours = Math.round(((Number(item.minutesPerDay) || 0) / 60) * 10) / 10;
                        const allocNum = Number(item.allocationPct ?? 0);
                        const isEligible = item.eligibility !== "INELIGIBLE";
                        const calendarOpen = person === item.developerId;

                        return <article key={item.id} className={styles.capacityCard}>
                            <div className={styles.capacityHeader}>
                                <div className={styles.personIdentity}>
                                    <span className={styles.avatarBadge} aria-hidden="true">{avatarInitials(name)}</span>
                                    <div className={styles.personMeta}>
                                        <div className={styles.personTitleRow}>
                                            <h2>{name}</h2>
                                            {specialty && <span className={styles.roleTag}>{specialty}</span>}
                                        </div>
                                        {profile?.email && profile.displayName && <small>{profile.email}</small>}
                                    </div>
                                </div>
                                <span className={styles.toneBadge} data-tone={isEligible ? "good" : "warn"}>
                                    {t(isEligible ? "Eligible for scheduling" : "Not eligible")}
                                </span>
                            </div>

                            <dl className={styles.metricTiles}>
                                <div className={styles.metricTile}>
                                    <dt>{t("Daily minutes")}</dt>
                                    <dd>{formatNumber(item.minutesPerDay)}</dd>
                                    <span className={styles.metricHint}>{t("{hours}h / day", { hours: formatNumber(dailyHours) })}</span>
                                </div>
                                <div className={styles.metricTile}>
                                    <dt>{t("Allocation")}</dt>
                                    <dd>{formatNumber(allocNum)}%</dd>
                                    <div className={styles.miniBarTrack} aria-hidden="true">
                                        <div className={styles.miniBarFill} style={{ width: `${Math.min(100, allocNum)}%` }} />
                                    </div>
                                </div>
                                <div className={styles.metricTile}>
                                    <dt>{t("Effective from")}</dt>
                                    <dd>{t(displayDate(item.effectiveFrom, locale))}</dd>
                                    <span className={styles.metricHint}>
                                        {item.effectiveTo ? t(displayDate(item.effectiveTo, locale)) : t("Ongoing")}
                                    </span>
                                </div>
                            </dl>

                            <div className={styles.detailBlock}>
                                <div className={styles.detailBlockHead}>
                                    <span className={styles.detailBlockTitle}><Clock size={14} aria-hidden="true" />{t("Weekly schedule")}</span>
                                    {slotWindow && <span className={styles.toneBadge} data-tone="brand">{slotWindow}</span>}
                                </div>
                                <div className={styles.weekdayStrip}>
                                    {shortWeekdays.map((shortDay, index) => (
                                        <span key={shortDay} className={styles.weekdayBadge} data-active={activeDays.has(index + 1)}>
                                            {t(shortDay)}
                                        </span>
                                    ))}
                                </div>
                            </div>

                            <div className={styles.detailBlock}>
                                <div className={styles.detailBlockHead}>
                                    <span className={styles.detailBlockTitle}><Sparkles size={14} aria-hidden="true" />{t("Skills")}</span>
                                </div>
                                {item.skillLevels?.length > 0 ? (
                                    <div className={styles.skillChips}>
                                        {item.skillLevels.map(({ skill, level }) => (
                                            <span key={skill} className={styles.skillChip}>
                                                <span>{skill}</span>
                                                <span className={styles.skillDots} aria-hidden="true">
                                                    {[1, 2, 3, 4, 5].map((step) => (
                                                        <span key={step} className={styles.skillDot} data-filled={step <= level} />
                                                    ))}
                                                </span>
                                                <span className={styles.skillScore}>{level}/5</span>
                                            </span>
                                        ))}
                                    </div>
                                ) : <small>{t("No skills listed")}</small>}
                            </div>

                            {item.timeOff?.length > 0 && (
                                <div className={styles.timeOffNotice}>
                                    <strong><CalendarOff size={14} aria-hidden="true" />{t("Recorded time off")}</strong>
                                    <ul className={styles.timeOffList}>
                                        {item.timeOff.map((window, idx) => (
                                            <li key={`${window.startAt}-${idx}`}>
                                                {formatLocaleDate(locale, window.startAt, { dateStyle: "medium", timeStyle: "short" })} → {formatLocaleDate(locale, window.endAt, { dateStyle: "medium", timeStyle: "short" })}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            <div className={styles.cardFooter}>
                                <button
                                    type="button"
                                    className={calendarOpen ? styles.govBtnPrimary : styles.govBtn}
                                    aria-pressed={calendarOpen}
                                    onClick={() => setPerson(calendarOpen ? "" : item.developerId)}
                                >
                                    <Calendar size={15} aria-hidden="true" />
                                    {t(calendarOpen ? "Close calendar" : "View calendar")}
                                </button>
                            </div>
                        </article>;
                    })}
                </ResourceState>

                {person && <section className={styles.panel}>
                    <div className={styles.capacityHeader}>
                        <div>
                            <h2>{t("Availability calendar")}{activeCalendarPerson?.displayName ? ` · ${activeCalendarPerson.displayName}` : ""}</h2>
                        </div>
                        <button type="button" className={styles.govBtn} onClick={() => setPerson("")}>{t("Close calendar")}</button>
                    </div>
                    <ResourceState resource={calendar} empty={calendar.data?.days?.length === 0} emptyTitle="No days found">
                        <ul className={styles.calendarGrid}>
                            {calendar.data?.days?.map((day) => {
                                const rawMins = Number(day.rawAvailableMinutes ?? day.availableMinutes ?? 0);
                                const budgetMins = Number(day.dailyBudgetMinutes ?? rawMins);
                                const mins = rawMins > 0 ? Math.min(rawMins, budgetMins > 0 ? budgetMins : rawMins) : 0;
                                const barBase = Math.max(480, budgetMins);
                                const pct = mins > 0 ? Math.min(100, Math.round((mins / barBase) * 100)) : 0;
                                return <li key={day.date} className={styles.calendarDay} data-off={mins === 0}>
                                    <strong>{displayDate(day.date, locale)}</strong>
                                    <span>{t("{minutes} minutes available", { minutes: formatNumber(mins) })}</span>
                                    <div className={styles.miniBarTrack} aria-hidden="true">
                                        <div className={styles.miniBarFill} style={{ width: `${pct}%` }} />
                                    </div>
                                </li>;
                            })}
                        </ul>
                    </ResourceState>
                </section>}
            </div>

            {isPm && <div className={styles.stack}><ResourceState resource={project}>{project.data && (people.length
                ? <>
                    <CapacityForm path={path} project={project.data} developers={people} refresh={refreshCapacity} />
                    <TimeOffForm path={path} project={project.data} developers={people} records={rows} refresh={refreshCapacity} />
                </>
                : <div className={styles.panel}><h2>{t("Developer capacity")}</h2><p>{t("Invite a developer before adding a capacity period.")}</p></div>)}</ResourceState></div>}
        </div>
    </main>;
}
