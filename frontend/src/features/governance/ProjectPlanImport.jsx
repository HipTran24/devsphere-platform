"use client";

import { useRef, useState } from "react";
import { FileText, FileUp, Sparkles, ListPlus, ShieldCheck, LoaderCircle } from "lucide-react";
import { useLocale } from "../appearance/LocaleProvider";
import { apiFetch } from "../../lib/api-client";
import { policyErrors, RequestAiPermission } from "../project/ai/ProjectAiAccess";
import { extractDocxPlanText } from "./docx-plan";
import styles from "./Governance.module.css";

const MAX_PLAN_LENGTH = 48000;
const MAX_DOCX_BYTES = 5 * 1024 * 1024;
const errors = {
    IMPORTED_PLAN_INCOMPLETE: "This plan exceeds the limit of 80 tasks per import. Import one delivery stage at a time.",
    IMPORTED_PLAN_DUPLICATE: "AI proposed a repeated task. Clarify which work already exists and try again.",
    ROADMAP_STALE: "The project changed while the proposal was being prepared. Review the latest project and try again.",
    PLAN_STALE: "The project changed while the proposal was being prepared. Review the latest project and try again.",
    ROADMAP_CONTEXT_TOO_LARGE: "The whole plan exceeds the current analysis limit.",
    ROADMAP_INVALID: "Mi returned an incomplete roadmap. Try again.",
    ROADMAP_RUNNING: "A roadmap is already being generated.",
    AI_ACCESS_REQUIRED: "Full Access is required to prepare a project plan.",
};

export default function ProjectPlanImport({ scope, project, onPrepared }) {
    const { locale, t, formatNumber } = useLocale();
    const [plan, setPlan] = useState("");
    const [fileName, setFileName] = useState("");
    const [stage, setStage] = useState("");
    const [error, setError] = useState("");
    const [needsAccess, setNeedsAccess] = useState(false);
    const busy = useRef(false);

    const editor = useRef(null);
    const [dragging, setDragging] = useState(false);
    function outline() {
        if (plan.trim() || busy.current) return;
        const lines = [
            t("Objective") + " — " + (project?.objective || ""),
            t("Deliverables") + " — ",
            t("Dependencies") + " — ",
            t("Effort and roles") + " — ",
            t("Committed deadline") + " — " + (project?.committedDeadline || ""),
        ];
        setPlan(lines.join("\n").slice(0, MAX_PLAN_LENGTH));
        editor.current?.focus();
    }

    async function readFile(file) {
        if (!file || busy.current) return;
        const isDocx = /\.docx$/i.test(file.name);
        const isText = /\.(txt|md|markdown)$/i.test(file.name);
        if (!isDocx && !isText) {
            if (/\.doc$/i.test(file.name)) {
                setError("Legacy .doc files are not supported. Save the file as .docx and upload again.");
            } else {
                setError("Choose a .txt, .md, or .docx file within the plan limit.");
            }
            return;
        }
        if ((isDocx && file.size > MAX_DOCX_BYTES) || (isText && file.size > MAX_PLAN_LENGTH * 4)) {
            setError("Choose a .txt, .md, or .docx file within the plan limit.");
            return;
        }
        busy.current = true;
        setStage(isDocx ? "Reading Word document…" : "Reading plan…");
        setError("");
        try {
            const buffer = await file.arrayBuffer();
            const text = isDocx
                ? extractDocxPlanText(buffer, { maxCompressedBytes: MAX_DOCX_BYTES })
                : new TextDecoder("utf-8", { fatal: true }).decode(buffer).trim();
            if (!text || text.includes("\0")) {
                throw new Error("EMPTY_DOCX");
            }
            if (text.length > MAX_PLAN_LENGTH) {
                setError("Extracted plan exceeds 48,000 characters. Split it by phase and import again.");
                return;
            }
            if (plan.trim() && !window.confirm(t("Replace the current draft with this file?"))) return;
            setPlan(text);
            setFileName(file.name);
        } catch (cause) {
            if (cause?.message === "LEGACY_DOC") {
                setError("Legacy .doc files are not supported. Save the file as .docx and upload again.");
            } else if (cause?.message === "DOCX_TOO_LARGE") {
                setError("This Word file is too large. Keep it under 5 MB or split it by phase.");
            } else if (cause?.message === "EMPTY_DOCX") {
                setError("This file does not contain readable plan text.");
            } else if (isDocx) {
                setError("Could not read this .docx file. Check that it is a valid Word document.");
            } else {
                setError("Choose a .txt, .md, or .docx file within the plan limit.");
            }
        } finally {
            busy.current = false;
            setStage("");
        }
    }

    async function prepare(event) {
        event.preventDefault();
        if (!plan.trim() || plan.length > MAX_PLAN_LENGTH || busy.current) return;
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
        <form className={styles.editorForm} onSubmit={prepare}>
            <div className={styles.editor} data-dragging={dragging} onDragOver={(event) => {
                event.preventDefault();
                if (!stage && event.dataTransfer.types.includes("Files")) setDragging(true);
            }} onDragLeave={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
            }} onDrop={event => {
                event.preventDefault();
                setDragging(false);
                void readFile(event.dataTransfer.files?.[0]);
            }}>
                <div className={styles.editorBar}>
                    <label className={styles.upload}>
                        <FileUp size={16} aria-hidden="true"/>{t("Upload file")}
                        <input
                            type="file"
                            aria-label={t("Choose a .txt, .md, or .docx file")}
                            accept=".txt,.md,.markdown,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                            onChange={event => { void readFile(event.target.files?.[0]); event.target.value = ""; }}
                            disabled={Boolean(stage)}
                        />
                    </label>
                    {!plan.trim() && <button type="button" onClick={outline} disabled={Boolean(stage)}>
                        <ListPlus size={16} aria-hidden="true"/>{t("Use outline")}
                    </button>}
                    <small>{fileName || t("Drop a .docx, .txt, or .md file here")}</small>
                </div>
                <textarea ref={editor} aria-label={t("Project plan")} rows={8} value={plan} disabled={Boolean(stage)}
                    onChange={(event) => { setPlan(event.target.value); setFileName(""); setError(""); }}
                    aria-invalid={plan.length > MAX_PLAN_LENGTH} required
                    placeholder={t("Paste your plan with deliverables, dependencies, estimates and dates")} />
                <div className={styles.editorCount} data-over={plan.length > MAX_PLAN_LENGTH}>
                    {formatNumber(plan.length)} / {formatNumber(MAX_PLAN_LENGTH)} {t("characters")}
                </div>
            </div>
            {plan.length > MAX_PLAN_LENGTH && <p role="alert" className={styles.error}>{t("Shorten the plan or import one phase at a time.")}</p>}
            <div className={styles.submitRow}>
                <small><ShieldCheck size={16} aria-hidden="true"/>{t("The selected AI provider receives the plan text. A PM reviews the schedule before it is applied.")}</small>
                <button type="submit" className={styles.govBtnPrimary} disabled={Boolean(stage) || !plan.trim() || plan.length > MAX_PLAN_LENGTH}>
                    {stage ? <LoaderCircle size={17} aria-hidden="true"/> : <Sparkles size={17} aria-hidden="true"/>}
                    <span aria-live="polite">{t(stage || "Create schedule for approval")}</span>
                </button>
            </div>
            {error && <p role="alert" className={styles.error}>{t(error)}</p>}
        </form>
        {needsAccess && <RequestAiPermission scope={scope} capability="FULL_ACCESS" />}
    </section>;
}
