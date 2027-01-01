"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
    Activity,
    AlertTriangle,
    ArrowUp,
    CalendarClock,
    Check,
    ChevronRight,
    CircuitBoard,
    Compass,
    Copy,
    Cpu,
    FileCode2,
    FileText,
    Flame,
    GitPullRequest,
    Globe2,
    Layers,
    ListTree,
    Lock,
    PanelRight,
    Radio,
    RefreshCw,
    RotateCcw,
    ScanText,
    ShieldAlert,
    ShieldCheck,
    ShieldOff,
    Sparkles,
    Trash2,
} from "lucide-react";
import { apiFetch } from "../../../lib/api-client";
import { useLocale } from "../../appearance/LocaleProvider";
import { notifyActiveAiChanged, resolveActiveAiInfo } from "../../ai/active-ai";
import UserAvatar from "../../../components/ui/UserAvatar";
import { policyErrors, RequestAiPermission } from "./ProjectAiAccess";
import { displayDate, projectToolsPath } from "../tools/tools-api";
import RepositoryIndexPanel, { sourceErrors } from "./RepositoryIndexPanel";
import AiMarkdown from "./AiMarkdown";
import styles from "./ProjectAIAssistant.module.css";

const STARTER_PROMPTS = [
    { prompt: "What is blocking progress?", icon: AlertTriangle, category: "Blockers" },
    { prompt: "What should we do next?", icon: Compass, category: "Next actions" },
    { prompt: "Summarize current sprint risks and overdue items.", icon: Flame, category: "Sprint health" },
    { prompt: "Which milestones are at risk, and what dates support that?", icon: CalendarClock, category: "Milestones" },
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
    409: "{name} is answering your previous question.",
    422: "{name} could not verify the result. Try again.",
    429: "Please wait before trying again.",
    503: "{name} is unavailable. Check the AI connection selected for this project.",
};

export default function ProjectAIAssistant({
    workspaceId,
    projectId,
    project,
    userId,
    currentUserName,
    currentUserAvatarKey,
    sectionLinks = {},
}) {
    const { locale, t, formatNumber } = useLocale();
    const projectScope = projectToolsPath(workspaceId, projectId);
    const endpoint = `${projectScope}/ai/chat/messages`;
    const accessEndpoint = `${projectScope}/ai/access`;
    const [messages, setMessages] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [draft, setDraft] = useState("");
    const [compareBranches, setCompareBranches] = useState(false);
    const [branch, setBranch] = useState("");
    const [useRepositorySource, setUseRepositorySource] = useState(false);
    const [pendingQuestion, setPendingQuestion] = useState("");
    const [permissionPrompt, setPermissionPrompt] = useState(null);
    const [sendError, setSendError] = useState("");
    const [needsSourceAccess, setNeedsSourceAccess] = useState(false);
    const [unsent, setUnsent] = useState("");
    const [confirmClear, setConfirmClear] = useState(false);
    const [clearing, setClearing] = useState(false);
    const [confirmDeleteJobId, setConfirmDeleteJobId] = useState("");
    const [deletingJobId, setDeletingJobId] = useState("");
    const [statusNotice, setStatusNotice] = useState("");
    const [aiProfile, setAiProfile] = useState(null);
    const [accessPolicy, setAccessPolicy] = useState(null);
    const [updatingAccess, setUpdatingAccess] = useState(false);
    const [switchingAi, setSwitchingAi] = useState(false);
    const [railOpen, setRailOpen] = useState(true);
    const streamRef = useRef(null);
    const composerRef = useRef(null);
    const activeRequest = useRef(null);

    const loadAiProfile = useCallback(async (signal) => {
        try {
            const view = await apiFetch("/api/v1/users/me/ai/provider", { signal, cache: "no-store" });
            if (!signal?.aborted && view && (Array.isArray(view.connections) || view.systemAi || view.quota)) {
                setAiProfile(view);
            }
        } catch {
            // Optional quick-switcher telemetry; ignore if unavailable
        }
    }, []);

    const loadAccessPolicy = useCallback(async (signal) => {
        try {
            const view = await apiFetch(accessEndpoint, { signal, cache: "no-store" });
            if (!signal?.aborted && view && view.accessLevel) {
                setAccessPolicy(view);
            }
        } catch {
            // Optional policy telemetry; ignore when unavailable in isolated fixtures
        }
    }, [accessEndpoint]);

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
        void loadAiProfile(controller.signal);
        void loadAccessPolicy(controller.signal);
        return () => {
            controller.abort();
            activeRequest.current?.abort();
        };
    }, [loadHistory, loadAiProfile, loadAccessPolicy]);

    useEffect(() => {
        if (streamRef.current) {
            streamRef.current.scrollTop = streamRef.current.scrollHeight;
        }
    }, [messages.length, pendingQuestion, permissionPrompt]);

    useEffect(() => {
        if (useRepositorySource) {
            setRailOpen(true);
        }
    }, [useRepositorySource]);

    async function handleSwitchAi(value) {
        if (switchingAi || !value) return;
        setSwitchingAi(true);
        try {
            const body = value === "SYSTEM"
                ? { source: "SYSTEM", connectionId: null }
                : { source: "PERSONAL", connectionId: value };
            const updated = await apiFetch("/api/v1/users/me/ai/active", { method: "PUT", body });
            setAiProfile(updated);
            notifyActiveAiChanged(updated);
            setSendError("");
        } catch {
            setSendError("Could not switch active AI.");
        } finally {
            setSwitchingAi(false);
        }
    }

    async function handleResetChatAutoExpand() {
        if (updatingAccess || Boolean(pendingQuestion)) return;
        setUpdatingAccess(true);
        try {
            const updated = await apiFetch(`${accessEndpoint}/chat-auto-expand`, {
                method: "PUT",
                body: { enabled: false },
            });
            setAccessPolicy(updated);
            setStatusNotice("AI will ask again before expanding data in chat.");
        } catch {
            setSendError("Could not update AI permissions. Refresh and try again.");
        } finally {
            setUpdatingAccess(false);
        }
    }

    async function sendQuestion(question, options = {}) {
        const trimmed = (question || "").trim();
        if (!trimmed || pendingQuestion || clearing || loading || loadError) return;

        const expansionMode = options.expansionMode || null;
        const repoEnabled = options.useRepositorySource ?? useRepositorySource;
        const chosenBranch = options.branch ?? branch;
        const chosenCompare = options.compareBranches ?? compareBranches;

        const controller = new AbortController();
        activeRequest.current = controller;
        setPendingQuestion(trimmed);
        if (!options.keepDraft) {
            setDraft("");
        }
        setPermissionPrompt(null);
        setSendError("");
        setNeedsSourceAccess(false);
        setStatusNotice("");
        setConfirmClear(false);
        setConfirmDeleteJobId("");

        try {
            const body = {
                body: trimmed,
                locale,
                ...(repoEnabled && {
                    useRepositorySource: true,
                    ...(chosenBranch && { branch: chosenBranch }),
                    ...(chosenCompare && { compareBranches: chosenCompare }),
                }),
                ...(expansionMode && { expansionMode }),
            };
            const turn = await apiFetch(endpoint, {
                method: "POST",
                body,
                signal: controller.signal,
                cache: "no-store",
                redirect: "error",
            });
            if (controller.signal.aborted) return;

            if (turn?.permissionPrompt) {
                setPermissionPrompt({
                    ...turn.permissionPrompt,
                    useRepositorySource: repoEnabled,
                    branch: chosenBranch,
                    compareBranches: chosenCompare,
                });
                return;
            }

            setMessages((previous) => [
                ...previous,
                ...(turn?.userMessage ? [turn.userMessage] : []),
                ...(turn?.assistantMessage
                    ? [{
                        ...turn.assistantMessage,
                        repositorySource: turn.repositorySource,
                        appliedScope: turn.appliedScope,
                    }]
                    : []),
            ]);
            setUnsent("");
            if (expansionMode === "ALLOW_ALWAYS") {
                setStatusNotice("Auto-search workspace enabled for this chat.");
                void loadAccessPolicy();
            }
            void loadAiProfile();
        } catch (error) {
            if (!controller.signal.aborted) {
                setSendError((error?.code === "AI_ACCESS_REQUIRED" && "Repository access is required for a full scan.")
                    || policyErrors[error?.code] || sourceErrors[error?.code]
                    || (repoEnabled && error?.status === 404 && "Connect a GitHub repository in this project first.")
                    || ERROR_MESSAGES[error?.status] || "Analysis failed. Please try again.");
                setNeedsSourceAccess(error?.code === "AI_ACCESS_REQUIRED" || error?.code === "AI_ACCESS_NONE");
                setUnsent(trimmed);
            }
        } finally {
            activeRequest.current = null;
            if (!controller.signal.aborted) {
                setPendingQuestion("");
                composerRef.current?.focus();
            }
        }
    }

    function handleSend(event) {
        event?.preventDefault();
        void sendQuestion(draft);
    }

    function handleResolvePrompt(expansionMode) {
        if (!permissionPrompt) return;
        const promptData = permissionPrompt;
        void sendQuestion(promptData.question, {
            expansionMode,
            useRepositorySource: expansionMode === "LIMITED_ONLY" ? false : promptData.useRepositorySource,
            branch: promptData.branch,
            compareBranches: promptData.compareBranches,
            keepDraft: true,
        });
    }

    async function handleClear() {
        if (clearing || pendingQuestion) return;
        setClearing(true);
        setSendError("");
        try {
            await apiFetch(endpoint, { method: "DELETE", cache: "no-store", redirect: "error" });
            setMessages([]);
            setPermissionPrompt(null);
            setConfirmClear(false);
            setConfirmDeleteJobId("");
            setStatusNotice("Conversation cleared.");
        } catch (error) {
            setSendError(ERROR_MESSAGES[error?.status] || "Analysis failed. Please try again.");
        } finally {
            setClearing(false);
        }
    }

    async function handleDeleteTurn(jobId) {
        if (!jobId || deletingJobId || pendingQuestion || clearing) return;
        setDeletingJobId(jobId);
        setSendError("");
        try {
            await apiFetch(`${endpoint}/${encodeURIComponent(jobId)}`, {
                method: "DELETE",
                cache: "no-store",
                redirect: "error",
            });
            setMessages((previous) => previous.filter((entry) => entry.jobId !== jobId));
            setConfirmDeleteJobId("");
            setStatusNotice("Exchange deleted.");
        } catch (error) {
            setSendError(ERROR_MESSAGES[error?.status] || "Could not delete this exchange.");
        } finally {
            setDeletingJobId("");
        }
    }

    function handleKeyDown(event) {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void sendQuestion(draft);
        }
    }

    const availableModules = AI_MODULE_LINKS.filter(([surface]) => Boolean(sectionLinks[surface]));
    const activeConnection = aiProfile?.activeSource === "PERSONAL"
        ? (aiProfile.connections || []).find((c) => c.connectionId === aiProfile.activeConnectionId)
        : null;
    const { name: aiName, isPersonal: isPersonalAi } = resolveActiveAiInfo(aiProfile);
    const quotaPercent = aiProfile?.quota?.dailyLimit > 0
        ? Math.max(0, Math.min(100, Math.round((aiProfile.quota.dailyRemaining / aiProfile.quota.dailyLimit) * 100)))
        : null;
    const turnCount = messages.filter((m) => m.senderKind === "AI").length;
    const accessLevel = accessPolicy?.accessLevel || "FULL_WORKSPACE";
    const chatAutoExpand = Boolean(accessPolicy?.chatAutoExpand);
    const accessBlocked = accessPolicy?.accessLevel === "NONE";

    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            <div className={styles.shell} data-rail-open={railOpen}>
                <section className={styles.workspace} aria-labelledby="ai-assistant-heading">
                    <header className={styles.header}>
                        <div className={styles.identity}>
                            <span className={styles.mark} aria-hidden="true">
                                <Sparkles size={19} />
                            </span>
                            <div className={styles.identityText}>
                                <div className={styles.titleRow}>
                                    <h1 id="ai-assistant-heading">{t("AI Assistant")}</h1>
                                    <span className={styles.privacyBadge}>
                                        <Lock size={12} aria-hidden="true" />
                                        {t("Private · Project creator only")}
                                    </span>
                                    {turnCount > 0 && (
                                        <span className={styles.countChip}>
                                            {t("{count} answers", { count: formatNumber(turnCount) })}
                                        </span>
                                    )}
                                </div>
                                <p className={styles.subtitle}>
                                    {project ? `${project.projectKey} · ${project.name} — ` : ""}
                                    {t("Only you, the creator of this project, can view and use this conversation.")}
                                </p>
                            </div>
                        </div>

                        <div className={styles.headerActions}>
                            {aiProfile && (aiProfile.systemAi?.configured || (aiProfile.connections?.length || 0) > 0) && (
                                <div className={styles.aiSwitchWrap}>
                                    <label className={styles.aiSwitchLabel}>
                                        <span className={styles.srOnly}>{t("Active AI")}</span>
                                        <select
                                            className={styles.aiSwitchSelect}
                                            aria-label={t("Active AI")}
                                            disabled={switchingAi || Boolean(pendingQuestion)}
                                            value={aiProfile.activeSource === "PERSONAL" && aiProfile.activeConnectionId
                                                ? aiProfile.activeConnectionId
                                                : "SYSTEM"}
                                            onChange={(e) => handleSwitchAi(e.target.value)}
                                        >
                                            <option value="SYSTEM">
                                                {aiProfile.systemAi?.configured
                                                    ? t("System AI")
                                                    : t("System AI (Default)")}
                                            </option>
                                            {(aiProfile.connections || []).map((c) => (
                                                <option key={c.connectionId} value={c.connectionId}>
                                                    {`${t("Personal AI")}: ${c.id} · ${c.model}`}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    {aiProfile.activeSource !== "PERSONAL" && aiProfile.quota && (
                                        <span className={styles.quotaPill} title={t("System AI remaining today")}>
                                            {formatNumber(aiProfile.quota.dailyRemaining)} / {formatNumber(aiProfile.quota.dailyLimit)}
                                        </span>
                                    )}
                                </div>
                            )}

                            <button
                                type="button"
                                className={styles.iconButton}
                                disabled={loading || Boolean(pendingQuestion) || clearing}
                                aria-label={t("Refresh messages")}
                                title={t("Refresh messages")}
                                onClick={() => loadHistory()}
                            >
                                <RefreshCw size={15} />
                            </button>

                            {messages.length > 0 && !confirmClear && (
                                <button
                                    type="button"
                                    className={styles.secondaryButton}
                                    disabled={Boolean(pendingQuestion) || clearing}
                                    onClick={() => setConfirmClear(true)}
                                >
                                    <Trash2 size={14} aria-hidden="true" />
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

                            <button
                                type="button"
                                className={styles.iconButton}
                                data-active={railOpen}
                                aria-label={t("Toggle context panel")}
                                title={t("Toggle context panel")}
                                onClick={() => setRailOpen((open) => !open)}
                            >
                                <PanelRight size={15} />
                            </button>
                        </div>
                    </header>

                    <div ref={streamRef} className={styles.stream} role="region" aria-label={t("AI Assistant")} tabIndex={0}>
                        {loading ? (
                            <div className={styles.stateBox} role="status">
                                <span className={styles.dots} aria-hidden="true"><i /><i /><i /></span>
                                <span>{t("Loading conversation…")}</span>
                            </div>
                        ) : loadError ? (
                            <div className={styles.errorBox} role="alert">
                                <p>{t(loadError)}</p>
                                <button type="button" className={styles.secondaryButton} onClick={() => loadHistory()}>
                                    {t("Retry")}
                                </button>
                            </div>
                        ) : messages.length === 0 && !pendingQuestion && !permissionPrompt ? (
                            <div className={styles.emptyState}>
                                <div className={styles.emptyHero}>
                                    <span className={styles.emptyOrb} aria-hidden="true">
                                        <Sparkles size={26} />
                                    </span>
                                    <h2>{t("Ask {name} about your project", { name: aiName })}</h2>
                                    <p>{t("The selected AI provider will receive relevant data from this project.")}</p>
                                </div>
                                <div className={styles.starters}>
                                    {STARTER_PROMPTS.map(({ prompt, icon: Icon, category }) => {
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
                                                <span className={styles.starterIcon} aria-hidden="true">
                                                    <Icon size={16} />
                                                </span>
                                                <span className={styles.starterBody}>
                                                    <small aria-hidden="true">{t(category)}</small>
                                                    <span>{localized}</span>
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ) : (
                            <ol className={styles.messageList}>
                                {messages.map((message) => {
                                    const isAi = message.senderKind === "AI";
                                    const canDeleteTurn = isAi && Boolean(message.jobId);
                                    const isConfirmingDelete = canDeleteTurn && confirmDeleteJobId === message.jobId;
                                    const isDeletingThis = canDeleteTurn && deletingJobId === message.jobId;

                                    return (
                                        <li key={message.id} className={styles.messageRow} data-sender={isAi ? "ai" : "user"}>
                                            {isAi && (
                                                <span className={styles.aiAvatar} aria-hidden="true">
                                                    <Sparkles size={15} />
                                                </span>
                                            )}
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>{isAi ? (isPersonalAi ? (message.modelName || aiName) : "Mi") : (currentUserName || t("You"))}</strong>
                                                    {isAi && message.modelName && !isPersonalAi && (
                                                        <span className={styles.modelTag}>{message.modelName}</span>
                                                    )}
                                                    {isAi && message.appliedScope === "LIMITED" && (
                                                        <span className={styles.scopeChip}>{t("Limited data")}</span>
                                                    )}
                                                    {message.createdAt && (
                                                        <time dateTime={message.createdAt}>
                                                            {displayDate(message.createdAt, locale)}
                                                        </time>
                                                    )}
                                                </div>

                                                <div className={styles.bubble}>
                                                    {isAi ? (
                                                        <AiMarkdown text={message.body} />
                                                    ) : (
                                                        <p className={styles.userBody}>{message.body}</p>
                                                    )}
                                                </div>

                                                {message.repositorySource && (
                                                    <div className={styles.repoMetaBox}>
                                                        <p className={styles.repoMetaLine}>
                                                            <FileCode2 size={13} aria-hidden="true" />
                                                            <span>
                                                                {t(
                                                                    "{branch} · {commit} · {files} indexed files · {excerpts} excerpts · {omitted} excluded",
                                                                    {
                                                                        branch: message.repositorySource.branch,
                                                                        commit: message.repositorySource.commit.slice(0, 7),
                                                                        files: message.repositorySource.indexedFiles,
                                                                        excerpts: message.repositorySource.excerptCount,
                                                                        omitted: message.repositorySource.omittedFiles,
                                                                    },
                                                                )}
                                                            </span>
                                                        </p>
                                                        {message.repositorySource?.evidence?.length > 0 && (
                                                            <details className={styles.evidence}>
                                                                <summary>{t("Source ranges provided to AI")}</summary>
                                                                <ul>
                                                                    {message.repositorySource.evidence.map(({ path, startLine, endLine }) => (
                                                                        <li key={`${path}:${startLine}-${endLine}`}>
                                                                            <code>{path}:{startLine}–{endLine}</code>
                                                                        </li>
                                                                    ))}
                                                                </ul>
                                                            </details>
                                                        )}
                                                    </div>
                                                )}

                                                {isAi && (
                                                    <div className={styles.answerActions}>
                                                        <CopyAnswer text={message.body} />
                                                        {canDeleteTurn && !isConfirmingDelete && (
                                                            <button
                                                                type="button"
                                                                className={styles.turnActionBtn}
                                                                disabled={Boolean(deletingJobId) || Boolean(pendingQuestion) || clearing}
                                                                onClick={() => setConfirmDeleteJobId(message.jobId)}
                                                            >
                                                                <Trash2 size={12} aria-hidden="true" />
                                                                <span>{t("Delete exchange")}</span>
                                                            </button>
                                                        )}
                                                        {isConfirmingDelete && (
                                                            <span className={styles.inlineConfirm}>
                                                                <button
                                                                    type="button"
                                                                    className={styles.turnDangerBtn}
                                                                    disabled={isDeletingThis}
                                                                    onClick={() => handleDeleteTurn(message.jobId)}
                                                                >
                                                                    {t(isDeletingThis ? "Deleting…" : "Confirm delete")}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className={styles.turnActionBtn}
                                                                    disabled={isDeletingThis}
                                                                    onClick={() => setConfirmDeleteJobId("")}
                                                                >
                                                                    {t("Cancel")}
                                                                </button>
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                            {!isAi && (
                                                <UserAvatar
                                                    userId={userId}
                                                    displayName={currentUserName || t("You")}
                                                    avatarKey={currentUserAvatarKey}
                                                    size={34}
                                                    className={styles.userAvatarWrap}
                                                />
                                            )}
                                        </li>
                                    );
                                })}

                                {permissionPrompt && !pendingQuestion && (
                                    <>
                                        <li className={styles.messageRow} data-sender="user">
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>{currentUserName || t("You")}</strong>
                                                </div>
                                                <div className={styles.bubble}>
                                                    <p className={styles.userBody}>{permissionPrompt.question}</p>
                                                </div>
                                            </div>
                                            <UserAvatar
                                                userId={userId}
                                                displayName={currentUserName || t("You")}
                                                avatarKey={currentUserAvatarKey}
                                                size={34}
                                                className={styles.userAvatarWrap}
                                            />
                                        </li>
                                        <li className={styles.messageRow} data-sender="ai">
                                            <span className={styles.aiAvatar} aria-hidden="true">
                                                <ShieldAlert size={15} />
                                            </span>
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>{aiName}</strong>
                                                    <span className={styles.scopeChip}>{t("Permission needed")}</span>
                                                </div>
                                                <div className={styles.permissionCard} role="region" aria-label={t("Allow broader workspace access?")}>
                                                    <div className={styles.permissionCardHead}>
                                                        <ShieldAlert size={16} aria-hidden="true" />
                                                        <strong>{t("Allow broader workspace access?")}</strong>
                                                    </div>
                                                    <p className={styles.permissionCardBody}>
                                                        {isPersonalAi ? t(permissionPrompt.reason).replace(/^Mi\b/, aiName) : t(permissionPrompt.reason)}
                                                    </p>
                                                    <p className={styles.permissionCardNote}>
                                                        {t("Access stays strictly inside this workspace. If you decline, {name} answers using limited project overview data only.", { name: aiName })}
                                                    </p>
                                                    <div className={styles.permissionCardActions}>
                                                        <button
                                                            type="button"
                                                            className={styles.permPrimaryBtn}
                                                            onClick={() => handleResolvePrompt("ALLOW_ONCE")}
                                                        >
                                                            {t("Allow once")}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={styles.permAccentBtn}
                                                            onClick={() => handleResolvePrompt("ALLOW_ALWAYS")}
                                                        >
                                                            {t("Allow & don't ask again")}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={styles.permSecondaryBtn}
                                                            onClick={() => handleResolvePrompt("LIMITED_ONLY")}
                                                        >
                                                            {t("Use limited data only")}
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        </li>
                                    </>
                                )}

                                {pendingQuestion && (
                                    <>
                                        <li className={styles.messageRow} data-sender="user">
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>{currentUserName || t("You")}</strong>
                                                </div>
                                                <div className={styles.bubble}>
                                                    <p className={styles.userBody}>{pendingQuestion}</p>
                                                </div>
                                            </div>
                                            <UserAvatar
                                                userId={userId}
                                                displayName={currentUserName || t("You")}
                                                avatarKey={currentUserAvatarKey}
                                                size={34}
                                                className={styles.userAvatarWrap}
                                            />
                                        </li>
                                        <li className={styles.messageRow} data-sender="ai">
                                            <span className={styles.aiAvatar} aria-hidden="true">
                                                <Sparkles size={15} />
                                            </span>
                                            <div className={styles.messageCard}>
                                                <div className={styles.messageMeta}>
                                                    <strong>{aiName}</strong>
                                                </div>
                                                <div className={styles.thinkingBubble} role="status">
                                                    <span>{t("{name} is analyzing project data…", { name: aiName })}</span>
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
                            {accessBlocked && (
                                <div role="alert" className={styles.blockedPolicyBar}>
                                    <ShieldOff size={16} aria-hidden="true" />
                                    <span>{t("AI data access is disabled in AI permissions. Choose Limited or Full workspace access to use {name}.", { name: aiName })}</span>
                                    <RequestAiPermission
                                        scope={projectScope}
                                        capability="REPOSITORY_CONTEXT"
                                        statusUpdate={() => void loadAccessPolicy()}
                                    />
                                </div>
                            )}
                            {sendError && <p role="alert" className={styles.inlineError}>{t(sendError, { name: aiName })}</p>}
                            {needsSourceAccess && !accessBlocked && (
                                <RequestAiPermission
                                    scope={projectScope}
                                    capability="REPOSITORY_CONTEXT"
                                    statusUpdate={() => {
                                        setNeedsSourceAccess(false);
                                        setSendError("");
                                        void loadAccessPolicy();
                                    }}
                                />
                            )}
                            {statusNotice && !sendError && (
                                <p role="status" className={styles.notice}>{t(statusNotice)}</p>
                            )}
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
                                    <RotateCcw size={13} aria-hidden="true" />
                                    {t("Restore previous question")}
                                </button>
                            )}

                            <div className={styles.composerDock}>
                                <label htmlFor="ai-assistant-input" className={styles.srOnly}>
                                    {t("Message")}
                                </label>
                                <textarea
                                    ref={composerRef}
                                    id="ai-assistant-input"
                                    rows={2}
                                    maxLength={4000}
                                    value={draft}
                                    placeholder={t("Ask a question…")}
                                    disabled={loading || clearing || accessBlocked}
                                    onChange={(event) => setDraft(event.target.value)}
                                    onKeyDown={handleKeyDown}
                                />
                                <div className={styles.composerBar}>
                                    <div className={styles.composerTools}>
                                        <label className={styles.sourceToggle} data-checked={useRepositorySource}>
                                            <input
                                                type="checkbox"
                                                checked={useRepositorySource}
                                                disabled={Boolean(pendingQuestion) || accessBlocked}
                                                onChange={(event) => {
                                                    setUseRepositorySource(event.target.checked);
                                                    setBranch("");
                                                    setCompareBranches(false);
                                                }}
                                            />
                                            <FileCode2 size={14} aria-hidden="true" />
                                            <span>{t("Search the connected repository")}</span>
                                            {branch && <span className={styles.branchName}>{branch}</span>}
                                        </label>
                                    </div>
                                    <div className={styles.composerSubmitGroup}>
                                        {draft.length > 0 && (
                                            <span className={styles.charCount}>
                                                {formatNumber(draft.length)} / 4,000
                                            </span>
                                        )}
                                        <button
                                            type="submit"
                                            className={styles.sendButton}
                                            disabled={loading || clearing || accessBlocked || Boolean(pendingQuestion) || !draft.trim()}
                                        >
                                            <ArrowUp size={15} aria-hidden="true" />
                                            {t(pendingQuestion ? "Sending…" : "Send")}
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <p className={styles.composerHint}>
                                {t(useRepositorySource
                                    ? "Relevant source excerpts go to the selected AI provider. Source answers stay in this view."
                                    : "Include a work item or milestone code for a more specific answer.")}
                            </p>
                        </form>
                    )}
                </section>

                {railOpen && (
                    <aside className={styles.rail} aria-label={t("AI capabilities")}>
                        {useRepositorySource && (
                            <RepositoryIndexPanel
                                key={endpoint}
                                scope={projectScope}
                                compare={compareBranches}
                                onCompare={setCompareBranches}
                                branch={branch}
                                onBranch={setBranch}
                                disabled={Boolean(pendingQuestion) || accessBlocked}
                                onReview={(question) => {
                                    setDraft((current) => [current, question].filter(Boolean).join("\n"));
                                    composerRef.current?.focus();
                                }}
                            />
                        )}

                        {aiProfile && (
                            <section className={styles.railCard}>
                                <div className={styles.railHead}>
                                    <Cpu size={15} aria-hidden="true" />
                                    <h2>{t("Active AI engine")}</h2>
                                </div>
                                <div className={styles.engineInfo}>
                                    <div className={styles.engineRow}>
                                        <strong>
                                            {activeConnection
                                                ? activeConnection.id
                                                : t("System AI")}
                                        </strong>
                                        <span className={styles.engineBadge}>
                                            {activeConnection ? t("Personal") : t("System")}
                                        </span>
                                    </div>
                                    {activeConnection?.model && <span className={styles.engineModel}>
                                        {activeConnection.model}
                                    </span>}
                                    {!activeConnection && quotaPercent !== null && (
                                        <div className={styles.quotaMeter}>
                                            <div className={styles.quotaMeterLabels}>
                                                <span>{t("Daily tokens remaining")}</span>
                                                <strong>
                                                    {formatNumber(aiProfile.quota.dailyRemaining)} / {formatNumber(aiProfile.quota.dailyLimit)}
                                                </strong>
                                            </div>
                                            <div className={styles.quotaTrack}>
                                                <div
                                                    className={styles.quotaBar}
                                                    style={{ width: `${quotaPercent}%` }}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </section>
                        )}

                        <section className={styles.railCard}>
                            <div className={styles.railHead}>
                                <Layers size={15} aria-hidden="true" />
                                <h2>{t("Project data scope")}</h2>
                            </div>
                            {accessPolicy && (
                                <div className={styles.policyStatusCard} data-level={accessLevel}>
                                    <div className={styles.policyStatusRow}>
                                        {accessLevel === "NONE" ? (
                                            <ShieldOff size={15} aria-hidden="true" />
                                        ) : accessLevel === "LIMITED_ASK" ? (
                                            <ShieldAlert size={15} aria-hidden="true" />
                                        ) : (
                                            <Globe2 size={15} aria-hidden="true" />
                                        )}
                                        <strong>
                                            {t(accessLevel === "NONE"
                                                ? "No data access"
                                                : accessLevel === "LIMITED_ASK"
                                                    ? (chatAutoExpand ? "Auto-search workspace: On" : "Limited · Asks before expanding")
                                                    : "Full workspace & repository")}
                                        </strong>
                                    </div>
                                    {accessLevel === "LIMITED_ASK" && chatAutoExpand && (
                                        <button
                                            type="button"
                                            className={styles.railMiniBtn}
                                            disabled={updatingAccess || Boolean(pendingQuestion)}
                                            onClick={handleResetChatAutoExpand}
                                        >
                                            {t("Ask again in chat")}
                                        </button>
                                    )}
                                </div>
                            )}
                            <ul className={styles.scopeList}>
                                <li>
                                    <Activity size={14} aria-hidden="true" />
                                    <span>{t("Sprint & backlog metrics")}</span>
                                </li>
                                <li>
                                    <Radio size={14} aria-hidden="true" />
                                    <span>{t("Alerts & milestone gates")}</span>
                                </li>
                                <li>
                                    <ShieldCheck size={14} aria-hidden="true" />
                                    <span>{t("Isolated from shared team channels")}</span>
                                </li>
                            </ul>
                        </section>

                        {availableModules.length > 0 && (
                            <section className={styles.railCard}>
                                <div className={styles.railHead}>
                                    <Sparkles size={15} aria-hidden="true" />
                                    <h2>{t("Project AI modules")}</h2>
                                </div>
                                <ul className={styles.moduleList}>
                                    {availableModules.map(([surface, capability, Icon]) => (
                                        <li key={surface}>
                                            <Link href={sectionLinks[surface]} className={styles.moduleLink}>
                                                <span className={styles.moduleIcon} aria-hidden="true">
                                                    <Icon size={14} />
                                                </span>
                                                <span className={styles.moduleText}>
                                                    <strong>{t(capability)}</strong>
                                                    <small>{t(surface)}</small>
                                                </span>
                                                <ChevronRight size={14} className={styles.moduleChevron} aria-hidden="true" />
                                            </Link>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </aside>
                )}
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
            {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            {t(copied ? "Copied" : "Copy answer")}
        </button>
    );
}
