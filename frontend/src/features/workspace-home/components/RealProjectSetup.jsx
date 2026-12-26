"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, FolderOpen, UserRoundCheck } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import LoadingState from "../../../components/ui/LoadingState";
import ErrorState from "../../../components/ui/ErrorState";
import EmptyState from "../../../components/ui/EmptyState";
import { formatUiError } from "../../../components/ui/uiStateHelpers";
import { getProject } from "../../../lib/api-client";
import { normalizeProjectTimezone, projectTimezoneOptions, resolveDefaultProjectTimezone } from "../../../lib/project-timezones";
import useWorkspaceProject from "../useWorkspaceProject";
import {
    acceptProjectPm,
    createSetupProject,
    declineProjectPm,
    getCurrentProjectPmAssignment,
    listWorkspaceMembers,
    proposeProjectPm,
} from "../workspace-project-api";
import styles from "../styles/ProjectSetup.module.css";

const homeHref = "/workspace-home#my-workspaces";

function deriveProjectKey(rawName) {
    const words = rawName
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .replace(/[đĐ]/g, "D")
        .toUpperCase()
        .match(/[A-Z0-9]+/g);
    if (!words || words.length === 0) return "";
    const initials = words.map((word) => word[0]).join("").slice(0, 16);
    if (initials.length >= 2) return /^[A-Z]/.test(initials) ? initials : `P${initials}`.slice(0, 16);
    const single = words[0].slice(0, 4);
    if (single.length >= 2 && /^[A-Z]/.test(single)) return single;
    return /^[A-Z]/.test(single) ? `${single}P` : "";
}

export default function RealProjectSetup({ slug, userId }) {
    const { t } = useLocale();
    const router = useRouter();
    const { connection, loading, error, retry } = useWorkspaceProject(slug, userId, { setup: true });
    const [createdProject, setCreatedProject] = useState(null);
    const projectHref = `/w/${encodeURIComponent(slug)}/projects`;
    const workspaceMembersHref = `${projectHref}?section=workspace-members`;

    const homeLink = (
        <Link href={homeHref} className={`devsphere-button ${styles.workspaceHomeLink}`}>
            <ArrowLeft size={16} aria-hidden="true" /> {t("Workspace Home")}
        </Link>
    );

    if (loading && !connection && !createdProject) {
        return (
            <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Project setup")}>
                <LoadingState label={t("Loading project setup…")} />
            </main>
        );
    }

    if (error && !connection) {
        return (
            <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Project setup")}>
                <ErrorState
                    {...formatUiError(error, "Unable to load project setup.")}
                    onRetry={error.status === 403 ? undefined : retry}
                />
                <div className={styles.actions}>{homeLink}</div>
            </main>
        );
    }

    if (!connection) {
        return (
            <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Project setup")}>
                <EmptyState
                    title={t("Workspace not found")}
                    description={t("This address does not match a workspace on your account.")}
                />
                <div className={styles.actions}>{homeLink}</div>
            </main>
        );
    }

    if (!connection.isOwner) {
        return (
            <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Project setup")}>
                <EmptyState
                    title={t("Project setup access denied")}
                    description={t("Only the workspace owner can open setup.")}
                />
                <div className={styles.actions}>{homeLink}</div>
            </main>
        );
    }

    const activeProject = connection.project ?? createdProject;
    if (!activeProject && connection.setupDetails?.projectConfigured) {
        return (
            <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Project setup")}>
                <ErrorState
                    title={t("Project setup changed")}
                    message={t("Reload setup to see the saved project.")}
                    onRetry={retry}
                />
                <div className={styles.actions}>{homeLink}</div>
            </main>
        );
    }

    const setupComplete = Boolean(connection.setupDetails?.pmAssigned);

    return (
        <main className={styles.page} id="main-content" tabIndex={-1} aria-label={t("Project setup")}>
            <ol className={styles.steps} aria-label={t("Setup steps")}>
                <li
                    data-complete={Boolean(activeProject)}
                    aria-current={!activeProject ? "step" : undefined}
                    aria-label={activeProject ? t("Project details, completed") : undefined}
                >
                    <span className={styles.stepMarker} aria-hidden="true">
                        <span className={styles.stepNumber}>1</span>
                        <Check className={styles.stepCheck} size={18} strokeWidth={3} />
                    </span>
                    <span>{t("Project details")}</span>
                </li>
                <li
                    data-complete={setupComplete}
                    aria-current={activeProject && !setupComplete ? "step" : undefined}
                    aria-label={setupComplete ? t("Assign PM, completed") : undefined}
                >
                    <span className={styles.stepMarker} aria-hidden="true">
                        <span className={styles.stepNumber}>2</span>
                        <Check className={styles.stepCheck} size={18} strokeWidth={3} />
                    </span>
                    <span>{t("Assign PM")}</span>
                </li>
            </ol>

            {activeProject ? (
                <AssignProjectManagerStep
                    workspaceId={connection.workspace.id}
                    project={activeProject}
                    userId={userId}
                    pmAssigned={setupComplete}
                    activeMembers={connection.activeMembers}
                    hasProjectAccess={connection.roles.length > 0}
                    projectHref={projectHref}
                    workspaceMembersHref={workspaceMembersHref}
                    homeLink={homeLink}
                    onRefresh={retry}
                    onAssignedSelf={() => router.replace(projectHref)}
                />
            ) : (
                <CreateProjectDetailsStep
                    workspaceId={connection.workspace.id}
                    homeLink={homeLink}
                    onRefresh={retry}
                    onCreated={(project) => {
                        setCreatedProject(project);
                        retry();
                    }}
                />
            )}
        </main>
    );
}

function CreateProjectDetailsStep({ workspaceId, homeLink, onRefresh, onCreated }) {
    const { t } = useLocale();
    const [name, setName] = useState("");
    const [keyDraft, setKeyDraft] = useState(null);
    const [saving, setSaving] = useState(false);
    const [validation, setValidation] = useState(null);
    const [apiError, setApiError] = useState(null);
    const errorId = useId();
    const activeRef = useRef(false);

    useEffect(() => {
        activeRef.current = true;
        return () => { activeRef.current = false; };
    }, []);

    const projectKey = keyDraft ?? deriveProjectKey(name);

    function errorAttributes(field) {
        const invalid = validation?.fields?.includes(field);
        return {
            "aria-invalid": invalid || undefined,
            "aria-describedby": invalid ? errorId : undefined,
        };
    }

    async function handleSubmit(event) {
        event.preventDefault();
        if (saving) return;
        const form = event.currentTarget;
        const details = Object.fromEntries(new FormData(form));
        const trimmedName = (details.name || "").trim();
        const trimmedKey = (details.projectKey || "").trim().toUpperCase();
        const trimmedDescription = (details.description || "").trim();
        const trimmedObjective = (details.objective || "").trim();
        const plannedStart = (details.plannedStart || "").trim();
        const committedDeadline = (details.committedDeadline || "").trim();
        const timezone = normalizeProjectTimezone(details.timezone);

        const fieldErrors = {};
        if (!trimmedName) fieldErrors.name = "Enter a project name.";
        if (!trimmedKey) {
            fieldErrors.projectKey = "Enter a project key.";
        } else if (!/^[A-Z][A-Z0-9]{1,15}$/.test(trimmedKey)) {
            fieldErrors.projectKey = "Use 2 to 16 uppercase letters or numbers, starting with a letter.";
        }
        if (!trimmedObjective) fieldErrors.objective = "Enter a project objective.";
        if (!plannedStart) fieldErrors.plannedStart = "Select a planned start date.";
        if (plannedStart && committedDeadline && committedDeadline < plannedStart) {
            fieldErrors.committedDeadline = "The committed deadline must be on or after the planned start.";
        }
        if (!timezone) fieldErrors.timezone = "Enter a time zone.";

        const invalidFields = Object.keys(fieldErrors);
        if (invalidFields.length > 0) {
            setApiError(null);
            setValidation({
                fields: invalidFields,
                message: invalidFields.length > 1 ? "Complete all required fields." : fieldErrors[invalidFields[0]],
            });
            form.elements.namedItem(invalidFields[0])?.focus();
            return;
        }

        setSaving(true);
        setValidation(null);
        setApiError(null);
        try {
            const created = await createSetupProject(workspaceId, {
                name: trimmedName,
                projectKey: trimmedKey,
                description: trimmedDescription || undefined,
                objective: trimmedObjective,
                plannedStart,
                committedDeadline: committedDeadline || undefined,
                timezone,
                selfAssignPm: false,
            });
            if (activeRef.current) onCreated(created);
        } catch (failure) {
            if (activeRef.current) setApiError(failure);
        } finally {
            if (activeRef.current) setSaving(false);
        }
    }

    return (
        <form className={styles.panel} aria-labelledby="project-details" onSubmit={handleSubmit} aria-busy={saving} noValidate>
            <header className={styles.detailsHeader}>
                <h2 id="project-details">
                    <FolderOpen size={22} aria-hidden="true" />
                    {t("Project details")}
                </h2>
                <span className={styles.modelBadge}>Agile / Scrum</span>
            </header>

            <div className={styles.pair}>
                <label>
                    {t("Project name")}
                    <input
                        name="name"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder={t("e.g. Customer Portal")}
                        maxLength={160}
                        required
                        disabled={saving}
                        {...errorAttributes("name")}
                    />
                </label>
                <label>
                    {t("Project key")}
                    <input
                        name="projectKey"
                        value={projectKey}
                        onChange={(event) => setKeyDraft(event.target.value.toUpperCase())}
                        onBlur={() => { if (keyDraft === "") setKeyDraft(null); }}
                        placeholder={t("e.g. CP")}
                        pattern="[A-Z][A-Z0-9]*"
                        maxLength={16}
                        required
                        disabled={saving}
                        {...errorAttributes("projectKey")}
                    />
                </label>
            </div>

            <label>
                {t("Description")}
                <textarea
                    name="description"
                    rows={3}
                    placeholder={t("Describe the project scope")}
                    disabled={saving}
                />
            </label>

            <label>
                {t("Objective")}
                <textarea
                    name="objective"
                    rows={3}
                    placeholder={t("What should this project achieve?")}
                    required
                    disabled={saving}
                    {...errorAttributes("objective")}
                />
            </label>

            <div className={styles.pair}>
                <label>
                    {t("Planned start")}
                    <input
                        name="plannedStart"
                        type="date"
                        required
                        disabled={saving}
                        {...errorAttributes("plannedStart")}
                    />
                </label>
                <label>
                    {t("Committed deadline")}
                    <input
                        name="committedDeadline"
                        type="date"
                        disabled={saving}
                        {...errorAttributes("committedDeadline")}
                    />
                </label>
            </div>

            <label>
                {t("Time zone")}
                <select
                    name="timezone"
                    defaultValue={resolveDefaultProjectTimezone()}
                    required
                    disabled={saving}
                    {...errorAttributes("timezone")}
                >
                    {projectTimezoneOptions().map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                </select>
            </label>

            {validation && (
                <p id={errorId} className={styles.error} role="alert">
                    {t(validation.message)}
                </p>
            )}
            {apiError && (
                <ErrorState
                    {...formatUiError(apiError, "Unable to create the project.")}
                    onRetry={apiError.status === 409 ? onRefresh : undefined}
                    retryLabel={t("Reload setup")}
                />
            )}

            <div className={styles.actions}>
                {homeLink}
                <button type="submit" className="devsphere-button devsphere-button-primary" disabled={saving}>
                    {t(saving ? "Creating…" : "Create project")} <ArrowRight size={16} aria-hidden="true" />
                </button>
            </div>
        </form>
    );
}

function AssignProjectManagerStep({
    workspaceId,
    project,
    userId,
    pmAssigned,
    activeMembers = [],
    hasProjectAccess,
    projectHref,
    workspaceMembersHref,
    homeLink,
    onRefresh,
    onAssignedSelf,
}) {
    const { t } = useLocale();
    const [roster, setRoster] = useState([]);
    const [proposal, setProposal] = useState(null);
    const [loadingMeta, setLoadingMeta] = useState(true);
    const [pmChoice, setPmChoice] = useState("self");
    const [candidateUserId, setCandidateUserId] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const pmSelectHintId = useId();

    useEffect(() => {
        const controller = new AbortController();
        setLoadingMeta(true);
        Promise.allSettled([
            listWorkspaceMembers(workspaceId, { signal: controller.signal }),
            getCurrentProjectPmAssignment(workspaceId, project.id, { signal: controller.signal }),
        ]).then(([rosterResult, proposalResult]) => {
            if (controller.signal.aborted) return;
            if (rosterResult.status === "fulfilled" && Array.isArray(rosterResult.value)) {
                setRoster(rosterResult.value.filter((member) => !member.status || member.status === "ACTIVE"));
            }
            if (proposalResult.status === "fulfilled") {
                setProposal(proposalResult.value ?? null);
            }
            setLoadingMeta(false);
        });
        return () => controller.abort();
    }, [workspaceId, project.id, pmAssigned]);

    const otherMembers = useMemo(
        () => roster.filter((member) => member.userId !== userId),
        [roster, userId],
    );

    const activePmName = useMemo(() => {
        const pmMember = activeMembers.find((member) => member.roles?.includes("PM"));
        if (!pmMember) return null;
        return roster.find((member) => member.userId === pmMember.userId)?.displayName ?? null;
    }, [activeMembers, roster]);

    const pendingProposal = proposal?.status === "PENDING" ? proposal : null;
    const pendingCandidateName = useMemo(() => {
        if (!pendingProposal) return null;
        const matched = roster.find((member) => member.userId === pendingProposal.candidateUserId);
        return matched?.displayName || matched?.email || t("Team member");
    }, [pendingProposal, roster, t]);

    async function handleAssignSubmit(event) {
        event.preventDefault();
        if (saving || pmAssigned || pendingProposal) return;
        const self = pmChoice === "self";
        const targetId = self ? userId : candidateUserId;
        if (!targetId) return;

        setSaving(true);
        setError(null);
        try {
            const latestBeforePropose = await getProject(workspaceId, project.id);
            const createdProposal = await proposeProjectPm(workspaceId, project.id, {
                candidateUserId: targetId,
                expectedVersion: latestBeforePropose.version,
            });
            if (self) {
                const latestBeforeAccept = await getProject(workspaceId, project.id);
                await acceptProjectPm(workspaceId, project.id, createdProposal.id, {
                    expectedVersion: latestBeforeAccept.version,
                });
                onAssignedSelf();
            } else {
                setProposal(createdProposal);
                onRefresh();
            }
        } catch (failure) {
            setError(failure);
        } finally {
            setSaving(false);
        }
    }

    async function handleAcceptPendingSelf() {
        if (!pendingProposal || saving) return;
        setSaving(true);
        setError(null);
        try {
            const latest = await getProject(workspaceId, project.id);
            await acceptProjectPm(workspaceId, project.id, pendingProposal.id, {
                expectedVersion: latest.version,
            });
            onAssignedSelf();
        } catch (failure) {
            setError(failure);
        } finally {
            setSaving(false);
        }
    }

    async function handleCancelPending() {
        if (!pendingProposal || saving) return;
        setSaving(true);
        setError(null);
        try {
            await declineProjectPm(workspaceId, project.id, pendingProposal.id);
            setProposal({ ...pendingProposal, status: "DECLINED" });
            onRefresh();
        } catch (failure) {
            setError(failure);
        } finally {
            setSaving(false);
        }
    }

    const statusBadgeLabel = project.status === "PLANNING"
        ? t("Planning")
        : project.status === "ACTIVE"
            ? t("Active")
            : t(project.status);

    return (
        <form className={styles.panel} aria-labelledby="assign-pm" onSubmit={handleAssignSubmit} aria-busy={saving}>
            <header className={styles.detailsHeader}>
                <div className={styles.assignmentHeading}>
                    <h2 id="assign-pm">
                        <UserRoundCheck size={22} aria-hidden="true" /> {t("Assign PM")}
                    </h2>
                    <p>{project.projectKey} · {project.name}</p>
                </div>
                <span className={styles.modelBadge}>{statusBadgeLabel}</span>
            </header>

            {pmAssigned ? (
                <div className={styles.assignmentStatus} role="status">
                    <strong>{t("PM assigned")}</strong>
                    <p>
                        {activePmName
                            ? t("{name} is the project manager.", { name: activePmName })
                            : t("Assigned")}
                    </p>
                </div>
            ) : loadingMeta ? (
                <LoadingState label={t("Loading project setup…")} />
            ) : pendingProposal ? (
                <div className={styles.assignmentStatus} role="status">
                    <strong>{t("Pending acceptance")}</strong>
                    <p>{t("{name} must accept to become PM.", { name: pendingCandidateName })}</p>
                    <div className={styles.actions}>
                        {pendingProposal.candidateUserId === userId && (
                            <button
                                type="button"
                                className="devsphere-button devsphere-button-primary"
                                disabled={saving}
                                onClick={handleAcceptPendingSelf}
                            >
                                {t("Accept PM role")}
                            </button>
                        )}
                        <button
                            type="button"
                            className="devsphere-button"
                            disabled={saving}
                            onClick={handleCancelPending}
                        >
                            {t("Decline")}
                        </button>
                    </div>
                </div>
            ) : (
                <fieldset className={styles.pmChoices} aria-labelledby="assign-pm" disabled={saving}>
                    <div className={styles.pmCard}>
                        <label className={styles.pmOption}>
                            <input
                                type="radio"
                                name="pmChoice"
                                value="self"
                                checked={pmChoice === "self"}
                                onChange={() => setPmChoice("self")}
                            />
                            <span>
                                <strong>{t("Assign myself")}</strong>
                                <small>{t("Become the project manager.")}</small>
                            </span>
                        </label>
                    </div>

                    <div className={styles.pmCard}>
                        <label className={styles.pmOption}>
                            <input
                                type="radio"
                                name="pmChoice"
                                value="nominate"
                                checked={pmChoice === "nominate"}
                                onChange={() => setPmChoice("nominate")}
                            />
                            <span>
                                <strong>{t("Assign someone else")}</strong>
                                <small id={pmSelectHintId}>{t("Setup completes after they accept the PM role.")}</small>
                            </span>
                        </label>
                        {pmChoice === "nominate" && (
                            <div className={styles.pmEmailDetails}>
                                <select
                                    name="candidateUserId"
                                    aria-label={t("Project manager")}
                                    aria-describedby={pmSelectHintId}
                                    value={candidateUserId}
                                    onChange={(event) => setCandidateUserId(event.target.value)}
                                    required
                                >
                                    <option value="">{t("Select a workspace member…")}</option>
                                    {otherMembers.map((member) => (
                                        <option key={member.userId} value={member.userId}>
                                            {member.displayName} ({member.email})
                                        </option>
                                    ))}
                                </select>
                                <div className={styles.pmHintRow}>
                                    <span>
                                        {otherMembers.length === 0
                                            ? t("Invite a teammate to the workspace first to nominate them as PM.")
                                            : t("Only active workspace members can be nominated as PM.")}
                                    </span>
                                    <Link href={workspaceMembersHref} className={styles.pmHintLink}>
                                        {t("Workspace members")}
                                    </Link>
                                </div>
                            </div>
                        )}
                    </div>
                </fieldset>
            )}

            {!pmAssigned && !pendingProposal && proposal?.status === "DECLINED" && (
                <p role="status">{t("PM assignment declined")}</p>
            )}

            {error && (
                <ErrorState
                    {...formatUiError(error, "Unable to load project setup.")}
                    onRetry={onRefresh}
                />
            )}

            <div className={styles.actions}>
                {homeLink}
                {pmAssigned ? (
                    <Link
                        href={hasProjectAccess ? projectHref : `${projectHref}?section=settings`}
                        className="devsphere-button devsphere-button-primary"
                    >
                        {t(hasProjectAccess ? "Open project" : "Open project settings")}{" "}
                        <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                ) : !loadingMeta && !pendingProposal ? (
                    <button
                        type="submit"
                        className="devsphere-button devsphere-button-primary"
                        disabled={saving || (pmChoice !== "self" && !(pmChoice === "nominate" && candidateUserId))}
                    >
                        {t("Confirm")}
                    </button>
                ) : null}
            </div>
        </form>
    );
}
