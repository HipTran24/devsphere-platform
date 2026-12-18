"use client";

import { useEffect, useState } from "react";
import { ShieldCheck, Workflow } from "lucide-react";
import { apiFetch } from "../../../lib/api-client.js";
import { useLocale } from "../../appearance/LocaleProvider";
import { displayDate, enumLabel, selectHeadEvidence, toolsPost } from "../tools/tools-api.js";
import { StructuredValue, ToolsActionError, useToolsAction } from "../tools/tools-ui";
import { statusBadgeKey } from "./live-activity.js";
import styles from "./ProjectGitHub.module.css";

export default function GitHubQualityGate({
    scope,
    activity,
    ciRuns = [],
    codeReviews = [],
    canContribute = false,
    live = true,
    onCiRecorded,
}) {
    const { locale, t } = useLocale();
    const head = activity.prHeadSha || activity.commitSha;
    const ciEvidence = selectHeadEvidence(activity, ciRuns, { includeUnlinked: true });
    const reviewEvidence = selectHeadEvidence(activity, codeReviews);
    const [gate, setGate] = useState(null);

    useEffect(() => {
        if (!live || !scope || !activity.workItemId) {
            setGate(null);
            return undefined;
        }
        const controller = new AbortController();
        apiFetch(`${scope}/work-items/${encodeURIComponent(activity.workItemId)}/quality-gate`, {
            signal: controller.signal,
            cache: "no-store",
        })
            .then((data) => {
                if (!controller.signal.aborted) setGate(data);
            })
            .catch(() => {
                if (!controller.signal.aborted) setGate(null);
            });
        return () => controller.abort();
    }, [live, scope, activity.workItemId, ciRuns.length, codeReviews.length]);

    const ciPassed = ciEvidence.matches.some((run) => ["SUCCESS", "PASSED", "PASS"].includes(String(run.conclusion || run.status).toUpperCase()));
    const ciFailed = ciEvidence.matches.some((run) => ["FAILURE", "FAILED", "FAIL", "TIMED_OUT"].includes(String(run.conclusion || run.status).toUpperCase()));
    const reviewPassed = reviewEvidence.matches.some((rev) => ["PASS", "APPROVED"].includes(String(rev.status).toUpperCase()));
    const reviewChanges = reviewEvidence.matches.some((rev) => ["REQUIRES_CHANGES", "CHANGES_REQUESTED"].includes(String(rev.status).toUpperCase()));

    const steps = [
        {
            name: t("1. Source SHA"),
            status: head ? "passed" : "pending",
            label: head ? t("Verified") : t("Missing"),
        },
        {
            name: t("2. CI checks"),
            status: ciFailed ? "failure" : ciPassed ? "success" : "pending",
            label: ciFailed ? t("Failed") : ciPassed ? t("Passed") : t("Pending"),
        },
        {
            name: t("3. Human review"),
            status: reviewChanges ? "failure" : reviewPassed ? "success" : "pending",
            label: reviewChanges ? t("Changes requested") : reviewPassed ? t("Approved") : t("Pending"),
        },
        {
            name: t("4. Work-item gate"),
            status: gate?.status ? statusBadgeKey(gate.status) : (activity.workItemId ? (ciPassed && reviewPassed ? "success" : "pending") : "neutral"),
            label: gate?.status
                ? t(enumLabel(gate.status))
                : activity.workItemId
                    ? (!live && ciPassed && reviewPassed ? t("Passed") : t("Evaluating"))
                    : t("Unlinked"),
        },
    ];

    return (
        <>
            <section className={styles.detailGroup} aria-label={t("Quality gate")}>
                <div className={styles.reviewHeading}>
                    <h4>
                        <ShieldCheck size={15} aria-hidden="true" />
                        {t("Quality gate")}
                    </h4>
                    <span className={styles.meta}>
                        {activity.workItemId ? t("4-step verification chain") : t("No work item is linked to this activity.")}
                    </span>
                </div>

                <ol className={styles.gateSteps}>
                    {steps.map((step) => (
                        <li key={step.name}>
                            <strong>{step.name}</strong>
                            <span className={styles.badge} data-status={step.status}>{step.label}</span>
                        </li>
                    ))}
                </ol>

                {gate && (
                    <div>
                        {activity.prNumber && gate.prNumber && gate.prNumber !== activity.prNumber ? (
                            <p className={styles.warning}>
                                {t("The current work-item gate evaluates pull request #{number}.", { number: gate.prNumber })}
                            </p>
                        ) : head && gate.headSha && gate.headSha.toLowerCase() !== head.toLowerCase() ? (
                            <p className={styles.warning}>{t("The current work-item gate evaluates a different head SHA.")}</p>
                        ) : (
                            <>
                                {gate.details && <p className={styles.meta}>{gate.details}</p>}
                                {gate.blockers?.length > 0 && <StructuredValue value={gate.blockers} />}
                            </>
                        )}
                    </div>
                )}
            </section>

            <section className={styles.detailGroup} aria-label={t("CI evidence")}>
                <div className={styles.reviewHeading}>
                    <h4>
                        <Workflow size={15} aria-hidden="true" />
                        {t("CI evidence")}
                    </h4>
                    <span className={styles.badge} data-status={ciFailed ? "failure" : ciPassed ? "success" : "pending"}>
                        {ciEvidence.matches.length > 0
                            ? t("{count} runs", { count: ciEvidence.matches.length })
                            : t("No runs")}
                    </span>
                </div>

                {!head ? (
                    <p className={styles.meta}>{t("A head SHA is required to match evidence.")}</p>
                ) : (
                    <>
                        {ciEvidence.matches.length === 0 && (
                            <p className={styles.meta}>{t("No CI run is available for this head SHA.")}</p>
                        )}
                        {ciEvidence.mismatched && (
                            <p className={styles.warning}>{t("Recorded CI run evidence also exists for a different head SHA.")}</p>
                        )}
                        {ciEvidence.matches.length > 0 && (
                            <ul className={styles.list} aria-label={t("CI runs for current SHA")}>
                                {ciEvidence.matches.map((run) => (
                                    <li key={run.id}>
                                        <div className={styles.activity}>
                                            <div>
                                                <strong>
                                                    {run.githubRunId
                                                        ? `${t("Workflow run")} #${run.githubRunId}`
                                                        : t("Workflow run")}
                                                </strong>
                                                <span className={styles.meta}>
                                                    {displayDate(run.completedAt || run.startedAt || run.createdAt, locale)}
                                                    {run.runAttempt > 1 && ` · ${t("Attempt")} ${run.runAttempt}`}
                                                </span>
                                            </div>
                                            <span className={styles.badge} data-status={statusBadgeKey(run.conclusion || run.status)}>
                                                {t(enumLabel(run.conclusion || run.status))}
                                            </span>
                                        </div>
                                        {run.checks?.length > 0 && (
                                            <details className={styles.reviewHistory}>
                                                <summary>{t("Checks")}</summary>
                                                <StructuredValue value={run.checks} />
                                            </details>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </>
                )}

                {canContribute && /^[a-f0-9]{40}$/i.test(head || "") && (
                    <RecordCiRunForm
                        scope={scope}
                        activity={activity}
                        headSha={head}
                        live={live}
                        onRecorded={onCiRecorded}
                    />
                )}
            </section>
        </>
    );
}

function RecordCiRunForm({ scope, activity, headSha, live, onRecorded }) {
    const { t } = useLocale();
    const action = useToolsAction();
    const [saved, setSaved] = useState(false);

    function handleSubmit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        const githubRunId = Number(fields.get("githubRunId"));
        if (!Number.isSafeInteger(githubRunId) || githubRunId <= 0) return;
        const conclusion = String(fields.get("conclusion") || "SUCCESS");
        const now = new Date().toISOString();
        setSaved(false);

        if (!live) {
            onRecorded?.({
                id: `demo-ci-${Date.now()}`,
                repositoryId: activity.repositoryId,
                githubRunId,
                runAttempt: 1,
                headSha,
                prNumber: activity.prNumber ?? null,
                workItemId: activity.workItemId ?? null,
                status: "COMPLETED",
                conclusion,
                checks: [],
                completedAt: now,
            });
            form.reset();
            setSaved(true);
            return;
        }

        action.run(
            (signal) => toolsPost(scope, "/ci-runs", {
                repositoryId: activity.repositoryId,
                githubRunId,
                runAttempt: 1,
                headSha,
                prNumber: activity.prNumber ?? null,
                workItemId: activity.workItemId ?? null,
                status: "COMPLETED",
                conclusion,
                completedAt: now,
            }, signal),
            (created) => {
                form.reset();
                setSaved(true);
                onRecorded?.(created);
            },
        );
    }

    return (
        <details className={styles.reviewHistory}>
            <summary>{t("Record CI run")}</summary>
            <form className={styles.gateForm} onSubmit={handleSubmit}>
                <label>
                    {t("GitHub run ID")}
                    <input name="githubRunId" inputMode="numeric" pattern="[1-9][0-9]*" placeholder="12345678" required />
                </label>
                <label>
                    {t("Conclusion")}
                    <select name="conclusion" defaultValue="SUCCESS">
                        <option value="SUCCESS">{t("Success")}</option>
                        <option value="FAILURE">{t("Failure")}</option>
                        <option value="CANCELLED">{t("Cancelled")}</option>
                    </select>
                </label>
                <div className={styles.rowActions}>
                    <button
                        className="devsphere-button devsphere-button-primary"
                        type="submit"
                        disabled={action.pending}
                    >
                        {t(action.pending ? "Recording…" : "Save CI run")}
                    </button>
                </div>
                <ToolsActionError error={action.error} fallback="Could not record the CI run. Check the run ID and try again." />
                {saved && <p className={styles.meta} role="status">{t("CI run recorded.")}</p>}
            </form>
        </details>
    );
}
