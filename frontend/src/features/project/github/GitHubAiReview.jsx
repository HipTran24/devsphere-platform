"use client";

import { Sparkles } from "lucide-react";
import ProjectAIAction from "../ai/ProjectAIAction";
import { useLocale } from "../../appearance/LocaleProvider";
import { useActiveAiName } from "../../ai/active-ai";
import { resolveAiReviewJobType } from "./live-activity.js";
import styles from "./ProjectGitHub.module.css";

export default function GitHubAiReview({ scope, activity, canReview, live = true }) {
    const { t } = useLocale();
    const { name: aiName } = useActiveAiName();
    const jobType = resolveAiReviewJobType(activity, canReview);
    if (!jobType || !live || !scope) return null;

    const isPr = jobType === "PR_REVIEW";

    return (
        <section className={styles.detailGroup} aria-label={t("AI Review")}>
            <div className={styles.aiBox}>
                <div className={styles.aiBoxCopy}>
                    <h4>
                        <Sparkles size={15} aria-hidden="true" />
                        {t("{name} code review", { name: aiName })}
                    </h4>
                    <span className={styles.meta}>
                        {t(isPr
                            ? "Review pull request changes and CI results."
                            : "Review commit changes or push metadata.")}
                    </span>
                </div>
                <ProjectAIAction
                    key={`${activity.id}:${jobType}`}
                    scope={scope}
                    type={jobType}
                    targetId={activity.id}
                />
            </div>
        </section>
    );
}
