"use client";

import { useRef, useState } from "react";
import { FileText } from "lucide-react";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import { policyErrors, RequestAiPermission } from "../project/ai/ProjectAiAccess";
import styles from "./Governance.module.css";

const MAX_PLAN_LENGTH = 48000;
const errors = {
    IMPORTED_PLAN_INCOMPLETE: "This plan exceeds the limit of 80 tasks per import. Import one delivery stage at a time.",
    IMPORTED_PLAN_DUPLICATE: "AI proposed a repeated task. Clarify which work already exists and try again.",
    ROADMAP_STALE: "The project changed while the proposal was being prepared. Review the latest project and try again.",
    PLAN_STALE: "The project changed while the proposal was being prepared. Review the latest project and try again.",
    ROADMAP_CONTEXT_TOO_LARGE: "The whole plan exceeds the current analysis limit.",
    ROADMAP_INVALID: "ProjectAI returned an incomplete roadmap. Try again.",
    ROADMAP_RUNNING: "A roadmap is already being generated.",
    AI_ACCESS_REQUIRED: "Full Access is required to prepare a project plan.",
};

export default function ProjectPlanImport({ scope, onPrepared }) {
    const { locale, t, formatNumber } = useLocale();
    const [plan, setPlan] = useState("");
    const [fileName, setFileName] = useState("");
    const [stage, setStage] = useState("");
    const [error, setError] = useState("");
    const [needsAccess, setNeedsAccess] = useState(false);
    const busy = useRef(false);

    async function readFile(event) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || busy.current) return;
        if (!/\.(txt|md|markdown)$/i.test(file.name) || file.size > MAX_PLAN_LENGTH * 4) {
            setError("Choose a UTF-8 text or Markdown file within the plan limit.");
            return;
        }
        busy.current = true;
        setStage("Reading plan…");
        setError("");
        try {
            const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).trim();
            if (!text || text.length > MAX_PLAN_LENGTH || text.includes("\0")) {
                throw new Error("Invalid plan text.");
            }
            setPlan(text);
            setFileName(file.name);
        } catch {
            setError("Choose a UTF-8 text or Markdown file within the plan limit.");
        } finally {
            busy.current = false;
            setStage("");
        }
    }

    async function prepare(event) {
        event.preventDefault();
        if (!plan.trim() || busy.current) return;
        busy.current = true;
        setStage("AI is reading the project plan…");
        setError("");
        setNeedsAccess(false);
        try {
            const proposal = await apiFetch(scope + "/ai/roadmaps/import", {
                method: "POST", body: { locale, plan: plan.trim() },
            });
            setPlan("");
            setFileName("");
            onPrepared(proposal.id);
        } catch (cause) {
            setNeedsAccess(cause.code === "AI_ACCESS_REQUIRED");
            setError(errors[cause.code] || policyErrors[cause.code] || "Could not prepare a schedule from this plan. Try again.");
        } finally {
            busy.current = false;
            setStage("");
        }
    }

    return <section className={styles.planImport} aria-label={t("Import a project plan")}>
        <header className={styles.planningToolbarLead}>
            <span className={styles.formIcon} aria-hidden="true"><FileText size={19} /></span>
            <div>
                <h2>{t("Import a project plan")}</h2>
                <p>{t("Turn your plan into tasks, a schedule and assignments for approval.")}</p>
            </div>
        </header>
        <form className={styles.stack} onSubmit={prepare}>
            <label className={styles.planFile}>
                {t("Choose a text or Markdown file")}
                <input type="file" accept=".txt,.md,.markdown" onChange={readFile} disabled={Boolean(stage)} />
                {fileName && <small>{fileName}</small>}
            </label>
            <label>
                {t("Project plan")}
                <textarea rows={6} maxLength={MAX_PLAN_LENGTH} value={plan} disabled={Boolean(stage)}
                    onChange={(event) => setPlan(event.target.value)} required
                    placeholder={t("Paste your plan with deliverables, dependencies, estimates and dates")} />
            </label>
            <p className={styles.muted}>{t("Up to {count} characters. The selected AI provider receives the plan text.", {
                count: formatNumber(MAX_PLAN_LENGTH),
            })}</p>
            <div className={styles.row}>
                <button type="submit" className={styles.govBtnPrimary} disabled={Boolean(stage) || !plan.trim()}>
                    {t("Create schedule for approval")}
                </button>
                {stage && <span role="status">{t(stage)}</span>}
            </div>
            {error && <p role="alert" className={styles.error}>{t(error)}</p>}
        </form>
        {needsAccess && <RequestAiPermission scope={scope} capability="FULL_ACCESS" />}
    </section>;
}
