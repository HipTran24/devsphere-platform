import { Activity, AlertCircle, Check, ChevronDown, Circle, ClipboardCheck, FileText, GitPullRequest } from "lucide-react";
import { progressFields } from "../backlog/task-progress";
import { criterionStatus, criterionStatusLabels, evidenceTypes, normalizeCriterionEvidence } from "../backlog/task-review";
import { TaskReviewHistory } from "../backlog/TaskReviewControls";
import styles from "./TaskInspector.module.css";

const evidenceIcons = { PR: GitPullRequest, CI_TEST: ClipboardCheck, FILE: FileText, MANUAL: ClipboardCheck };

function PanelCorners() {
    return <span className={styles.panelCorners} aria-hidden="true">
        <span>+</span><span>+</span><span>+</span><span>+</span>
    </span>;
}

export default function TaskInspectionEvidence({ item, people }) {
    const criteria = (item.acceptanceCriteria ?? []).map((criterion) => {
        const evidence = (criterion.evidence ?? []).map(({ kind, value }) => ({
            kind, value: typeof value === "string" && normalizeCriterionEvidence(kind, value),
        })).filter(({ value }) => value);
        return { ...criterion, evidence, status: criterionStatus({ ...criterion, evidence }) };
    });
    const passed = criteria.filter(({ status }) => status === "Verified");
    const missingWeights = criteria.filter(({ weight }) => !Number.isFinite(weight) || weight <= 0).length;
    const missingEvidence = criteria.filter(({ status }) => status === "Missing evidence").length;
    const awaitingReview = criteria.filter(({ status }) => status === "Not reviewed").length;
    const canScore = criteria.length > 0 && !missingWeights && !missingEvidence && !awaitingReview;
    const legacyCriteria = !item.criteriaConverted && typeof item.criteria === "string" ? item.criteria.trim() : "";
    const events = [...(item.reviewHistory ?? []), ...(item.assignmentHistory ?? [])]
        .filter(({ at }) => typeof at === "string" && Number.isFinite(Date.parse(at)));
    const passedPercent = criteria.length ? Math.round(passed.length / criteria.length * 100) : 0;

    return <>
        <details className={styles.inspectorSection}>
            <summary>
                <ChevronDown size={15} className={styles.sectionChevron} aria-hidden="true" />
                <span>Progress &amp; Evidence</span>
                <span className={styles.sectionCount}>{passed.length}/{criteria.length}</span>
                <PanelCorners />
            </summary>
            <div className={styles.inspectorContent}>
                <dl className={styles.progressFacts} aria-label="Reported progress and verified criteria">
                    {progressFields.filter(({ key }) => key !== "timeSpentHours").map(({ key, label, unit }) => {
                        const value = item.progress?.[key];
                        return <div key={key}><dt>{label}</dt><dd>{Number.isFinite(value)
                            ? `${value}${unit === "%" ? "%" : " h"}` : "Not reported"}</dd></div>;
                    })}
                    <div><dt>Weighted criteria score</dt><dd>{canScore
                        ? `${Math.round(100 * passed.reduce((sum, { weight }) => sum + weight, 0)
                            / criteria.reduce((sum, { weight }) => sum + weight, 0))}% weighted`
                        : "Insufficient evidence"}</dd></div>
                </dl>
                {criteria.length > 0 ? <>
                    <div className={styles.criteriaProgress}>
                        <p><strong>{passed.length} of {criteria.length} criteria passed</strong><span>{passedPercent}%</span></p>
                        <div className={styles.criteriaTrack} aria-hidden="true">
                            <span style={{ "--passed-ratio": passedPercent / 100 }} />
                        </div>
                        {!canScore && <ul className={styles.scoreReasons} aria-label="Why the weighted score is unavailable">
                            {missingWeights > 0 && <li>Missing weights on {missingWeights} {missingWeights === 1 ? "criterion" : "criteria"}.</li>}
                            {missingEvidence > 0 && <li>Missing evidence on {missingEvidence} {missingEvidence === 1 ? "criterion" : "criteria"}.</li>}
                            {awaitingReview > 0 && <li>{awaitingReview} {awaitingReview === 1 ? "criterion awaits" : "criteria await"} review.</li>}
                        </ul>}
                    </div>
                    <ul className={styles.evidenceList}>{criteria.map((criterion) => {
                        const state = criterion.status;
                        const StateIcon = state === "Verified" ? Check : state === "Not reviewed" ? Circle : AlertCircle;
                        const EvidenceIcon = evidenceIcons[criterion.kind] ?? FileText;
                        return <li key={criterion.id} data-state={state}>
                            <span className={styles.criterionIcon} aria-hidden="true"><StateIcon size={12} /></span>
                            <div className={styles.criterionContent}>
                                <strong>{criterion.description}</strong>
                                <div className={styles.criterionMeta}>
                                    <span>{criterionStatusLabels[state] ?? state}</span><span aria-hidden="true"> · </span>
                                    <span><EvidenceIcon size={12} aria-hidden="true" /> {evidenceTypes[criterion.kind] ?? criterion.kind}</span>
                            </div>
                            {criterion.evidence.map(({ kind, value }, index) => kind === "MANUAL" ? <p key={index}>{value}</p>
                                : <a key={index} href={value} target="_blank" rel="noreferrer">
                                    {evidenceTypes[kind] ?? "Evidence"} · {new URL(value).hostname}
                                </a>)}
                            </div>
                            {criterion.kind && <span className={styles.criterionCode} aria-hidden="true">+ {criterion.kind}</span>}
                        </li>;
                    })}</ul>
                </> : <p>No reviewed acceptance criteria are recorded.</p>}
                {legacyCriteria && <div className={styles.legacyEvidence}><strong>Saved criteria notes</strong><p>{legacyCriteria}</p></div>}
            </div>
        </details>
        <details className={styles.inspectorSection}>
            <summary>
                <ChevronDown size={15} className={styles.sectionChevron} aria-hidden="true" />
                <span>Task history</span>
                <span className={styles.sectionCount}>{events.length}</span>
                <Activity size={14} className={styles.historyIcon} aria-hidden="true" />
                <PanelCorners />
            </summary>
            <div className={styles.inspectorContent}>
                {events.length ? <div className={styles.historyTimeline}><TaskReviewHistory entries={events} people={people} /></div>
                    : <p>No task history yet.</p>}
            </div>
        </details>
    </>;
}
