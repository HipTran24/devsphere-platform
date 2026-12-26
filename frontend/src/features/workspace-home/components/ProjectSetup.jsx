"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import { ArrowLeft, ArrowRight, Check, FolderOpen, Mail, UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { useAuth } from "../../auth/components/AuthProvider";
import { normalizeProjectTimezone, projectTimezoneOptions, resolveDefaultProjectTimezone } from "../../../lib/project-timezones";
import {
    createDemoProject, pendingProjectManager, proposeProjectManager, readProject, restoreDemoPmAssignment, sampleProject, workspaceList,
} from "../demo-workspaces";
import RealProjectSetup from "./RealProjectSetup";
import useWorkspaceUpdates from "../useWorkspaceUpdates";
import styles from "../styles/ProjectSetup.module.css";

const homeHref = "/workspace-home#my-workspaces";
const requiredFields = {
    name: "Enter a project name.",
    projectKey: "Enter a project key.",
    objective: "Enter a project objective.",
    plannedStart: "Select a planned start date.",
    committedDeadline: "Select a committed deadline.",
    timezone: "Enter a time zone.",
};

export default function ProjectSetup({ slug }) {
    const { session } = useAuth();
    return session.isReal
        ? <RealProjectSetup key={JSON.stringify([session.user.id, slug])} slug={slug} userId={session.user.id} />
        : <DemoProjectSetup slug={slug} session={session} />;
}

function DemoProjectSetup({ slug, session }) {
    const { t } = useLocale();
    const router = useRouter();
    const userEmail = session.user.email;
    useWorkspaceUpdates();
    const workspace = workspaceList(userEmail).find((item) => item.slug === slug);
    const project = readProject(userEmail, slug) ?? (workspace?.status === "ACTIVE" ? sampleProject(slug) : null);
    const [name, setName] = useState("");
    const [keyDraft, setKeyDraft] = useState(null);
    const [validation, setValidation] = useState(null);
    const [pmChoice, setPmChoice] = useState("");
    const [candidateEmail, setCandidateEmail] = useState("");
    const [saving, setSaving] = useState(false);
    const errorId = useId();
    const pmEmailHintId = useId();
    const suggestedKey = name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "D")
        .toUpperCase().match(/[A-Z0-9]+/g)?.map((word) => word[0]).join("").slice(0, 16) ?? "";
    const projectKey = keyDraft ?? suggestedKey;

    function errorAttributes(field) {
        const invalid = validation?.fields.includes(field);
        return {
            "aria-invalid": invalid || undefined,
            "aria-describedby": invalid ? errorId : undefined,
        };
    }

    async function createProject(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const details = Object.fromEntries(new FormData(form));
        for (const field of Object.keys(requiredFields)) {
            details[field] = details[field].trim();
        }
        details.timezone = normalizeProjectTimezone(details.timezone);
        const missingFields = Object.keys(requiredFields).filter((field) => !details[field]);
        const errors = Object.fromEntries(missingFields.map((field) => [field, requiredFields[field]]));
        if (form.elements.namedItem("projectKey").validity.patternMismatch) {
            errors.projectKey = "Start the project key with a letter and use only uppercase letters and numbers.";
        }
        if (details.plannedStart && details.committedDeadline && details.committedDeadline < details.plannedStart) {
            errors.committedDeadline = "The committed deadline must be on or after the planned start.";
        }

        const invalidFields = Object.keys(requiredFields).filter((field) => errors[field]);
        if (invalidFields.length) {
            setValidation({
                fields: invalidFields,
                message: missingFields.length > 1 ? "Complete all required fields." : errors[invalidFields[0]],
            });
            form.elements.namedItem(invalidFields[0]).focus();
            return;
        }

        try {
            setValidation(null);
            setSaving(true);
            await createDemoProject(session.user, slug, details);
        } catch (error) {
            setValidation({ fields: [], message: error.message });
        } finally {
            setSaving(false);
        }
    }

    const pending = pendingProjectManager(project);
    const currentPm = project?.pmAssignment?.status === "ACCEPTED" ? project.pmAssignment : null;
    const assignment = pending ?? currentPm;
    const setupComplete = Boolean(currentPm);
    const canSetUp = workspace?.role === "Owner" && (workspace.status === "SETUP_INCOMPLETE" || setupComplete);

    async function assignPm(event) {
        event.preventDefault();
        if (!canSetUp || assignment) return;
        const self = pmChoice === "self";
        if (!self && (pmChoice !== "nominate" || !candidateEmail.trim())) return;
        try {
            setValidation(null);
            setSaving(true);
            await proposeProjectManager(session.user, slug, candidateEmail, self);
            router.replace(`/w/${encodeURIComponent(slug)}/projects`);
        } catch (error) {
            setValidation({ fields: [], message: error.message });
        } finally {
            setSaving(false);
        }
    }

    async function restorePendingAssignment() {
        setSaving(true);
        setValidation(null);
        try {
            await restoreDemoPmAssignment(session.user, slug);
        } catch (error) {
            setValidation({ fields: [], message: error.message });
        } finally {
            setSaving(false);
        }
    }

    const workspaceHomeLink = (
        <Link href={homeHref} className={`devsphere-button ${styles.workspaceHomeLink}`}>
            <ArrowLeft size={16} aria-hidden="true" /> {t("Workspace Home")}
        </Link>
    );

    return (
        <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Project setup")}>
            {!canSetUp ? (
                <>
                    <h1>{t("Project setup is unavailable")}</h1>
                    {workspaceHomeLink}
                </>
            ) : (
                <>
                    <ol className={styles.steps} aria-label={t("Setup steps")}>
                        <li data-complete={Boolean(project)} aria-current={!project ? "step" : undefined}
                            aria-label={project ? t("Project details, completed") : undefined}>
                            <span className={styles.stepMarker} aria-hidden="true">
                                <span className={styles.stepNumber}>1</span>
                                <Check className={styles.stepCheck} size={18} strokeWidth={3} />
                            </span>
                            <span>{t("Project details")}</span>
                        </li>
                        <li data-complete={setupComplete} aria-current={project && !setupComplete ? "step" : undefined}
                            aria-label={setupComplete ? t("Assign PM, completed") : undefined}>
                            <span className={styles.stepMarker} aria-hidden="true">
                                <span className={styles.stepNumber}>2</span>
                                <Check className={styles.stepCheck} size={18} strokeWidth={3} />
                            </span>
                            <span>{t("Assign PM")}</span>
                        </li>
                    </ol>

                    {project ? (
                        <form className={styles.panel} aria-labelledby="assign-pm" onSubmit={assignPm}>
                            <header className={styles.detailsHeader}>
                                <div className={styles.assignmentHeading}>
                                    <h2 id="assign-pm"><UserRoundCheck size={22} aria-hidden="true" /> {t("Assign PM")}</h2>
                                    <p>{project.projectKey} · {project.name}</p>
                                </div>
                                <span className={styles.modelBadge}>{t("Planning")}</span>
                            </header>
                            {assignment ? (
                                <div className={styles.assignmentStatus} role="status">
                                    <strong>{t(pending ? "Pending acceptance" : "PM assigned")}</strong>
                                    <p>{pending
                                        ? t("{name} must accept to become PM.", { name: assignment.displayName })
                                        : t("{name} is the project manager.", { name: assignment.displayName })}</p>
                                    {pending && !pending.id && (
                                        <button type="button" className="devsphere-button" disabled={saving} onClick={restorePendingAssignment}>
                                            {t("Restore pending assignment")}
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <fieldset className={styles.pmChoices} aria-labelledby="assign-pm">
                                    <div className={styles.pmCard}>
                                        <label className={styles.pmOption}>
                                            <input type="radio" name="pmChoice" value="self" checked={pmChoice === "self"} onChange={() => setPmChoice("self")} />
                                            <span><strong>{t("Assign myself")}</strong><small>{t("Become the project manager.")}</small></span>
                                        </label>
                                    </div>
                                    <div className={styles.pmCard}>
                                        <label className={styles.pmOption}>
                                            <input type="radio" name="pmChoice" value="nominate" checked={pmChoice === "nominate"} onChange={() => setPmChoice("nominate")} />
                                            <span>
                                                <strong>{t("Assign someone else")}</strong>
                                                <small id={pmEmailHintId}>{t("Setup completes after they accept the PM role.")}</small>
                                            </span>
                                        </label>
                                        {pmChoice === "nominate" && (
                                            <div className={styles.pmEmailDetails}>
                                                <div className={styles.pmEmailInput}>
                                                    <Mail size={16} aria-hidden="true" />
                                                    <input type="email" name="candidateEmail" value={candidateEmail} required maxLength={254}
                                                        aria-label={t("PM email")} aria-describedby={pmEmailHintId} placeholder={t("name@example.com")}
                                                        onChange={(event) => setCandidateEmail(event.target.value)} />
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </fieldset>
                            )}
                            {!assignment && project.lastPmResponse?.status === "DECLINED" && (
                                <p role="status">{t("{name} declined the PM assignment.", { name: project.lastPmResponse.displayName })}</p>
                            )}
                            {validation && <p className={styles.error} role="alert">{t(validation.message)}</p>}
                            <div className={styles.actions}>
                                {workspaceHomeLink}
                                {!assignment && (
                                    <button type="submit" className="devsphere-button devsphere-button-primary"
                                        disabled={saving || (pmChoice !== "self" && !(pmChoice === "nominate" && candidateEmail.trim()))}>
                                        {t("Confirm")}
                                    </button>
                                )}
                            </div>
                        </form>
                    ) : (
                        <form className={styles.panel} aria-labelledby="project-details" onSubmit={createProject} noValidate>
                            <header className={styles.detailsHeader}>
                                <h2 id="project-details">
                                    <FolderOpen size={22} aria-hidden="true" />
                                    {t("Project details")}
                                </h2>
                                <span className={styles.modelBadge}>Agile / Scrum</span>
                            </header>
                            <div className={styles.pair}>
                                <label>{t("Project name")}
                                    <input name="name" value={name} onChange={(event) => setName(event.target.value)}
                                        placeholder={t("e.g. Customer Portal")} maxLength={160} required {...errorAttributes("name")} />
                                </label>
                                <label>{t("Project key")}
                                    <input name="projectKey" value={projectKey} onChange={(event) => setKeyDraft(event.target.value.toUpperCase())}
                                        onBlur={() => { if (keyDraft === "") setKeyDraft(null); }}
                                        placeholder={t("e.g. CP")} pattern="[A-Z][A-Z0-9]*" maxLength={16} required {...errorAttributes("projectKey")} />
                                </label>
                            </div>
                            <label>{t("Description")}
                                <textarea name="description" rows={3} placeholder={t("Describe the project scope")} />
                            </label>
                            <label>{t("Objective")}
                                <textarea name="objective" rows={3} placeholder={t("What should this project achieve?")} required {...errorAttributes("objective")} />
                            </label>
                            <div className={styles.pair}>
                                <label>{t("Planned start")}
                                    <input name="plannedStart" type="date" required {...errorAttributes("plannedStart")} />
                                </label>
                                <label>{t("Committed deadline")}
                                    <input name="committedDeadline" type="date" required {...errorAttributes("committedDeadline")} />
                                </label>
                            </div>
                            <label>{t("Time zone")}
                                <select name="timezone" defaultValue={resolveDefaultProjectTimezone()} required {...errorAttributes("timezone")}>
                                    {projectTimezoneOptions().map((option) => (
                                        <option key={option.value} value={option.value}>{option.label}</option>
                                    ))}
                                </select>
                            </label>
                            <p id={errorId} className={styles.error} aria-live="polite" aria-atomic="true" hidden={!validation}>
                                {t(validation?.message)}
                            </p>
                            <div className={styles.actions}>
                                {workspaceHomeLink}
                                <button type="submit" className="devsphere-button devsphere-button-primary" disabled={saving}>
                                    {t("Create project")} <ArrowRight size={16} aria-hidden="true" />
                                </button>
                            </div>
                        </form>
                    )}
                </>
            )}
        </main>
    );
}
