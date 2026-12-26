"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
    Activity,
    Check,
    ChevronRight,
    CircuitBoard,
    Copy,
    FileText,
    GitPullRequest,
    Layers,
    ListTree,
    Lock,
    Radio,
    RefreshCw,
    ScanText,
    Send,
    ShieldCheck,
    Sparkles,
    Trash2,
} from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import { avatarInitials } from "../../../lib/avatar";
import { policyErrors, RequestAiPermission } from "./ProjectAiAccess";
import { displayDate, projectToolsPath } from "../tools/tools-api";
import RepositoryIndexPanel, { sourceErrors } from "./RepositoryIndexPanel";
import styles from "./ProjectAIAssistant.module.css";

const STARTER_PROMPTS = [
    "What is blocking progress?",
    "What should we do next?",
    "Summarize current sprint risks and overdue items.",
    "Which milestones are at risk, and what dates support that?",
];

const AI_MODULE_LINKS = [
    ["Overview", "Explain progress", Activity],
    ["Requirements", "Plan tasks", ListTree],
    ["AI Planning", "Critique proposal", ScanText],
    ["Control Tower", "Explain alert", Radio],
    ["GitHub", "Review pull request", GitPullRequest],
    ["Reports", "Draft summary", FileText],
    ["AI settings", "Task routing", CircuitBoard],
];

const ERROR_MESSAGES = {
    400: "Check the selection and try again.",
    401: "Sign in again to continue.",
    403: "Only the project creator can use the AI Assistant.",
    404: "This item is no longer available. Refresh the page.",
    409: "ProjectAI is answering your previous question.",
    422: "ProjectAI could not verify the result. Try again.",
    429: "Please wait before trying again.",
    503: "ProjectAI is unavailable. Check the AI connection selected for this project.",
};

export default function ProjectAIAssistant({ workspaceId, projectId, project, currentUserName, sectionLinks = {} }) {
    const { locale, t } = useLocale();
    const endpoint = `${projectToolsPath(workspaceId, projectId)}/ai/chat/messages`;
    const [messages, setMessages] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [draft, setDraft] = useState("");
    const [compareBranches, setCompareBranches] = useState(false);
    const [branch, setBranch] = useState("");
    const [useRepositorySource, setUseRepositorySource] = useState(false);
    const [pendingQuestion, setPendingQuestion] = useState("");
    const [sendError, setSendError] = useState("");
    const [needsSourceAccess, setNeedsSourceAccess] = useState(false);
    const [unsent, setUnsent] = useState("");
    const [confirmClear, setConfirmClear] = useState(false);
    const [clearing, setClearing] = useState(false);
    const [statusNotice, setStatusNotice] = useState("");
    const streamRef = useRef(null);
    const composerRef = useRef(null);
    const activeRequest = useRef(null);

    const loadHistory = useCallback(async (signal) => {
        setLoading(true);
        setLoadError("");
        try {
            const rows = await apiFetch(endpoint, { signal, cache: "no-store", redirect: "error" });
            if (!signal?.aborted) {
                setMessages(Array.isArray(rows) ? rows : []);
            }
        } catch (error) {
            if (!signal?.aborted) {
                setLoadError(ERROR_MESSAGES[error?.status] || "Could not load AI conversation.");
            }
        } finally {
            if (!signal?.aborted) {
                setLoading(false);
            }
        }
    }, [endpoint]);

    useEffect(() => {
        const controller = new AbortController();
        void loadHistory(controller.signal);
        return () => {
            controller.abort();
            activeRequest.current?.abort();
        };
    }, [loadHistory]);

    useEffect(() => {
        if (streamRef.current) {
            streamRef.current.scrollTop = streamRef.current.scrollHeight;
        }
    }, [messages.length, pendingQuestion]);

    async function handleSend(event) {
        event?.preventDefault();
        const question = draft.trim();
        if (!question || pendingQuestion || clearing || loading || loadError) return;

        const controller = new AbortController();
        activeRequest.current = controller;
        setPendingQuestion(question);
        setDraft("");
        setSendError("");
        setNeedsSourceAccess(false);
        setStatusNotice("");
        setConfirmClear(false);

        try {
            const turn = await apiFetch(endpoint, {
                method: "POST",
                body: { body: question, locale, ...(useRepositorySource && {
                    useRepositorySource: true, ...(branch && { branch }), ...(compareBranches && { compareBranches }),
                }) },
                signal: controller.signal,
                cache: "no-store",
                redirect: "error",
            });
            if (controller.signal.aborted) return;
            setMessages((previous) => [
                ...previous,
                ...(turn?.userMessage ? [turn.userMessage] : []),
                ...(turn?.assistantMessage ? [{ ...turn.assistantMessage, repositorySource: turn.repositorySource }] : []),
            ]);
            setUnsent("");
        } catch (error) {
            if (!controller.signal.aborted) {
                setSendError((error?.code === "AI_ACCESS_REQUIRED" && "Repository access is required for a full scan.")
                    || policyErrors[error?.code] || sourceErrors[error?.code]
                    || (useRepositorySource && error?.status === 404 && "Connect a GitHub repository in this project first.")
                    || ERROR_MESSAGES[error?.status] || "Analysis failed. Please try again.");
                setNeedsSourceAccess(error?.code === "AI_ACCESS_REQUIRED");
                setUnsent(question);
            }
        } finally {
            activeRequest.current = null;
            if (!controller.signal.aborted) {
                setPendingQuestion("");
                composerRef.current?.focus();
            }
        }
    }

    async function handleClear() {
        if (clearing || pendingQuestion) return;
        setClearing(true);
        setSendError("");
        try {
            await apiFetch(endpoint, { method: "DELETE", cache: "no-store", redirect: "error" });
            setMessages([]);
            setConfirmClear(false);
            setStatusNotice("Conversation cleared.");
        } catch (error) {
            setSendError(ERROR_MESSAGES[error?.status] || "Analysis failed. Please try again.");
        } finally {
            setClearing(false);
        }
    }

    function handleKeyDown(event) {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void handleSend();
        }
    }

    const userInitials = avatarInitials(currentUserName || t("You"));
    const availableModules = AI_MODULE_LINKS.filter(([surface]) => Boolean(sectionLinks[surface]));

    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <div className={styles.shell} data-has-rail={availableModules.length > 0}>
                <section className={styles.workspace} aria-labelledby="ai-assistant-heading">
                    <header className={styles.header}>
                        <div className={styles.identity}>
                            <span className={styles.mark} aria-hidden="true">
                                <Sparkles size={20} />
                            </span>
                            <div>
                                <div className={styles.titleRow}>
                                    <h1 id="ai-assistant-heading">{t("AI Assistant")}</h1>
                                    <span className={styles.privacyBadge}>
                                        <Lock size={13} aria-hidden="true" />
                                        {t("Private · Project creator only")}
                                    </span>
                                </div>
                                <p className={styles.subtitle}>
                                    {project ? `${project.projectKey} · ${project.name} — ` : ""}
                                    {t("Only you, the creator of this project, can view and use this conversation.")}
                                </p>
                            </div>
                        </div>

                        <div className={styles.headerActions}>
                            <button
                                type="button"
                                className={styles.iconButton}
                                disabled={loading || Boolean(pendingQuestion) || clearing}
                                aria-label={t("Refresh messages")}
                                onClick={() => loadHistory()}
                            >
                                <RefreshCw size={16} />
                            </button>
                            {messages.length > 0 && !confirmClear && (
                                <button
                                    type="button"
                                    className={styles.secondaryButton}
                                    disabled={Boolean(pendingQuestion) || clearing}
                                    onClick={() => setConfirmClear(true)}
                                >
                                    <Trash2 size={15} aria-hidden="true" />
                                    {t("Clear chat")}
                                </button>
                            )}
                            {confirmClear && (
                                <div className={styles.confirmGroup}>
                                    <button
                                        type="button"
                                        className={styles.dangerButton}
                                        disabled={clearing}
                                        onClick={handleClear}
                                    >
                                        {t(clearing ? "Clearing…" : "Confirm clear")}
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.secondaryButton}
                                        disabled={clearing}
                                        onClick={() => setConfirmClear(false)}
                                    >
                                        {t("Cancel")}
                                    </button>
                                </div>
                            )}
                        </div>
                    </header>

                    <div ref={streamRef} className={styles.stream} role="region" aria-label={t("AI Assistant")} tabIndex={0}>
                        {loading ? (
                            <div className={styles.stateBox} role="status">{t("Loading conversation…")}</div>
                        ) : loadError ? (
                            <div className={styles.errorBox} role="alert">
                                <p>{t(loadError)}</p>
                                <button type="button" className={styles.secondaryButton} onClick={() => loadHistory()}>
                                    {t("Retry")}
                                </button>
                            </div>
                        ) : messages.length === 0 && !pendingQuestion ? (
                            <div className={styles.emptyState}>
                                <h2>{t("Ask ProjectAI about your project")}</h2>
                                <p>{t("The selected AI provider will receive relevant data from this project.")}</p>
                                <div className={styles.starters}>
                                    {STARTER_PROMPTS.map((prompt) => {
                                        const localized = t(prompt);
                                        return (
                                            <button
                                                key={prompt}
                                                type="button"
                                                className={styles.starterCard}
                                                onClick={() => {
                                                    setDraft(localized);
                                                    composerRef.current?.focus();
                                                }}
                                            >
                                                <Sparkles size={15} aria-hidden="true" />
                                                <span>{localized}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ) : (
                            <ol className={styles.messageList}>
                                {messages.map((message) => {
                                    const isAi = message.senderKind === "AI";
                                    return (
                                        <li key={message.id} className={styles.messageRow} data-sender={isAi ? "ai" : "user"}>
                                            {isAi && (
                                                <span className={styles.aiAvatar} aria-hidden="true">
                                                    <Sparkles size={15} />
                                                </span>
                                            )}
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>{isAi ? "ProjectAI" : (currentUserName || t("You"))}</strong>
                                                    {isAi && message.modelName && <span className={styles.modelTag}>{message.modelName}</span>}
                                                    {message.createdAt && (
                                                        <time dateTime={message.createdAt}>{displayDate(message.createdAt, locale)}</time>
                                                    )}
                                                </div>
                                                <div className={styles.bubble}>
                                                    <p>{message.body}</p>
                                                </div>
                                                {message.repositorySource && (
                                                    <p className={styles.composerHint}>{t(
                                                        "{branch} · {commit} · {files} indexed files · {excerpts} excerpts · {omitted} excluded",
                                                        { branch: message.repositorySource.branch, commit: message.repositorySource.commit.slice(0, 7),
                                                            files: message.repositorySource.indexedFiles, excerpts: message.repositorySource.excerptCount,
                                                            omitted: message.repositorySource.omittedFiles },
                                                    )}</p>
                                                )}
                                                {message.repositorySource?.evidence?.length > 0 && (
                                                    <details className={styles.evidence}>
                                                        <summary>{t("Source ranges provided to AI")}</summary>
                                                        <ul>{message.repositorySource.evidence.map(({ path, startLine, endLine }) =>
                                                            <li key={path}>{path}:{startLine}–{endLine}</li>)}</ul>
                                                    </details>
                                                )}
                                                {isAi && <CopyAnswer text={message.body} />}
                                            </div>
                                            {!isAi && (
                                                <span className={styles.userAvatar} aria-hidden="true">
                                                    {userInitials}
                                                </span>
                                            )}
                                        </li>
                                    );
                                })}

                                {pendingQuestion && (
                                    <>
                                        <li className={styles.messageRow} data-sender="user">
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>{currentUserName || t("You")}</strong>
                                                </div>
                                                <div className={styles.bubble}>
                                                    <p>{pendingQuestion}</p>
                                                </div>
                                            </div>
                                            <span className={styles.userAvatar} aria-hidden="true">
                                                {userInitials}
                                            </span>
                                        </li>
                                        <li className={styles.messageRow} data-sender="ai">
                                            <span className={styles.aiAvatar} aria-hidden="true">
                                                <Sparkles size={15} />
                                            </span>
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>ProjectAI</strong>
                                                </div>
                                                <div className={styles.thinkingBubble} role="status">
                                                    <span>{t("ProjectAI is analyzing project data…")}</span>
                                                    <span className={styles.dots} aria-hidden="true"><i /><i /><i /></span>
                                                </div>
                                            </div>
                                        </li>
                                    </>
                                )}
                            </ol>
                        )}
                    </div>

                    {!loadError && (
                        <form className={styles.composer} onSubmit={handleSend}>
                            {sendError && <p role="alert" className={styles.inlineError}>{t(sendError)}</p>}
                            {needsSourceAccess && <RequestAiPermission scope={projectToolsPath(workspaceId, projectId)}
                                capability="REPOSITORY_CONTEXT" />}
                            {statusNotice && !sendError && <p role="status" className={styles.notice}>{t(statusNotice)}</p>}
                            {unsent && (
                                <button
                                    type="button"
                                    className={styles.restoreButton}
                                    onClick={() => {
                                        setDraft((current) => [unsent, current].filter(Boolean).join("\n"));
                                        setUnsent("");
                                        setSendError("");
                                        composerRef.current?.focus();
                                    }}
                                >
                                    {t("Restore previous question")}
                                </button>
                            )}
                            <label htmlFor="ai-assistant-input" className={styles.composerLabel}>
                                {t("Message")}
                            </label>
                            <div className={styles.composerRow}>
                                <textarea
                                    ref={composerRef}
                                    id="ai-assistant-input"
                                    rows={2}
                                    maxLength={4000}
                                    value={draft}
                                    placeholder={t("Ask a question…")}
                                    disabled={loading || clearing}
                                    onChange={(event) => setDraft(event.target.value)}
                                    onKeyDown={handleKeyDown}
                                />
                                <button
                                    type="submit"
                                    className={styles.sendButton}
                                    disabled={loading || clearing || Boolean(pendingQuestion) || !draft.trim()}
                                >
                                    <Send size={15} aria-hidden="true" />
                                    {t(pendingQuestion ? "Sending…" : "Send")}
                                </button>
                            </div>
                            <label className={styles.sourceToggle}>
                                <input type="checkbox" checked={useRepositorySource} disabled={Boolean(pendingQuestion)}
                                    onChange={(event) => { setUseRepositorySource(event.target.checked); setBranch(""); setCompareBranches(false); }} />
                                {t("Search the connected repository")}{branch && <span className={styles.branchName}>{branch}</span>}
                            </label>
                            <p className={styles.composerHint}>{t(useRepositorySource
                                ? "Relevant source excerpts go to the selected AI provider. Source answers stay in this view."
                                : "Include a work item or milestone code for a more specific answer.")}</p>
                        </form>
                    )}
                </section>

                <aside className={styles.rail} aria-label={t("AI capabilities")}>
                    {useRepositorySource && <RepositoryIndexPanel key={endpoint} scope={projectToolsPath(workspaceId, projectId)}
                        compare={compareBranches} onCompare={setCompareBranches}
                        branch={branch} onBranch={setBranch} disabled={Boolean(pendingQuestion)}
                        onReview={(question) => {
                            setDraft((current) => [current, question].filter(Boolean).join("\n"));
                            composerRef.current?.focus();
                        }} />}
                    <section className={styles.railCard}>
                        <div className={styles.railHead}>
                            <Layers size={16} aria-hidden="true" />
                            <h2>{t("Project data scope")}</h2>
                        </div>
                        <ul className={styles.scopeList}>
                            <li>
                                <Activity size={15} aria-hidden="true" />
                                <span>{t("Sprint & backlog metrics")}</span>
                            </li>
                            <li>
                                <Radio size={15} aria-hidden="true" />
                                <span>{t("Alerts & milestone gates")}</span>
                            </li>
                            <li>
                                <ShieldCheck size={15} aria-hidden="true" />
                                <span>{t("Isolated from shared team channels")}</span>
                            </li>
                        </ul>
                    </section>

                    {availableModules.length > 0 && (
                        <section className={styles.railCard}>
                            <div className={styles.railHead}>
                                <Sparkles size={16} aria-hidden="true" />
                                <h2>{t("Project AI modules")}</h2>
                            </div>
                            <ul className={styles.moduleList}>
                                {availableModules.map(([surface, capability, Icon]) => (
                                    <li key={surface}>
                                        <Link href={sectionLinks[surface]} className={styles.moduleLink}>
                                            <span className={styles.moduleIcon} aria-hidden="true"><Icon size={15} /></span>
                                            <span className={styles.moduleText}>
                                                <strong>{t(capability)}</strong>
                                                <small>{t(surface)}</small>
                                            </span>
                                            <ChevronRight size={15} className={styles.moduleChevron} aria-hidden="true" />
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </aside>
            </div>
        </main>
    );
}

function CopyAnswer({ text }) {
    const { t } = useLocale();
    const [copied, setCopied] = useState(false);

    async function copy() {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    }

    return (
        <button type="button" className={styles.copyButton} onClick={copy} aria-live="polite">
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            {t(copied ? "Copied" : "Copy answer")}
        </button>
    );
}
