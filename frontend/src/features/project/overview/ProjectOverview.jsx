import { ArrowRight, Info, ListChecks, Target } from "lucide-react";
import Link from "next/link";
import styles from "./ProjectOverview.module.css";

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

function formatDate(value) {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? dateFormat.format(timestamp) : "Not set";
}

export default function ProjectOverview({ project, projectHref, backlogCount, sectionLinks, hasProjectManager }) {
    const requirementsHref = sectionLinks ? sectionLinks.Requirements : `${projectHref}?section=requirements`;
    const backlogHref = sectionLinks ? sectionLinks.Backlog : `${projectHref}?section=backlog`;
    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <section className={styles.block} aria-labelledby="overview-project">
                <div className={styles.header}>
                    <h1 id="overview-project">{project.projectKey} · {project.name}</h1>
                    <span className={styles.status}>{project.status === "PLANNING" ? "Planning" : project.status}</span>
                </div>
                {project.description && <p>{project.description}</p>}
            </section>

            <div className={styles.columns}>
                <section className={styles.block} aria-labelledby="overview-objective">
                    <h2 id="overview-objective"><Target size={16} aria-hidden="true" /> Project objective</h2>
                    <p>{project.objective || "No objective added yet."}</p>
                </section>
                <section className={styles.block} aria-labelledby="overview-details">
                    <h2 id="overview-details"><Info size={16} aria-hidden="true" /> Project details</h2>
                    <dl className={styles.details}>
                        <div><dt>Project manager</dt><dd>{project.pmAssignment?.displayName || (hasProjectManager ? "Assigned" : "Not set")}</dd></div>
                        <div><dt>Planned start</dt><dd>{formatDate(project.plannedStart)}</dd></div>
                        <div><dt>Committed deadline</dt><dd>{formatDate(project.committedDeadline)}</dd></div>
                    </dl>
                </section>
            </div>

            {(requirementsHref || backlogHref) && <section className={styles.block} aria-labelledby="overview-start">
                <h2 id="overview-start"><ListChecks size={16} aria-hidden="true" /> Get started</h2>
                {requirementsHref && <div className={styles.step}>
                    <div>
                        <h3>Define project requirements</h3>
                        <p>Capture the project scope before breaking it down into work items.</p>
                    </div>
                    <Link href={requirementsHref} className="devsphere-button">
                        Open Requirements <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>}
                {backlogHref && <div className={styles.step}>
                    <div>
                        <h3>Backlog</h3>
                        {backlogCount !== undefined && <p>{backlogCount ? `${backlogCount} ${backlogCount === 1 ? "work item" : "work items"}` : "No backlog items yet."}</p>}
                    </div>
                    <Link href={backlogHref} className="devsphere-button">
                        Open Backlog <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>}
            </section>}
        </main>
    );
}
