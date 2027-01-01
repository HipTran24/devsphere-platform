"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
    CheckSquare,
    Smile,
    Download,
    Hash,
    MessageSquare,
    Paperclip,
    Plus,
    RefreshCw,
    Reply,
    Search,
    Send,
    Shield,
    Sparkles,
    Trash2,
    UploadCloud,
    UserMinus,
    UserPlus,
    Users,
    X,
} from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import useChatRealtime from "./useChatRealtime";
import ProjectFiles from "./ProjectFiles";
import FilePreview, { FilePreviewButton } from "./FilePreview";
import ChatMessageFiles from "./ChatMessageFiles";
import UserAvatar from "../../../components/ui/UserAvatar";
import EmptyState from "../../../components/ui/EmptyState";
import { projectHref } from "../project-routes";
import {
    PROJECT_SPECIALTY_PRESETS,
    resolveMemberPosition,
    resolvePrimaryRoleCode,
    resolveRoleBadgeLabel,
    resolveRoleTone,
} from "../shared/project-specialties";
import { displayRole } from "../../workspace-home/workspace-project-api";
import {
    directChatFileProblem,
    downloadChatFileDirect,
    fetchInlineChatImageUrl,
    fileExtensionLabel,
    formatFileSize,
    isInlinePreviewImage,
    uploadChatFileDirect,
} from "./chat-files.js";
import {
    CHANNEL_PAGE_SIZE,
    displayDate,
    enumLabel,
    mergeMessages,
    projectToolsAccess,
    projectToolsPath,
    saveReportDownload,
    toolsDelete,
    toolsPatch,
    toolsPost,
} from "./tools-api.js";
import {
    ToolsActionError,
    ToolsDenied,
    ToolsResource,
    useToolsAction,
    useToolsResource,
} from "./tools-ui";
import styles from "./ProjectChat.module.css";

const DEFAULT_CHANNEL_NAMES = {
    PROJECT: "Project discussion",
    TEAM: "Team discussion",
    TASK: "Task discussion",
    CLIENT_PM: "Client and PM",
};

function ChannelTypeIcon({ type, size = 15 }) {
    if (type === "TEAM") return <Users size={size} aria-hidden="true" />;
    if (type === "TASK") return <CheckSquare size={size} aria-hidden="true" />;
    if (type === "CLIENT_PM") return <Shield size={size} aria-hidden="true" />;
    return <Hash size={size} aria-hidden="true" />;
}

export default function ProjectChat(props) {
    const access = projectToolsAccess(props.roles, props.workspaceId, props.projectId, props.userId);
    const hasClientRole = props.roles.includes("CLIENT");
    const clientOnly = !access.read && hasClientRole;
    const chatWrite = props.roles.some((role) => ["PM", "DEVELOPER", "PO", "QA", "BA", "SCRUM_MASTER"].includes(role));
    if (!access.read && !clientOnly) return <ToolsDenied />;
    return (
        <Chat
            key={JSON.stringify([access.key, props.requestedChannel])}
            scope={projectToolsPath(props.workspaceId, props.projectId)}
            access={access}
            chatWrite={chatWrite}
            hasClientRole={hasClientRole}
            clientOnly={clientOnly}
            userId={props.userId}
            currentUserName={props.currentUserName}
            currentUserAvatarKey={props.currentUserAvatarKey ?? null}
            roles={props.roles}
            currentPosition={props.currentPosition}
            onSpecialtyChange={props.onSpecialtyChange}
            members={clientOnly ? [] : props.members ?? []}
            requestedChannel={props.requestedChannel}
            slug={props.slug}
            aiAssistantHref={clientOnly ? null : props.aiAssistantHref}
        />
    );
}

function Chat({
    scope,
    access,
    clientOnly,
    chatWrite,
    hasClientRole,
    userId,
    currentUserName,
    currentUserAvatarKey,
    roles = [],
    currentPosition = "",
    onSpecialtyChange,
    members,
    requestedChannel,
    slug,
    aiAssistantHref,
}) {
    const { t } = useLocale();
    const [removedFiles, setRemovedFiles] = useState([]);
    const [selected, setSelected] = useState(null);
    const [create, setCreate] = useState(false);
    const [channelQuery, setChannelQuery] = useState("");
    const [localPosition, setLocalPosition] = useState(currentPosition || "");
    const specialtyAction = useToolsAction();
    const channels = useToolsResource(scope, "/chat/channels");
    const visible = (channels.data ?? []).filter((channel) => !clientOnly || channel.type === "CLIENT_PM");
    const filteredChannels = useMemo(() => {
        const q = channelQuery.trim().toLowerCase();
        if (!q) return visible;
        return visible.filter((channel) => channelName(channel, t).toLowerCase().includes(q));
    }, [visible, channelQuery, t]);

    const target = selected ?? requestedChannel;
    const current = target ? visible.find((channel) => channel.id === target) : visible[0];
    const Layout = clientOnly ? "section" : "main";
    const canChooseSpecialty = !clientOnly && !roles.includes("PM") && roles.some((role) => role !== "CLIENT");
    const effectivePosition = localPosition;
    const specialtyPresets = effectivePosition && !PROJECT_SPECIALTY_PRESETS.includes(effectivePosition)
        ? [effectivePosition, ...PROJECT_SPECIALTY_PRESETS]
        : PROJECT_SPECIALTY_PRESETS;

    useEffect(() => {
        setLocalPosition(currentPosition || "");
    }, [currentPosition]);

    function handleSpecialtyChange(nextValue) {
        const previous = localPosition;
        setLocalPosition(nextValue);
        specialtyAction.run(
            (signal) => toolsPatch(scope, "/members/me/position", { position: nextValue || null }, signal),
            () => { onSpecialtyChange?.(); },
            () => { setLocalPosition(previous); },
        );
    }

    const canDeleteCurrent = Boolean(
        current && (
            current.type === "CLIENT_PM"
                ? access.manage
                : (access.manage || (chatWrite && current.createdBy === userId))
        ),
    );

    return (
        <Layout className={styles.page} {...(!clientOnly && { id: "main-content", tabIndex: -1 })}>
            <header className={styles.topBar}>
                <div className={styles.topBarTitle}>
                    <h1>{t("Project chat")}</h1>
                    {channels.data && (
                        <span className={styles.channelCountPill}>
                            {t("{count} channels", { count: visible.length })}
                        </span>
                    )}
                </div>
                <div className={styles.topBarActions}>
                    {!clientOnly && <ProjectFiles scope={scope} onDelete={id => setRemovedFiles(ids => [...ids,id])} />}
                    {aiAssistantHref && (
                        <Link className={styles.aiLink} href={aiAssistantHref}>
                            <Sparkles size={15} aria-hidden="true" />
                            <span>{t("Private AI Assistant")}</span>
                        </Link>
                    )}
                    {canChooseSpecialty && (
                        <label className={styles.specialtyPicker}>
                            <span>{t("My specialty")}</span>
                            <select
                                aria-label={t("My specialty")}
                                value={effectivePosition}
                                disabled={specialtyAction.pending}
                                onChange={(event) => handleSpecialtyChange(event.target.value)}
                            >
                                <option value="">{t(displayRole(resolvePrimaryRoleCode(roles)))}</option>
                                {specialtyPresets.map((preset) => (
                                    <option key={preset} value={preset}>{t(preset)}</option>
                                ))}
                            </select>
                        </label>
                    )}
                    {chatWrite && !create && channels.data && (
                        <button className={styles.primaryBtn} type="button" onClick={() => setCreate(true)}>
                            <Plus size={15} aria-hidden="true" />
                            <span>{t("New channel")}</span>
                        </button>
                    )}
                </div>
            </header>

            {create && chatWrite && (
                <ChannelForm
                    scope={scope}
                    canManage={access.manage}
                    onCancel={() => setCreate(false)}
                    onSuccess={(result) => {
                        setSelected(result.id);
                        setCreate(false);
                        channels.refresh();
                    }}
                />
            )}

            <ToolsResource resource={channels} label="chat channels">
                {() => visible.length || target ? (
                    <ConversationStudio removedFiles={removedFiles}
                        scope={scope}
                        visible={visible}
                        filteredChannels={filteredChannels}
                        channelQuery={channelQuery}
                        onChannelQuery={setChannelQuery}
                        current={current}
                        onSelect={setSelected}
                        onRefreshChannels={channels.refresh}
                        onChannelDeleted={() => {
                            setSelected(null);
                            channels.refresh();
                        }}
                        access={access}
                        clientOnly={clientOnly}
                        chatWrite={chatWrite}
                        hasClientRole={hasClientRole}
                        canDeleteCurrent={canDeleteCurrent}
                        userId={userId}
                        currentUserName={currentUserName}
                        currentUserAvatarKey={currentUserAvatarKey}
                        roles={roles}
                        currentPosition={effectivePosition}
                        members={members}
                        slug={slug}
                    />
                ) : (
                    <EmptyState
                        compact
                        icon={MessageSquare}
                        title="No channels yet"
                        description={access.contribute
                            ? "Create a channel or ask a project member to add you to an existing one."
                            : "Channels appear here when a project member adds you."}
                    />
                )}
            </ToolsResource>
        </Layout>
    );
}

function ConversationStudio({
    removedFiles,
    scope,
    visible,
    filteredChannels,
    channelQuery,
    onChannelQuery,
    current,
    onSelect,
    onRefreshChannels,
    onChannelDeleted,
    access,
    clientOnly,
    chatWrite,
    hasClientRole,
    canDeleteCurrent,
    userId,
    currentUserName,
    currentUserAvatarKey,
    roles,
    currentPosition,
    members,
    slug,
}) {
    const { t } = useLocale();
    const [drawerOpen, setDrawerOpen] = useState(Boolean(!clientOnly && current?.workItemId));

    useEffect(() => {
        if (!clientOnly && current?.workItemId) {
            setDrawerOpen(true);
        }
    }, [clientOnly, current?.id, current?.workItemId]);

    const showDrawer = Boolean(current && !clientOnly && drawerOpen);

    return (
        <div className={styles.studio} data-drawer-open={showDrawer}>
            <aside className={styles.sidebar} aria-label={t("Chat channels")}>
                <div className={styles.sidebarHead}>
                    <h2>{t("Channels")}</h2>
                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={onRefreshChannels}
                        aria-label={t("Refresh channels")}
                    >
                        <RefreshCw size={15} aria-hidden="true" />
                    </button>
                </div>
                {visible.length > 0 && (
                    <div className={styles.searchWrap}>
                        <Search size={14} className={styles.searchIcon} aria-hidden="true" />
                        <input
                            type="search"
                            className={styles.searchInput}
                            value={channelQuery}
                            onChange={(event) => onChannelQuery(event.target.value)}
                            placeholder={t("Filter channels…")}
                            aria-label={t("Filter channels")}
                        />
                    </div>
                )}
                <ul className={styles.channelList}>
                    {!filteredChannels.length && <li className={styles.noMatches}>{t("No matching channels")}</li>}
                    {filteredChannels.map((channel) => (
                        <li key={channel.id}>
                            <button
                                type="button"
                                className={styles.channelBtn}
                                aria-pressed={channel.id === current?.id}
                                onClick={() => onSelect(channel.id)}
                            >
                                <span className={styles.channelIcon} data-type={channel.type}>
                                    <ChannelTypeIcon type={channel.type} size={19} />
                                </span>
                                <span className={styles.channelBtnMeta}>
                                    <span className={styles.channelBtnName}>{channelName(channel, t)}</span>
                                    <span className={styles.channelBtnType}>{t(enumLabel(channel.type))}</span>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            </aside>

            {current ? (
                <Conversation
                    removedFiles={removedFiles}
                    key={current.id}
                    scope={scope}
                    channel={current}
                    userId={userId}
                    currentUserName={currentUserName}
                    currentUserAvatarKey={currentUserAvatarKey}
                    roles={roles}
                    currentPosition={currentPosition}
                    isPm={access.manage}
                    clientOnly={clientOnly}
                    canWrite={(current.type === "CLIENT_PM" ? hasClientRole || access.manage : chatWrite) && !current.archivedAt}
                    canManageMembers={(access.manage || (chatWrite && current.type !== "CLIENT_PM")) && !current.archivedAt}
                    canDeleteChannel={canDeleteCurrent}
                    fileAccess={access.read && current.type !== "CLIENT_PM"}
                    members={members}
                    slug={slug}
                    drawerOpen={showDrawer}
                    onToggleDrawer={() => setDrawerOpen((open) => !open)}
                    onChannelDeleted={onChannelDeleted}
                />
            ) : (
                <div className={styles.stage}>
                    <EmptyState
                        compact
                        title="Channel unavailable"
                        description={visible.length
                            ? "Choose an available channel to continue."
                            : "Your account has no available channels in this project."}
                    />
                </div>
            )}
        </div>
    );
}

function channelName(channel, t) {
    return channel.name?.trim() || t(DEFAULT_CHANNEL_NAMES[channel.type] || "Conversation");
}

function ChannelForm({ scope, canManage, onCancel, onSuccess }) {
    const { t } = useLocale();
    const [type, setType] = useState("PROJECT");
    const workItems = useToolsResource(scope, type === "TASK" ? "/work-items" : null);
    const action = useToolsAction();

    function create(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        action.run(
            (signal) => toolsPost(scope, "/chat/channels", {
                type,
                name: String(fields.get("name")).trim(),
                workItemId: type === "TASK" ? fields.get("workItemId") : null,
            }, signal),
            onSuccess,
        );
    }

    return (
        <form className={styles.createChannelCard} onSubmit={create}>
            <div className={styles.createChannelHead}>
                <h2>{t("New channel")}</h2>
                <button type="button" className={styles.iconBtn} aria-label={t("Cancel")} onClick={onCancel}>
                    <X size={16} aria-hidden="true" />
                </button>
            </div>
            <div className={styles.createGrid}>
                <label>
                    {t("Channel name")}
                    <input name="name" maxLength={120} pattern=".*\S.*" placeholder={t("e.g. backend-api, release-sync")} required />
                </label>
                <label>
                    {t("Channel type")}
                    <select value={type} onChange={(event) => setType(event.target.value)}>
                        <option value="PROJECT">{t("Project")}</option>
                        <option value="TEAM">{t("Team")}</option>
                        <option value="TASK">{t("Work item")}</option>
                        {canManage && <option value="CLIENT_PM">{t("Client and PM")}</option>}
                    </select>
                </label>
                {type === "TASK" && (
                    <ToolsResource resource={workItems} label="work items">
                        {(rows) => rows?.length ? (
                            <label>
                                {t("Work item")}
                                <select name="workItemId" required defaultValue="">
                                    <option value="" disabled>{t("Choose a work item")}</option>
                                    {rows.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                                </select>
                            </label>
                        ) : <p className={styles.statusText}>{t("Add a work item before creating a task channel.")}</p>}
                    </ToolsResource>
                )}
            </div>
            <ToolsActionError error={action.error} fallback="Could not create this channel. Refresh channels before trying again." />
            <div className={styles.createActions}>
                <button
                    type="submit"
                    className={styles.primaryBtn}
                    disabled={action.pending || (type === "TASK" && !workItems.data?.length)}
                >
                    {t(action.pending ? "Creating…" : "Create channel")}
                </button>
                <button type="button" className={styles.ghostBtn} disabled={action.pending} onClick={onCancel}>
                    {t("Cancel")}
                </button>
            </div>
        </form>
    );
}

function Conversation({
    removedFiles,
    scope,
    channel,
    userId,
    currentUserName,
    currentUserAvatarKey,
    roles,
    currentPosition,
    isPm,
    clientOnly,
    canWrite,
    canManageMembers,
    canDeleteChannel,
    fileAccess,
    members,
    slug,
    drawerOpen,
    onToggleDrawer,
    onChannelDeleted,
}) {
    const { t } = useLocale();
    const path = `/chat/channels/${channel.id}`;
    const [generation, setGeneration] = useState(0);
    const [sent, setSent] = useState([]);
    const [draft, setDraft] = useState("");
    const [search, setSearch] = useState(null);
    const [emoji, setEmoji] = useState(false);
    const [stagedFiles, setStagedFiles] = useState([]);
    const [fileAlert, setFileAlert] = useState("");
    const [dragging, setDragging] = useState(false);
    const [reply, setReply] = useState(null);
    const [filesFor, setFilesFor] = useState(null);
    const [confirmDeleteChannel, setConfirmDeleteChannel] = useState(false);
    const [previewFile, setPreviewFile] = useState(null);
    const [canReadMessages, setCanReadMessages] = useState(false);
    const [frozen, setFrozen] = useState(null);
    const composer = useRef(null);
    const fileInputRef = useRef(null);
    const action = useToolsAction();
    const channelDeleteAction = useToolsAction();
    const channelMembers = useToolsResource(scope, !clientOnly ? `${path}/members` : null);

    const invalidate = useCallback(() => setGeneration((value) => value + 1), []);
    const markReadable = useCallback(() => setCanReadMessages(true), []);
    const deny = useCallback((error) => {
        setFrozen(error);
        setPreviewFile(null);
        setSent([]);
        setDraft("");
        setStagedFiles([]);
        setReply(null);
        setFilesFor(null);
        setCanReadMessages(false);
    }, []);
    const realtime = useChatRealtime({
        scope,
        channelId: channel.id,
        userId,
        enabled: !frozen && !channel.archivedAt,
        onInvalidate: invalidate,
        onDenied: deny,
    });

    // Clean up local object URLs for staged image previews on unmount
    const stagedRef = useRef([]);
    useEffect(() => {
        stagedRef.current = stagedFiles;
    }, [stagedFiles]);
    useEffect(() => () => {
        for (const item of stagedRef.current) {
            if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        }
    }, []);

    function stageNewFiles(fileList) {
        if (!fileAccess || !canWrite) return;
        const incoming = Array.from(fileList || []);
        if (!incoming.length) return;
        setFileAlert("");
        const accepted = [];
        for (const file of incoming) {
            const problem = directChatFileProblem(file);
            if (problem) {
                setFileAlert(t(problem));
                continue;
            }
            const previewUrl = isInlinePreviewImage(file.type) ? URL.createObjectURL(file) : null;
            accepted.push({
                key: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                file,
                previewUrl,
            });
        }
        if (accepted.length) {
            setStagedFiles((prev) => [...prev, ...accepted].slice(0, 10));
        }
    }

    function removeStagedFile(key) {
        setStagedFiles((prev) => {
            const target = prev.find((item) => item.key === key);
            if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
            return prev.filter((item) => item.key !== key);
        });
    }

    function send(event) {
        setEmoji(false);
        setSearch(null);
        event?.preventDefault();
        const trimmed = draft.trim();
        const filesToSend = stagedFiles;
        if (frozen || action.pending || !canReadMessages || !canWrite || (!trimmed && filesToSend.length === 0)) return;
        setFileAlert("");

        const messageBody = trimmed || (filesToSend.length === 1
            ? t("Shared file: {name}", { name: filesToSend[0].file.name })
            : t("Shared {count} files", { count: filesToSend.length }));

        action.run(
            async (signal) => {
                const message = await toolsPost(scope, `${path}/messages`, {
                    body: messageBody,
                    mentions: [],
                    replyToId: reply?.id ?? null,
                }, signal);

                const uploaded = [];
                for (const item of filesToSend) {
                    signal.throwIfAborted();
                    const meta = await uploadChatFileDirect({
                        scope,
                        messageId: message.id,
                        file: item.file,
                        signal,
                    });
                    if (meta) uploaded.push(meta);
                }
                return uploaded.length
                    ? { ...message, attachments: [...(message.attachments ?? []), ...uploaded] }
                    : message;
            },
            (message) => {
                setDraft("");
                for (const item of filesToSend) {
                    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
                }
                setStagedFiles([]);
                setReply((currentReply) => (currentReply === reply ? null : currentReply));
                setSent((previous) => mergeMessages(previous, [message]));
                composer.current?.focus();
            },
            (error) => {
                if ([401, 403, 404].includes(error.status)) deny(error);
            },
        );
    }

    function handleMessageDeleted(deletedMessage) {
        setSent((previous) => mergeMessages(previous, [deletedMessage]));
        if (filesFor?.id === deletedMessage.id) {
            setFilesFor(null);
        }
        invalidate();
    }

    function handleDeleteChannel() {
        channelDeleteAction.run(
            (signal) => toolsDelete(scope, path, signal),
            () => {
                setConfirmDeleteChannel(false);
                onChannelDeleted?.();
            },
        );
    }

    function handleComposerKeyDown(event) {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
        }
    }

    function handlePaste(event) {
        if (!fileAccess || !canWrite) return;
        const files = event.clipboardData?.files;
        if (files && files.length > 0) {
            stageNewFiles(files);
        }
    }

    const memberCount = Array.isArray(channelMembers.data) ? channelMembers.data.length : null;
    const isChannelCreator = channel.createdBy === userId;
    const canRemoveMembers = !clientOnly && (isPm || (isChannelCreator && channel.type !== "CLIENT_PM"));

    if (frozen) {
        return (
            <section className={styles.stage} aria-label={channelName(channel, t)}>
                <header className={styles.stageHeader}>
                    <div className={styles.stageIdentity}>
                        <span className={styles.stageChannelIcon} data-type={channel.type}><ChannelTypeIcon type={channel.type} /></span>
                        <div className={styles.stageTitleBlock}>
                            <h2>{channelName(channel, t)}</h2>
                        </div>
                    </div>
                </header>
                <div className={styles.stream}>
                    <ToolsActionError error={frozen} fallback="Channel access is no longer available." />
                    <p className={styles.statusText}>{t("This conversation is paused. Reload the page to check your access.")}</p>
                </div>
            </section>
        );
    }

    return (
        <>
            <section
                className={styles.stage}
                aria-label={channelName(channel, t)}
                onDragOver={(event) => {
                    if (!fileAccess || !canWrite) return;
                    if (event.dataTransfer?.types?.includes("Files")) {
                        event.preventDefault();
                        setDragging(true);
                    }
                }}
                onDragLeave={(event) => {
                    if (event.currentTarget === event.target) setDragging(false);
                }}
                onDrop={(event) => {
                    if (!fileAccess || !canWrite) return;
                    event.preventDefault();
                    setDragging(false);
                    stageNewFiles(event.dataTransfer?.files);
                }}
            >
                <header className={styles.stageHeader}>
                    <div className={styles.stageIdentity}>
                        <span className={styles.stageChannelIcon} data-type={channel.type}>
                            <ChannelTypeIcon type={channel.type} size={17} />
                        </span>
                        <div className={styles.stageTitleBlock}>
                            <div className={styles.stageTitleRow}>
                                <h2>{channelName(channel, t)}</h2>
                            </div>
                            <div className={styles.stageSubRow}>
                                <span>{t("{type} channel", { type: t(enumLabel(channel.type)) })}</span>
                                {channel.archivedAt && <span>{t("Archived")}</span>}
                                {realtime.status && (
                                    <span className={styles.liveDot} data-state={realtime.status} role="status">
                                        {t(({
                                            connecting: "Connecting…",
                                            connected: "Live",
                                            reconnecting: "Reconnecting…",
                                            offline: "Syncing",
                                        })[realtime.status])}
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className={styles.stageControls}>
                        <button type="button" className={styles.iconBtn} aria-label={t("Search messages")}
                            title={t("Search messages")} aria-expanded={search !== null}
                            onClick={() => setSearch(search === null ? "" : null)}><Search size={18}/></button>
                        {!clientOnly && (
                            <button
                                type="button"
                                className={styles.ghostBtn}
                                aria-expanded={drawerOpen}
                                onClick={onToggleDrawer}
                            >
                                <Users size={15} aria-hidden="true" />
                                <span>
                                    {memberCount !== null
                                        ? t("Members ({count})", { count: memberCount })
                                        : t("Members")}
                                </span>
                            </button>
                        )}
                        <button
                            aria-label={t("Refresh messages")}
                            className={styles.iconBtn}
                            type="button"
                            disabled={action.pending}
                            onClick={() => {
                                setGeneration((value) => value + 1);
                                channelMembers.refresh();
                                realtime.reconnect();
                            }}
                        >
                            <RefreshCw size={15} aria-hidden="true" />
                        </button>
                        {canDeleteChannel && !confirmDeleteChannel && (
                            <button
                                type="button"
                                className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                                aria-label={t("Delete channel")}
                                title={t("Delete channel")}
                                disabled={channelDeleteAction.pending}
                                onClick={() => setConfirmDeleteChannel(true)}
                            >
                                <Trash2 size={15} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                </header>

                {confirmDeleteChannel && (
                    <div className={styles.confirmStrip} role="alertdialog" aria-label={t("Delete channel")}>
                        <span>{t("Delete channel \"{name}\" and all its messages? This cannot be undone.", { name: channelName(channel, t) })}</span>
                        <div className={styles.confirmStripActions}>
                            <button
                                type="button"
                                className={styles.dangerBtn}
                                disabled={channelDeleteAction.pending}
                                onClick={handleDeleteChannel}
                            >
                                {t(channelDeleteAction.pending ? "Deleting…" : "Confirm delete")}
                            </button>
                            <button
                                type="button"
                                className={styles.ghostBtn}
                                disabled={channelDeleteAction.pending}
                                onClick={() => setConfirmDeleteChannel(false)}
                            >
                                {t("Cancel")}
                            </button>
                        </div>
                    </div>
                )}
                {channelDeleteAction.error && (
                    <div style={{ padding: "8px 18px 0" }}>
                        <ToolsActionError error={channelDeleteAction.error} fallback="Could not delete this channel." />
                    </div>
                )}

                {dragging && (
                    <div className={styles.dropOverlay}>
                        <div className={styles.dropOverlayBox}>
                            <UploadCloud size={32} aria-hidden="true" />
                            <span>{t("Drop files here to attach")}</span>
                        </div>
                    </div>
                )}

                {search !== null && <div className={styles.findBar}>
                    <Search size={16}/>
                    <input type="search" autoFocus placeholder={t("Search loaded messages")} aria-label={t("Search loaded messages")}
                        value={search} onChange={e => setSearch(e.target.value)}
                        onKeyDown={e => { if (e.key === "Escape") setSearch(null); }} />
                    <button type="button" className={styles.iconBtn} aria-label={t("Close search")} onClick={() => setSearch(null)}><X size={16}/></button>
                </div>}
                <MessageStream removedFiles={removedFiles} search={search}
                    key={generation}
                    scope={scope}
                    path={path}
                    userId={userId}
                    currentUserName={currentUserName}
                    currentUserAvatarKey={currentUserAvatarKey}
                    roles={roles}
                    currentPosition={currentPosition}
                    isPm={isPm}
                    isChannelCreator={isChannelCreator}
                    members={members}
                    channelMembers={channelMembers.data ?? []}
                    sent={sent}
                    onReply={canWrite ? (msg) => { setReply(msg); composer.current?.focus(); } : null}
                    onDenied={deny}
                    onReadable={markReadable}
                    onFiles={fileAccess ? setFilesFor : null}
                    onDeleted={handleMessageDeleted}
                    onPreviewFile={setPreviewFile}
                />

                {fileAccess && filesFor && (
                    <ChatMessageFiles
                        key={filesFor.id}
                        scope={scope}
                        messageId={filesFor.id}
                        canAttach={canWrite && filesFor.senderKind === "USER" && filesFor.senderId === userId}
                        onClose={() => setFilesFor(null)}
                        onPreview={setPreviewFile}
                        onUploaded={invalidate}
                    />
                )}

                {canReadMessages && (canWrite ? (
                    <form className={styles.composerDock} onSubmit={send}>
                        {reply && (
                            <div className={styles.replyBanner}>
                                <span>
                                    {t("Replying to {name}", { name: authorName(reply, userId, members, t, currentUserName) })}
                                    {reply.body ? ` — ${reply.body.slice(0, 72)}${reply.body.length > 72 ? "…" : ""}` : ""}
                                </span>
                                <button
                                    aria-label={t("Cancel reply")}
                                    className={styles.iconBtn}
                                    disabled={action.pending}
                                    type="button"
                                    onClick={() => setReply(null)}
                                >
                                    <X size={14} aria-hidden="true" />
                                </button>
                            </div>
                        )}

                        {stagedFiles.length > 0 && (
                            <div className={styles.stagedStrip} aria-label={t("Selected files")}>
                                {stagedFiles.map((item) => (
                                    <div key={item.key} className={styles.stagedChip}>
                                        {item.previewUrl ? (
                                            <img className={styles.stagedThumb} src={item.previewUrl} alt="" />
                                        ) : (
                                            <span className={styles.fileExtBadge} style={{ minWidth: 30, height: 28 }}>
                                                {fileExtensionLabel(item.file.name)}
                                            </span>
                                        )}
                                        <span className={styles.stagedMeta}>
                                            <span className={styles.stagedName}>{item.file.name}</span>
                                            <span className={styles.stagedSize}>{formatFileSize(item.file.size)}</span>
                                        </span>
                                        <button
                                            type="button"
                                            className={styles.iconBtn}
                                            style={{ width: 24, minHeight: 24 }}
                                            aria-label={t("Remove {name}", { name: item.file.name })}
                                            disabled={action.pending}
                                            onClick={() => removeStagedFile(item.key)}
                                        >
                                            <X size={13} aria-hidden="true" />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}

                        {fileAlert && <p className={styles.inlineAlert} role="alert">{fileAlert}</p>}
                        <ToolsActionError error={action.error} fallback="Could not confirm delivery. Refresh messages before sending again." />

                        <label htmlFor="project-message" className={styles.srOnly}>{t("Message")}</label>
                        {emoji && <div className={styles.emojiRow} role="group" aria-label={t("Choose emoji")}>
                            {["👍","❤️","👏","🎉","😊","😂","🔥","👀","🚀","✅","🙏","💡"].map(symbol =>
                                <button type="button" key={symbol} onClick={() => {
                                    const field = composer.current;
                                    const pos = field.selectionStart;
                                    setDraft(draft.slice(0,pos) + symbol + draft.slice(field.selectionEnd));
                                    setEmoji(false);
                                    requestAnimationFrame(() => {
                                        field.focus();
                                        field.setSelectionRange(pos + symbol.length,pos + symbol.length);
                                    });
                                }}>{symbol}</button>)}
                        </div>}
                        <div className={styles.composerBox}>
                            {fileAccess ? (
                                <>
                                    <button
                                        type="button"
                                        className={styles.iconBtn}
                                        aria-label={t("Attach files")}
                                        title={t("Attach any file (up to 20 MB)")}
                                        disabled={action.pending}
                                        onClick={() => fileInputRef.current?.click()}
                                    >
                                        <Paperclip size={17} aria-hidden="true" />
                                    </button>
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        multiple
                                        className={styles.srOnly}
                                        aria-label={t("Choose files to send")}
                                        disabled={action.pending}
                                        onChange={(event) => {
                                            stageNewFiles(event.target.files);
                                            event.target.value = "";
                                        }}
                                    />
                                </>
                            ) : <span />}

                            <textarea
                                ref={composer}
                                id="project-message"
                                className={styles.composerTextarea}
                                rows={1}
                                value={draft}
                                aria-label={t("Write a message… (Enter to send, Shift+Enter for new line)")}
                                placeholder={t("Write a message…")}
                                disabled={action.pending}
                                onChange={(event) => setDraft(event.target.value)}
                                onKeyDown={handleComposerKeyDown}
                                onPaste={handlePaste}
                            />
                            <button className={styles.iconBtn} type="button" aria-label={t("Choose emoji")}
                                disabled={action.pending} aria-expanded={emoji} onClick={() => setEmoji(!emoji)}><Smile size={20}/></button>

                            <button
                                type="submit"
                                className={styles.primaryBtn}
                                disabled={action.pending || (!draft.trim() && stagedFiles.length === 0)}
                            >
                                <Send size={18} aria-hidden="true" />
                                <span className={styles.srOnly}>{t(action.pending ? "Sending…" : "Send")}</span>
                            </button>
                        </div>

                        <div className={styles.composerFooter}>
                            <span>
                                {fileAccess
                                    ? t("Supports all file types up to 20 MB · Drag & drop or paste files")
                                    : t("Press Enter to send")}
                            </span>
                            <span aria-live="polite">
                                {sent.length > 0 && !draft && !stagedFiles.length && !action.error && t("Message sent.")}
                            </span>
                        </div>
                    </form>
                ) : (
                    <p className={styles.readOnlyBar}>
                        {t(channel.archivedAt ? "This channel is archived." : "You have read-only access.")}
                    </p>
                ))}
            </section>

            {drawerOpen && !clientOnly && (
                <ChannelDrawer
                    scope={scope}
                    path={path}
                    channel={channel}
                    userId={userId}
                    members={members}
                    channelMembersResource={channelMembers}
                    canManageMembers={canManageMembers}
                    canRemoveMembers={canRemoveMembers}
                    slug={slug}
                    onLeftChannel={onChannelDeleted}
                    onClose={onToggleDrawer}
                />
            )}

            {previewFile && (
                <FilePreview key={previewFile.id} scope={scope} file={previewFile} onClose={() => setPreviewFile(null)} />
            )}
        </>
    );
}

function ChannelDrawer({
    scope,
    path,
    channel,
    userId,
    members,
    channelMembersResource,
    canManageMembers,
    canRemoveMembers,
    slug,
    onLeftChannel,
    onClose,
}) {
    const { t } = useLocale();
    const [notice, setNotice] = useState("");
    const [confirmRemoveId, setConfirmRemoveId] = useState(null);
    const addAction = useToolsAction();
    const removeAction = useToolsAction();

    const activeChannelMembers = useMemo(
        () => (Array.isArray(channelMembersResource.data) ? channelMembersResource.data : []),
        [channelMembersResource.data],
    );
    const memberIdsInChannel = useMemo(
        () => new Set(activeChannelMembers.map((entry) => entry.userId)),
        [activeChannelMembers],
    );

    const candidates = members.filter((member) => {
        if (!member.userId || member.userId === userId || (member.status && member.status !== "ACTIVE")) return false;
        if (memberIdsInChannel.has(member.userId)) return false;
        const memberRoles = member.roles ?? [];
        return channel.type === "CLIENT_PM"
            ? memberRoles.some((role) => role === "CLIENT" || role === "PM")
            : memberRoles.some((role) => ["PM", "DEVELOPER", "VIEWER", "PO", "QA", "BA", "SCRUM_MASTER"].includes(role));
    });

    function handleAddMember(event) {
        event.preventDefault();
        setNotice("");
        const form = event.currentTarget;
        const selectedUserId = new FormData(form).get("member");
        if (!selectedUserId) return;
        addAction.run(
            (signal) => toolsPost(scope, `${path}/members`, { userId: selectedUserId }, signal),
            () => {
                form.reset();
                setNotice("Channel member added.");
                channelMembersResource.refresh();
            },
        );
    }

    function handleRemoveMember(targetUserId) {
        setNotice("");
        removeAction.run(
            (signal) => toolsDelete(scope, `${path}/members/${encodeURIComponent(targetUserId)}`, signal),
            () => {
                setConfirmRemoveId(null);
                if (targetUserId === userId) {
                    onLeftChannel?.();
                } else {
                    setNotice("Member removed from channel.");
                    channelMembersResource.refresh();
                }
            },
        );
    }

    return (
        <aside className={styles.drawer} aria-label={t("Channel details")}
            onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
            <section className={styles.drawerSection}>
                <div className={styles.drawerHead}>
                    <h3>
                        <Users size={15} aria-hidden="true" />
                        <span>{t("Channel members")} ({activeChannelMembers.length})</span>
                    </h3>
                    <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label={t("Refresh members")}
                        onClick={channelMembersResource.refresh}
                    >
                        <RefreshCw size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className={styles.iconBtn} aria-label={t("Close channel details")} onClick={onClose}>
                        <X size={16} aria-hidden="true" />
                    </button>
                </div>

                <ToolsResource resource={channelMembersResource} label="channel members">
                    {() => activeChannelMembers.length > 0 ? (
                        <ul className={styles.memberList}>
                            {activeChannelMembers.map((member) => {
                                const name = member.displayName || member.email || member.userId.slice(0, 8);
                                const badge = resolveRoleBadgeLabel(
                                    { role: member.role, position: member.position },
                                    t,
                                );
                                const isSelf = member.userId === userId;
                                const canRemoveThis = activeChannelMembers.length > 1 && (canRemoveMembers || isSelf);
                                const confirming = confirmRemoveId === member.userId;

                                return (
                                    <li key={member.userId} className={styles.memberRow}>
                                        <UserAvatar
                                            userId={member.userId}
                                            displayName={name}
                                            email={member.email}
                                            avatarKey={member.avatarKey}
                                            size={34}
                                        />
                                        <div className={styles.memberInfo}>
                                            <div className={styles.memberNameRow}>
                                                <span className={styles.memberName}>
                                                    {name}{isSelf ? ` (${t("You")})` : ""}
                                                </span>
                                            </div>
                                            <span className={styles.memberSub}>
                                                {badge || member.email || ""}
                                            </span>
                                            {confirming && (
                                                <div className={styles.msgDeleteConfirm} style={{ marginTop: 4 }}>
                                                    <button
                                                        type="button"
                                                        className={styles.dangerBtn}
                                                        disabled={removeAction.pending}
                                                        onClick={() => handleRemoveMember(member.userId)}
                                                    >
                                                        {t(isSelf ? "Leave" : "Remove")}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={styles.ghostBtn}
                                                        disabled={removeAction.pending}
                                                        onClick={() => setConfirmRemoveId(null)}
                                                    >
                                                        {t("Cancel")}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                        {canRemoveThis && !confirming && (
                                            <button
                                                type="button"
                                                className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                                                aria-label={t(isSelf ? "Leave channel" : "Remove {name}", { name })}
                                                title={t(isSelf ? "Leave channel" : "Remove from channel")}
                                                disabled={removeAction.pending}
                                                onClick={() => setConfirmRemoveId(member.userId)}
                                            >
                                                <UserMinus size={14} aria-hidden="true" />
                                            </button>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <p className={styles.statusText}>{t("No channel members loaded.")}</p>
                    )}
                </ToolsResource>

                <ToolsActionError error={removeAction.error} fallback="Could not remove this member." />

                {canManageMembers && (
                    <form className={styles.addMemberForm} onSubmit={handleAddMember}>
                        {candidates.length > 0 ? (
                            <>
                                <label className={styles.srOnly} htmlFor="channel-add-member">{t("Project member")}</label>
                                <select id="channel-add-member" name="member" required defaultValue="">
                                    <option value="" disabled>{t("Choose a member")}</option>
                                    {candidates.map((member) => {
                                        const badge = resolveRoleBadgeLabel(
                                            { roles: member.roles, position: resolveMemberPosition(member) },
                                            t,
                                        );
                                        return (
                                            <option key={member.userId} value={member.userId}>
                                                {badge ? `${memberName(member, t)} — ${badge}` : memberName(member, t)}
                                            </option>
                                        );
                                    })}
                                </select>
                                <button type="submit" className={styles.ghostBtn} disabled={addAction.pending}>
                                    <UserPlus size={14} aria-hidden="true" />
                                    <span>{t(addAction.pending ? "Adding…" : "Add to channel")}</span>
                                </button>
                            </>
                        ) : (
                            <p className={styles.statusText}>{t("All eligible project members are in this channel.")}</p>
                        )}
                        <ToolsActionError error={addAction.error} fallback="Could not add this member." />
                        {notice && <p className={styles.statusText} role="status">{t(notice)}</p>}
                    </form>
                )}
            </section>

            {channel.workItemId && (
                <TaskContext scope={scope} workItemId={channel.workItemId} slug={slug} />
            )}
        </aside>
    );
}

function MessageAttachments({ scope, attachments, onPreviewFile }) {
    const { t } = useLocale();
    const [downloadingId, setDownloadingId] = useState(null);
    const [errorText, setErrorText] = useState("");

    if (!attachments || attachments.length === 0) return null;

    async function handleDownload(attachment) {
        setDownloadingId(attachment.id);
        setErrorText("");
        try {
            saveReportDownload(await downloadChatFileDirect({ scope, file: attachment }));
        } catch {
            setErrorText(t("Could not download this file."));
        } finally {
            setDownloadingId(null);
        }
    }

    return (
        <div className={styles.attachmentGrid}>
            {attachments.map((attachment) => {
                if (attachment.scanStatus === "CLEAN" && isInlinePreviewImage(attachment.contentType)) {
                    return (
                        <InlineImageAttachment
                            key={attachment.id}
                            scope={scope}
                            attachment={attachment}
                            onPreview={onPreviewFile}
                            onDownload={() => handleDownload(attachment)}
                            downloading={downloadingId === attachment.id}
                        />
                    );
                }
                return (
                    <div key={attachment.id} className={styles.fileCard}>
                        <FilePreviewButton file={attachment} onPreview={onPreviewFile} />
                        {attachment.scanStatus === "CLEAN" ? (
                            <button
                                type="button"
                                className={styles.iconBtn}
                                aria-label={t("Download {name}", { name: attachment.filename })}
                                disabled={downloadingId === attachment.id}
                                onClick={() => handleDownload(attachment)}
                            >
                                <Download size={15} aria-hidden="true" />
                            </button>
                        ) : (
                            <span className={styles.fileStatusTag}>
                                {t(attachment.scanStatus === "REJECTED" ? "Rejected" : "Pending")}
                            </span>
                        )}
                    </div>
                );
            })}
            {errorText && <p className={styles.inlineAlert} role="alert">{errorText}</p>}
        </div>
    );
}

function InlineImageAttachment({ scope, attachment, onPreview, onDownload, downloading }) {
    const { t, locale } = useLocale();
    const [imageUrl, setImageUrl] = useState(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        let activeUrl = null;
        void fetchInlineChatImageUrl({ scope, file: attachment, signal: controller.signal })
            .then((url) => {
                if (controller.signal.aborted && url) URL.revokeObjectURL(url);
                if (!controller.signal.aborted && url) {
                    activeUrl = url;
                    setImageUrl(url);
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) setFailed(true);
            });
        return () => {
            controller.abort();
            if (activeUrl) URL.revokeObjectURL(activeUrl);
        };
    }, [scope, attachment]);

    if (failed || !imageUrl) {
        return (
            <div className={styles.fileCard}>
                <FilePreviewButton file={attachment} onPreview={onPreview} />
                <button
                    type="button"
                    className={styles.iconBtn}
                    aria-label={t("Download {name}", { name: attachment.filename })}
                    disabled={downloading}
                    onClick={onDownload}
                >
                    <Download size={15} aria-hidden="true" />
                </button>
            </div>
        );
    }

    return (
        <div style={{ display: "grid", gap: 4 }}>
            <button
                type="button"
                className={styles.inlineImageBtn}
                aria-label={t("Preview {name}", { name: attachment.filename })}
                aria-haspopup="dialog"
                onClick={() => onPreview(attachment)}
            >
                <img className={styles.inlineImage} src={imageUrl} alt={attachment.filename} />
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.73rem", color: "var(--chat-muted)" }}>
                <button className={styles.imageCaption} type="button" aria-haspopup="dialog" onClick={() => onPreview(attachment)}>
                    <span className={styles.fileCardName}>{attachment.filename}</span>
                    <span>{formatFileSize(attachment.fileSize, locale)}</span>
                </button>
                <button
                    type="button"
                    className={styles.msgActionBtn}
                    disabled={downloading}
                    onClick={onDownload}
                >
                    <Download size={12} aria-hidden="true" />
                    <span>{t("Download")}</span>
                </button>
            </div>
        </div>
    );
}

const MessageStream = memo(function MessageStream({
    removedFiles, search,
    scope,
    path,
    userId,
    currentUserName,
    currentUserAvatarKey,
    roles,
    currentPosition,
    isPm,
    isChannelCreator,
    members,
    channelMembers,
    sent,
    onReply,
    onDenied,
    onReadable,
    onFiles,
    onDeleted,
    onPreviewFile,
}) {
    const { t, locale } = useLocale();
    const streamRef = useRef(null);
    const lastCountRef = useRef(0);
    const listRef = useRef(null);
    const followLatest = useRef(true);
    const [history, setHistory] = useState({ page: 0, messages: [] });
    const [confirmDeleteId, setConfirmDeleteId] = useState(null);
    const deleteAction = useToolsAction();
    const page = useToolsResource(
        scope,
        `${path}/messages?page=${history.page}&size=${CHANNEL_PAGE_SIZE}&sort=sentAt,desc`,
        history.page > 0 ? { interval: 0 } : undefined,
    );
    const accessLost = [401, 403, 404].includes(page.error?.status);

    useEffect(() => {
        if (accessLost) onDenied(page.error);
        else if (page.data) onReadable();
    }, [accessLost, page.data, page.error, onDenied, onReadable]);

    const merged = accessLost ? [] : mergeMessages(history.messages, sent, page.data ?? [])
        .filter((message) => message.senderKind !== "AI");
    const needle = search?.trim().toLocaleLowerCase(locale);
    const shown = needle ? merged.filter(message => !message.deletedAt &&
        message.body?.toLocaleLowerCase(locale).includes(needle)) : merged;
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
    const localDay = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
    const messagesById = new Map(merged.map((message) => [message.id, message]));

    // Preserve reading position when images or fonts finish loading above the composer.
    useEffect(() => {
        const stream = streamRef.current;
        if (history.page !== 0 || !stream || !listRef.current || needle) return;
        function align() {
            if (followLatest.current) stream.scrollTop = stream.scrollHeight;
        }
        if (merged.length > lastCountRef.current) align();
        lastCountRef.current = merged.length;
        const observer = new ResizeObserver(align);
        observer.observe(stream);
        observer.observe(listRef.current);
        return () => observer.disconnect();
    }, [history.page, merged.length, needle]);

    function handleDeleteMessage(message) {
        deleteAction.run(
            (signal) => toolsDelete(scope, `${path}/messages/${encodeURIComponent(message.id)}`, signal),
            (deletedResponse) => {
                setConfirmDeleteId(null);
                onDeleted?.(deletedResponse || { ...message, body: "", deletedAt: new Date().toISOString(), attachments: [] });
            },
        );
    }

    return (
        <div ref={streamRef} onScroll={event => {
            const el = event.currentTarget;
            if (!needle) followLatest.current = el.scrollHeight - el.clientHeight - el.scrollTop < 55;
        }} className={styles.stream} role="region" aria-label={t("Channel messages")} tabIndex={0}>
            <ToolsResource resource={page} label="messages">
                {(rows) => rows?.length === CHANNEL_PAGE_SIZE ? (
                    <button
                        type="button"
                        className={styles.loadMoreBtn}
                        onClick={() => setHistory({ page: history.page + 1, messages: mergeMessages(history.messages, rows) })}
                    >
                        {t("Load older messages")}
                    </button>
                ) : !merged.length && (
                    <EmptyState
                        compact
                        title="No messages yet"
                        description={onReply ? "Send the first message or drop files in this channel." : "Messages will appear here."}
                    />
                )}
            </ToolsResource>

            {deleteAction.error && (
                <ToolsActionError error={deleteAction.error} fallback="Could not delete this message." />
            )}

            {needle && <p className={styles.noMatches} role="status">{t("{count} results", { count: shown.length })}</p>}
            {shown.length > 0 && (
                <ol ref={listRef} className={styles.messageList}>
                    {shown.map((message, index) => {
                        const parent = messagesById.get(message.replyToId);
                        const info = authorProfile(message, {
                            userId,
                            currentUserName,
                            currentUserAvatarKey,
                            roles,
                            currentPosition,
                            members,
                            channelMembers,
                            t,
                        });
                        const canDeleteThis = !message.deletedAt && Boolean(onReply) && (
                            info.isMine || isPm || isChannelCreator
                        );
                        const dateKey = message.sentAt ? localDay.format(new Date(message.sentAt)) : "";
                        const prevMessage = index > 0 ? shown[index - 1] : null;
                        const prevDateKey = prevMessage?.sentAt ? localDay.format(new Date(prevMessage.sentAt)) : "";
                        const showDateDivider = Boolean(dateKey && dateKey !== prevDateKey);
                        const confirmingDelete = confirmDeleteId === message.id;

                        return (
                            <li key={message.id} style={{ display: "contents" }}>
                                {showDateDivider && (
                                    <div className={styles.dateDivider} aria-hidden="true">
                                        <span>{dateKey}</span>
                                    </div>
                                )}
                                <div
                                    className={styles.messageItem}
                                    data-mine={info.isMine}
                                    data-deleted={Boolean(message.deletedAt)}
                                >
                                    <UserAvatar
                                        userId={message.senderId}
                                        displayName={info.name}
                                        email={info.email}
                                        avatarKey={info.avatarKey}
                                        size={36}
                                    />
                                    <div className={styles.messageBodyCol}>
                                        <div className={styles.messageHeader}>
                                            <strong className={styles.authorName}>{info.name}</strong>
                                            {info.roleBadge && (
                                                <span className={styles.roleBadge} data-tone={info.roleTone}>
                                                    {info.roleBadge}
                                                </span>
                                            )}
                                            {message.sentAt && <time dateTime={message.sentAt} title={displayDate(message.sentAt, locale)}>{time.format(new Date(message.sentAt))}</time>}
                                        </div>

                                        <div className={styles.bubble}>
                                            {message.replyToId && (
                                                <div className={styles.replyQuote}>
                                                    <strong>
                                                        {parent && !parent.deletedAt
                                                            ? t("Reply to {name}", { name: authorName(parent, userId, members, t, currentUserName) })
                                                            : t("Reply to another message")}
                                                    </strong>
                                                    {parent && !parent.deletedAt && parent.body && (
                                                        <span>{parent.body.slice(0, 100)}{parent.body.length > 100 ? "…" : ""}</span>
                                                    )}
                                                </div>
                                            )}
                                            <p className={styles.messageText}>
                                                {message.deletedAt ? t("Message removed") : message.body}
                                            </p>
                                            {!message.deletedAt && (
                                                <MessageAttachments
                                                    scope={scope}
                                                    attachments={message.attachments?.filter(file => !removedFiles.includes(file.id))}
                                                    onPreviewFile={onPreviewFile}
                                                />
                                            )}
                                        </div>

                                        {!message.deletedAt && (onReply || onFiles || canDeleteThis) && (
                                            confirmingDelete ? (
                                                <div className={styles.msgDeleteConfirm}>
                                                    <span>{t("Delete message?")}</span>
                                                    <button
                                                        type="button"
                                                        className={styles.dangerBtn}
                                                        disabled={deleteAction.pending}
                                                        onClick={() => handleDeleteMessage(message)}
                                                    >
                                                        {t(deleteAction.pending ? "Deleting…" : "Confirm")}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={styles.ghostBtn}
                                                        disabled={deleteAction.pending}
                                                        onClick={() => setConfirmDeleteId(null)}
                                                    >
                                                        {t("Cancel")}
                                                    </button>
                                                </div>
                                            ) : (
                                                <div className={styles.msgActions}>
                                                    {onReply && (
                                                        <button className={styles.msgActionBtn} type="button" onClick={() => onReply(message)}>
                                                            <Reply size={13} aria-hidden="true" />
                                                            <span>{t("Reply")}</span>
                                                        </button>
                                                    )}
                                                    {onFiles && (
                                                        <button className={styles.msgActionBtn} type="button" onClick={() => onFiles(message)}>
                                                            <Paperclip size={13} aria-hidden="true" />
                                                            <span>{t("Files")}</span>
                                                        </button>
                                                    )}
                                                    {canDeleteThis && (
                                                        <button
                                                            className={`${styles.msgActionBtn} ${styles.msgActionDelete}`}
                                                            type="button"
                                                            onClick={() => setConfirmDeleteId(message.id)}
                                                        >
                                                            <Trash2 size={13} aria-hidden="true" />
                                                            <span>{t("Delete")}</span>
                                                        </button>
                                                    )}
                                                </div>
                                            )
                                        )}
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                </ol>
            )}
        </div>
    );
});

function memberName(member, t) {
    return member.displayName || member.name || member.email || t("Project member {id}", { id: (member.userId ?? member.id ?? "").slice(0, 8) });
}

function authorName(message, userId, members, t, currentUserName) {
    if (message.senderKind === "AI") return "Mi";
    if (message.senderKind === "SYSTEM") return t("System");
    if (message.senderDisplayName?.trim()) return message.senderDisplayName.trim();
    const member = members.find((entry) => (entry.userId ?? entry.id) === message.senderId);
    if (member) return memberName(member, t);
    if (message.senderId === userId) return currentUserName?.trim() || t("You");
    return message.senderId ? t("Project member {id}", { id: message.senderId.slice(0, 8) }) : t("Project member");
}

function authorProfile(
    message,
    { userId, currentUserName, currentUserAvatarKey, roles = [], currentPosition = "", members, channelMembers = [], t },
) {
    if (message.senderKind === "SYSTEM") {
        const sysName = t("System");
        return {
            name: sysName,
            email: "",
            avatarKey: null,
            roleBadge: "",
            roleTone: "member",
            isMine: false,
        };
    }
    const isMine = Boolean(userId && message.senderId === userId);
    const member = members.find((entry) => (entry.userId ?? entry.id) === message.senderId);
    const channelMember = channelMembers.find((entry) => entry.userId === message.senderId);
    const name = authorName(message, userId, members, t, currentUserName);
    const memberRoles = member?.roleCodes ?? member?.roles ?? (isMine ? roles : []);
    const primaryCode = message.senderRole || channelMember?.role || resolvePrimaryRoleCode(memberRoles);
    const position = isMine && currentPosition
        ? currentPosition
        : (message.senderPosition?.trim() || channelMember?.position || resolveMemberPosition(member) || "");
    const roleBadge = resolveRoleBadgeLabel({ roles: memberRoles, role: primaryCode, position }, t);
    const avatarKey = (isMine && currentUserAvatarKey)
        || message.senderAvatarKey
        || channelMember?.avatarKey
        || member?.avatarKey
        || null;
    return {
        name,
        email: channelMember?.email || member?.email || "",
        avatarKey,
        roleBadge,
        roleTone: resolveRoleTone(primaryCode, false),
        isMine,
    };
}

function TaskContext({ scope, workItemId, slug }) {
    const { t } = useLocale();
    const task = useToolsResource(scope, `/work-items/${workItemId}`);
    return (
        <section className={styles.drawerSection} aria-label={t("Channel context")}>
            <div className={styles.drawerHead}>
                <h3>
                    <CheckSquare size={15} aria-hidden="true" />
                    <span>{t("Linked work item")}</span>
                </h3>
            </div>
            <ToolsResource resource={task} label="work item">
                {(item) => item && (
                    <div className={styles.taskCard}>
                        <strong>{item.title}</strong>
                        <span className={styles.statusText}>{t(enumLabel(item.status))}</span>
                        {slug && (
                            <Link className={styles.taskLink} href={projectHref(slug, "backlog", { task: workItemId })}>
                                {t("Open in Backlog")}
                            </Link>
                        )}
                    </div>
                )}
            </ToolsResource>
        </section>
    );
}
