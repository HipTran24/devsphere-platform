"use client";

import { useState } from "react";
import { CalendarRange } from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import useResource from "../../governance/useResource";
import { policyErrors, RequestAiPermission } from "./ProjectAiAccess";
import styles from "./ProjectAiWorkspace.module.css";

export default function ProjectRoadmap({ scope, onPrepared, canGenerate }) {
    const { t, locale, formatNumber } = useLocale();
    const [open, setOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [needsAccess, setNeedsAccess] = useState(false);
    const [referenceNotes, setReferenceNotes] = useState("");
    const data = useResource(open ? scope + "/ai/roadmaps" : null);
    const roadmap = data.data?.[0];
    const applied = roadmap?.appliedPhases ?? [];
    async function request(phase) {
        setPending(true);
        setError("");
        setNeedsAccess(false);
        try {
            const result = await apiFetch(phase == null ? scope + "/ai/roadmaps" : scope + "/ai/roadmaps/" + roadmap.id + "/proposal",
                { method: "POST", body: phase == null ? { locale, referenceNotes: referenceNotes.trim() || undefined } : { phase } });
            if (phase == null) data.reload();
            else {
                try {
                    if (result.status === "DRAFT") {
                        await apiFetch(scope + "/plan-proposals/" + result.id + "/solve", {
                            method: "POST",
                            body: {
                                expectedProposalVersion: result.version,
                                expectedProjectVersion: result.baseProjectVersion,
                                solverLimitSeconds: 15,
                            },
                        });
                    }
                } finally {
                    onPrepared(result.id);
                }
            }
        } catch (cause) {
            setNeedsAccess(cause.code === "AI_ACCESS_REQUIRED");
            setError(cause.code === "ROADMAP_STALE" ? "The approved plan changed. Generate a fresh roadmap."
                : cause.code === "ROADMAP_CONTEXT_TOO_LARGE" ? "The whole plan exceeds the current analysis limit."
                    : policyErrors[cause.code] || "Could not prepare the project roadmap. Try again.");
        } finally { setPending(false); }
    }

    return <details className={styles.card} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary><CalendarRange size={18} aria-hidden="true" />{t("AI project roadmap")}</summary>
        <div className={styles.body} aria-busy={pending || data.pending}>
            <p>{t("Build a project-wide plan from approved requirements, current work, milestones and dependencies.")}</p>
            {canGenerate && <label className={styles.notes}>
                {t("Reference notes (optional)")}
                <textarea rows={3} maxLength={12000} value={referenceNotes} disabled={pending}
                    onChange={(event) => setReferenceNotes(event.target.value)} />
                <small>{t("Notes may be sent to the selected AI provider. The approved DevSphere plan takes priority.")}</small>
            </label>}
            {canGenerate && <div className={styles.actions}>
                <button type="button" disabled={pending} onClick={() => request(null)}>
                    {t(pending ? "Preparing roadmap…" : "Generate project roadmap")}
                </button>
            </div>}
            {(error || data.error) && <p role="alert">{t(error || "Could not load the project roadmap.")}</p>}
            {needsAccess && <RequestAiPermission scope={scope} capability="FULL_ACCESS" />}
            {roadmap && <>
                <p>{roadmap.content.summary}</p>
                {roadmap.content.conflicts?.length > 0 && <div className={styles.entry}>
                    <strong>{t("Differences from the approved plan")}</strong>
                    <ul>{roadmap.content.conflicts.map((item, i) => <li key={i}>{item}</li>)}</ul>
                </div>}
                {canGenerate && applied.length === 0 && <div className={styles.actions}>
                    <button type="button" disabled={pending} onClick={() => request(0)}>{t("Prepare the full schedule")}</button>
                </div>}
                {roadmap.content.phases.map((phase, i) => (
                    <article className={styles.entry} key={i}>
                        <header><h3>{t("Phase {number}", { number: formatNumber(i + 1) })} · {phase.title}</h3>
                            {applied.includes(0) || applied.includes(i + 1) ? <small>{t("Applied")}</small> : null}
                        </header>
                        {phase.epics.map(epic => <div key={epic.key}>
                            <strong>{epic.title}{epic.requirementCode ? " · " + epic.requirementCode : ""}</strong>
                            <ul>{epic.tasks.map(task => <li key={task.key}>
                                {task.title} · {t("{minutes} min", { minutes: formatNumber(task.estimateMinutes) })}
                            </li>)}</ul>
                        </div>)}
                        {canGenerate && !applied.includes(0) && i === applied.length && <div className={styles.actions}>
                            <button type="button" disabled={pending} onClick={() => request(i + 1)}>{t("Prepare this phase")}</button>
                        </div>}
                    </article>
                ))}
            </>}
        </div>
    </details>;
}
