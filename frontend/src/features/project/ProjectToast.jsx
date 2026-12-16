import { CircleAlert, CircleCheck, TriangleAlert, X } from "lucide-react";
import { useLocale } from "../appearance/LocaleProvider";
import styles from "./ProjectToast.module.css";

const icons = { error: CircleAlert, success: CircleCheck, warning: TriangleAlert };

export default function ProjectToast({ title, detail, tone = "warning", compact = false, onDismiss }) {
    const { t } = useLocale();
    const Icon = icons[tone];

    return (
        <div className={styles.toast} data-tone={tone} data-compact={compact || undefined}>
            <div className={styles.message} role={tone === "success" ? "status" : "alert"}>
                <Icon size={compact ? 14 : 18} aria-hidden="true" />
                <div>
                    <strong>{t(title)}</strong>
                    {detail && <p>{t(detail)}</p>}
                </div>
            </div>
            <button type="button" className={styles.dismiss} aria-label={t("Dismiss notification")} onClick={onDismiss}>
                <X size={compact ? 14 : 16} aria-hidden="true" />
            </button>
        </div>
    );
}
