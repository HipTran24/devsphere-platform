"use client";

import { useState } from "react";
import { apiFetch } from "../../lib/api-client";
import useAction from "./useAction";
import useResource from "./useResource";
import { ActionResult, displayDate, projectPath, ResourceState } from "./WorkflowState";
import styles from "./Governance.module.css";

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
function minute(value) {
    const [hours, minutes] = value.split(":").map(Number);
    return hours * 60 + minutes;
}

function CapacityForm({ path, project, developers, refresh }) {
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
        <h2>Add capacity period</h2>
        <fieldset className={styles.stack} disabled={action.pending}>
            <label>Developer<select name="developer" required defaultValue=""><option value="">Select</option>
                {developers.map(({ userId, displayName, email }) => <option key={userId} value={userId}>{displayName || email || userId}</option>)}
            </select></label>
            <label>Effective from<input name="effectiveFrom" required type="date"/></label>
            <label>Minutes per working day<input type="number" name="minutes" defaultValue="480" min="1" max="1440" required/></label>
            <label>Allocation percent<input type="number" name="allocation" defaultValue="100" min="0.01" max="100" step="0.01" required/></label>
            <fieldset className={styles.days}><legend>Working days</legend>
                {weekdays.map((day, index) => <label key={day}><input type="checkbox" name="weekday" value={index + 1} defaultChecked={index < 5}/>{day}</label>)}
            </fieldset>
            <div className={styles.row}><label>Local start<input name="start" type="time" defaultValue="09:00" required/></label>
                <label>Local end<input name="end" type="time" defaultValue="17:00" required/></label></div>
            <div className={styles.row}><label>Skill<input name="skill" maxLength={60}/></label>
                <label>Skill level<input name="level" type="number" min="1" max="5" defaultValue="3" required/></label></div>
            <div><button type="submit" className="devsphere-button devsphere-button-primary">Save capacity</button></div>
        </fieldset>
        {validation && <p role="alert" className={styles.error}>{validation}</p>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error}/>
    </form>;
}

function TimeOffForm({ path, project, developers, records, refresh }) {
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
        <h2>Record time off</h2>
        <fieldset className={styles.stack} disabled={action.pending || !eligible.length}>
            <label>Developer<select name="developer" required defaultValue=""><option value="">Select</option>
                {eligible.map(({ userId, displayName, email }) => (
                    <option key={userId} value={userId}>{displayName || email || userId}</option>
                ))}
            </select></label>
            <label>Start date and time (UTC)<input name="startAt" required type="datetime-local" /></label>
            <label>End date and time (UTC)<input name="endAt" required type="datetime-local" /></label>
            <div><button type="submit" className="devsphere-button devsphere-button-primary">Record time off</button></div>
        </fieldset>
        {!eligible.length && <p className={styles.muted}>Add a developer capacity period first.</p>}
        {validation && <p role="alert" className={styles.error}>{validation}</p>}
        <ActionResult action={action} className={styles.status} errorClassName={styles.error} />
    </form>;
}

export default function ProjectCapacity({ workspaceId, projectId, userId, roles, members }) {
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
        return { ...member, displayName: profile?.displayName, email: profile?.email };
    });
    function refreshCapacity() {
        records.reload();
        project.reload();
        if (person) calendar.reload();
    }
    return <main className={styles.page} id="main-content" tabIndex={-1}>
        <header className={styles.top}><div><h1>Capacity</h1><p className={styles.muted}>Working time and availability used in scheduling.</p></div></header>
        <div className={styles.split}>
            <div className={styles.stack}>
                <ResourceState resource={records} empty={records.data?.length === 0} emptyTitle="No capacity records yet">
                    {records.data?.map((item) => <article key={item.id} className={styles.panel}>
                        <h2>{people.find(({ userId }) => userId === item.developerId)?.displayName || "Developer capacity"}</h2>
                        <dl className={styles.metrics}>
                            <div><dt>Daily minutes</dt><dd>{item.minutesPerDay}</dd></div>
                            <div><dt>Allocation</dt><dd>{item.allocationPct}%</dd></div>
                            <div><dt>Effective from</dt><dd>{displayDate(item.effectiveFrom)}</dd></div>
                        </dl>
                        {item.skillLevels?.length > 0 && <p>{item.skillLevels.map(({ skill, level }) => skill + " " + level + "/5").join(", ")}</p>}
                        <div><button type="button" className="devsphere-button" onClick={() => setPerson(item.developerId)}>View calendar</button></div>
                    </article>)}
                </ResourceState>
                {person && <section className={styles.panel}><div className={styles.row}><h2>Availability calendar</h2>
                    <button type="button" className="devsphere-button" onClick={() => setPerson("")}>Close calendar</button></div>
                    <ResourceState resource={calendar} empty={calendar.data?.days?.length === 0} emptyTitle="No days found">
                        <ul>{calendar.data?.days?.map((day) => <li key={day.date}>{displayDate(day.date)} · {day.availableMinutes} minutes available</li>)}</ul>
                    </ResourceState>
                </section>}
            </div>
            {isPm && <div className={styles.stack}><ResourceState resource={project}>{project.data && (people.length
                ? <>
                    <CapacityForm path={path} project={project.data} developers={people} refresh={refreshCapacity} />
                    <TimeOffForm path={path} project={project.data} developers={people} records={records.data ?? []} refresh={refreshCapacity} />
                </>
                : <div className={styles.panel}><h2>Developer capacity</h2><p>Invite a developer before adding a capacity period.</p></div>)}</ResourceState></div>}
        </div>
    </main>;
}
