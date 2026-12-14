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
    const criteria = (item.acceptanceCriteria ?? []).map((criterion) => ({ ...criterion, status: criterionStatus(criterion) }));
    const passed = criteria.filter(({ status }) => status === "Verified");
    const weighted = criteria.length > 0 && criteria.every(({ weight }) => Number.isFinite(weight) && weight > 0);
    const canScore = weighted && criteria.every(({ status }) => status === "Verified" || status === "Not met");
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
                <dl className={styles.progressFacts}>
                    {progressFields.filter(({ key }) => key !== "timeSpentHours").map(({ key, label, unit }) => {
                        const value = item.progress?.[key];
                        return <div key={key}><dt>{label}</dt><dd>{Number.isFinite(value)
                            ? `${value}${unit === "%" ? "%" : " h"}` : "Not reported"}</dd></div>;
                    })}
                    <div><dt>Verified criteria</dt><dd>{canScore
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
                        {!weighted && <p>Criterion weights are unavailable.</p>}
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
                            {(criterion.evidence ?? []).map(({ kind, value }, index) => {
                                const evidence = typeof value === "string" && normalizeCriterionEvidence(kind, value);
                                if (!evidence) return null;
                                return kind === "MANUAL" ? <p key={index}>{evidence}</p>
                                    : <a key={index} href={evidence} target="_blank" rel="noreferrer">{evidenceTypes[kind] ?? "Evidence"}</a>;
                            })}
                            </div>
                            {criterion.kind && <span className={styles.criterionCode} aria-hidden="true">+ {criterion.kind}</span>}
                        </li>;
                    })}</ul>
                </> : !legacyCriteria && <p>No acceptance criteria recorded.</p>}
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
