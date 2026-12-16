import { ArrowDownRight, ArrowUpRight, Check, ChevronRight, Flag, Play, Send, Undo2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import {
    attachedPullRequestUrls, criterionPermissions, criterionStatus, criterionStatusLabels, definitionOfDoneLabels, evidenceTypes, hasSubmissionEvidence,
    requiredSubmissionKind, taskReviewActions,
} from "./task-review";
import { workItemIcons } from "./work-item-types";
import { githubHandoffIssue, readTaskGitHub } from "./task-github";
import WorkDetailPicker from "./WorkDetailPicker";
import backlogStyles from "./ProjectBacklogTree.module.css";
import styles from "./TaskReviewControls.module.css";

const labels = {
    start: "Start",
    block: "Report blocker",
    clearBlocker: "Clear blocker",
    submit: "Send for review",
    requestChanges: "Send back",
    reopen: "Reopen task",
    approve: "Approve task",
};
const historyLabels = {
    start: "Started work",
    block: "Marked as blocked",
    clearBlocker: "Cleared blocker",
    submit: "Submitted for review",
    requestChanges: "Requested changes",
    reopen: "Reopened task",
    approve: "Approved",
    verifyCriterion: "Reviewed acceptance criterion",
    addDependency: "Added dependency",
    removeDependency: "Removed dependency",
    changeAssignee: "Assignee changed",
    deleteWorkItem: "Work item deleted",
    restoreWorkItem: "Work item restored",
};
const formActions = ["block", "submit", "requestChanges", "reopen"];
const actionClasses = {
    start: styles.whiteAction,
    block: styles.ghostAction,
    submit: styles.whiteAction,
    requestChanges: styles.ghostAction,
    reopen: styles.ghostAction,
    approve: styles.whiteAction,
};
const actionIcons = { start: Play, block: Flag, submit: Send, requestChanges: Undo2, reopen: Undo2, approve: Check };
const historyDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const noRelatedWorkItem = { value: "", label: "Select a work item" };
const submissionRequirementsLabel = "What to submit";
const defaultDefinition = { value: "", label: "Use existing review rules" };
const definitionOptions = Object.entries(definitionOfDoneLabels).map(([value, label]) => ({ value, label }));
const definitionRequirements = {
    code: "Submit a merged pull request and confirm that the required checks passed.",
    manual: "Provide a deliverable link or describe the result.",
};
const noAttachedPullRequest = { value: "", label: "Select a pull request" };

export function PullRequestField({ criteria, initialUrl = "", disabled = false, placeholder, error }) {
    const [url, setUrl] = useState(initialUrl);
    const errorId = useId();
    const options = attachedPullRequestUrls(criteria).map((value) => {
        const [, owner, repository, , number] = new URL(value).pathname.split("/");
        return { value, label: `${owner}/${repository} #${number}` };
    });

    return (
        <>
            <label>Pull request URL
                <input name="pullRequest" type="url" value={url} onChange={(event) => setUrl(event.target.value)} disabled={disabled}
                    placeholder={placeholder} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} required />
            </label>
            {error && <span id={errorId} className={styles.error} role="alert">{error}</span>}
            {options.length > 0 && (
                <div className={styles.attachedPullRequests}>
                    <span className={styles.hint}>Use attached PR</span>
                    <WorkDetailPicker label="Attached PR" value={url} emptyOption={noAttachedPullRequest}
                        options={options} onChange={disabled ? undefined : setUrl} />
                </div>
            )}
        </>
    );
}

export function TaskDefinitionOfDone({ item, permissions, onSave, githubDemo }) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const canEdit = criterionPermissions(item, permissions).canEdit;
    const requiredKind = requiredSubmissionKind(item);
    const effectiveKind = requiredKind ?? item.reviewEvidence?.kind;

    async function save(kind) {
        setPending(true);
        setError("");
        try {
            setError(await onSave(kind) || "");
        } catch {
            setError("Submission requirements could not be saved. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <div className={styles.definition} role="group" aria-label={submissionRequirementsLabel} aria-busy={pending}>
            <div className={styles.definitionHeader}>
                <strong>{submissionRequirementsLabel}</strong>
                {canEdit
                    ? <WorkDetailPicker label={submissionRequirementsLabel} value={item.definitionOfDone ?? ""} emptyOption={defaultDefinition}
                        options={definitionOptions} onChange={pending ? undefined : save} />
                    : <span className={styles.definitionKind}>{definitionOfDoneLabels[effectiveKind] ?? "Not set"}</span>}
            </div>
            {requiredKind && <p className={styles.hint}>{githubDemo && requiredKind === "code"
                ? "A merged pull request and passing required checks are needed before review." : definitionRequirements[requiredKind]}</p>}
            {error && <p className={styles.error} role="alert">{error}</p>}
        </div>
    );
}

function ReportBlockerForm({ formRef, item, items, keyFor, pending, notifiesPm, onCancel, onSubmit }) {
    const [reason, setReason] = useState("");
    const [relatedWorkItemId, setRelatedWorkItemId] = useState("");
    const options = items.filter(({ id }) => id !== item.id).map((candidate) => {
        const Icon = workItemIcons[candidate.type];
        return {
            value: candidate.id,
            label: `${keyFor(candidate)} · ${candidate.title}`,
            icon: Icon && <Icon size={14} className={backlogStyles.workTypeIcon} data-type={candidate.type} aria-hidden="true" />,
        };
    });

    return (
        <form ref={formRef} className={`${styles.form} ${styles.blockerForm}`} onSubmit={(event) => {
            event.preventDefault();
            if (!pending && reason.trim()) onSubmit({ reason, relatedWorkItemId });
        }}>
            <label>
                <span>Reason <span aria-hidden="true">*</span></span>
                <textarea name="reason" rows={3} placeholder="What's blocking this work?" required
                    value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            <div className={styles.relatedPicker}>
                <span>Related work item <span className={styles.hint}>(optional)</span></span>
                <WorkDetailPicker label="Related work item" variant="related-work" value={relatedWorkItemId} emptyOption={noRelatedWorkItem}
                    options={options} onChange={setRelatedWorkItemId} />
            </div>
            {notifiesPm && <p className={styles.hint}>The project manager will receive a notification.</p>}
            <div className={styles.actions}>
                <button className={`devsphere-button ${styles.ghostAction}`} type="button"
                    disabled={pending} onClick={onCancel}>Cancel</button>
                <button className={`devsphere-button ${styles.whiteAction}`} type="submit"
                    disabled={pending || !reason.trim()}>Send report</button>
            </div>
        </form>
    );
}

export function TaskReviewControls({ item, items, keyFor, permissions, initialAction, onAction, onOpenCriterion, onOpenWorkItem, onOpenDependencies,
    notifiesPm, githubDemo, liveGitHub, blockerLabel = "Blocked", dependencyWaitLabel = "Blocked · Waiting for dependencies to finish." }) {
    const actions = taskReviewActions(item, permissions);
    const waiting = permissions.hasUnfinishedDependencies;
    const blockedAction = waiting && (
        permissions.isAssignedDeveloper && item.status === "To do" ? "start"
            : permissions.isAssignedDeveloper && item.status === "In progress" ? "submit"
                : permissions.isManager && item.status === "In review" ? "approve" : null
    );
    const BlockedActionIcon = actionIcons[blockedAction];
    const reviewActions = actions.filter((action) => action !== "clearBlocker");
    const criteria = item.acceptanceCriteria ?? [];
    const missing = criteria.filter((criterion) => criterionStatus(criterion) === "Missing evidence");
    const unverified = criteria.filter((criterion) => criterionStatus(criterion) !== "Verified");
    const requiredKind = requiredSubmissionKind(item);
    const waitingOnCriteria = permissions.isManager && item.status === "In review"
        && unverified.length > 0 && !item.blockedReason && !waiting && hasSubmissionEvidence(item);
    const [activeForm, setActiveForm] = useState(() => formActions.includes(initialAction) ? initialAction : null);
    const [selectedKind, setKind] = useState("manual");
    const kind = requiredKind ?? selectedKind;
    const githubIssue = githubDemo && kind === "code" ? githubHandoffIssue(item) : "";
    const linkedPullRequest = githubDemo && kind === "code" ? readTaskGitHub(item) : null;
    const knownCodeHandoff = githubDemo && requiredKind === "code" && actions.includes("submit");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const handoffTitleId = useId();
    const form = useRef(null);
    const reportButton = useRef(null);
    const submitButton = useRef(null);
    const restoreActionFocus = useRef(null);
    const formAction = actions.includes(activeForm) ? activeForm : null;
    const isGitHubConfirmation = formAction === "submit" && knownCodeHandoff;
    const related = item.blockedRelatedWorkItem;
    const currentRelated = related && items.find(({ id }) => id === related.id);
    const lastReview = item.reviewHistory?.findLast(({ action }) => (
        action === "submit" || action === "requestChanges" || action === "approve" || action === "reopen"
    ));

    useEffect(() => {
        if (formAction) {
            const firstField = form.current?.querySelector('select, textarea, input:not([type="hidden"])');
            (firstField ?? (isGitHubConfirmation ? form.current : null))?.focus();
        } else if (restoreActionFocus.current) {
            restoreActionFocus.current.current?.focus();
            restoreActionFocus.current = null;
        }
    }, [formAction, isGitHubConfirmation]);

    async function perform(action, values = {}) {
        setPending(true);
        setError("");
        try {
            const errorMessage = await onAction(action, values);
            if (errorMessage) setError(errorMessage);
            else setActiveForm(null);
        } catch {
            setError("The task could not be updated. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <section className={styles.review} aria-label="Task review">
            {item.blockedReason && (
                <section className={styles.blocked} aria-label={blockerLabel}>
                    <div className={styles.blockedHeader}>
                        <strong><Flag size={15} aria-hidden="true" /> {blockerLabel}</strong>
                        {actions.includes("clearBlocker") && (
                            <button type="button" className={`devsphere-button ${styles.secondary} ${styles.clearBlocker}`}
                                disabled={pending || formAction !== null} onClick={() => perform("clearBlocker")}>
                                {labels.clearBlocker}
                            </button>
                        )}
                    </div>
                    <p className={styles.blockedReason}>{item.blockedReason}</p>
                    {related && (
                        <div className={styles.blockedRelated}>
                            <span className={styles.hint}>Related work item</span>
                            {currentRelated ? (
                                <button type="button" className={`${styles.jumpLink} ${styles.blockedLink}`}
                                    onClick={() => onOpenWorkItem(currentRelated.id)}>
                                    <span>{keyFor(currentRelated)} · {currentRelated.title}</span>
                                    <ChevronRight size={14} aria-hidden="true" />
                                </button>
                            ) : <span>{related.key} · {related.title}</span>}
                        </div>
                    )}
                </section>
            )}
            {(reviewActions.length > 0 || blockedAction) && formAction !== "block" && !isGitHubConfirmation && (
                <div className={styles.reviewActionRow}>
                    {waitingOnCriteria && <button type="button" className={`devsphere-button ${styles.checklistProgress}`}
                        onClick={() => onOpenCriterion(unverified[0].id)}>
                        Checklist · {criteria.length - unverified.length}/{criteria.length} passed <ArrowDownRight size={13} aria-hidden="true" />
                    </button>}
                    <div className={styles.actions}>
                        {BlockedActionIcon && <button type="button" className={`devsphere-button ${styles.whiteAction}`} disabled>
                            <BlockedActionIcon size={14} aria-hidden="true" /> {labels[blockedAction]}
                        </button>}
                        {reviewActions.map((action) => {
                            const Icon = actionIcons[action];
                            return (
                                <button key={action} type="button"
                                    ref={action === "block" ? reportButton : action === "submit" ? submitButton : undefined}
                                    className={`devsphere-button ${actionClasses[action] ?? styles.secondary}`}
                                    title={action === "submit" && knownCodeHandoff ? githubIssue || undefined : undefined}
                                    disabled={pending || formAction !== null || (action === "submit" && knownCodeHandoff && (githubIssue || missing.length > 0))} onClick={() => {
                                        setError("");
                                        if (formActions.includes(action)) {
                                            setKind("manual");
                                            setActiveForm(action);
                                        } else {
                                            perform(action);
                                        }
                                    }}>
                                    {Icon && <Icon size={14} aria-hidden="true" />}
                                    {labels[action]}
                                </button>
                            );
                        })}
                        {waitingOnCriteria && <button type="button" className={`devsphere-button ${styles.whiteAction}`} disabled>
                            <Check size={14} aria-hidden="true" /> {labels.approve}
                        </button>}
                    </div>
                </div>
            )}
            {waiting && item.status !== "Done" && (
                <p className={styles.hint} role="status">{dependencyWaitLabel}{" "}
                    <button type="button" className={styles.jumpLink} onClick={onOpenDependencies}>View dependencies</button>
                </p>
            )}
            {knownCodeHandoff && !formAction && missing.length > 0 && (
                <p className={styles.hint}>Add evidence for every criterion before submitting.{" "}
                    <button type="button" className={styles.jumpLink} onClick={() => onOpenCriterion(missing[0].id)}>Open checklist</button>
                </p>
            )}
            {permissions.isManager && item.status === "In review" && item.blockedReason && (
                <p className={styles.hint}>Clear the blocker before approving.</p>
            )}
            {permissions.isManager && item.status === "In review" && !hasSubmissionEvidence(item) && !item.blockedReason && (
                <p className={styles.hint}>Ask the Developer to resubmit this task with evidence.</p>
            )}
            {formAction === "block" && (
                <ReportBlockerForm formRef={form} item={item} items={items} keyFor={keyFor} pending={pending} notifiesPm={notifiesPm}
                    onCancel={() => {
                        restoreActionFocus.current = reportButton;
                        setActiveForm(null);
                        setError("");
                    }}
                    onSubmit={(values) => perform("block", values)} />
            )}
            {formAction && formAction !== "block" && (
                <form ref={form} className={isGitHubConfirmation ? `${styles.form} ${styles.handoffForm}` : styles.form}
                    aria-labelledby={isGitHubConfirmation ? handoffTitleId : undefined} tabIndex={isGitHubConfirmation ? -1 : undefined} onSubmit={(event) => {
                    event.preventDefault();
                    perform(formAction, Object.fromEntries(new FormData(event.currentTarget)));
                }}>
                    {isGitHubConfirmation && <h3 id={handoffTitleId} className={styles.handoffTitle}>Send for review</h3>}
                    {formAction === "submit" ? (
                        <>
                            {missing.length > 0 && (
                                <div className={styles.note}>
                                    <strong>Add evidence before submitting</strong>
                                    <ul className={styles.missing}>
                                        {missing.map(({ id, description }) => <li key={id}>
                                            <button type="button" className={styles.jumpLink} onClick={() => onOpenCriterion(id)}>{description}</button>
                                        </li>)}
                                    </ul>
                                </div>
                            )}
                            {isGitHubConfirmation ? <input type="hidden" name="kind" value="code" /> : requiredKind ? (
                                <div className={styles.definitionHeader}>
                                    <strong>Evidence type</strong><span>{definitionOfDoneLabels[requiredKind]}</span>
                                    <input type="hidden" name="kind" value={requiredKind} />
                                </div>
                            ) : (
                                <label>Evidence type
                                    <select name="kind" value={kind} onChange={(event) => setKind(event.target.value)}>
                                        <option value="manual">Non-code evidence</option>
                                        <option value="code">Code · GitHub PR</option>
                                    </select>
                                </label>
                            )}
                            {kind === "code" ? (githubDemo ? (
                                <>
                                    <input type="hidden" name="pullRequest" value={linkedPullRequest?.pullRequest ?? ""} />
                                    {linkedPullRequest && (isGitHubConfirmation ? <GitHubSubmissionSummary github={linkedPullRequest} /> : <div className={styles.definitionHeader}>
                                        <strong>Pull request</strong>
                                        <a href={linkedPullRequest.pullRequest} target="_blank" rel="noreferrer">{linkedPullRequest.label}</a>
                                    </div>)}
                                    {(githubIssue || !isGitHubConfirmation) && <p className={styles.hint}>{githubIssue || "The merged PR and its required checks will be included in this submission."}</p>}
                                </>
                            ) : (
                                <>
                                    <PullRequestField criteria={criteria} />
                                    {liveGitHub ? <p className={styles.hint}>GitHub verifies the linked PR merge and required workflow when you submit.</p> : <>
                                        <p className={styles.hint}>In this demo, confirm the PR and checks manually.</p>
                                        <label className={styles.check}><input name="merged" type="checkbox" required /> PR merged</label>
                                        <label className={styles.check}><input name="checksPassed" type="checkbox" required /> Required checks passed</label>
                                    </>}
                                </>
                            )) : criteria.length > 0 && requiredKind !== "manual"
                                ? <label>Note for PM (optional)<textarea name="evidence" rows={2} /></label>
                                : <label>Evidence<textarea name="evidence" rows={3} placeholder="Link to the deliverable or describe the evidence…" required /></label>}
                        </>
                    ) : <label>{formAction === "reopen" ? "Reason for reopening" : "Reason for changes"}
                        <textarea name="reason" rows={3} required /></label>}
                    <div className={styles.actions}>
                        <button className={`devsphere-button ${styles.ghostAction}`} type="button" disabled={pending}
                            onClick={() => {
                                if (isGitHubConfirmation) restoreActionFocus.current = submitButton;
                                setActiveForm(null);
                                setError("");
                            }}>Cancel</button>
                        <button className={`devsphere-button ${styles.whiteAction}`} type="submit"
                            disabled={pending || (formAction === "submit" && (missing.length > 0 || Boolean(githubIssue)))}>
                            {isGitHubConfirmation ? "Send to PM" : labels[formAction]}
                        </button>
                    </div>
                </form>
            )}
            {error && <p className={styles.error} role="alert">{error}</p>}
            {lastReview?.action === "requestChanges" && (
                <section className={styles.changesRequested} aria-label="Changes requested">
                    <strong>Changes requested</strong>
                    <span>{lastReview.reason}</span>
                </section>
            )}
        </section>
    );
}

function GitHubSubmissionSummary({ github }) {
    const passed = github.checks.filter(({ status }) => status === "Passed").length;

    return (
        <dl className={styles.handoffSummary}>
            <div>
                <dt>Pull request</dt>
                <dd className={styles.handoffPullRequest}>
                    <a href={github.pullRequest} target="_blank" rel="noreferrer">
                        <span>{github.label}</span><ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                    {github.pullRequestStatus && <span className={styles.handoffStatus}>{github.pullRequestStatus}</span>}
                </dd>
            </div>
            <div>
                <dt>CI checks</dt>
                <dd>{github.checks.length ? <><strong>{passed}/{github.checks.length}</strong> passed</> : "Unavailable"}</dd>
            </div>
        </dl>
    );
}

export function TaskReviewEvidence({ evidence, isSubmission, shownInCriterion }) {
    if (!evidence || (evidence.kind !== "code" && !evidence.note)) return null;
    const isCode = evidence.kind === "code";
    const showManualChecks = isCode && !evidence.githubVerified && evidence.githubDemo?.state !== "ready";
    if (shownInCriterion && !showManualChecks && !evidence.githubVerified) return null;

    return (
        <div className={shownInCriterion ? styles.submissionChecks : styles.evidence}>
            {!shownInCriterion && (
                <>
                    <strong className={isSubmission ? styles.submissionHeading : undefined}>
                        {isSubmission ? (isCode ? "Pull request" : "Note from developer") : "Evidence"}
                    </strong>
                    {isCode ? (
                        <a href={evidence.pullRequest} target="_blank" rel="noreferrer">{evidence.pullRequest}</a>
                    ) : <span>{evidence.note}</span>}
                </>
            )}
            {showManualChecks && <span className={styles.hint}>Merge and checks were reported by the Developer.</span>}
            {evidence.githubVerified && <span className={styles.hint}>GitHub verified {evidence.githubVerified.workflow} on {evidence.githubVerified.sha.slice(0, 7)}.</span>}
        </div>
    );
}

function AssignmentPerson({ assignee, peopleById }) {
    if (!assignee) return <span>Unassigned</span>;
    const { displayName, email, showEmail } = assignee;
    const person = peopleById.get(assignee.id);
    const color = avatarStyle({ ...assignee, avatarColor: person?.avatarColor });
    return (
        <span className={styles.assignmentPerson}>
            <span className={styles.assignmentAvatar} style={color} aria-hidden="true">{avatarInitials(displayName)}</span>
            <span>{showEmail && email && email !== displayName ? `${displayName} (${email})` : displayName}</span>
        </span>
    );
}

export function TaskReviewHistory({ entries, people = [] }) {
    const newestFirst = entries.toReversed().sort((first, second) => second.at.localeCompare(first.at));
    const peopleById = new Map(people.map((person) => [person.id, person]));
    return (
        <ol className={styles.history}>
            {newestFirst.map(({ action, actor, at, reason, relatedWorkItem, description, kind, decision, fromAssignee, toAssignee }, index) => (
                <li key={`${at}-${index}`} className={action === "changeAssignee" ? styles.assignmentEntry : undefined}>
                    <strong>{historyLabels[action]}</strong>
                    {action === "changeAssignee" && <div className={styles.assignmentTransition}>
                        <AssignmentPerson assignee={fromAssignee} peopleById={peopleById} />
                        <span className={styles.hint}>→</span>
                        <AssignmentPerson assignee={toAssignee} peopleById={peopleById} />
                    </div>}
                    <span className={styles.hint}>{action === "changeAssignee" && "Changed by "}{actor} · <time dateTime={at}>{historyDate.format(new Date(at))}</time></span>
                    {reason && <span>{reason}</span>}
                    {action === "verifyCriterion" && <span>{description} · {evidenceTypes[kind]} · {criterionStatusLabels[decision] ?? decision}</span>}
                    {relatedWorkItem && <span>Related work item · {relatedWorkItem.key} · {relatedWorkItem.title}</span>}
                </li>
            ))}
        </ol>
    );
}
