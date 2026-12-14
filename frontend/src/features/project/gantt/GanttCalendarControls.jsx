import { ArrowLeft, ArrowRight, Calendar, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { animateGanttPress } from "./GanttTableActions";
import { scheduleLabel } from "./gantt-schedule";
import styles from "./ProjectGantt.module.css";

export default function GanttCalendarControls({ range, today, todayStart, onNavigate, onToday }) {
    const { start, end } = range;
    const label = scheduleLabel(range, true).replaceAll(" Sept ", " Sep ");
    const period = end - start + 1;
    const dayOffset = start - todayStart;
    const isCurrent = start <= today && today <= end;
    const offset = isCurrent ? 0 : Math.sign(dayOffset) * Math.ceil(Math.abs(dayOffset) / period);
    const railPosition = (Math.max(-3, Math.min(3, offset)) + 3) * 50;
    const TodayIcon = isCurrent ? CheckCircle2 : start > today ? ArrowLeft : ArrowRight;
    const [slide, setSlide] = useState({ start, end, label, from: null, direction: 0 });

    if (start !== slide.start || end !== slide.end) {
        setSlide({
            start, end, label, from: slide.label,
            direction: Math.sign(start - slide.start) || Math.sign(end - slide.end),
        });
    }

    function goToToday(event) {
        animateGanttPress(event.currentTarget);
        onToday();
    }

    return (
        <div className={styles.calendarControls}>
            <div className={styles.calendarNavigation} role="group" aria-label="Calendar navigation">
                <button type="button" className="devsphere-button" aria-label="Previous period" onClick={() => onNavigate(start - period)}>
                    <ChevronLeft size={17} aria-hidden="true" />
                </button>
                <div className={styles.calendarRange}>
                    <div className={styles.calendarRangeViewport} aria-live="polite" style={{
                        "--calendar-slide": `${slide.direction * 26}px`,
                        "--calendar-turn": `${slide.direction * -35}deg`,
                    }}>
                        <span key={label} className={styles.calendarRangeText} data-entering={Boolean(slide.from)}>
                            <Calendar size={15} aria-hidden="true" />
                            <span>{label}</span>
                        </span>
                        {slide.from && (
                            <span key={`out:${label}`} className={`${styles.calendarRangeText} ${styles.calendarRangeOutgoing}`} aria-hidden="true"
                                onAnimationEnd={() => setSlide((current) => current === slide ? { ...current, from: null } : current)}>
                                <Calendar size={15} />
                                <span>{slide.from}</span>
                            </span>
                        )}
                    </div>
                    <span className={styles.calendarRail} aria-hidden="true">
                        <span className={styles.calendarRailThumb} style={{ transform: `translateX(${railPosition}%)` }} />
                    </span>
                </div>
                <button type="button" className="devsphere-button" aria-label="Next period" onClick={() => onNavigate(start + period)}>
                    <ChevronRight size={17} aria-hidden="true" />
                </button>
            </div>
            <button type="button" className={`devsphere-button ${styles.todayButton}`} data-current={isCurrent}
                onClick={goToToday}>
                <TodayIcon size={15} aria-hidden="true" />
                Today
                {!isCurrent && <span className={styles.todayOffset} aria-hidden="true">{offset > 0 ? `+${offset}` : offset}</span>}
            </button>
        </div>
    );
}
