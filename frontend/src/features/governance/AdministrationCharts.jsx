"use client";

import { ArrowUpRight } from "lucide-react";
import { useLocale } from "../appearance/LocaleProvider";
import { displayStatus } from "./WorkflowState";
import styles from "./Administration.module.css";

export const ADMIN_SERIES_COLORS = [
    "#38bdf8",
    "#818cf8",
    "#34d399",
    "#fbbf24",
    "#fb7185",
    "#a78bfa",
    "#22d3ee",
];

const STATUS_COLOR_MAP = {
    ACTIVE: "#34d399",
    UP: "#34d399",
    HEALTHY: "#34d399",
    VERIFIED: "#34d399",
    CLEAN: "#34d399",
    SUCCEEDED: "#34d399",
    SUCCESS: "#34d399",
    PROCESSED: "#34d399",
    ACCEPTED: "#34d399",
    DONE: "#34d399",
    USER: "#34d399",
    CLOSED: "#38bdf8",
    RUNNING: "#38bdf8",
    IN_PROGRESS: "#38bdf8",
    RECEIVED: "#38bdf8",
    STANDARD: "#38bdf8",
    TASK_FILE: "#38bdf8",
    ADMIN: "#818cf8",
    IN_REVIEW: "#818cf8",
    PLANNED: "#818cf8",
    SCHEDULED: "#818cf8",
    CHAT_FILE: "#818cf8",
    REPORT_EXPORT: "#34d399",
    CI_ARTIFACT: "#a78bfa",
    EPIC: "#a78bfa",
    USER_STORY: "#38bdf8",
    TASK: "#34d399",
    SUBTASK: "#22d3ee",
    BUG: "#fb7185",
    TO_DO: "#94a3b8",
    IGNORED: "#94a3b8",
    PENDING: "#fbbf24",
    QUEUED: "#fbbf24",
    HALF_OPEN: "#fbbf24",
    STALE: "#fbbf24",
    MEDIUM: "#fbbf24",
    STRICT: "#a78bfa",
    LOCKED: "#fb7185",
    FAILED: "#fb7185",
    REJECTED: "#fb7185",
    DEAD_LETTERED: "#fb7185",
    CRITICAL: "#fb7185",
    HIGH: "#f97316",
    OPEN: "#fb7185",
    MISSING: "#fbbf24",
};

export function colorForKey(key, index = 0) {
    if (!key) return ADMIN_SERIES_COLORS[index % ADMIN_SERIES_COLORS.length];
    const upper = String(key).toUpperCase();
    return STATUS_COLOR_MAP[upper] || ADMIN_SERIES_COLORS[index % ADMIN_SERIES_COLORS.length];
}

export function formatStorageBytes(bytes, formatNumber) {
    const value = Number(bytes) || 0;
    if (value <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const idx = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
    const scaled = value / (1024 ** idx);
    const formatted = idx === 0 ? formatNumber(Math.round(scaled)) : scaled.toFixed(scaled >= 10 ? 1 : 2);
    return `${formatted} ${units[idx]}`;
}

export function MetricScorecardStrip({ ariaLabel, cards = [], onNavigate }) {
    const { t, formatNumber } = useLocale();
    if (!cards.length) return null;

    return (
        <dl className={styles.kpis} aria-label={ariaLabel ? t(ariaLabel) : undefined}>
            {cards.map(({ key, label, value, formatted, Icon, tone = "blue", view, ratio = 1, meta }) => {
                const clamped = Math.max(0.05, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
                return (
                    <div className={styles.kpi} key={key || label} data-tone={tone}>
                        <dt>
                            {Icon && (
                                <span className={styles.metricIcon} data-tone={tone}>
                                    <Icon size={18} aria-hidden="true" />
                                </span>
                            )}
                            <span>{t(label)}</span>
                            {view && onNavigate && (
                                <button
                                    className={styles.metricLink}
                                    type="button"
                                    onClick={() => onNavigate(view)}
                                    aria-label={t("Open {view}", { view: t(view) })}
                                >
                                    <ArrowUpRight size={17} aria-hidden="true" />
                                </button>
                            )}
                        </dt>
                        <dd>{formatted ?? (typeof value === "number" ? formatNumber(value) : value)}</dd>
                        <div className={styles.kpiBar} aria-hidden="true">
                            <span data-tone={tone} style={{ width: `${Math.round(clamped * 100)}%` }} />
                        </div>
                        {meta && (
                            <div className={styles.kpiSub}>
                                <span>{meta}</span>
                            </div>
                        )}
                    </div>
                );
            })}
        </dl>
    );
}

export function DonutBreakdownChart({
    title,
    subtitle,
    headingId,
    counts = {},
    centerLabel,
    emptyText = "No data recorded yet.",
    labelFormatter,
    footer,
}) {
    const { t, formatNumber, formatPercent } = useLocale();
    const entries = Object.entries(counts || {})
        .map(([key, raw], idx) => ({
            key,
            label: labelFormatter ? labelFormatter(key, t) : t(displayStatus(key)),
            count: Number(raw) || 0,
            color: colorForKey(key, idx),
        }))
        .sort((a, b) => b.count - a.count);

    const total = entries.reduce((sum, item) => sum + item.count, 0);
    const nonZero = entries.filter((item) => item.count > 0);
    const radius = 46;
    const circumference = 2 * Math.PI * radius;
    const sliceGap = nonZero.length > 1 ? 2.4 : 0;
    let cumulative = 0;

    return (
        <section className={styles.panel} aria-labelledby={headingId}>
            <div className={styles.panelHeader}>
                <div>
                    <h2 id={headingId}>{t(title)}</h2>
                    {subtitle && <p>{t(subtitle)}</p>}
                </div>
                {total > 0 && <strong className={styles.panelTotalBadge}>{formatNumber(total)}</strong>}
            </div>
            {entries.length === 0 ? (
                <p className={styles.chartEmpty}>{t(emptyText)}</p>
            ) : (
                <div className={styles.donutLayout}>
                    <div className={styles.donutVisual}>
                        <svg viewBox="0 0 120 120" className={styles.donutSvg} aria-hidden="true">
                            <circle cx="60" cy="60" r={radius} className={styles.donutTrack} />
                            {total > 0 && nonZero.map((item) => {
                                const fraction = item.count / total;
                                const rawDash = fraction * circumference;
                                const dash = Math.max(1, rawDash - sliceGap);
                                const offset = -cumulative * circumference;
                                cumulative += fraction;
                                return (
                                    <circle
                                        key={item.key}
                                        cx="60"
                                        cy="60"
                                        r={radius}
                                        fill="none"
                                        stroke={item.color}
                                        strokeWidth="14"
                                        strokeDasharray={`${dash} ${circumference}`}
                                        strokeDashoffset={offset}
                                        transform="rotate(-90 60 60)"
                                    />
                                );
                            })}
                        </svg>
                        <div className={styles.donutCenter}>
                            <strong>{formatNumber(total)}</strong>
                            {centerLabel && <span>{t(centerLabel)}</span>}
                        </div>
                    </div>
                    <dl className={styles.legend}>
                        {entries.map((item) => {
                            const share = total ? item.count / total : 0;
                            return (
                                <div key={item.key} className={styles.legendRow}>
                                    <dt>
                                        <i aria-hidden="true" style={{ background: item.color }} />
                                        <span>{item.label}</span>
                                    </dt>
                                    <dd>
                                        <strong>{formatNumber(item.count)}</strong>
                                        <span className={styles.sharePill}>{formatPercent(share)}</span>
                                    </dd>
                                </div>
                            );
                        })}
                    </dl>
                </div>
            )}
            {footer && <div className={styles.panelFooter}>{footer}</div>}
        </section>
    );
}

export function HorizontalBarBreakdown({
    title,
    subtitle,
    headingId,
    counts = {},
    emptyText = "No data recorded yet.",
    labelFormatter,
    valueFormatter,
    footer,
}) {
    const { t, formatNumber, formatPercent } = useLocale();
    const entries = Object.entries(counts || {})
        .map(([key, raw], idx) => ({
            key,
            label: labelFormatter ? labelFormatter(key, t) : t(displayStatus(key)),
            count: Number(raw) || 0,
            color: colorForKey(key, idx),
        }))
        .sort((a, b) => b.count - a.count);

    const total = entries.reduce((sum, item) => sum + item.count, 0);
    const max = Math.max(1, ...entries.map((item) => item.count));

    return (
        <section className={styles.panel} aria-labelledby={headingId}>
            <div className={styles.panelHeader}>
                <div>
                    <h2 id={headingId}>{t(title)}</h2>
                    {subtitle && <p>{t(subtitle)}</p>}
                </div>
                {total > 0 && <strong className={styles.panelTotalBadge}>{formatNumber(total)}</strong>}
            </div>
            {entries.length === 0 ? (
                <p className={styles.chartEmpty}>{t(emptyText)}</p>
            ) : (
                <>
                    {total > 0 && (
                        <div className={styles.stackedStrip} aria-hidden="true">
                            {entries.filter((item) => item.count > 0).map((item) => (
                                <span
                                    key={item.key}
                                    style={{ width: `${(item.count / total) * 100}%`, background: item.color }}
                                    title={`${item.label}: ${formatNumber(item.count)}`}
                                />
                            ))}
                        </div>
                    )}
                    <ul className={styles.barChart} role="list" aria-label={t(title)}>
                        {entries.map((item) => {
                            const share = total ? item.count / total : 0;
                            const widthPct = item.count > 0 ? Math.max(4, (item.count / max) * 100) : 0;
                            return (
                                <li key={item.key} className={styles.barRowRich}>
                                    <div className={styles.barRowLabel}>
                                        <i aria-hidden="true" style={{ background: item.color }} />
                                        <span>{item.label}</span>
                                    </div>
                                    <div className={styles.barTrack} aria-hidden="true">
                                        <div style={{ width: `${widthPct}%`, background: item.color }} />
                                    </div>
                                    <div className={styles.barValue}>
                                        <strong>{valueFormatter ? valueFormatter(item.count) : formatNumber(item.count)}</strong>
                                        <span className={styles.sharePill}>{formatPercent(share)}</span>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </>
            )}
            {footer && <div className={styles.panelFooter}>{footer}</div>}
        </section>
    );
}

export function RadialGaugeCard({
    title,
    subtitle,
    ratio = 0,
    primaryText,
    secondaryText,
    tone = "#38bdf8",
    segments = [],
    action,
}) {
    const { t, formatNumber, formatPercent } = useLocale();
    const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
    const radius = 46;
    const circumference = 2 * Math.PI * radius;
    const dash = clamped * circumference;

    return (
        <section className={styles.panel}>
            <div className={styles.panelHeader}>
                <div>
                    <h2>{t(title)}</h2>
                    {subtitle && <p>{t(subtitle)}</p>}
                </div>
                {action}
            </div>
            <div className={styles.donutLayout}>
                <div className={styles.donutVisual}>
                    <svg viewBox="0 0 120 120" className={styles.donutSvg} aria-hidden="true">
                        <circle cx="60" cy="60" r={radius} className={styles.donutTrack} />
                        <circle
                            cx="60"
                            cy="60"
                            r={radius}
                            fill="none"
                            stroke={tone}
                            strokeWidth="14"
                            strokeLinecap="round"
                            strokeDasharray={`${dash} ${circumference}`}
                            transform="rotate(-90 60 60)"
                        />
                    </svg>
                    <div className={styles.donutCenter}>
                        <strong>{primaryText ?? formatPercent(clamped)}</strong>
                        {secondaryText && <span>{t(secondaryText)}</span>}
                    </div>
                </div>
                {segments.length > 0 && (
                    <dl className={styles.legend}>
                        {segments.map((seg, idx) => (
                            <div key={seg.label} className={styles.legendRow}>
                                <dt>
                                    <i aria-hidden="true" style={{ background: seg.color || ADMIN_SERIES_COLORS[idx % ADMIN_SERIES_COLORS.length] }} />
                                    <span>{t(seg.label)}</span>
                                </dt>
                                <dd>
                                    <strong>{typeof seg.value === "number" ? formatNumber(seg.value) : seg.value}</strong>
                                </dd>
                            </div>
                        ))}
                    </dl>
                )}
            </div>
        </section>
    );
}

export function SegmentedComparisonCard({ title, subtitle, items = [], unitLabel, action }) {
    const { t, formatNumber, formatPercent } = useLocale();
    const normalized = items.map((item, idx) => ({
        ...item,
        count: Number(item.value) || 0,
        color: item.color || ADMIN_SERIES_COLORS[idx % ADMIN_SERIES_COLORS.length],
    }));
    const total = normalized.reduce((sum, item) => sum + item.count, 0);

    return (
        <section className={styles.panel}>
            <div className={styles.panelHeader}>
                <div>
                    <h2>{t(title)}</h2>
                    {subtitle && <p>{t(subtitle)}</p>}
                </div>
                {action || (unitLabel && <span className={styles.unitChip}>{formatNumber(total)} {t(unitLabel)}</span>)}
            </div>
            <div className={styles.stackedStripLarge} aria-hidden="true">
                {total > 0 ? normalized.filter((item) => item.count > 0).map((item) => (
                    <span
                        key={item.label}
                        style={{ width: `${(item.count / total) * 100}%`, background: item.color }}
                    />
                )) : <span style={{ width: "100%", opacity: 0.2 }} />}
            </div>
            <div className={styles.segmentCards}>
                {normalized.map((item) => (
                    <div key={item.label} className={styles.segmentStat}>
                        <span className={styles.segmentLabel}>
                            <i aria-hidden="true" style={{ background: item.color }} />
                            {t(item.label)}
                        </span>
                        <strong>{item.formatted ?? formatNumber(item.count)}</strong>
                        <span className={styles.sharePill}>{formatPercent(total ? item.count / total : 0)}</span>
                    </div>
                ))}
            </div>
        </section>
    );
}
