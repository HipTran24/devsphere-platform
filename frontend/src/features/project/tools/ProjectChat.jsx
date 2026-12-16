"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import Link from "next/link";
import useChatRealtime from "./useChatRealtime";
import ChatMessageFiles from "./ChatMessageFiles";
import { Hash, MessageSquare, Plus, RefreshCw, Send, X } from "lucide-react";
import EmptyState from "../../../components/ui/EmptyState";
import { projectHref } from "../project-routes";
import {
    CHANNEL_PAGE_SIZE, displayDate, enumLabel, mergeMessages, projectToolsAccess, projectToolsPath, toolsPost,
} from "./tools-api.js";
import {
    ToolsActionError, ToolsDenied, ToolsHeading, ToolsResource, useToolsAction, useToolsResource,
} from "./tools-ui";
import styles from "./Tools.module.css";

const DEFAULT_CHANNEL_NAMES = {
    PROJECT: "Project discussion",
    TEAM: "Team discussion",
    TASK: "Task discussion",
    CLIENT_PM: "Client and PM",
};

export default function ProjectChat(props) {
    const access = projectToolsAccess(props.roles, props.workspaceId, props.projectId, props.userId);
    const hasClientRole = props.roles.includes("CLIENT");
    const clientOnly = !access.read && hasClientRole;
    const chatWrite = props.roles.some((role) => ["PM", "DEVELOPER", "PO", "QA", "BA", "SCRUM_MASTER"].includes(role));
    if (!access.read && !clientOnly) return <ToolsDenied />;
    return (
        <Chat key={JSON.stringify([access.key, props.requestedChannel])} scope={projectToolsPath(props.workspaceId, props.projectId)} access={access} chatWrite={chatWrite} hasClientRole={hasClientRole}
            clientOnly={clientOnly} userId={props.userId} members={clientOnly ? [] : props.members ?? []}
            requestedChannel={props.requestedChannel} slug={props.slug} />
    );
}

function Chat({ scope, access, clientOnly, chatWrite, hasClientRole, userId, members, requestedChannel, slug }) {
    const [selected, setSelected] = useState(null);
    const [create, setCreate] = useState(false);
    const channels = useToolsResource(scope, "/chat/channels");
    const visible = (channels.data ?? []).filter((channel) => !clientOnly || channel.type === "CLIENT_PM");
    const target = selected ?? requestedChannel;
    const current = target ? visible.find((channel) => channel.id === target) : visible[0];
    const Layout = clientOnly ? "section" : "main";

    return (
        <Layout className={styles.tools} {...(!clientOnly && { id: "main-content", tabIndex: -1 })}>
            <ToolsHeading title="Project chat" actions={chatWrite && !create && channels.data && (
                <button className={styles.primary} type="button" onClick={() => setCreate(true)}><Plus size={16} /> New channel</button>
            )} />
            {create && chatWrite && <ChannelForm scope={scope} canManage={access.manage} onCancel={() => setCreate(false)}
                onSuccess={(result) => { setSelected(result.id); setCreate(false); channels.refresh(); }} />}
            <ToolsResource resource={channels} label="chat channels">
                {() => visible.length || target ? (
                    <div className={styles.chatLayout}>
                        <aside className={styles.channels} aria-label="Chat channels">
                            <div className={styles.sectionHeading}><h2>Channels</h2><button type="button" className={styles.iconButton} onClick={channels.refresh} aria-label="Refresh channels"><RefreshCw size={16} /></button></div>
                            <ul>
                                {visible.map((channel) => (
                                    <li key={channel.id}>
                                        <button aria-pressed={channel.id === current?.id} type="button" onClick={() => setSelected(channel.id)}>
                                            <Hash size={16} aria-hidden="true" /><span>{channelName(channel)}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </aside>
                        {current ? <Conversation key={current.id} scope={scope} channel={current} userId={userId}
                            canWrite={(current.type === "CLIENT_PM" ? hasClientRole || access.manage : chatWrite) && !current.archivedAt}
                            canManageMembers={(access.manage || (chatWrite && current.type !== "CLIENT_PM")) && !current.archivedAt}
                            fileAccess={access.read && current.type !== "CLIENT_PM"} members={members} />
                            : <EmptyState compact title="Channel unavailable" description={visible.length
                                ? "Choose an available channel to continue." : "Your account has no available channels in this project."} />}
                        {!clientOnly && current?.workItemId && <TaskContext key={current.workItemId} scope={scope} workItemId={current.workItemId} slug={slug} />}
                    </div>
                ) : (
                    <EmptyState compact icon={MessageSquare} title="No channels yet" description={access.contribute
                        ? "Create a channel or ask a project member to add you to an existing one."
                        : "Channels appear here when a project member adds you."} />
                )}
            </ToolsResource>
        </Layout>
    );
}

function channelName(channel) {
    return channel.name?.trim() || DEFAULT_CHANNEL_NAMES[channel.type] || "Conversation";
}

function ChannelForm({ scope, canManage, onCancel, onSuccess }) {
    const [type, setType] = useState("PROJECT");
    const workItems = useToolsResource(scope, type === "TASK" ? "/work-items" : null);
    const action = useToolsAction();

    function create(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        action.run((signal) => toolsPost(scope, "/chat/channels", {
            type,
            name: String(fields.get("name")).trim(),
            workItemId: type === "TASK" ? fields.get("workItemId") : null,
        }, signal), onSuccess);
    }

    return (
        <form className={styles.form} onSubmit={create}>
            <h2>New channel</h2>
            <div className={styles.formGrid}>
                <label>Channel name<input name="name" maxLength={120} pattern=".*\S.*" required /></label>
                <label>Channel type
                    <select value={type} onChange={(event) => setType(event.target.value)}>
                        <option value="PROJECT">Project</option><option value="TEAM">Team</option><option value="TASK">Work item</option>
                        {canManage && <option value="CLIENT_PM">Client and PM</option>}
                    </select>
                </label>
                {type === "TASK" && (
                    <ToolsResource resource={workItems} label="work items">
                        {(rows) => rows?.length ? (
                            <label>Work item<select name="workItemId" required defaultValue="">
                                <option value="" disabled>Choose a work item</option>
                                {rows.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                            </select></label>
                        ) : <p>Add a work item before creating a task channel.</p>}
                    </ToolsResource>
                )}
            </div>
            <ToolsActionError error={action.error} fallback="Could not create this channel. Refresh channels before trying again." />
            <div className={styles.actions}>
                <button type="submit" className={styles.primary} disabled={action.pending || (type === "TASK" && !workItems.data?.length)}>{action.pending ? "Creating…" : "Create channel"}</button>
                <button type="button" disabled={action.pending} onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}

function Conversation({ scope, channel, userId, canWrite, canManageMembers, fileAccess, members }) {
    const { t } = useLocale();
    const path = `/chat/channels/${channel.id}`;
    const [generation, setGeneration] = useState(0);
    const [sent, setSent] = useState([]);
    const [draft, setDraft] = useState("");
    const composer = useRef(null);
    const [reply, setReply] = useState(null);
    const [filesFor, setFilesFor] = useState(null);
    const [adding, setAdding] = useState(false);
    const [canReadMessages, setCanReadMessages] = useState(false);
    const action = useToolsAction();
    const [frozen, setFrozen] = useState(null);
    const invalidate = useCallback(() => setGeneration((value) => value + 1), []);
    const markReadable = useCallback(() => setCanReadMessages(true), []);
    const deny = useCallback((error) => {
        setFrozen(error); setSent([]); setDraft(""); setReply(null); setFilesFor(null); setAdding(false); setCanReadMessages(false);
    }, []);
    const realtime = useChatRealtime({ scope, channelId: channel.id, userId, enabled: !frozen && !channel.archivedAt,
        onInvalidate: invalidate, onDenied: deny });

    function send(event) {
        event.preventDefault();
        if (frozen || !canReadMessages || !canWrite || !draft.trim()) return;
        action.run((signal) => toolsPost(scope, `${path}/messages`, {
            body: draft.trim(), mentions: [], replyToId: reply?.id ?? null,
        }, signal), (message) => {
            setDraft("");
            setReply(null);
            setSent((previous) => mergeMessages(previous, [message]));
        }, (error) => {
            if ([401, 403, 404].includes(error.status)) deny(error);
        });
    }

    if (frozen) return <section className={styles.conversation} aria-label={channelName(channel)}>
        <h2>{channelName(channel)}</h2><ToolsActionError error={frozen} fallback="Channel access is no longer available." />
        <p className={styles.readOnly}>This conversation is paused. Reload the page to check your access.</p>
    </section>;

    return (
        <section className={styles.conversation} aria-label={channelName(channel)}>
            <header className={styles.sectionHeading}>
                <div><h2>{channelName(channel)}</h2><p>{enumLabel(channel.type)} channel{channel.archivedAt && " · Archived"}</p></div>
                <div className={styles.actions}>
                    {canManageMembers && members.length > 0 && <button type="button" onClick={() => setAdding((open) => !open)} aria-expanded={adding}>{adding ? "Close member form" : "Add member"}</button>}
                    <button aria-label="Refresh messages" className={styles.iconButton} type="button" disabled={action.pending} onClick={() => {
                        setGeneration((value) => value + 1); realtime.reconnect();
                    }}><RefreshCw size={17} /></button>
                </div>
            </header>
            {realtime.status && <p className={styles.notice} role="status">{t(({
                connecting: "Connecting live updates…", connected: "Live updates connected", reconnecting: "Reconnecting live updates…",
                offline: "Checking for new messages periodically.",
            })[realtime.status])}</p>}
            {adding && canManageMembers && <AddMember scope={scope} path={path} channel={channel} userId={userId} members={members} />}
            <MessageStream key={generation} scope={scope} path={path} userId={userId} members={members} sent={sent}
                onReply={canWrite ? setReply : null} onDenied={deny} onReadable={markReadable}
                onFiles={fileAccess ? setFilesFor : null} />
            {fileAccess && filesFor && (
                <ChatMessageFiles key={filesFor.id} scope={scope} messageId={filesFor.id}
                    canAttach={canWrite && filesFor.senderKind === "USER" && filesFor.senderId === userId}
                    onClose={() => setFilesFor(null)} />
            )}
                {canReadMessages && (canWrite ? (
                    <form className={styles.composer} onSubmit={send}>
                        {reply && (
                            <div className={styles.reply}>
                                <span>Replying to {authorName(reply, userId, members)}</span>
                                <button aria-label="Cancel reply" className={styles.iconButton} disabled={action.pending} type="button" onClick={() => setReply(null)}><X size={16} /></button>
                            </div>
                        )}
                        <div className={styles.actions}>
                            <label htmlFor="project-message">Message</label>
                            {channel.type !== "CLIENT_PM" && <button type="button" disabled={action.pending} onClick={() => {
                                setDraft((body) => /(?:^|[^\w.])@projectai(?![\w-])/i.test(body) ? body : "@ProjectAI " + body);
                                composer.current?.focus();
                            }}>Mention ProjectAI</button>}
                        </div>
                        <div className={styles.composeRow}>
                            <textarea ref={composer} id="project-message" rows={2} required value={draft} onChange={(event) => setDraft(event.target.value)} disabled={action.pending} />
                            <button type="submit" className={styles.primary} disabled={action.pending || !draft.trim()}><Send size={15} /> {action.pending ? "Sending…" : "Send"}</button>
                        </div>
                        <span className={styles.notice} aria-live="polite">{sent.length > 0 && !draft && "Message sent."}</span>
                    </form>
                ) : <p className={styles.readOnly}>{channel.archivedAt ? "This channel is archived." : "You have read-only access."}</p>)}
            <ToolsActionError error={action.error} fallback="Could not confirm delivery. Refresh messages before sending again." />
        </section>
    );
}

function AddMember({ scope, path, channel, userId, members }) {
    const [notice, setNotice] = useState("");
    const action = useToolsAction();
    const candidates = members.filter((member) => {
        if (!member.userId || member.userId === userId || (member.status && member.status !== "ACTIVE")) return false;
        const roles = member.roles ?? [];
        return channel.type === "CLIENT_PM" ? roles.some((role) => role === "CLIENT" || role === "PM")
            : roles.some((role) => ["PM", "DEVELOPER", "VIEWER", "PO", "QA", "BA", "SCRUM_MASTER"].includes(role));
    });

    function add(event) {
        event.preventDefault();
        setNotice("");
        const fields = new FormData(event.currentTarget);
        action.run((signal) => toolsPost(scope, `${path}/members`, { userId: fields.get("member") }, signal), () => setNotice("Channel member added."));
    }

    return (
        <form className={styles.addMember} onSubmit={add}>
            {candidates.length ? (
                <div className={styles.actions}>
                    <label className={styles.inlineField}>Project member
                        <select name="member" required defaultValue="">
                            <option value="" disabled>Choose a member</option>
                            {candidates.map((member) => <option key={member.userId} value={member.userId}>{memberName(member)}</option>)}
                        </select>
                    </label>
                    <button type="submit" disabled={action.pending}>{action.pending ? "Adding…" : "Add to channel"}</button>
                </div>
            ) : <p>No eligible project members are available to add.</p>}
            <ToolsActionError error={action.error} fallback="Could not add this member." />
            <p className={styles.notice} role="status">{notice}</p>
        </form>
    );
}

const MessageStream = memo(function MessageStream({ scope, path, userId, members, sent, onReply, onDenied, onReadable, onFiles }) {
    const [history, setHistory] = useState({ page: 0, messages: [] });
    const page = useToolsResource(scope, `${path}/messages?page=${history.page}&size=${CHANNEL_PAGE_SIZE}&sort=sentAt,desc`,
        history.page > 0 ? { interval: 0 } : undefined);
    const accessLost = [401, 403, 404].includes(page.error?.status);
    useEffect(() => {
        if (accessLost) onDenied(page.error);
        else if (page.data) onReadable();
    }, [accessLost, page.data, page.error, onDenied, onReadable]);
    const merged = accessLost ? [] : mergeMessages(history.messages, sent, page.data ?? []);
    const messagesById = new Map(merged.map((message) => [message.id, message]));

    return (
        <>
            <div className={styles.messages} role="region" aria-label="Channel messages" tabIndex={0}>
                {merged.length > 0 && (
                    <ol className={styles.messageList}>
                        {merged.map((message) => {
                            const parent = messagesById.get(message.replyToId);
                            const author = authorName(message, userId, members);
                            return (
                                <li key={message.id} data-mine={message.senderId === userId}>
                                    <span className={styles.messageAvatar} aria-hidden="true">{author.charAt(0).toUpperCase()}</span>
                                    <div>
                                        <div className={styles.messageMeta}><strong>{author}</strong><time dateTime={message.sentAt}>{displayDate(message.sentAt)}</time></div>
                                        {message.replyToId && <p className={styles.replyQuote}>{parent && !parent.deletedAt ? `Reply to ${authorName(parent, userId, members)}` : "Reply to another message"}</p>}
                                        <p className={styles.messageText}>{message.deletedAt ? "Message removed" : message.body}</p>
                                        {!message.deletedAt && (
                                            <div className={styles.actions}>
                                                {onReply && <button className={styles.textButton} type="button" onClick={() => onReply(message)}>Reply</button>}
                                                {onFiles && <button className={styles.textButton} type="button" onClick={() => onFiles(message)}>Files</button>}
                                            </div>
                                        )}
                                    </div>
                                </li>
                            );
                        })}
                    </ol>
                )}
                <ToolsResource resource={page} label="messages">
                    {(rows) => rows?.length === CHANNEL_PAGE_SIZE ? (
                        <button type="button" onClick={() => setHistory({ page: history.page + 1, messages: mergeMessages(history.messages, rows) })}>Load older messages</button>
                    ) : !merged.length && <EmptyState compact title="No messages yet" description={onReply ? "Send the first message in this channel." : "Messages will appear here."} />}
                </ToolsResource>
            </div>
        </>
    );
});

function memberName(member) {
    return member.displayName || member.name || member.email || `Project member ${member.userId.slice(0, 8)}`;
}

function authorName(message, userId, members) {
    if (message.senderKind === "AI") return "ProjectAI";
    if (message.senderKind === "SYSTEM") return "System";
    if (message.senderId === userId) return "You";
    const member = members.find((entry) => entry.userId === message.senderId);
    return member ? memberName(member) : message.senderId ? `Project member ${message.senderId.slice(0, 8)}` : "Project member";
}

function TaskContext({ scope, workItemId, slug }) {
    const task = useToolsResource(scope, `/work-items/${workItemId}`);
    return <aside className={styles.taskContext} aria-label="Channel context">
        <h2>Linked work item</h2>
        <ToolsResource resource={task} label="work item">
            {(item) => item && <><p>{item.title}</p><p>{enumLabel(item.status)}</p>
                {slug && <Link href={projectHref(slug, "backlog", { task: workItemId })}>Open in Backlog</Link>}</>}
        </ToolsResource>
    </aside>;
}
