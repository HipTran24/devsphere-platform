"use client";

import { useState } from "react";
import Link from "next/link";
import { GitPullRequest } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import { displayDate, enumLabel, selectHeadEvidence, toolsPost } from "../tools/tools-api.js";
import { StructuredValue, ToolsActionError, useToolsAction } from "../tools/tools-ui";
import { isPullRequestActivity, statusBadgeKey } from "./live-activity.js";
import styles from "./ProjectGitHub.module.css";

export default function GitHubHumanReview({
    scope,
    activity,
    reviews = [],
    canContribute = false,
    live = true,
    onSaved,
}) {
    const { locale, t } = useLocale();
    const head = activity.prHeadSha || activity.commitSha;
    const isPr = isPullRequestActivity(activity);
    const { matches, mismatched } = selectHeadEvidence(activity, reviews);
    const canSubmitReview = canContribute && isPr && Number(activity.prNumber) > 0 && /^[a-f0-9]{40}$/i.test(head || "");

    return (
        <section className={styles.detailGroup} aria-label={t("Code review")}>
            <div className={styles.reviewHeading}>
                <h4>
                    <GitPullRequest size={15} aria-hidden="true" />
                    {t("Code review")}
                </h4>
                <span className={styles.badge} data-status={matches.some((r) => r.status === "PASS" || r.status === "APPROVED")
                    ? "success"
                    : matches.some((r) => r.status === "REQUIRES_CHANGES" || r.status === "CHANGES_REQUESTED")
                        ? "failure"
                        : "pending"}>
                    {matches.length > 0
                        ? t("{count} recorded", { count: matches.length })
                        : t("Awaiting review")}
                </span>
            </div>

            {!head ? (
                <p className={styles.meta}>{t("A head SHA is required to match evidence.")}</p>
            ) : (
                <>
                    {matches.length === 0 && (
                        <p className={styles.meta}>{t("No review is available for this head SHA.")}</p>
                    )}
                    {mismatched && (
                        <p className={styles.warning}>{t("Recorded review evidence also exists for a different head SHA.")}</p>
                    )}
                    {matches.length > 0 && (
                        <ul className={styles.list} aria-label={t("Reviews on the current SHA")}>
                            {matches.map((review) => (
                                <li key={review.id}>
                                    <div className={styles.activity}>
                                        <div>
                                            <strong>{t(enumLabel(review.reviewerKind || "HUMAN"))}</strong>
                                            <span className={styles.meta}>
                                                {displayDate(review.completedAt || review.createdAt, locale)}
                                                {review.headSha && <> · <code>{review.headSha.slice(0, 8)}</code></>}
                                            </span>
                                        </div>
                                        <span className={styles.badge} data-status={statusBadgeKey(review.status)}>
                                            {t(enumLabel(review.status))}
                                        </span>
                                    </div>
                                    {review.summary && <p className={styles.reviewNote}>{review.summary}</p>}
                                    {review.findings?.length > 0 && (
                                        <details className={styles.reviewHistory}>
                                            <summary>{t("Findings")}</summary>
                                            <StructuredValue value={review.findings} />
                                        </details>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}

            {canSubmitReview && (
                <SubmitHumanReviewForm
                    scope={scope}
                    activity={activity}
                    headSha={head}
                    live={live}
                    onSaved={onSaved}
                />
            )}
        </section>
    );
}

function SubmitHumanReviewForm({ scope, activity, headSha, live, onSaved }) {
    const { t } = useLocale();
    const action = useToolsAction();
    const [saved, setSaved] = useState(false);

    function handleSubmit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        const status = String(fields.get("status") || "");
        const summary = String(fields.get("summary") || "").trim();
        if (!status || !summary) return;
        setSaved(false);

        if (!live) {
            onSaved?.({
                id: `demo-review-${Date.now()}`,
                repositoryId: activity.repositoryId,
                workItemId: activity.workItemId || null,
                prNumber: activity.prNumber,
                headSha,
                reviewerKind: "HUMAN",
                status,
                summary,
                completedAt: new Date().toISOString(),
            });
            form.reset();
            setSaved(true);
            return;
        }

        action.run(
            (signal) => toolsPost(scope, "/code-reviews", {
                repositoryId: activity.repositoryId,
                scope: "PR",
                prNumber: activity.prNumber,
                headSha,
                workItemId: activity.workItemId || null,
                status,
                summary,
            }, signal),
            (created) => {
                form.reset();
                setSaved(true);
                onSaved?.(created);
            },
        );
    }

    return (
        <details className={styles.reviewHistory}>
            <summary>{t("Record human review")}</summary>
            <p className={styles.meta}>
                {t("Reviewers must link their GitHub identity and be independent of the pull request author.")}{" "}
                <Link href="/account/github">{t("GitHub account settings")}</Link>
            </p>
            <form className={styles.gateForm} onSubmit={handleSubmit}>
                <label>
                    {t("Review outcome")}
                    <select name="status" defaultValue="" required>
                        <option value="">{t("Choose an outcome")}</option>
                        <option value="PASS">{t("Pass")}</option>
                        <option value="REQUIRES_CHANGES">{t("Requires changes")}</option>
                    </select>
                </label>
                <label>
                    {t("Review summary")}
                    <textarea name="summary" rows={3} maxLength={4000} required />
                </label>
                <div className={styles.rowActions}>
                    <button
                        className="devsphere-button devsphere-button-primary"
                        type="submit"
                        disabled={action.pending}
                    >
                        {t(action.pending ? "Saving review…" : "Save review")}
                    </button>
                </div>
                <ToolsActionError
                    error={action.error}
                    fallback="Could not save the independent review. Check the current head and your GitHub account."
                />
                {saved && <p className={styles.meta} role="status">{t("Review saved.")}</p>}
            </form>
        </details>
    );
}
