"use client";

import { useRef, useState } from "react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import { planDraft, reviewPlan } from "./requirement-plan";
import styles from "./RequirementPlanReview.module.css";

const errors = {
    PLAN_STALE: "The requirement changed. Generate a new plan.",
    DUPLICATE_TASK: "A task with this title already exists for this requirement.",
};

export default function RequirementPlanReview({ scope, job, close }) {
    const { t, formatNumber } = useLocale();
    const [draft, setDraft] = useState(() => planDraft(job.outputJson?.items));
    const [receipt, setReceipt] = useState(job.validationReport?.backlogImport);
    const [pending, setPending] = useState(false);
    const [failure, setFailure] = useState("");
    const lock = useRef(false);
    const { items, error, minutes } = reviewPlan(draft);

    function edit(key, patch) {
        setFailure("");
        setDraft((previous) => previous.map((item) => item.key === key ? { ...item, ...patch } : item));
    }

    async function submit(event) {
        event.preventDefault();
        event.stopPropagation();
        if (lock.current || error || !items.length) return;
        lock.current = true;
        setPending(true);
        setFailure("");
        try {
            setReceipt(await apiFetch(scope + "/ai/jobs/" + encodeURIComponent(job.id) + "/backlog", {
                method: "POST", body: { items },
            }));
        } catch (failure) {
            setFailure(errors[failure.code] ?? "Could not create tasks. Try again.");
        } finally {
            lock.current = false;
            setPending(false);
        }
    }

    if (receipt) return (
        <section className={styles.review} role="status">
            <strong>{t("Tasks added to the backlog")}</strong>
            <p>{receipt.items.map(({ itemKey }) => itemKey).join(" · ")}</p>
            <p>{t("Dependencies created")} · {formatNumber(receipt.dependencyCount)}</p>
            <button className={styles.submit} type="button" onClick={close}>{t("Done")}</button>
        </section>
    );
    if (!draft.length) return <p role="alert">{t("This plan is incomplete. Generate a new plan.")}</p>;

    return (
        <form className={styles.review} onSubmit={submit} aria-busy={pending}>
            <strong>{t("Review suggested tasks")}</strong>
            <p>{t("Select and edit tasks before adding them to the backlog.")}</p>
            {draft.map((item) => (
                <div className={styles.task} key={item.key}>
                    <label className={styles.include}>
                        <input type="checkbox" checked={item.selected} disabled={pending}
                            aria-label={t("Include task") + " " + item.key}
                            onChange={(event) => edit(item.key, { selected: event.target.checked })} />
                        {item.key}
                    </label>
                    <details>
                        <summary>{item.title || t("Title")}</summary>
                        <fieldset disabled={pending || !item.selected}>
                            <label>{t("Title")}
                                <input required maxLength={255} value={item.title}
                                    onChange={(event) => edit(item.key, { title: event.target.value })} />
                            </label>
                            <label>{t("Description")}
                                <textarea rows={3} maxLength={8000} value={item.description}
                                    onChange={(event) => edit(item.key, { description: event.target.value })} />
                            </label>
                            <div className={styles.choices}>
                                <label>{t("Estimate (minutes)")}
                                    <input type="number" min="1" max="2147483647" required value={item.estimateMinutes}
                                        onChange={(event) => edit(item.key, { estimateMinutes: event.target.value })} />
                                </label>
                                <label>{t("Work kind")}
                                    <select value={item.workKind} onChange={(event) => edit(item.key, { workKind: event.target.value })}>
                                        <option value="NON_CODE">{t("Non-code")}</option>
                                        <option value="CODE">{t("Code")}</option>
                                    </select>
                                </label>
                                <label>{t("Priority")}
                                    <select value={item.priority} onChange={(event) => edit(item.key, { priority: event.target.value })}>
                                        {["Low", "Medium", "High", "Critical"].map((name) => (
                                            <option key={name} value={name.toUpperCase()}>{t(name)}</option>
                                        ))}
                                    </select>
                                </label>
                            </div>
                        </fieldset>
                    </details>
                    <p className={styles.meta}>
                        {t("Estimate (minutes)")} · {formatNumber(Number(item.estimateMinutes))}
                        {item.dependsOn.length > 0 && " · " + t("Depends on") + " " + item.dependsOn.join(", ")}
                    </p>
                </div>
            ))}
            <p aria-live="polite">{t("Selected tasks")} · {formatNumber(items.length)} / {formatNumber(draft.length)}
                {" · "}{t("Total minutes")} · {formatNumber(minutes)}</p>
            {(error || failure) && <strong role="alert">{t(error || failure)}</strong>}
            <button className={styles.submit} type="submit" disabled={pending || Boolean(error) || !items.length}>
                {t("Create selected tasks")}{pending ? "…" : ""}
            </button>
        </form>
    );
}
