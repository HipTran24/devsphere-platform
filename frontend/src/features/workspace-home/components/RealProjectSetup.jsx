"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import LoadingState from "../../../components/ui/LoadingState";
import ErrorState from "../../../components/ui/ErrorState";
import EmptyState from "../../../components/ui/EmptyState";
import { formatUiError } from "../../../components/ui/uiStateHelpers";
import useWorkspaceProject from "../useWorkspaceProject";
import { createPlanningProject } from "../workspace-project-api";
import styles from "../styles/ProjectSetup.module.css";

const homeHref = "/workspace-home#my-workspaces";

export default function RealProjectSetup({ slug, userId }) {
    const { t } = useLocale();
    const { connection, loading, error, retry } = useWorkspaceProject(slug, userId, { setup: true });
    const projectHref = `/w/${encodeURIComponent(slug)}/projects`;
    const homeLink = (
        <Link href={homeHref} className={`devsphere-button ${styles.workspaceHomeLink}`}>
            <ArrowLeft size={16} aria-hidden="true" /> {t("Workspace Home")}
        </Link>
    );

    function renderSetup() {
        if (loading) return <LoadingState label={t("Loading project setup…")} />;
        if (error) {
            return <ErrorState {...formatUiError(error, "Unable to load project setup.")}
                onRetry={error.status === 403 ? undefined : retry} />;
        }
        if (!connection) {
            return <EmptyState title={t("Workspace not found")} description={t("This address does not match a workspace on your account.")} />;
        }
        if (!connection.isOwner) {
            return <EmptyState title={t("Project setup access denied")} description={t("Only the workspace owner can open setup.")} />;
        }
        if (connection.project) {
            return (
                <section className={styles.panel} aria-label={t("Saved project setup")}>
                    <h2>{connection.project.name}</h2>
                    <dl>
                        <dt>{t("Project key")}</dt><dd>{connection.project.projectKey}</dd>
                        <dt>{t("Status")}</dt><dd>{t(connection.project.status === "PLANNING" ? "Planning" : connection.project.status)}</dd>
                        <dt>{t("Project manager")}</dt><dd>{t(connection.setupDetails.pmAssigned ? "Assigned" : "Pending assignment")}</dd>
                    </dl>
                    {connection.roles.length > 0
                        ? <Link href={projectHref} className="devsphere-button">{t("Open project")}</Link>
                        : <Link href={`${projectHref}?section=settings`} className="devsphere-button">{t("Open project settings")}</Link>}
                </section>
            );
        }
        if (connection.setupDetails.projectConfigured) {
            return <ErrorState title={t("Project setup changed")} message={t("Reload setup to see the saved project.")} onRetry={retry} />;
        }
        return <CreateProjectForm workspaceId={connection.workspace.id} projectHref={projectHref} onRefresh={retry} />;
    }

    return (
        <main className={styles.page} id="main-content" tabIndex={-1} aria-labelledby="real-project-setup">
            <h1 id="real-project-setup">{t("Project setup")}</h1>
            {renderSetup()}
            <div className={styles.actions}>
                {homeLink}
                {connection?.isOwner && <Link href={`${projectHref}?section=workspace-members`} className="devsphere-button">
                    {t("Workspace members")}
                </Link>}
            </div>
        </main>
    );
}

function CreateProjectForm({ workspaceId, projectHref, onRefresh }) {
    const { t } = useLocale();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const [project, setProject] = useState(null);
    const fieldErrorId = useId();
    const activeRef = useRef(false);

    useEffect(() => {
        activeRef.current = true;
        return () => { activeRef.current = false; };
    }, []);

    async function submit(event) {
        event.preventDefault();
        if (saving) return;
        const form = event.currentTarget;
        const details = Object.fromEntries(new FormData(form));
        const name = details.name.trim();
        const projectKey = details.projectKey.trim();
        if (!name || !/^[A-Z][A-Z0-9]{1,15}$/.test(projectKey)) {
            const field = name ? "projectKey" : "name";
            setError({ field, message: name ? "Use 2 to 16 uppercase letters or numbers, starting with a letter." : "Enter a project name." });
            form.elements.namedItem(field).focus();
            return;
        }
        setSaving(true);
        setError(null);
        try {
            const accepted = await createPlanningProject(workspaceId, {
                name, projectKey,
                description: details.description.trim() || undefined,
                objective: details.objective.trim() || undefined,
                plannedStart: details.plannedStart || undefined,
            });
            if (activeRef.current) setProject(accepted);
        } catch (failure) {
            if (activeRef.current) setError(failure);
        } finally {
            if (activeRef.current) setSaving(false);
        }
    }

    function invalidAttributes(field) {
        return error?.field === field ? { "aria-invalid": true, "aria-describedby": fieldErrorId } : {};
    }

    if (project) {
        return (
            <section className={styles.panel} aria-label={t("Project created")}>
                <h2>{project.name}</h2>
                <p role="status">{t("{key} was created. You are the project manager.", { key: project.projectKey })}</p>
                <Link href={projectHref} className="devsphere-button devsphere-button-primary">
                    {t("Open project")} <ArrowRight size={16} aria-hidden="true" />
                </Link>
            </section>
        );
    }

    return (
        <form className={styles.panel} onSubmit={submit} aria-busy={saving}>
            <p>{t("Create a project in Planning and assign yourself as its project manager.")}</p>
            <label>{t("Project name")}
                <input name="name" maxLength={160} required disabled={saving} {...invalidAttributes("name")} />
            </label>
            <label>{t("Project key")}
                <input name="projectKey" maxLength={16} required disabled={saving} {...invalidAttributes("projectKey")}
                    placeholder={t("e.g. CP")} onChange={(event) => { event.currentTarget.value = event.currentTarget.value.toUpperCase(); }} />
                <small>{t("Use 2 to 16 uppercase letters or numbers, starting with a letter.")}</small>
            </label>
            <label>{t("Description")}
                <textarea name="description" rows={3} disabled={saving} />
            </label>
            <label>{t("Objective")}
                <textarea name="objective" rows={3} disabled={saving} />
            </label>
            <label>{t("Planned start")}
                <input name="plannedStart" type="date" disabled={saving} />
            </label>
            <label className={styles.pmOption}>
                <input name="selfAssignPm" type="radio" required disabled={saving} />
                {t("Assign me as project manager")}
            </label>
            {error?.field ? <p id={fieldErrorId} className={styles.error} role="alert">{t(error.message)}</p>
                : error && <ErrorState {...formatUiError(error, "Unable to create the project.")}
                    onRetry={error.status === 409 ? onRefresh : undefined} retryLabel={t("Reload setup")} />}
            <div className={styles.actions}>
                <button className="devsphere-button devsphere-button-primary" type="submit" disabled={saving}>
                    {t(saving ? "Creating…" : "Create project")}
                </button>
            </div>
        </form>
    );
}
