"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
    ArrowLeft,
    Calendar,
    CalendarCheck2,
    Check,
    ChevronRight,
    Clock,
    Diamond,
    Download,
    MessageSquare,
    MessageSquareText,
    RefreshCw,
    ShieldCheck,
    TriangleAlert,
} from "lucide-react";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import { downloadReport, projectToolsPath, saveReportDownload } from "../project/tools/tools-api";
import { useToolsAction } from "../project/tools/tools-ui";
import { deadlineReviewHref } from "./deadline-review-api";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import styles from "./ClientPortal.module.css";

const RING_RADIUS = 50;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const REVIEW_FILTERS = [
    ["PENDING_REVIEW", "Awaiting review"],
    ["ACCEPTED", "Accepted"],
    ["CHANGES_REQUESTED", "Changes requested"],
    ["SCHEDULED", "Scheduled"],
];

function normalizeGateStatus(milestone) {
    const raw = milestone?.acceptanceStatus || milestone?.status || "";
    if (raw === "ACCEPTED") return "ACCEPTED";
    if (raw === "CHANGES_REQUESTED" || raw === "REJECTED") return "CHANGES_REQUESTED";
    if (raw === "PENDING_REVIEW" || raw === "READY_FOR_ACCEPTANCE") return "PENDING_REVIEW";
    return "SCHEDULED";
}

function gateStatusLabel(gate) {
    if (gate === "ACCEPTED") return "Accepted";
    if (gate === "CHANGES_REQUESTED") return "Changes requested";
    if (gate === "PENDING_REVIEW") return "Awaiting review";
    return "Scheduled";
}

function dayDelta(dueDate, forecastDate) {
    const due = Date.parse(dueDate);
    const forecast = Date.parse(forecastDate);
    if (!Number.isFinite(due) || !Number.isFinite(forecast)) return null;
    return Math.round((forecast - due) / 86_400_000);
}

function statusTone(status) {
    if (status === "ACCEPTED" || status === "APPROVED" || status === "DONE") return "emerald";
    if (status === "PENDING_REVIEW" || status === "READY_FOR_ACCEPTANCE" || status === "AT_RISK") return "amber";
    if (status === "CHANGES_REQUESTED" || status === "REJECTED" || status === "DELAYED") return "rose";
    return "neutral";
}

function fallbackPctForMilestone(milestone) {
    const gate = normalizeGateStatus(milestone);
    if (gate === "ACCEPTED") return 100;
    if (gate === "PENDING_REVIEW") return 85;
    if (gate === "CHANGES_REQUESTED") return 70;
    if (milestone.status === "IN_PROGRESS") return 50;
    if (milestone.status === "AT_RISK" || milestone.status === "DELAYED") return 45;
    return 15;
}

function DonutRing({ centerValue, centerLabel, segments, ariaLabel }) {
    const { formatNumber, formatPercent } = useLocale();
    const total = segments.reduce((sum, item) => sum + item.count, 0);

    let accumulatedOffset = 0;
    const arcs = total > 0
        ? segments
            .filter((item) => item.count > 0)
            .map((item) => {
                const ratio = item.count / total;
                const length = ratio * RING_CIRCUMFERENCE;
                const arc = {
                    ...item,
                    ratio,
                    strokeDasharray: `${Math.max(0, length - 2)} ${RING_CIRCUMFERENCE}`,
                    strokeDashoffset: -accumulatedOffset,
                };
                accumulatedOffset += length;
                return arc;
            })
        : [];

    return (
        <div className={styles.donutLayout}>
            <div className={styles.donutWrap} role="img" aria-label={ariaLabel}>
                <svg className={styles.donutSvg} viewBox="0 0 132 132" aria-hidden="true">
                    <circle className={styles.donutTrack} cx="66" cy="66" r={RING_RADIUS} />
                    {arcs.map((arc) => (
                        <circle
                            key={arc.key}
                            cx="66"
                            cy="66"
                            r={RING_RADIUS}
                            fill="none"
                            stroke={arc.color}
                            strokeWidth="15"
                            strokeLinecap="butt"
                            strokeDasharray={arc.strokeDasharray}
                            strokeDashoffset={arc.strokeDashoffset}
                        />
                    ))}
                </svg>
                <div className={styles.donutCenter}>
                    <strong>{centerValue}</strong>
                    <span>{centerLabel}</span>
                </div>
            </div>

            <ul className={styles.legendList}>
                {segments.map((item) => {
                    const share = total > 0 ? item.count / total : 0;
                    return (
                        <li key={item.key} className={styles.legendRow}>
                            <span className={styles.legendLabel}>
                                <i className={styles.legendDot} style={{ background: item.color }} aria-hidden="true" />
                                <span>{item.label}</span>
                            </span>
                            <span className={styles.legendValues}>
                                <strong>{formatNumber(item.count)}</strong>
                                <span>({formatPercent(share, 0)})</span>
                            </span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

function PortalSummary({ awaitingCount, acceptedCount, changesRequestedCount }) {
    const { formatNumber, t } = useLocale();
    return (
        <dl className={styles.clientSummary} aria-label={t("Published milestone status")}>
            <div data-tone="amber">
                <dt>
                    <Clock size={15} aria-hidden="true" />
                    {t("Awaiting review")}
                </dt>
                <dd>{formatNumber(awaitingCount)}</dd>
            </div>
            <div data-tone="emerald">
                <dt>
                    <Check size={15} aria-hidden="true" />
                    {t("Accepted")}
                </dt>
                <dd>{formatNumber(acceptedCount)}</dd>
            </div>
            <div data-tone="rose">
                <dt>
                    <MessageSquareText size={15} aria-hidden="true" />
                    {t("Changes requested")}
                </dt>
                <dd>{formatNumber(changesRequestedCount)}</dd>
            </div>
        </dl>
    );
}

function ConfirmMilestoneReviewDialog({ milestone, decision, comment, pending, error, onCancel, onConfirm }) {
    const { t } = useLocale();
    const dialog = useRef(null);
    const titleId = useId();
    const descriptionId = useId();
    const requestingChanges = decision === "CHANGES_REQUESTED";

    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    return (
        <dialog
            ref={dialog}
            className={styles.clientConfirm}
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            onCancel={(event) => {
                event.preventDefault();
                if (!pending) onCancel();
            }}
        >
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    void onConfirm();
                }}
                aria-busy={pending}
            >
                <h3 id={titleId}>
                    {t(requestingChanges ? "Confirm change request" : "Confirm acceptance")}
                </h3>
                <p id={descriptionId}>
                    {t(requestingChanges
                        ? "Your comment will be sent to the project manager."
                        : "Confirm that the published deliverables are ready for acceptance.")}
                </p>
                <div className={styles.clientConfirmMilestone}>
                    {milestone.code && <small>{milestone.code}</small>}
                    <strong>{milestone.name}</strong>
                </div>
                {comment.trim() && (
                    <div className={styles.clientConfirmComment}>
                        <small>{t("Your comment")}</small>
                        <p className={styles.publicText}>{comment.trim()}</p>
                    </div>
                )}
                {error && <p className={styles.errorText} role="alert">{error}</p>}
                <div className={styles.clientActions}>
                    <button
                        type="button"
                        className={styles.secondaryAction}
                        disabled={pending}
                        onClick={onCancel}
                    >
                        {t("Cancel")}
                    </button>
                    <button
                        type="submit"
                        className={styles.primaryAction}
                        disabled={pending}
                    >
                        {t(requestingChanges
                            ? (pending ? "Sending…" : "Send request")
                            : (pending ? "Confirming…" : "Confirm acceptance"))}
                    </button>
                </div>
            </form>
        </dialog>
    );
}

function PublishedMilestoneCard({ row, base, canReview, onReviewed }) {
    const { formatDate, formatNumber, formatPercent, t, translateError } = useLocale();
    const { milestone, delta, progressPercent, totalDeliverables, donePct, verifyPct, activePct } = row;
    const gate = normalizeGateStatus(milestone);
    const varianceMode = delta === null || delta === 0 ? "on" : delta < 0 ? "ahead" : "late";
    const commentId = useId();
    const [comment, setComment] = useState("");
    const [decisionToConfirm, setDecisionToConfirm] = useState(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const busy = useRef(false);

    async function submitDecision() {
        if (busy.current || !decisionToConfirm) return;
        const trimmed = comment.trim();
        if (decisionToConfirm === "CHANGES_REQUESTED" && !trimmed) {
            setError(t("Describe the changes you need."));
            return;
        }
        busy.current = true;
        setPending(true);
        setError("");
        try {
            await apiFetch(`${base}/milestones/${encodeURIComponent(milestone.id)}/review`, {
                method: "POST",
                body: { decision: decisionToConfirm, comments: trimmed || null },
            });
            const notice = decisionToConfirm === "ACCEPTED" ? "Milestone accepted." : "Changes requested.";
            setDecisionToConfirm(null);
            setComment("");
            onReviewed(notice);
        } catch (failure) {
            setError(translateError(failure, failure.message));
        } finally {
            busy.current = false;
            setPending(false);
        }
    }

    return (
        <article className={styles.clientCard} aria-label={milestone.name}>
            <div className={styles.clientDetailHeader}>
                <div>
                    {milestone.code && <small>{milestone.code}</small>}
                    <h2>{milestone.name}</h2>
                </div>
                <div className={styles.badgeRow}>
                    <span role="status" className={styles.clientStatus} data-accepted={gate === "ACCEPTED"}>
                        {gate === "ACCEPTED" && <Check size={14} aria-hidden="true" />}
                        {t(gateStatusLabel(gate))}
                    </span>
                    {delta !== null && (
                        <span className={styles.variancePill} data-variance={varianceMode}>
                            <CalendarCheck2 size={12} aria-hidden="true" />
                            {delta === 0
                                ? t("On schedule")
                                : delta > 0
                                    ? t("+{days}d forecast", { days: formatNumber(delta) })
                                    : t("{days}d ahead", { days: formatNumber(Math.abs(delta)) })}
                        </span>
                    )}
                </div>
            </div>

            <dl className={styles.dates}>
                <div>
                    <dt><Calendar size={13} aria-hidden="true" /> {t("Due date")}</dt>
                    <dd data-muted={!milestone.dueDate}>
                        {milestone.dueDate ? formatDate(milestone.dueDate) : t("Not set")}
                    </dd>
                </div>
                <div>
                    <dt><Clock size={13} aria-hidden="true" /> {t("Forecast when sent")}</dt>
                    <dd data-muted={!milestone.forecastDate && !milestone.dueDate}>
                        {milestone.forecastDate
                            ? formatDate(milestone.forecastDate)
                            : milestone.dueDate
                                ? formatDate(milestone.dueDate)
                                : t("Not available")}
                    </dd>
                </div>
                {milestone.acceptedAt && (
                    <div>
                        <dt><Check size={13} aria-hidden="true" /> {t("Accepted on")}</dt>
                        <dd>{formatDate(milestone.acceptedAt)}</dd>
                    </div>
                )}
            </dl>

            <section className={styles.clientSection}>
                <div className={styles.chartHeader}>
                    <h3>{t("Delivery progress")}</h3>
                    <strong>{formatPercent(progressPercent / 100, 0)}</strong>
                </div>
                <div className={styles.stackedTrack} aria-hidden="true">
                    {donePct > 0 && <div className={styles.segmentDone} style={{ width: `${donePct}%` }} />}
                    {verifyPct > 0 && <div className={styles.segmentVerify} style={{ width: `${verifyPct}%` }} />}
                    {activePct > 0 && <div className={styles.segmentProgress} style={{ width: `${activePct}%` }} />}
                </div>
                {totalDeliverables > 0 && (
                    <small className={styles.mutedText}>
                        {t("{completed}/{total} completed · {active} in progress", {
                            completed: formatNumber(row.completedDeliverables),
                            total: formatNumber(totalDeliverables),
                            active: formatNumber(row.inFlightDeliverables),
                        })}
                    </small>
                )}
            </section>

            {milestone.description && (
                <section className={styles.clientSection}>
                    <h3>{t("Description")}</h3>
                    <p className={styles.publicText}>{milestone.description}</p>
                </section>
            )}

            {error && !decisionToConfirm && <p className={styles.errorText} role="alert">{error}</p>}

            {canReview && milestone.acceptanceStatus !== "ACCEPTED" && (
                <section className={`${styles.clientSection} ${styles.clientResponse}`} aria-busy={pending}>
                    <label htmlFor={`${commentId}-input`}>{t("Your review")}</label>
                    <textarea
                        id={`${commentId}-input`}
                        rows={3}
                        value={comment}
                        maxLength={1500}
                        disabled={pending}
                        aria-describedby={commentId}
                        placeholder={t("Add a comment")}
                        onChange={(event) => {
                            setComment(event.target.value);
                            if (error) setError("");
                        }}
                    />
                    <small id={commentId}>{t("A comment is required to request changes.")}</small>
                    <div className={styles.clientActions}>
                        <button
                            type="button"
                            className={styles.secondaryAction}
                            disabled={pending}
                            onClick={() => {
                                if (!comment.trim()) {
                                    setError(t("Describe the changes you need."));
                                    return;
                                }
                                setError("");
                                setDecisionToConfirm("CHANGES_REQUESTED");
                            }}
                        >
                            {t("Request changes")}
                        </button>
                        <button
                            type="button"
                            className={styles.primaryAction}
                            disabled={pending}
                            onClick={() => {
                                setError("");
                                setDecisionToConfirm("ACCEPTED");
                            }}
                        >
                            <Check size={15} aria-hidden="true" />
                            <span>{t("Accept")}</span>
                        </button>
                    </div>

                    {decisionToConfirm && (
                        <ConfirmMilestoneReviewDialog
                            milestone={milestone}
                            decision={decisionToConfirm}
                            comment={comment}
                            pending={pending}
                            error={error}
                            onCancel={() => {
                                setDecisionToConfirm(null);
                                setError("");
                            }}
                            onConfirm={submitDecision}
                        />
                    )}
                </section>
            )}

            {milestone.acceptanceStatus === "ACCEPTED" && (
                <section className={`${styles.clientSection} ${styles.clientResponse}`}>
                    <h3>{t("Your review")}</h3>
                    <div className={styles.clientReceipt}>
                        <Check size={17} aria-hidden="true" />
                        <div>
                            <strong>{t("Milestone accepted")}</strong>
                            {milestone.acceptedAt && (
                                <time dateTime={milestone.acceptedAt}>{formatDate(milestone.acceptedAt)}</time>
                            )}
                        </div>
                    </div>
                </section>
            )}
        </article>
    );
}

function Roadmap({ overview, base, scope, slug, canReview, reload, chatHref, projectHref }) {
    const { formatDate, formatDateTime, formatNumber, formatPercent, t, translateError } = useLocale();
    const deadlines = useResource(canReview ? `${scope}/plan-proposals/pending-deadline-reviews` : null);
    const download = useToolsAction();
    const [downloadNotice, setDownloadNotice] = useState("");
    const [message, setMessage] = useState("");
    const [activeSection, setActiveSection] = useState("milestones");
    const [statusFilter, setStatusFilter] = useState("");
    const [selection, setSelection] = useState({ id: null, showDetails: false });
    const [refreshCount, setRefreshCount] = useState(0);
    const filterSelectId = useId();
    const listRef = useRef(null);

    useEffect(() => {
        function syncFromHash() {
            if (window.location.hash === "#client-reports") {
                setActiveSection("reports");
            } else if (window.location.hash === "#client-roadmap" || window.location.hash === "#client-analytics") {
                setActiveSection("milestones");
            }
        }
        syncFromHash();
        window.addEventListener("hashchange", syncFromHash);
        return () => window.removeEventListener("hashchange", syncFromHash);
    }, []);

    const analytics = useMemo(() => {
        const list = overview.milestones || [];
        const published = overview.publishedMilestonesCount ?? list.length;
        const accepted = overview.acceptedMilestonesCount
            ?? list.filter((m) => normalizeGateStatus(m) === "ACCEPTED").length;
        const contractRatio = published > 0 ? accepted / published : 0;

        const pendingReview = list.filter((m) => normalizeGateStatus(m) === "PENDING_REVIEW").length;
        const changesRequested = list.filter((m) => normalizeGateStatus(m) === "CHANGES_REQUESTED").length;
        const scheduledCount = Math.max(0, published - accepted - pendingReview - changesRequested);

        let aheadCount = 0;
        let onScheduleCount = 0;
        let lateCount = 0;
        const committedTime = Date.parse(overview.committedDeadline);
        let atRisk = false;

        for (const m of list) {
            const delta = dayDelta(m.dueDate, m.forecastDate);
            const forecastTime = Date.parse(m.forecastDate);
            if (delta !== null) {
                if (delta < 0) aheadCount += 1;
                else if (delta === 0) onScheduleCount += 1;
                else lateCount += 1;
            } else {
                onScheduleCount += 1;
            }
            if ((delta !== null && delta > 0)
                || (Number.isFinite(committedTime) && Number.isFinite(forecastTime) && forecastTime > committedTime)) {
                atRisk = true;
            }
        }

        const dp = overview.deliveryProgress;
        const hasDeliverables = Number(dp?.totalDeliverables) > 0;
        const totalDeliverables = hasDeliverables ? dp.totalDeliverables : published;
        const completedDeliverables = hasDeliverables ? dp.completedDeliverables : accepted;
        const inVerificationDeliverables = hasDeliverables ? dp.inVerificationDeliverables : pendingReview;
        const inProgressDeliverables = hasDeliverables ? dp.inProgressDeliverables : changesRequested;
        const plannedDeliverables = hasDeliverables ? dp.plannedDeliverables : scheduledCount;

        const deliveryRatio = dp?.deliveryCompletionPercent !== undefined
            ? dp.deliveryCompletionPercent / 100
            : (list.length > 0
                ? list.reduce((acc, m) => acc + fallbackPctForMilestone(m), 0) / (list.length * 100)
                : contractRatio);

        const breakdownMap = new Map(
            (dp?.milestoneBreakdowns || []).map((item) => [item.milestoneId, item]),
        );

        const milestoneRows = list.map((m) => {
            const item = breakdownMap.get(m.id);
            const pct = item?.progressPercent ?? fallbackPctForMilestone(m);
            const total = item?.totalDeliverables ?? 0;
            const donePct = total > 0 ? Math.round((item.completedDeliverables / total) * 100) : (pct === 100 ? 100 : 0);
            const verifyPct = total > 0 ? Math.round((item.inVerificationDeliverables / total) * 100) : 0;
            const activePct = total > 0
                ? Math.max(0, Math.min(100 - donePct - verifyPct, Math.round((item.inProgressDeliverables / total) * 100)))
                : (pct < 100 ? pct : 0);

            return {
                milestone: m,
                gate: normalizeGateStatus(m),
                delta: dayDelta(m.dueDate, m.forecastDate),
                progressPercent: pct,
                totalDeliverables: total,
                completedDeliverables: item?.completedDeliverables ?? 0,
                inFlightDeliverables: (item?.inVerificationDeliverables ?? 0) + (item?.inProgressDeliverables ?? 0),
                donePct,
                verifyPct,
                activePct,
            };
        });

        return {
            published,
            accepted,
            contractRatio,
            deliveryRatio,
            pendingReview,
            changesRequested,
            scheduledCount,
            aheadCount,
            onScheduleCount,
            lateCount,
            atRisk,
            hasDeliverables,
            totalDeliverables,
            completedDeliverables,
            inVerificationDeliverables,
            inProgressDeliverables,
            plannedDeliverables,
            milestoneRows,
            reportsCount: overview.reports?.length || 0,
        };
    }, [overview]);

    const visibleRows = useMemo(() => {
        return [...analytics.milestoneRows]
            .filter((row) => !statusFilter || row.gate === statusFilter)
            .sort((first, second) =>
                (first.milestone.dueDate ?? "9999-12-31").localeCompare(second.milestone.dueDate ?? "9999-12-31")
                || String(first.milestone.code ?? "").localeCompare(String(second.milestone.code ?? "")));
    }, [analytics.milestoneRows, statusFilter]);

    const activeRow = visibleRows.find((row) => row.milestone.id === selection.id)
        ?? visibleRows.find((row) => row.gate === "PENDING_REVIEW")
        ?? visibleRows[0]
        ?? null;
    const showMobileDetails = Boolean(selection.showDetails && activeRow && activeRow.milestone.id === selection.id);

    function downloadPublishedReport(report, format) {
        const label = format === "XLSX" ? t("Excel") : "PDF";
        setDownloadNotice(t("Downloading {format}…", { format: label }));
        download.run(
            (signal) => downloadReport(scope, report.id, format, signal, { clientView: true }),
            (file) => {
                saveReportDownload(file);
                setDownloadNotice(t("{format} download started.", { format: label }));
            },
            () => setDownloadNotice(""),
        );
    }

    return (
        <>
            <header className={styles.heroBanner}>
                <div className={styles.heroIdentity}>
                    <span className={styles.clientBrandEyebrow}>
                        <Diamond size={13} fill="currentColor" aria-hidden="true" />
                        <span>DevSphere · {t("Client Delivery Portal")}</span>
                    </span>
                    <div className={styles.badgeRow}>
                        {overview.projectKey && <span className={styles.keyPill}>{overview.projectKey}</span>}
                        {overview.status && (
                            <span className={styles.statusPill} data-tone={statusTone(overview.status)}>
                                {t(displayStatus(overview.status))}
                            </span>
                        )}
                        <span className={styles.healthPill} data-health={analytics.atRisk ? "at-risk" : "on-track"}>
                            {analytics.atRisk
                                ? <TriangleAlert size={13} aria-hidden="true" />
                                : <ShieldCheck size={13} aria-hidden="true" />}
                            {t(analytics.atRisk ? "Schedule attention needed" : "Contract on track")}
                        </span>
                    </div>
                    <h1 className={styles.heroTitle}>{overview.projectName}</h1>
                    {overview.objective && <p className={styles.heroObjective}>{overview.objective}</p>}
                    {overview.committedDeadline && (
                        <div className={styles.heroMeta}>
                            <span>
                                <CalendarCheck2 size={14} aria-hidden="true" />
                                {t("Committed deadline")}: <strong>{formatDate(overview.committedDeadline)}</strong>
                            </span>
                        </div>
                    )}
                </div>

                <div className={styles.heroActions}>
                    {projectHref && (
                        <Link className={styles.secondaryAction} href={projectHref}>
                            <ArrowLeft size={15} aria-hidden="true" />
                            <span>{t("Project overview")}</span>
                        </Link>
                    )}
                    {chatHref && (
                        <Link className={styles.secondaryAction} href={chatHref}>
                            <MessageSquare size={15} aria-hidden="true" />
                            <span>{t("Project chat")}</span>
                        </Link>
                    )}
                    <button
                        type="button"
                        className={`${styles.secondaryAction} ${styles.clientRefresh}`}
                        onClick={() => {
                            setRefreshCount((count) => count + 1);
                            reload();
                        }}
                    >
                        <RefreshCw
                            key={refreshCount}
                            className={refreshCount ? styles.clientSpinning : undefined}
                            size={14}
                            aria-hidden="true"
                        />
                        <span>{t("Refresh")}</span>
                    </button>
                </div>
            </header>

            {(deadlines.error || deadlines.data?.length > 0) && (
                <section className={`${styles.panelCard} ${styles.deadlineAlertCard}`} aria-label={t("Deadline confirmation")}>
                    <div className={styles.requestHeader}>
                        <div>
                            <h2>{t("Deadline confirmation")}</h2>
                            <p className={styles.mutedText}>
                                {t("Your Project Manager submitted an updated delivery deadline proposal requiring client review.")}
                            </p>
                        </div>
                    </div>
                    <ResourceState resource={deadlines}>
                        <div className={styles.badgeRow}>
                            {deadlines.data?.map(({ proposalId, proposedDeadline }) => (
                                <Link
                                    key={proposalId}
                                    className={styles.primaryAction}
                                    href={deadlineReviewHref(slug, proposalId)}
                                >
                                    {t("Review proposed deadline for {date}", { date: formatDate(proposedDeadline) })}
                                </Link>
                            ))}
                        </div>
                    </ResourceState>
                </section>
            )}

            <div className={styles.clientSectionsBar}>
                <div className={styles.clientSections} role="group" aria-label={t("Portal section")}>
                    <button
                        type="button"
                        className={styles.clientSectionTab}
                        aria-pressed={activeSection === "milestones"}
                        onClick={() => setActiveSection("milestones")}
                    >
                        {t("Milestones")}
                        <span>{formatNumber(analytics.milestoneRows.length)}</span>
                    </button>
                    <button
                        type="button"
                        className={styles.clientSectionTab}
                        aria-pressed={activeSection === "reports"}
                        onClick={() => setActiveSection("reports")}
                    >
                        {t("Reports")}
                        <span>{formatNumber(analytics.reportsCount)}</span>
                    </button>
                </div>
                {message && <p role="status" className={styles.statusText}>{t(message)}</p>}
            </div>

            <PortalSummary
                awaitingCount={analytics.pendingReview}
                acceptedCount={analytics.accepted}
                changesRequestedCount={analytics.changesRequested}
            />

            {activeSection === "milestones" ? (
                <>
                    <div
                        id="client-roadmap"
                        className={styles.clientWorkspace}
                        data-mobile-details={showMobileDetails ? "true" : "false"}
                    >
                        <nav ref={listRef} className={styles.clientList} aria-label={t("Published roadmap")}>
                            <h2>
                                {t("Published roadmap")}
                                <span>{formatNumber(visibleRows.length)}/{formatNumber(analytics.milestoneRows.length)}</span>
                            </h2>

                            {analytics.milestoneRows.length > 0 && (
                                <div className={styles.clientFilter}>
                                    <label htmlFor={filterSelectId}>{t("Milestone status")}</label>
                                    <select
                                        id={filterSelectId}
                                        value={statusFilter}
                                        onChange={(event) => setStatusFilter(event.target.value)}
                                    >
                                        <option value="">{t("All milestones")}</option>
                                        {REVIEW_FILTERS.map(([code, label]) => (
                                            <option key={code} value={code}>{t(label)}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            {analytics.milestoneRows.length === 0 ? (
                                <p className={styles.clientListEmpty} role="status">
                                    {t("No milestones have been published for this project.")}
                                </p>
                            ) : visibleRows.length === 0 ? (
                                <p className={styles.clientListEmpty} role="status">
                                    {t("No milestones match this status.")}
                                </p>
                            ) : (
                                <ul>
                                    {visibleRows.map((row) => {
                                        const isCurrent = row.milestone.id === activeRow?.milestone.id;
                                        return (
                                            <li key={row.milestone.id}>
                                                <button
                                                    type="button"
                                                    className={styles.clientItem}
                                                    aria-current={isCurrent ? "true" : undefined}
                                                    onClick={() => setSelection({ id: row.milestone.id, showDetails: true })}
                                                >
                                                    <Diamond size={15} aria-hidden="true" />
                                                    <span>
                                                        <strong>{row.milestone.name}</strong>
                                                        <small>
                                                            {row.milestone.dueDate
                                                                ? formatDate(row.milestone.dueDate)
                                                                : t("No due date")}
                                                        </small>
                                                        <small>{t(gateStatusLabel(row.gate))}</small>
                                                    </span>
                                                    <ChevronRight size={15} aria-hidden="true" />
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </nav>

                        <div className={styles.clientDetail} role="region" aria-label={t("Milestone details")} tabIndex={0}>
                            {activeRow && (
                                <button
                                    type="button"
                                    className={styles.clientBack}
                                    onClick={() => setSelection({ id: activeRow.milestone.id, showDetails: false })}
                                >
                                    <ArrowLeft size={16} aria-hidden="true" /> {t("Back to milestones")}
                                </button>
                            )}

                            {!activeRow ? (
                                <p className={styles.clientEmpty}>
                                    {t(analytics.milestoneRows.length === 0
                                        ? "Published deliverables and acceptance sign-offs appear here once your Project Manager shares a milestone."
                                        : "Select another status to see more milestones.")}
                                </p>
                            ) : (
                                <PublishedMilestoneCard
                                    key={`${activeRow.milestone.id}:${activeRow.milestone.acceptanceStatus || activeRow.milestone.status}`}
                                    row={activeRow}
                                    base={base}
                                    canReview={canReview}
                                    onReviewed={(notice) => {
                                        setMessage(notice);
                                        reload();
                                    }}
                                />
                            )}
                        </div>
                    </div>

                    <section id="client-analytics" className={styles.analyticsSection} aria-label={t("Project progress analytics")}>
                        <div className={styles.sectionHeading}>
                            <div>
                                <h2>{t("Project progress analytics")}</h2>
                                <p>{t("Visual breakdown of deliverable execution, milestone sign-off gates, and schedule adherence.")}</p>
                            </div>
                        </div>

                        <div className={styles.chartsGrid}>
                            <article className={styles.chartCard}>
                                <div className={styles.chartHeader}>
                                    <div>
                                        <h3>{t("Deliverable execution progress")}</h3>
                                        <p>
                                            {t(analytics.hasDeliverables
                                                ? "Each completed deliverable counts as 100%, in verification as 75%, in execution as 45% and planned as 0%."
                                                : "Completion distribution across published contract deliverables")}
                                        </p>
                                    </div>
                                    <span className={styles.statusPill} data-tone="emerald">
                                        {formatNumber(analytics.totalDeliverables)} {t("deliverables")}
                                    </span>
                                </div>
                                <DonutRing
                                    centerValue={formatPercent(analytics.deliveryRatio, 0)}
                                    centerLabel={t("Execution")}
                                    ariaLabel={t("Deliverable execution progress")}
                                    segments={[
                                        { key: "done", label: t("Completed"), count: analytics.completedDeliverables, color: "var(--cp-emerald)" },
                                        { key: "verify", label: t("In verification"), count: analytics.inVerificationDeliverables, color: "var(--cp-cyan)" },
                                        { key: "active", label: t("In execution"), count: analytics.inProgressDeliverables, color: "var(--cp-blue)" },
                                        { key: "planned", label: t("Planned scope"), count: analytics.plannedDeliverables, color: "var(--cp-violet)" },
                                    ]}
                                />
                            </article>

                            <article className={styles.chartCard}>
                                <div className={styles.chartHeader}>
                                    <div>
                                        <h3>{t("Contract milestone gates")}</h3>
                                        <p>{t("Client acceptance status and forecast schedule health")}</p>
                                    </div>
                                    <span className={styles.statusPill}>
                                        {formatNumber(analytics.accepted)} / {formatNumber(analytics.published)} {t("Accepted").toLowerCase()}
                                    </span>
                                </div>
                                <DonutRing
                                    centerValue={formatPercent(analytics.contractRatio, 0)}
                                    centerLabel={t("Accepted")}
                                    ariaLabel={t("Contract milestone gates")}
                                    segments={[
                                        { key: "accepted", label: t("Accepted"), count: analytics.accepted, color: "var(--cp-emerald)" },
                                        { key: "review", label: t("Awaiting review"), count: analytics.pendingReview, color: "var(--cp-amber)" },
                                        { key: "changes", label: t("Changes requested"), count: analytics.changesRequested, color: "var(--cp-rose)" },
                                        { key: "scheduled", label: t("Scheduled"), count: analytics.scheduledCount, color: "var(--cp-blue)" },
                                    ]}
                                />
                                <div className={styles.varianceSummaryStrip}>
                                    <div className={styles.varianceStat}>
                                        <span>{t("Ahead of schedule")}</span>
                                        <strong>{formatNumber(analytics.aheadCount)}</strong>
                                    </div>
                                    <div className={styles.varianceStat}>
                                        <span>{t("On schedule")}</span>
                                        <strong>{formatNumber(analytics.onScheduleCount)}</strong>
                                    </div>
                                    <div className={styles.varianceStat}>
                                        <span>{t("Forecast variance")}</span>
                                        <strong>{formatNumber(analytics.lateCount)}</strong>
                                    </div>
                                </div>
                            </article>
                        </div>
                    </section>
                </>
            ) : (
                <section id="client-reports" className={styles.clientReportList} aria-label={t("Published reports")}>
                    <h2>{t("Published reports")}</h2>
                    {overview.reports?.length ? (
                        overview.reports.map((report) => (
                            <article className={styles.clientReport} key={report.id}>
                                <div className={styles.reportCardHead}>
                                    <div>
                                        <h3>{t(displayStatus(report.type))}</h3>
                                        <p className={styles.reportPeriod}>
                                            {formatDate(report.periodStart)} – {formatDate(report.periodEnd)}
                                        </p>
                                    </div>
                                    <span className={styles.statusPill} data-tone="emerald">
                                        {t(displayStatus(report.status || "PUBLISHED"))}
                                    </span>
                                </div>
                                {typeof report.content?.summary === "string" && report.content.summary.trim() && (
                                    <p className={styles.publicText}>{report.content.summary}</p>
                                )}
                                {report.publishedAt && (
                                    <time dateTime={report.publishedAt}>
                                        {t("Published")} {formatDateTime(report.publishedAt)}
                                    </time>
                                )}
                                <div className={styles.badgeRow}>
                                    {[
                                        ["PDF", "Download PDF"],
                                        ["XLSX", "Download Excel"],
                                    ].map(([format, buttonLabel]) => (
                                        <button
                                            key={format}
                                            type="button"
                                            className={styles.secondaryAction}
                                            disabled={download.pending}
                                            aria-label={t("Download {report} report as {format} ({start} to {end})", {
                                                report: t(displayStatus(report.type)),
                                                format,
                                                start: formatDate(report.periodStart),
                                                end: formatDate(report.periodEnd),
                                            })}
                                            onClick={() => downloadPublishedReport(report, format)}
                                        >
                                            <Download size={14} aria-hidden="true" />
                                            <span>{t(buttonLabel)}</span>
                                        </button>
                                    ))}
                                </div>
                            </article>
                        ))
                    ) : (
                        <p className={styles.clientEmpty} role="status">{t("No reports have been published.")}</p>
                    )}

                    {download.error && (
                        <p className={styles.errorText} role="alert">
                            {translateError(download.error, download.error.message)}
                        </p>
                    )}
                    <p className={styles.statusText} role="status">{downloadNotice}</p>
                </section>
            )}

            {canReview && <ClientChangeRequests scope={scope} />}
        </>
    );
}

function ClientChangeRequests({ scope }) {
    const { t } = useLocale();
    const path = `${scope}/change-requests`;
    const requests = useResource(path);
    const action = useToolsAction();
    const [composing, setComposing] = useState(false);
    const [notice, setNotice] = useState("");
    const titleField = useRef(null);
    const composeButton = useRef(null);
    const restoreFocus = useRef(false);

    useEffect(() => {
        if (composing) titleField.current?.focus();
        else if (restoreFocus.current) {
            composeButton.current?.focus();
            restoreFocus.current = false;
        }
    }, [composing]);

    function closeForm() {
        restoreFocus.current = true;
        setComposing(false);
    }

    function submit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        const title = String(fields.get("title")).trim();
        const description = String(fields.get("description")).trim();
        if (!description) {
            form.elements.description.setCustomValidity(t("Enter a description."));
            form.reportValidity();
            return;
        }
        action.run(
            (signal) => apiFetch(path, { method: "POST", body: { title, description }, signal }),
            () => {
                closeForm();
                setNotice("Change request submitted.");
                requests.reload();
            },
        );
    }

    return (
        <section id="client-requests" className={`${styles.panelCard} ${styles.requestsSection}`} aria-label={t("Change requests")}>
            <div className={styles.requestHeader}>
                <div>
                    <h2>{t("Change requests")}</h2>
                    <p className={styles.mutedText}>
                        {t("Submit scope adjustments or contract change proposals directly to the Project Manager.")}
                    </p>
                </div>
                {!composing && (
                    <button
                        type="button"
                        ref={composeButton}
                        className={styles.primaryAction}
                        onClick={() => {
                            setComposing(true);
                            setNotice("");
                        }}
                    >
                        {t("New change request")}
                    </button>
                )}
            </div>

            {composing && (
                <form className={styles.formStack} onSubmit={submit} aria-busy={Boolean(action.pending)}>
                    <label className={styles.fieldLabel}>
                        {t("Title")}
                        <input
                            ref={titleField}
                            name="title"
                            maxLength={220}
                            pattern={String.raw`.*\S.*`}
                            required
                            disabled={action.pending}
                        />
                    </label>
                    <label className={styles.fieldLabel}>
                        {t("Description")}
                        <textarea
                            name="description"
                            maxLength={4000}
                            required
                            disabled={action.pending}
                            onChange={(event) => event.currentTarget.setCustomValidity("")}
                        />
                    </label>
                    {action.error && <p className={styles.errorText} role="alert">{action.error.message}</p>}
                    <div className={styles.badgeRow}>
                        <button type="submit" className={styles.primaryAction} disabled={action.pending}>
                            {t("Submit change request")}
                        </button>
                        <button
                            type="button"
                            className={styles.secondaryAction}
                            disabled={action.pending}
                            onClick={() => {
                                action.clear();
                                closeForm();
                            }}
                        >
                            {t("Cancel")}
                        </button>
                    </div>
                </form>
            )}

            <ResourceState resource={requests} empty={requests.data?.length === 0} emptyTitle="No change requests yet">
                <div className={styles.reportList}>
                    {requests.data?.map((request) => (
                        <article className={styles.reportCard} key={request.id}>
                            <div className={styles.reportCardHead}>
                                <h3>{request.code} · {request.title}</h3>
                                <span className={styles.statusPill} data-tone={statusTone(request.changeRequestStatus)}>
                                    {t(displayStatus(request.changeRequestStatus))}
                                </span>
                            </div>
                            {request.description && <p className={styles.reportSummary}>{request.description}</p>}
                            {request.decisionReason && <p className={styles.mutedText}>{request.decisionReason}</p>}
                        </article>
                    ))}
                </div>
            </ResourceState>
            {notice && <p role="status" className={styles.statusText}>{t(notice)}</p>}
        </section>
    );
}

export default function ClientPortal({ workspaceId, projectId, slug, roles = [], chatHref, projectHref, project }) {
    const live = Boolean(workspaceId && projectId);
    const base = live
        ? `/api/v1/client-portal/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`
        : null;
    const resource = useResource(base ? `${base}/overview` : null);
    const scope = live ? projectToolsPath(workspaceId, projectId) : null;

    if (!live) {
        const demoOverview = {
            projectName: project?.name || "DevSphere Delivery Contract",
            projectKey: project?.projectKey || "DEMO",
            status: project?.status || "ACTIVE",
            committedDeadline: project?.committedDeadline || "2026-12-24",
            publishedMilestonesCount: 2,
            acceptedMilestonesCount: 1,
            milestones: [
                {
                    id: "demo-ms-1",
                    code: "MS-01",
                    name: "Core architecture & staging sign-off",
                    dueDate: "2026-12-15",
                    forecastDate: "2026-12-15",
                    acceptanceStatus: "ACCEPTED",
                    acceptedAt: "2026-12-15",
                    description: "Authentication, role access boundaries, and baseline project workspace verified.",
                },
                {
                    id: "demo-ms-2",
                    code: "MS-02",
                    name: "Release candidate handoff",
                    dueDate: "2026-12-24",
                    forecastDate: "2026-12-24",
                    acceptanceStatus: "PENDING_REVIEW",
                    description: "Client portal acceptance workflow and executive PDF/Excel exports ready for review.",
                },
            ],
            reports: [],
        };
        return (
            <main className={styles.portalRoot} id="main-content" tabIndex={-1}>
                <Roadmap
                    overview={demoOverview}
                    base=""
                    scope=""
                    slug={slug}
                    canReview={false}
                    reload={() => {}}
                    chatHref={chatHref}
                    projectHref={projectHref}
                />
            </main>
        );
    }

    return (
        <main className={styles.portalRoot} id="main-content" tabIndex={-1}>
            <ResourceState resource={resource}>
                {resource.data && (
                    <Roadmap
                        overview={resource.data}
                        base={base}
                        scope={scope}
                        slug={slug}
                        canReview={Array.isArray(roles) && roles.includes("CLIENT")}
                        reload={resource.reload}
                        chatHref={chatHref}
                        projectHref={projectHref}
                    />
                )}
            </ResourceState>
        </main>
    );
}
