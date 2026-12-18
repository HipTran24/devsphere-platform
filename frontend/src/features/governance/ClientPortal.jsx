"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
    ArrowLeft, CalendarCheck2, CheckCircle2, Clock3, Download,
    FileSpreadsheet, MessageSquare, ShieldCheck, TrendingUp, TriangleAlert,
} from "lucide-react";
import { downloadReport, projectToolsPath, saveReportDownload } from "../project/tools/tools-api";
import { useToolsAction } from "../project/tools/tools-ui";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import { deadlineReviewHref } from "./deadline-review-api";
import useResource from "./useResource";
import { displayStatus, ResourceState } from "./WorkflowState";
import styles from "./ClientPortal.module.css";

const RING_RADIUS = 54;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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
    const acc = milestone.acceptanceStatus || milestone.status;
    if (acc === "ACCEPTED" || milestone.status === "ACCEPTED") return 100;
    if (acc === "PENDING_REVIEW" || milestone.status === "READY_FOR_ACCEPTANCE") return 85;
    if (acc === "CHANGES_REQUESTED") return 70;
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
                <svg className={styles.donutSvg} viewBox="0 0 140 140" aria-hidden="true">
                    <circle className={styles.donutTrack} cx="70" cy="70" r={RING_RADIUS} />
                    {arcs.map((arc) => (
                        <circle
                            key={arc.key}
                            cx="70"
                            cy="70"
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

function Roadmap({ overview, base, scope, slug, canReview, reload, chatHref, projectHref }) {
    const { t, formatDate, formatNumber, formatPercent, translateError } = useLocale();
    const deadlines = useResource(canReview ? scope + "/plan-proposals/pending-deadline-reviews" : null);
    const download = useToolsAction();
    const [downloadNotice, setDownloadNotice] = useState("");
    const [selection, setSelection] = useState(null);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const dialog = useRef(null);
    const busy = useRef(false);

    useEffect(() => {
        if (selection) dialog.current?.showModal();
    }, [selection]);

    const analytics = useMemo(() => {
        const list = overview.milestones || [];
        const published = overview.publishedMilestonesCount ?? list.length;
        const accepted = overview.acceptedMilestonesCount ?? 0;
        const contractRatio = published > 0 ? accepted / published : 0;

        const pendingReview = list.filter((m) => (m.acceptanceStatus || m.status) === "PENDING_REVIEW").length;
        const changesRequested = list.filter((m) => m.acceptanceStatus === "CHANGES_REQUESTED").length;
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

    function start(milestone, decision) {
        setSelection({ milestone, decision });
        setError("");
    }

    function downloadPublishedReport(report, format) {
        setDownloadNotice(t("Downloading {format}…", { format }));
        download.run((signal) => downloadReport(scope, report.id, format, signal, { clientView: true }), (file) => {
            saveReportDownload(file);
            setDownloadNotice(t("{format} download started.", { format }));
        }, () => setDownloadNotice(""));
    }

    async function send(event) {
        event.preventDefault();
        if (busy.current || !selection) return;
        const comments = new FormData(event.currentTarget).get("comments").trim();
        if (selection.decision === "CHANGES_REQUESTED" && !comments) {
            setError(t("Describe the changes you need."));
            return;
        }
        busy.current = true;
        setPending(true);
        setError("");
        try {
            await apiFetch(base + "/milestones/" + encodeURIComponent(selection.milestone.id) + "/review", {
                method: "POST", body: { decision: selection.decision, comments: comments || null },
            });
            dialog.current?.close();
            setMessage(selection.decision === "ACCEPTED" ? "Milestone accepted." : "Changes requested.");
            reload();
        } catch (failure) {
            setError(translateError(failure, failure.message));
        } finally {
            busy.current = false;
            setPending(false);
        }
    }

    const pendingDeadlinesCount = deadlines.data?.length || 0;

    return (
        <>
            <header className={styles.heroBanner}>
                <div className={styles.heroIdentity}>
                    <div className={styles.badgeRow}>
                        {overview.projectKey && <span className={styles.keyPill}>{overview.projectKey}</span>}
                        {overview.status && (
                            <span className={styles.statusPill} data-tone={statusTone(overview.status)}>
                                {t(displayStatus(overview.status))}
                            </span>
                        )}
                        <span className={styles.healthPill} data-health={analytics.atRisk ? "at-risk" : "on-track"}>
                            {analytics.atRisk
                                ? <TriangleAlert size={14} aria-hidden="true" />
                                : <ShieldCheck size={14} aria-hidden="true" />}
                            {t(analytics.atRisk ? "Schedule attention needed" : "Contract on track")}
                        </span>
                    </div>
                    <h1 className={styles.heroTitle}>{overview.projectName}</h1>
                    {overview.objective && <p className={styles.heroObjective}>{overview.objective}</p>}
                    <div className={styles.heroMeta}>
                        <span>
                            <ShieldCheck size={14} aria-hidden="true" />
                            {t("Client Delivery Portal")}
                        </span>
                        {overview.committedDeadline && (
                            <span>
                                <CalendarCheck2 size={14} aria-hidden="true" />
                                {t("Committed deadline")}: <strong>{formatDate(overview.committedDeadline)}</strong>
                            </span>
                        )}
                    </div>
                </div>

                <div className={styles.heroActions}>
                    {projectHref && (
                        <Link className={styles.secondaryAction} href={projectHref}>
                            <ArrowLeft size={15} aria-hidden="true" />
                            <span>{t("Project overview")}</span>
                        </Link>
                    )}
                    {chatHref && (
                        <Link className={styles.primaryAction} href={chatHref}>
                            <MessageSquare size={15} aria-hidden="true" />
                            <span>{t("Project chat")}</span>
                        </Link>
                    )}
                </div>
            </header>

            <dl className={styles.kpiGrid} aria-label={t("Contract summary")}>
                <div className={styles.kpiCard}>
                    <div className={styles.kpiTop}>
                        <dt>{t(analytics.hasDeliverables ? "Estimated progress by status" : "Overall delivery progress")}</dt>
                        <span className={styles.kpiIcon} data-tone="blue" aria-hidden="true">
                            <TrendingUp size={16} />
                        </span>
                    </div>
                    <dd className={styles.kpiValue}>{formatPercent(analytics.deliveryRatio, 0)}</dd>
                    <div className={styles.barTrack} aria-hidden="true">
                        <div className={styles.barFillBlue} style={{ width: `${Math.round(analytics.deliveryRatio * 100)}%` }} />
                    </div>
                    <p className={styles.kpiMeta}>
                        {analytics.hasDeliverables
                            ? t("{completed} of {total} deliverables completed", {
                                completed: formatNumber(analytics.completedDeliverables),
                                total: formatNumber(analytics.totalDeliverables),
                            })
                            : t("{accepted} of {published} published milestones accepted", {
                                accepted: formatNumber(analytics.accepted),
                                published: formatNumber(analytics.published),
                            })}
                    </p>
                </div>

                <div className={styles.kpiCard}>
                    <div className={styles.kpiTop}>
                        <dt>{t("Contract completion")}</dt>
                        <span className={styles.kpiIcon} aria-hidden="true">
                            <CheckCircle2 size={16} />
                        </span>
                    </div>
                    <dd className={styles.kpiValue}>{formatPercent(analytics.contractRatio, 0)}</dd>
                    <div className={styles.barTrack} aria-hidden="true">
                        <div className={styles.barFillTeal} style={{ width: `${Math.round(analytics.contractRatio * 100)}%` }} />
                    </div>
                    <p className={styles.kpiMeta}>
                        {t("Accepted milestones")}: {formatNumber(analytics.accepted)} / {formatNumber(analytics.published)}
                    </p>
                </div>

                <div className={styles.kpiCard}>
                    <div className={styles.kpiTop}>
                        <dt>{t("Pending client review")}</dt>
                        <span className={styles.kpiIcon} data-tone="amber" aria-hidden="true">
                            <Clock3 size={16} />
                        </span>
                    </div>
                    <dd className={styles.kpiValue}>{formatNumber(analytics.pendingReview + pendingDeadlinesCount)}</dd>
                    <div className={styles.barTrack} aria-hidden="true">
                        <div
                            className={styles.barFillAmber}
                            style={{ width: `${analytics.published > 0 ? Math.min(100, Math.round((analytics.pendingReview / analytics.published) * 100)) : 0}%` }}
                        />
                    </div>
                    <p className={styles.kpiMeta}>
                        {analytics.pendingReview > 0
                            ? t("{count} milestones ready for acceptance", { count: formatNumber(analytics.pendingReview) })
                            : t("All submitted milestones reviewed")}
                    </p>
                </div>

                <div className={styles.kpiCard}>
                    <div className={styles.kpiTop}>
                        <dt>{t("Published reports")}</dt>
                        <span className={styles.kpiIcon} data-tone="violet" aria-hidden="true">
                            <FileSpreadsheet size={16} />
                        </span>
                    </div>
                    <dd className={styles.kpiValue}>{formatNumber(analytics.reportsCount)}</dd>
                    <div className={styles.barTrack} aria-hidden="true">
                        <div className={styles.barFillTeal} style={{ width: analytics.reportsCount > 0 ? "100%" : "12%" }} />
                    </div>
                    <p className={styles.kpiMeta}>
                        {overview.committedDeadline
                            ? `${t("Committed deadline")}: ${formatDate(overview.committedDeadline)}`
                            : t("PDF & XLSX executive exports")}
                    </p>
                </div>
            </dl>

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
                                <p>{t(analytics.hasDeliverables
                                    ? "Each completed deliverable counts as 100%, in verification as 75%, in execution as 45% and planned as 0%."
                                    : "Completion distribution across published contract deliverables")}</p>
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
                                { key: "review", label: t("Pending client review"), count: analytics.pendingReview, color: "var(--cp-amber)" },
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

                    {analytics.milestoneRows.length > 0 && (
                        <article className={`${styles.chartCard} ${styles.chartCardWide}`}>
                            <div className={styles.chartHeader}>
                                <div>
                                    <h3>{t("Phase & milestone delivery progress")}</h3>
                                    <p>{t("Progress percentage and commitment-versus-forecast comparison for each published milestone")}</p>
                                </div>
                            </div>

                            <div className={styles.milestoneBarList}>
                                {analytics.milestoneRows.map((row) => {
                                    const { milestone, delta, progressPercent, totalDeliverables } = row;
                                    const gateStatus = milestone.acceptanceStatus || milestone.status;
                                    const varianceMode = delta === null || delta === 0 ? "on" : delta < 0 ? "ahead" : "late";
                                    return (
                                        <div key={milestone.id} className={styles.milestoneBarRow}>
                                            <div className={styles.milestoneBarTop}>
                                                <div className={styles.milestoneBarTitle}>
                                                    {milestone.code && <span className={styles.keyPill}>{milestone.code}</span>}
                                                    <strong>{milestone.name}</strong>
                                                    <span className={styles.statusPill} data-tone={statusTone(gateStatus)}>
                                                        {t(displayStatus(gateStatus))}
                                                    </span>
                                                </div>
                                                <div className={styles.milestoneBarRight}>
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
                                                    <span className={styles.milestonePct}>{formatPercent(progressPercent / 100, 0)}</span>
                                                </div>
                                            </div>

                                            <div className={styles.stackedTrack} aria-hidden="true">
                                                {row.donePct > 0 && <div className={styles.segmentDone} style={{ width: `${row.donePct}%` }} />}
                                                {row.verifyPct > 0 && <div className={styles.segmentVerify} style={{ width: `${row.verifyPct}%` }} />}
                                                {row.activePct > 0 && <div className={styles.segmentProgress} style={{ width: `${row.activePct}%` }} />}
                                            </div>

                                            <div className={styles.milestoneBarMeta}>
                                                <span>
                                                    {totalDeliverables > 0
                                                        ? t("{completed}/{total} completed · {active} in progress", {
                                                            completed: formatNumber(row.completedDeliverables),
                                                            total: formatNumber(totalDeliverables),
                                                            active: formatNumber(row.inFlightDeliverables),
                                                        })
                                                        : t(displayStatus(milestone.status))}
                                                </span>
                                                <span>
                                                    {t("Commitment")}: <strong>{milestone.dueDate ? formatDate(milestone.dueDate) : "—"}</strong>
                                                    {" · "}
                                                    {t("Forecast")}: <strong>{milestone.forecastDate ? formatDate(milestone.forecastDate) : (milestone.dueDate ? formatDate(milestone.dueDate) : "—")}</strong>
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </article>
                    )}
                </div>
            </section>

            <div className={styles.workspaceSplit}>
                <section id="client-roadmap" className={styles.roadmapSection} aria-label={t("Published roadmap")}>
                    <div className={styles.sectionHeading}>
                        <div>
                            <h2>{t("Published roadmap")}</h2>
                            <p>{t("Official contractual milestones published for stakeholder tracking and sign-off.")}</p>
                        </div>
                    </div>

                    {overview.milestones?.length ? (
                        <ol className={styles.timelineList}>
                            {overview.milestones.map((milestone) => {
                                const delta = dayDelta(milestone.dueDate, milestone.forecastDate);
                                const milestoneStatus = milestone.acceptanceStatus || milestone.status;
                                const tone = statusTone(milestoneStatus);
                                const varianceMode = delta === null || delta === 0 ? "on" : delta < 0 ? "ahead" : "late";
                                return (
                                    <li key={milestone.id} className={styles.timelineItem}>
                                        <span className={styles.timelineDot} data-tone={tone} aria-hidden="true" />
                                        <article className={styles.milestoneCard}>
                                            <div className={styles.milestoneCardHead}>
                                                <div className={styles.badgeRow}>
                                                    {milestone.code && <span className={styles.keyPill}>{milestone.code}</span>}
                                                    <h3>{milestone.name}</h3>
                                                </div>
                                                <div className={styles.badgeRow}>
                                                    <span className={styles.statusPill} data-tone={tone}>
                                                        {t(displayStatus(milestoneStatus))}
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

                                            {milestone.description && (
                                                <p className={styles.milestoneDesc}>{milestone.description}</p>
                                            )}

                                            <dl className={styles.dateGrid}>
                                                <div>
                                                    <dt>{t("Commitment")}</dt>
                                                    <dd>{milestone.dueDate ? formatDate(milestone.dueDate) : "—"}</dd>
                                                </div>
                                                <div>
                                                    <dt>{t("Forecast")}</dt>
                                                    <dd>{milestone.forecastDate ? formatDate(milestone.forecastDate) : (milestone.dueDate ? formatDate(milestone.dueDate) : "—")}</dd>
                                                </div>
                                                {milestone.acceptedAt && (
                                                    <div>
                                                        <dt>{t("Accepted on")}</dt>
                                                        <dd>{formatDate(milestone.acceptedAt)}</dd>
                                                    </div>
                                                )}
                                            </dl>

                                            {canReview && milestone.acceptanceStatus !== "ACCEPTED" && (
                                                <div className={styles.badgeRow}>
                                                    <button
                                                        type="button"
                                                        className={styles.primaryAction}
                                                        onClick={() => start(milestone, "ACCEPTED")}
                                                    >
                                                        <CheckCircle2 size={15} aria-hidden="true" />
                                                        <span>{t("Accept milestone")}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={styles.secondaryAction}
                                                        onClick={() => start(milestone, "CHANGES_REQUESTED")}
                                                    >
                                                        <span>{t("Request changes")}</span>
                                                    </button>
                                                </div>
                                            )}
                                        </article>
                                    </li>
                                );
                            })}
                        </ol>
                    ) : (
                        <div className={styles.panelCard}>
                            <p className={styles.mutedText}>{t("No milestones have been published for this project.")}</p>
                        </div>
                    )}
                </section>

                <aside id="client-reports" className={styles.sideColumn} aria-label={t("Published project summary")}>
                    {(deadlines.error || deadlines.data?.length > 0) && (
                        <section className={`${styles.panelCard} ${styles.deadlineAlertCard}`}>
                            <h2>{t("Deadline confirmation")}</h2>
                            <p className={styles.mutedText}>
                                {t("Your Project Manager submitted an updated delivery deadline proposal requiring client review.")}
                            </p>
                            <ResourceState resource={deadlines}>
                                {deadlines.data?.map(({ proposalId, proposedDeadline }) => (
                                    <div key={proposalId}>
                                        <Link className={styles.primaryAction} href={deadlineReviewHref(slug, proposalId)}>
                                            {t("Review proposed deadline for {date}", { date: formatDate(proposedDeadline) })}
                                        </Link>
                                    </div>
                                ))}
                            </ResourceState>
                        </section>
                    )}

                    <section className={styles.panelCard}>
                        <h2>{t("Accepted progress")}</h2>
                        <p className={styles.mutedText}>
                            {t("{accepted} of {published} published milestones accepted", {
                                accepted: formatNumber(overview.acceptedMilestonesCount),
                                published: formatNumber(overview.publishedMilestonesCount),
                            })}
                        </p>
                        {overview.publishedMilestonesCount > 0 && (
                            <>
                                <progress
                                    className={styles.srProgress}
                                    aria-label={t("Accepted milestones")}
                                    value={overview.acceptedMilestonesCount}
                                    max={overview.publishedMilestonesCount}
                                />
                                <div className={styles.barTrack} aria-hidden="true">
                                    <div
                                        className={styles.barFillTeal}
                                        style={{ width: `${Math.round(analytics.contractRatio * 100)}%` }}
                                    />
                                </div>
                            </>
                        )}
                        <dl className={styles.dateGrid}>
                            <div>
                                <dt>{t("Committed deadline")}</dt>
                                <dd>{overview.committedDeadline ? formatDate(overview.committedDeadline) : "—"}</dd>
                            </div>
                            <div>
                                <dt>{t("Contract status")}</dt>
                                <dd>{t(analytics.atRisk ? "Schedule attention needed" : "Contract on track")}</dd>
                            </div>
                        </dl>
                    </section>

                    <section className={styles.panelCard}>
                        <h2>{t("Published reports")}</h2>
                        {overview.reports?.length ? (
                            <div className={styles.reportList}>
                                {overview.reports.map((report) => (
                                    <article className={styles.reportCard} key={report.id}>
                                        <div className={styles.reportCardHead}>
                                            <h3>{t(displayStatus(report.type))}</h3>
                                            <span className={styles.statusPill} data-tone="emerald">
                                                {t(displayStatus(report.status || "PUBLISHED"))}
                                            </span>
                                        </div>
                                        <p className={styles.reportPeriod}>
                                            {formatDate(report.periodStart)} – {formatDate(report.periodEnd)}
                                        </p>
                                        {typeof report.content?.summary === "string" && (
                                            <p className={styles.reportSummary}>{report.content.summary}</p>
                                        )}
                                        <div className={styles.badgeRow}>
                                            {["PDF", "XLSX"].map((format) => (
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
                                                    <span>{format}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </article>
                                ))}
                            </div>
                        ) : (
                            <p className={styles.mutedText}>{t("No reports have been published.")}</p>
                        )}
                        {download.error && (
                            <p className={styles.errorText} role="alert">
                                {translateError(download.error, download.error.message)}
                            </p>
                        )}
                        <p className={styles.statusText} role="status">{downloadNotice}</p>
                    </section>
                </aside>
            </div>

            {canReview && <ClientChangeRequests scope={scope} />}

            <p role="status" className={styles.statusText}>{t(message)}</p>

            <dialog
                className={styles.dialog}
                ref={dialog}
                aria-labelledby="review-milestone-title"
                aria-describedby="review-milestone-name"
                onClose={() => setSelection(null)}
                onCancel={(event) => {
                    if (pending) event.preventDefault();
                }}
            >
                <form
                    className={styles.formStack}
                    onSubmit={send}
                    key={selection ? selection.milestone.id + selection.decision : "empty"}
                >
                    <h2 id="review-milestone-title">
                        {t(selection?.decision === "ACCEPTED" ? "Accept milestone" : "Request changes")}
                    </h2>
                    <p id="review-milestone-name" className={styles.mutedText}>{selection?.milestone.name}</p>
                    <label className={styles.fieldLabel}>
                        {t("Comments")}
                        <textarea
                            name="comments"
                            maxLength={1500}
                            required={selection?.decision === "CHANGES_REQUESTED"}
                            disabled={pending}
                        />
                    </label>
                    {error && <p className={styles.errorText} role="alert">{error}</p>}
                    <div className={styles.badgeRow}>
                        <button type="submit" className={styles.primaryAction} disabled={pending}>
                            {t(pending ? "Saving…" : "Confirm review")}
                        </button>
                        <button
                            type="button"
                            className={styles.secondaryAction}
                            onClick={() => dialog.current?.close()}
                            disabled={pending}
                        >
                            {t("Cancel")}
                        </button>
                    </div>
                </form>
            </dialog>
        </>
    );
}

function ClientChangeRequests({ scope }) {
    const { t } = useLocale();
    const path = scope + "/change-requests";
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
        action.run((signal) => apiFetch(path, { method: "POST", body: { title, description }, signal }), () => {
            closeForm();
            setNotice("Change request submitted.");
            requests.reload();
        });
    }

    return (
        <section id="client-requests" className={`${styles.panelCard} ${styles.requestsSection}`} aria-label={t("Change requests")}>
            <div className={styles.requestHeader}>
                <div>
                    <h2>{t("Change requests")}</h2>
                    <p className={styles.mutedText}>{t("Submit scope adjustments or contract change proposals directly to the Project Manager.")}</p>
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

export default function ClientPortal({ workspaceId, projectId, slug, roles, chatHref, projectHref }) {
    const base = "/api/v1/client-portal/workspaces/" + encodeURIComponent(workspaceId) + "/projects/" + encodeURIComponent(projectId);
    const resource = useResource(base + "/overview");
    const scope = projectToolsPath(workspaceId, projectId);
    return (
        <main className={styles.portalRoot} id="main-content" tabIndex={-1}>
            <ResourceState resource={resource}>
                {resource.data && (
                    <Roadmap
                        overview={resource.data}
                        base={base}
                        scope={scope}
                        slug={slug}
                        canReview={roles.includes("CLIENT")}
                        reload={resource.reload}
                        chatHref={chatHref}
                        projectHref={projectHref}
                    />
                )}
            </ResourceState>
        </main>
    );
}
