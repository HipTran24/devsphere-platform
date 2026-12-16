import { ArrowUpRight, Check, ChevronDown, ChevronRight, GitPullRequest, Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { readTaskGitHub } from "./task-github";
import { criterionDecisionLabels, criterionPermissions, criterionStatus, criterionStatusLabels, evidenceTypes, normalizeCriterionEvidence, requiredSubmissionKind } from "./task-review";
import WorkDetailPicker from "./WorkDetailPicker";
import reviewStyles from "./TaskReviewControls.module.css";
import styles from "./TaskAcceptanceCriteria.module.css";

const primary = "devsphere-button devsphere-button-primary";
const secondary = `devsphere-button ${reviewStyles.secondary}`;
const defaultEvidence = { value: "MANUAL", label: evidenceTypes.MANUAL };
const otherEvidenceOptions = Object.entries(evidenceTypes).filter(([value]) => value !== defaultEvidence.value)
    .map(([value, label]) => ({ value, label }));
const selectPullRequest = { value: "", label: "Select a pull request" };
const otherPullRequest = { value: "other", label: "Enter a different PR URL" };

function CriterionForm({ criterion, run }) {
    const [descriptionEdit, setDescriptionEdit] = useState(null);
    const [kindEdit, setKindEdit] = useState(null);
    const saving = useRef(false);
    const [pending, setPending] = useState(false);
    const description = descriptionEdit ?? criterion?.description ?? "";
    const kind = kindEdit ?? criterion?.kind ?? defaultEvidence.value;

    function reset() {
        setDescriptionEdit(null);
        setKindEdit(null);
    }

    async function save(nextKind) {
        const text = description.trim();
        if (saving.current || !text || (text === criterion?.description && nextKind === criterion.kind)) return;

        saving.current = true;
        setPending(true);
        try {
            await run("saveCriterion", { id: criterion?.id, description: text, kind: nextKind }, reset);
        } finally {
            saving.current = false;
            setPending(false);
        }
    }

    return (
        <div className={styles.form} role="group" aria-label={criterion ? "Edit acceptance criterion" : "New acceptance criterion"} onBlur={(event) => {
            if (event.currentTarget.contains(event.relatedTarget)) return;
            if (criterion && !description.trim() && !saving.current) reset();
            else save(kind);
        }}>
            <label className={styles.field}>Description
                <textarea value={description} readOnly={pending} onChange={(event) => setDescriptionEdit(event.target.value)}
                    placeholder="Describe what must be true" rows={2} onKeyDown={(event) => {
                        if (event.key === "Escape" && !saving.current) {
                            event.preventDefault();
                            reset();
                        }
                    }} />
            </label>
            <div className={styles.setting}>
                <span>Evidence type</span>
                <WorkDetailPicker label="Evidence type" value={kind}
                    emptyOption={defaultEvidence} options={otherEvidenceOptions} onSelectCurrent={save} onChange={(nextKind) => {
                        if (saving.current) return;
                        setKindEdit(nextKind);
                        save(nextKind);
                    }} />
            </div>
        </div>
    );
}

function CriterionEvidenceForm({ criterion, github, pending, run, onClose }) {
    const [value, setValue] = useState("");
    const [source, setSource] = useState("");
    const errorId = useId();
    const manual = criterion.kind === "MANUAL";
    const isPullRequest = criterion.kind === "PR";
    const linkedPR = isPullRequest ? github : undefined;
    const showEntry = !linkedPR || source === otherPullRequest.value;
    const evidenceValue = showEntry ? value : source === linkedPR.pullRequest ? source : "";
    const normalized = normalizeCriterionEvidence(criterion.kind, evidenceValue);
    const invalid = Boolean(showEntry && value.trim() && !normalized);

    return (
        <form className={styles.evidenceEntry} onSubmit={(event) => {
            event.preventDefault();
            if (!pending && normalized) run("addCriterionEvidence", { id: criterion.id, value: normalized }, onClose);
        }}>
            {linkedPR && <div className={styles.field}>
                <span>Pull request</span>
                <WorkDetailPicker label="Pull request evidence" value={source} emptyOption={selectPullRequest}
                    options={[{ value: linkedPR.pullRequest, label: `${linkedPR.label} · Linked in GitHub & CI` }, otherPullRequest]}
                    onChange={pending ? undefined : setSource} />
            </div>}
            {linkedPR === null && <span className={styles.meta}>Link a pull request in GitHub &amp; CI to use it here.</span>}
            {showEntry && <label className={styles.field}>{manual ? "Evidence note" : `${evidenceTypes[criterion.kind]} URL`}
                {manual
                    ? <textarea name="value" rows={2} value={value} onChange={(event) => setValue(event.target.value)} required />
                    : <input name="value" type="url" value={value} onChange={(event) => setValue(event.target.value)} required
                        placeholder={isPullRequest ? "https://github.com/owner/repo/pull/123" : undefined}
                        aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} />}
            </label>}
            {invalid && <span id={errorId} className={reviewStyles.error} role="alert">
                {isPullRequest ? "Enter a GitHub pull request URL." : "Enter a valid URL."}
            </span>}
            <div className={reviewStyles.actions}>
                <button type="button" className={`devsphere-button ${reviewStyles.ghostAction}`} onClick={onClose}>Cancel</button>
                <button type="submit" className={`devsphere-button ${reviewStyles.whiteAction}`}
                    disabled={pending || !normalized}>Save</button>
            </div>
        </form>
    );
}

function InlineCriterionTitle({ criterion, pending, run }) {
    const [editing, setEditing] = useState(false);
    return editing ? (
        <span className={styles.inlineTitleRegion}>
            <span aria-hidden="true">{criterion.description}</span>
            <textarea className={styles.inlineTitle} aria-label="Criterion title" rows={1} autoFocus
                defaultValue={criterion.description} onBlur={(event) => {
                    const description = event.currentTarget.value.trim();
                    setEditing(false);
                    if (description && description !== criterion.description) {
                        run("saveCriterion", { id: criterion.id, description });
                    }
                }} onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        event.currentTarget.value = criterion.description;
                        event.currentTarget.blur();
                    } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        event.currentTarget.blur();
                    }
                }} />
        </span>
    ) : (
        <button type="button" className={styles.titleButton} onClick={(event) => {
            event.preventDefault();
            const details = event.currentTarget.closest("details");
            if (!details.open) details.open = true;
            else if (!pending) setEditing(true);
        }}>{criterion.description}</button>
    );
}

function CriterionEvidenceAttachment({ evidence: { kind, value, actor }, people }) {
    const href = kind === "MANUAL" ? null : normalizeCriterionEvidence(kind, value);
    const person = actor
        ? people.find(({ displayName }) => displayName === actor)
            ?? people.find(({ email }) => email === actor || email?.split("@")[0] === actor)
            ?? { displayName: actor }
        : null;

    return (
        <li className={styles.evidenceAttachment}>
            <div className={`${styles.meta} ${styles.attachmentMeta}`}>
                {person && <>
                    <span className={styles.evidenceAvatar} style={avatarStyle(person)} aria-hidden="true">{avatarInitials(person.displayName)}</span>
                    <span className={styles.evidenceAuthor} title={person.displayName}>{person.displayName}</span>
                    <span className={styles.evidenceSeparator} aria-hidden="true" />
                </>}
                <span>{evidenceTypes[kind]}</span>
            </div>
            {!href ? (
                <span className={styles.attachmentNote}>{value}</span>
            ) : (
                <a className={styles.attachmentLink} href={href} target="_blank" rel="noreferrer" title={value}>
                    <span>{value}</span><ArrowUpRight size={12} aria-hidden="true" />
                </a>
            )}
        </li>
    );
}

function PullRequestEvidence({ evidence: { value, actor } }) {
    const url = normalizeCriterionEvidence("PR", value);
    let label = value;
    if (url) {
        const [, owner, repository, , number] = new URL(url).pathname.split("/");
        label = `${owner}/${repository} #${number}`;
    }

    return (
        <li className={styles.pullRequestEvidence}>
            {url ? <a className={styles.attachmentLink} href={url} target="_blank" rel="noreferrer" title={value}>
                <GitPullRequest size={14} aria-hidden="true" />
                <span>{label}</span>
                <ArrowUpRight size={12} aria-hidden="true" />
            </a> : <span>{label}</span>}
            {actor && <span className={styles.meta}>{actor}</span>}
        </li>
    );
}

function CriterionDecisionChange({ criterionId, decision, pending, run }) {
    const [open, setOpen] = useState(false);

    return (
        <div className={styles.decisionActions}>
            <button type="button" className={`devsphere-button ${styles.changeDecision}`} aria-expanded={open} disabled={pending}
                onClick={() => setOpen((expanded) => !expanded)}>{open ? "Cancel" : "Change decision"}</button>
            {open && <button type="button" className={`devsphere-button ${styles.primaryDecision}`} disabled={pending}
                onClick={() => run("verifyCriterion", { id: criterionId, decision })}>
                {criterionDecisionLabels[decision]}
            </button>}
        </div>
    );
}

function CriterionRow({ criterion, index, anchorId, workItemSupportsCompact, isManager, people, canEdit, canAddEvidence, canVerify, pending, run, linkedEvidence, submittedPullRequest, github }) {
    const [addingEvidence, setAddingEvidence] = useState(false);
    const status = criterionStatus(criterion);
    const compactMissing = workItemSupportsCompact && status === "Missing evidence";
    const compactReview = workItemSupportsCompact && isManager && status === "Not reviewed";
    const compactDecision = workItemSupportsCompact && (status === "Verified" || status === "Not met");
    const compactEvidence = compactReview || compactDecision;
    const label = evidenceTypes[criterion.kind];
    const evidence = criterion.evidence ?? [];
    const currentPR = submittedPullRequest && criterion.kind === "PR"
        ? evidence.findLast(({ kind, value }) => kind === "PR" && value.trim() === submittedPullRequest)
        : undefined;
    const previousPRs = currentPR ? evidence.filter(({ kind, value }) => kind === "PR" && value.trim() !== submittedPullRequest) : [];
    const visibleEvidence = currentPR ? evidence.filter(({ kind }) => kind !== "PR") : evidence;
    const matchingCount = evidence.filter(({ kind }) => kind === criterion.kind).length;
    const compactPullRequest = canAddEvidence && criterion.kind === "PR" && matchingCount > 0;
    const compactSummary = compactMissing || compactEvidence || compactPullRequest;
    const showReviewButtons = canVerify && ((compactReview && Boolean(currentPR)) || (!compactSummary && matchingCount > 0));
    const verified = status === "Verified";
    const DecisionIcon = verified ? Check : X;
    const clearForm = () => setAddingEvidence(false);
    const requiredEvidence = compactSummary && canEdit && (
        <div className={compactEvidence ? `${styles.setting} ${styles.reviewSetting}` : styles.setting}>
            <span>Required evidence</span>
            <WorkDetailPicker label="Evidence type" value={criterion.kind}
                emptyOption={defaultEvidence} options={otherEvidenceOptions}
                onChange={(kind) => run("saveCriterion", { id: criterion.id, kind })} />
        </div>
    );

    return (
        <details id={anchorId} className={styles.criterion}>
            <summary className={compactSummary ? `${styles.summary} ${styles.compactSummary}` : styles.summary}>
                {compactSummary ? (canEdit
                    ? <InlineCriterionTitle criterion={criterion} pending={pending} run={run} />
                    : <span>{criterion.description}</span>
                ) : (
                    <>
                        <span className={styles.number} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                        <span className={styles.identity}>
                            <span>{criterion.description}</span>
                            <span className={styles.meta}>{label}{matchingCount ? ` · ${matchingCount}` : ""}</span>
                        </span>
                    </>
                )}
                <span className={styles.status} data-status={status}>{criterionStatusLabels[status]}</span>
                <ChevronDown size={14} className={styles.chevron} aria-hidden="true" />
            </summary>
            <div className={compactEvidence ? `${styles.body} ${styles.reviewBody}` : styles.body}>
                {compactMissing && requiredEvidence}
                {compactMissing && !canEdit && (
                    <div className={styles.missingEvidenceRow}>
                        <span className={styles.meta}>{label} required</span>
                        {canAddEvidence && !addingEvidence && <button type="button" className={secondary}
                            onClick={() => setAddingEvidence(true)}>Add evidence</button>}
                    </div>
                )}
                {!compactSummary && (
                    <>
                        {canEdit && <CriterionForm criterion={criterion} run={run} />}
                        {status === "Missing evidence" && <span className={styles.meta}>{label} evidence is required.</span>}
                    </>
                )}
                {currentPR && (
                    <div className={styles.currentSubmission}>
                        <strong>Current submission</strong>
                        <ul className={styles.evidenceList} aria-label="Current submission">
                            <PullRequestEvidence evidence={currentPR} />
                        </ul>
                    </div>
                )}
                {visibleEvidence.length > 0 && (compactEvidence ? (
                    <ul className={styles.attachmentList} aria-label="Submitted evidence">
                        {visibleEvidence.map((entry) => (
                            <CriterionEvidenceAttachment key={entry.id} evidence={entry} people={people} />
                        ))}
                    </ul>
                ) : (
                    <ul className={styles.evidenceList}>
                        {visibleEvidence.map((entry) => {
                            const { id, kind, value, actor } = entry;
                            const href = kind === "MANUAL" ? null : normalizeCriterionEvidence(kind, value);
                            if (compactPullRequest && kind === "PR") return <PullRequestEvidence key={id} evidence={entry} />;
                            return entry === linkedEvidence ? (
                                <CriterionEvidenceAttachment key={id} evidence={entry} people={people} />
                            ) : (
                                <li key={id}>
                                    {href ? <a href={href} target="_blank" rel="noreferrer">{value}</a> : <span>{value}</span>}
                                    <span className={styles.meta}>{evidenceTypes[kind]} · Added by {actor}</span>
                                </li>
                            );
                        })}
                    </ul>
                ))}
                {compactEvidence && requiredEvidence}
                {compactDecision && (criterion.reviewedBy || canVerify) && (
                    <div className={styles.decisionFooter}>
                        {criterion.reviewedBy && <span className={`${styles.meta} ${styles.decisionBy}`} data-status={status}>
                            <DecisionIcon size={14} aria-hidden="true" /> Reviewed by {criterion.reviewedBy}
                        </span>}
                        {canVerify && <CriterionDecisionChange key={status} criterionId={criterion.id}
                            decision={verified ? "Not met" : "Verified"} pending={pending} run={run} />}
                    </div>
                )}
                {!compactDecision && criterion.reviewedBy && status !== "Missing evidence" && <span className={styles.meta}>
                    Reviewed by {criterion.reviewedBy}
                </span>}
                {addingEvidence && canAddEvidence ? (
                    <CriterionEvidenceForm criterion={criterion} github={github} pending={pending} run={run} onClose={clearForm} />
                ) : compactReview && canVerify && !currentPR ? (
                    <div className={styles.decisionActions}>
                        <button type="button" className={`devsphere-button ${styles.notMetAction}`} disabled={pending}
                            onClick={() => run("verifyCriterion", { id: criterion.id, decision: "Not met" })}>{criterionDecisionLabels["Not met"]}</button>
                        <button type="button" className={`${primary} ${styles.primaryDecision}`} disabled={pending}
                            onClick={() => run("verifyCriterion", { id: criterion.id, decision: "Verified" })}>{criterionDecisionLabels.Verified}</button>
                    </div>
                ) : ((!compactMissing && canAddEvidence) || showReviewButtons) && (
                    <div className={reviewStyles.actions}>
                        {canAddEvidence && <button type="button" className={secondary} onClick={() => setAddingEvidence(true)}>
                            <Plus size={14} aria-hidden="true" /> Add evidence
                        </button>}
                        {showReviewButtons && ["Verified", "Not met"].map((decision) => (
                            <button key={decision} type="button" className={secondary}
                                disabled={pending || decision === criterion.decision}
                                onClick={() => run("verifyCriterion", { id: criterion.id, decision })}>
                                {criterionDecisionLabels[decision]}
                            </button>
                        ))}
                    </div>
                )}
                {previousPRs.length > 0 && (
                    <details className={styles.previousPullRequests}>
                        <summary>
                            <ChevronRight size={13} aria-hidden="true" />
                            Previous PRs · {previousPRs.length}
                        </summary>
                        <ul className={styles.evidenceList}>
                            {previousPRs.map((entry) => <PullRequestEvidence key={entry.id} evidence={entry} />)}
                        </ul>
                    </details>
                )}
            </div>
        </details>
    );
}

export function SubtaskCriterionSummary({ subtasks, keyFor }) {
    return (
        <ul className={styles.subtaskSummaries}>
            {subtasks.map((subtask) => {
                const statuses = subtask.acceptanceCriteria.map(criterionStatus);
                const verified = statuses.filter((status) => status === "Verified").length;
                return (
                    <li key={subtask.id} className={`${styles.criterion} ${styles.subtaskSummary}`}>
                        <span><span className={styles.meta}>{keyFor(subtask)} · </span>{subtask.title}</span>
                        <div className={styles.summaryCounts}>
                            <span className={styles.status} data-status="Verified">{verified} of {statuses.length} passed</span>
                            {["Missing evidence", "Not reviewed", "Not met"].map((status) => {
                                const count = statuses.filter((value) => value === status).length;
                                return count > 0 && <span key={status} className={styles.status} data-status={status}>{count} {criterionStatusLabels[status]}</span>;
                            })}
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}

export default function TaskAcceptanceCriteria({ item, legacyCriteria, permissions, isManager, people, anchorFor, onAction, linkedEvidence, githubDemo }) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const criteria = item.acceptanceCriteria ?? [];
    const hasChecklistContent = criteria.length > 0 || legacyCriteria || requiredSubmissionKind(item) || item.reviewEvidence?.kind;
    const workItemSupportsCompact = item.type === "Task" || item.type === "Subtask";
    const { canEdit, canAddEvidence, canVerify } = criterionPermissions(item, permissions);
    const github = githubDemo && canAddEvidence ? readTaskGitHub(item) : undefined;
    const submittedPullRequest = (item.status === "In review" || item.status === "Done") && item.reviewEvidence?.kind === "code"
        ? item.reviewEvidence.pullRequest?.trim() : undefined;

    async function run(action, values, onSuccess) {
        setPending(true);
        setError("");
        try {
            const message = await onAction(action, values);
            if (message) setError(message);
            else onSuccess?.();
        } catch {
            setError("Could not save the change. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <div className={styles.list}>
            {error && <p className={reviewStyles.error} role="alert">{error}</p>}
            {criteria.map((criterion, index) => (
                <CriterionRow key={criterion.id} criterion={criterion} index={index} anchorId={anchorFor(criterion.id)}
                    workItemSupportsCompact={workItemSupportsCompact} isManager={isManager} people={people}
                    canEdit={canEdit} canAddEvidence={canAddEvidence} canVerify={canVerify} pending={pending} run={run}
                    linkedEvidence={linkedEvidence} submittedPullRequest={submittedPullRequest} github={github} />
            ))}
            {legacyCriteria && (
                <div className={styles.legacy}>
                    <strong>Saved criteria notes</strong>
                    <span>{legacyCriteria}</span>
                    {canEdit && <button type="button" className={secondary} disabled={pending}
                        onClick={() => run("convertCriteria", {})}>Convert to criteria</button>}
                </div>
            )}
            {!hasChecklistContent && !canEdit && <span className={styles.meta}>No criteria yet.</span>}
            {canEdit && <CriterionForm run={run} />}
        </div>
    );
}
