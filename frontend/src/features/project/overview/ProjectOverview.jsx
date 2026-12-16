"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import { ArrowRight, Info, ListChecks, Target } from "lucide-react";
import Link from "next/link";
import styles from "./ProjectOverview.module.css";

export default function ProjectOverview({ project, projectHref, backlogCount, sectionLinks, hasProjectManager }) {
    const { locale, t } = useLocale();
    const dateFormat = new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", { dateStyle: "medium", timeZone: "UTC" });
    const numberFormat = new Intl.NumberFormat(locale);
    const formatDate = (value) => {
        const timestamp = Date.parse(value);
        return Number.isFinite(timestamp) ? dateFormat.format(timestamp) : t("Not set");
    };
    const requirementsHref = sectionLinks ? sectionLinks.Requirements : `${projectHref}?section=requirements`;
    const backlogHref = sectionLinks ? sectionLinks.Backlog : `${projectHref}?section=backlog`;
    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <section className={styles.block} aria-labelledby="overview-project">
                <div className={styles.header}>
                    <h1 id="overview-project">{project.projectKey} · {project.name}</h1>
                    <span className={styles.status}>{project.status === "PLANNING" ? t("Planning") : t(project.status)}</span>
                </div>
                {project.description && <p>{project.description}</p>}
            </section>

            <div className={styles.columns}>
                <section className={styles.block} aria-labelledby="overview-objective">
                    <h2 id="overview-objective"><Target size={16} aria-hidden="true" /> {t("Project objective")}</h2>
                    <p>{project.objective || t("No objective added yet.")}</p>
                </section>
                <section className={styles.block} aria-labelledby="overview-details">
                    <h2 id="overview-details"><Info size={16} aria-hidden="true" /> {t("Project details")}</h2>
                    <dl className={styles.details}>
                        <div><dt>{t("Project manager")}</dt><dd>{project.pmAssignment?.displayName || t(hasProjectManager ? "Assigned" : "Not set")}</dd></div>
                        <div><dt>{t("Planned start")}</dt><dd>{formatDate(project.plannedStart)}</dd></div>
                        <div><dt>{t("Committed deadline")}</dt><dd>{formatDate(project.committedDeadline)}</dd></div>
                    </dl>
                </section>
            </div>

            {(requirementsHref || backlogHref) && <section className={styles.block} aria-labelledby="overview-start">
                <h2 id="overview-start"><ListChecks size={16} aria-hidden="true" /> {t("Get started")}</h2>
                {requirementsHref && <div className={styles.step}>
                    <div>
                        <h3>{t("Define project requirements")}</h3>
                        <p>{t("Capture the project scope before breaking it down into work items.")}</p>
                    </div>
                    <Link href={requirementsHref} className="devsphere-button">
                        {t("Open Requirements")} <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>}
                {backlogHref && <div className={styles.step}>
                    <div>
                        <h3>{t("Backlog")}</h3>
                        {backlogCount !== undefined && <p>{backlogCount ? t(backlogCount === 1 ? "{count} work item" : "{count} work items", { count: numberFormat.format(backlogCount) }) : t("No backlog items yet.")}</p>}
                    </div>
                    <Link href={backlogHref} className="devsphere-button">
                        {t("Open Backlog")} <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>}
            </section>}
        </main>
    );
}
