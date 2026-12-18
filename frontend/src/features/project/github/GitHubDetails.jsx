"use client";

import Link from "next/link";
import { ArrowUpRight, GitCommit, GitPullRequest, Workflow } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import { projectHref } from "../project-routes.js";
import { displayDate, enumLabel } from "../tools/tools-api.js";
import GitHubAiReview from "./GitHubAiReview";
import GitHubHumanReview from "./GitHubHumanReview";
import GitHubQualityGate from "./GitHubQualityGate";
import { evidenceUrl, isPullRequestActivity, statusBadgeKey } from "./live-activity.js";
import styles from "./ProjectGitHub.module.css";

export default function GitHubDetails({
    scope,
    slug,
    projectId,
    repository,
    activity,
    ciRuns = [],
    codeReviews = [],
    canReview = false,
    canContribute = false,
    live = true,
    onCiRecorded,
    onReviewSaved,
}) {
    const { locale, t } = useLocale();
    if (!activity) return null;

    const head = activity.prHeadSha || activity.commitSha;
    const isPr = isPullRequestActivity(activity);
    const isCi = activity.kind === "CI_RUN";
    const externalHref = evidenceUrl(repository, activity);
    const taskKey = activity.task?.itemKey || activity.task?.key;
    const Icon = isCi ? Workflow : isPr ? GitPullRequest : GitCommit;

    return (
        <aside className={styles.inspectorPanel} aria-label={t("Evidence chain")}>
            <header className={styles.detailHeader}>
                <div>
                    <span className={styles.detailEyebrow}>
                        <Icon size={12} aria-hidden="true" style={{ verticalAlign: "-1px", marginInlineEnd: "5px" }} />
                        {isPr && activity.prNumber
                            ? `${t("Pull request")} #${activity.prNumber}`
                            : t(activity.label || enumLabel(activity.kind))}
                    </span>
                    <h3>{activity.title}</h3>
                </div>
                {activity.displayStatus && (
                    <span className={styles.badge} data-status={statusBadgeKey(activity.displayStatus)}>
                        {t(enumLabel(activity.displayStatus))}
                    </span>
                )}
            </header>

            <div className={styles.detailBody}>
                <dl className={styles.detailFacts}>
                    <div className={styles.fullSpan}>
                        <dt>{t(isPr ? "Current head SHA" : "Commit SHA")}</dt>
                        <dd>
                            {head ? (
                                <span className={styles.shaValue}>{head}</span>
                            ) : (
                                <span className={styles.meta}>{t("Head SHA is unavailable.")}</span>
                            )}
                        </dd>
                    </div>
                    <div>
                        <dt>{t("Updated")}</dt>
                        <dd>{displayDate(activity.happenedAt, locale)}</dd>
                    </div>
                    <div>
                        <dt>{t("Actor")}</dt>
                        <dd>{activity.actorLogin ? `@${activity.actorLogin}` : t("Automated")}</dd>
                    </div>
                    <div className={styles.fullSpan}>
                        <dt>{t("Linked task")}</dt>
                        <dd>
                            {activity.workItemId && slug ? (
                                <Link
                                    className={styles.task}
                                    href={projectHref(slug, "backlog", {
                                        task: activity.workItemId,
                                        ...(projectId ? { project: projectId } : {}),
                                    })}
                                >
                                    {taskKey ? `${taskKey} · ${activity.task.title}` : t("Open linked work item")}
                                </Link>
                            ) : (
                                <span className={styles.meta}>{t("Unlinked")}</span>
                            )}
                        </dd>
                    </div>
                </dl>

                {externalHref && (
                    <a className={styles.task} href={externalHref} target="_blank" rel="noreferrer">
                        {t("Open on GitHub")} <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                )}

                <GitHubAiReview
                    scope={scope}
                    activity={activity}
                    canReview={canReview}
                    live={live}
                />

                <GitHubQualityGate
                    scope={scope}
                    activity={activity}
                    ciRuns={ciRuns}
                    codeReviews={codeReviews}
                    canContribute={canContribute}
                    live={live}
                    onCiRecorded={onCiRecorded}
                />

                <GitHubHumanReview
                    scope={scope}
                    activity={activity}
                    reviews={codeReviews}
                    canContribute={canContribute}
                    live={live}
                    onSaved={onReviewSaved}
                />
            </div>
        </aside>
    );
}
