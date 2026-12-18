import { Ellipsis, Pencil, Send, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "../../appearance/LocaleProvider";
import { avatarInitials, avatarStyle } from "../../../lib/avatar";
import { findTaskMentions, taskCommentLimit } from "./task-comments";
import backlogStyles from "./ProjectBacklogTree.module.css";
import reviewStyles from "./TaskReviewControls.module.css";
import styles from "./TaskComments.module.css";

function CommentAvatar({ person }) {
    return (
        <span className={styles.avatar} style={avatarStyle(person)} aria-hidden="true">
            {avatarInitials(person.displayName || person.email || "?")}
        </span>
    );
}

function CommentForm({ label, submitLabel, members, onSave, composerId, composerField, replyingTo, editTarget, editBody,
    onEditBodyChange, onExitMode }) {
    const id = useId();
    const [draft, setDraft] = useState("");
    const body = editTarget ? editBody : draft;
    const setBody = editTarget ? onEditBodyChange : setDraft;
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [mention, setMention] = useState(null);
    const [activeOption, setActiveOption] = useState(0);
    const listId = `${id}-mentions`;
    const suggestions = mention ? members.filter(({ displayName, email }) =>
        [displayName, email].some((value) => value?.toLowerCase().includes(mention.query))).slice(0, 8) : [];
    const canSubmit = body.trim() && body.trim() !== editTarget?.originalBody;
    const sendLabel = pending ? "Sending…" : submitLabel;
    const modeId = editTarget ? `edit-${editTarget.id}` : replyingTo?.id;

    useEffect(() => {
        setError("");
        setMention(null);
    }, [modeId]);

    function updateMention(input) {
        const cursor = input.selectionStart;
        const match = members.length && cursor === input.selectionEnd
            && /(^|[\s([{])@([^\s()[\]{}<>]*)$/.exec(input.value.slice(0, cursor));
        setMention(match ? { start: match.index + match[1].length, end: cursor, query: match[2].toLowerCase() } : null);
        setActiveOption(0);
    }

    function insertMention(member) {
        const token = `@${member.email} `;
        const value = body.slice(0, mention.start) + token + body.slice(mention.end);
        if (value.length > taskCommentLimit) {
            setError("Enter a comment of up to 4,000 characters.");
            return;
        }
        const cursor = mention.start + token.length;
        setBody(value);
        setMention(null);
        setError("");
        requestAnimationFrame(() => {
            composerField.current?.focus();
            composerField.current?.setSelectionRange(cursor, cursor);
        });
    }

    function handleKeys(event) {
        if (event.nativeEvent.isComposing) return;
        if (!mention) {
            if (event.key === "Escape" && onExitMode) {
                event.preventDefault();
                event.stopPropagation();
                onExitMode();
            }
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setMention(null);
        } else if (suggestions.length && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
            event.preventDefault();
            if (event.key === "Enter") insertMention(suggestions[activeOption] ?? suggestions[0]);
            else {
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActiveOption((index) => (index + step + suggestions.length) % suggestions.length);
            }
        }
    }

    function resetDraft() {
        if (!editTarget) setDraft("");
        setMention(null);
    }

    async function submit(event) {
        event.preventDefault();
        if (pending || !canSubmit) return;
        setPending(true);
        setError("");
        try {
            const message = await onSave(body);
            if (message) setError(message);
            else resetDraft();
        } catch {
            setError("The comment could not be saved. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <form id={composerId} className={styles.composer} onSubmit={submit} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMention(null);
        }}>
            {modeId && <div id={`${id}-context`} role="status" className={styles.composerContext}>
                {editTarget ? "Editing comment" : <>Replying to <strong>{replyingTo.authorName}</strong></>}
            </div>}
            <div className={styles.composerInput}>
                <label htmlFor={id}>
                    <textarea id={id} ref={composerField} rows={1} required maxLength={taskCommentLimit} disabled={pending}
                        aria-label={label} placeholder={`${label}…`} aria-describedby={modeId ? `${id}-context` : undefined}
                        value={body} onChange={(event) => {
                            setBody(event.target.value);
                            updateMention(event.target);
                        }} onClick={(event) => updateMention(event.target)} onKeyDown={handleKeys}
                        aria-autocomplete={members.length ? "list" : undefined} aria-controls={mention ? listId : undefined}
                        aria-activedescendant={suggestions[activeOption] ? `${listId}-${activeOption}` : undefined} />
                </label>
                <button type="submit" className={styles.sendButton} disabled={pending || !canSubmit}
                    aria-label={sendLabel} title={sendLabel}>
                    <Send size={17} aria-hidden="true" />
                </button>
            </div>
            {mention && (
                <div className={styles.mentionSuggestions}>
                    <ul id={listId} role="listbox" aria-label="Mention project member">
                        {suggestions.map((member, index) => (
                            <li key={member.email} role="presentation">
                                <button type="button" role="option" id={`${listId}-${index}`}
                                    aria-selected={activeOption === index} onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => insertMention(member)}>
                                    <strong>{member.displayName || member.email}</strong>
                                    {member.displayName && <span>{member.email}</span>}
                                </button>
                            </li>
                        ))}
                    </ul>
                    {!suggestions.length && <p role="status">No matching members.</p>}
                </div>
            )}
            {error && <p className={reviewStyles.error} role="alert">{error}</p>}
        </form>
    );
}

function CommentBody({ body, mentions = [] }) {
    const names = new Map(mentions.map(({ email, name }) => [email, name]));
    const parts = [];
    let end = 0;
    for (const { 1: prefix, 2: token, index } of findTaskMentions(body)) {
        const name = names.get(token.slice(1).toLowerCase());
        if (!name) continue;
        const start = index + prefix.length;
        parts.push(body.slice(end, start), <strong className={styles.mention} key={start}>@{name}</strong>);
        end = start + token.length;
    }
    parts.push(body.slice(end));
    return <div className={styles.body}>{parts}</div>;
}

function CommentActions({ editing, onEdit, onDelete }) {
    const id = useId();
    const trigger = useRef(null);
    const cancel = useRef(null);
    const [confirming, setConfirming] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        if (confirming) cancel.current?.focus();
    }, [confirming]);

    async function deleteComment() {
        if (pending) return;
        setPending(true);
        setError("");
        try {
            const message = await onDelete();
            if (message) setError(message);
        } catch {
            setError("The comment could not be deleted. Try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <>
            <button ref={trigger} type="button" className={styles.commentMenuTrigger} popoverTarget={id}
                aria-label="More comment actions" data-editing={editing || undefined}>
                <Ellipsis size={16} aria-hidden="true" />
            </button>
            <div id={id} popover="auto" className={`${backlogStyles.itemOptionMenu} ${styles.commentMenu}`}
                data-confirming={confirming || undefined} role="group" aria-label="Comment actions"
                onToggle={(event) => {
                    if (event.newState === "closed") {
                        setConfirming(false);
                        setError("");
                    }
                }}>
                {confirming ? (
                    <div className={styles.deleteConfirmation} role="group" aria-label="Confirm delete comment">
                        <strong>Delete this comment?</strong>
                        {error && <span className={styles.deleteAction} role="alert">{error}</span>}
                        <div className={styles.deleteButtons}>
                            <button type="button" ref={cancel} disabled={pending} onClick={(event) => {
                                event.currentTarget.closest("[popover]").hidePopover();
                                trigger.current?.focus();
                            }}>Cancel</button>
                            <button type="button" className={styles.deleteAction} disabled={pending} onClick={deleteComment}>
                                {pending ? "Deleting…" : "Delete"}
                            </button>
                        </div>
                    </div>
                ) : (
                    <>
                        <button type="button" disabled={pending} onClick={(event) => {
                            event.currentTarget.closest("[popover]").hidePopover();
                            onEdit(trigger.current);
                        }}>
                            {editing ? "Cancel edit" : "Edit"} <Pencil size={14} aria-hidden="true" />
                        </button>
                        <button type="button" className={styles.deleteAction} disabled={pending} onClick={() => setConfirming(true)}>
                            Delete <Trash2 size={14} aria-hidden="true" />
                        </button>
                    </>
                )}
            </div>
        </>
    );
}

export default function TaskComments({ comments = [], authorEmail, mentionMembers, onSave }) {
    const { t, formatDateTime } = useLocale();
    const [editor, setEditor] = useState(null);
    const [editBody, setEditBody] = useState("");
    const [replyTarget, setReplyTarget] = useState(null);
    const composerId = useId();
    const composerField = useRef(null);
    const threads = new Map();
    for (const comment of comments) {
        const parentKey = comment.replyTo ?? null;
        const list = threads.get(parentKey);
        if (list) list.push(comment);
        else threads.set(parentKey, [comment]);
    }

    useEffect(() => {
        const isAvailable = (id) => comments.some((comment) => comment.id === id && !comment.deletedAt);
        if (editor && !isAvailable(editor.id)) setEditor(null);
        if (replyTarget && !isAvailable(replyTarget.id)) setReplyTarget(null);
    }, [comments, editor, replyTarget]);

    function closeEditor(target) {
        if (target.trigger.matches('[data-editing="true"]')) target.trigger.focus();
        setEditor((current) => current === target ? null : current);
    }

    async function saveComment(body) {
        const values = editor
            ? { body, commentId: editor.id, originalBody: editor.originalBody }
            : { body, replyTo: replyTarget?.id };
        const error = await onSave(values);
        if (error) return error;
        if (editor) closeEditor(editor);
        else setReplyTarget((current) => current === replyTarget ? null : current);
    }

    function editInComposer(trigger, comment) {
        if (composerField.current?.disabled) return;
        if (editor?.id === comment.id) {
            closeEditor(editor);
            return;
        }
        setReplyTarget(null);
        setEditBody(comment.body);
        setEditor({ id: comment.id, originalBody: comment.body, trigger });
        composerField.current?.focus();
    }

    function renderComment(comment) {
        const replies = !comment.replyTo && threads.get(comment.id);
        const replyList = replies && (
            <ul className={styles.replies} aria-label="Replies">{replies.map(renderComment)}</ul>
        );
        if (comment.deletedAt) {
            return (
                <li className={styles.comment} key={comment.id}>
                    <span className={styles.deletedComment}>Comment deleted.</span>
                    {replyList}
                </li>
            );
        }

        const canReply = onSave && !comment.replyTo;
        const canEdit = onSave && comment.authorEmail === authorEmail;
        return (
            <li className={styles.comment} key={comment.id}>
                <CommentAvatar person={{ displayName: comment.authorName, email: comment.authorEmail }} />
                <div className={styles.commentHeader}>
                    <div className={styles.meta}>
                        <strong>{comment.authorName}</strong>
                        <time dateTime={comment.createdAt}>{formatDateTime(comment.createdAt)}</time>
                        {comment.editedAt && <span>{t("Edited")}</span>}
                    </div>
                    {canEdit && <CommentActions editing={editor?.id === comment.id}
                        onEdit={(trigger) => editInComposer(trigger, comment)}
                        onDelete={() => onSave({ deleteCommentId: comment.id })} />}
                </div>
                <CommentBody body={comment.body} mentions={comment.mentions} />
                {canReply && (
                    <div className={styles.actions}>
                        <button type="button" aria-pressed={replyTarget?.id === comment.id} aria-controls={composerId}
                            onClick={() => {
                                if (composerField.current?.disabled) return;
                                setEditor(null);
                                if (replyTarget?.id === comment.id) setReplyTarget(null);
                                else {
                                    setReplyTarget(comment);
                                    composerField.current?.focus();
                                }
                            }}>Reply</button>
                    </div>
                )}
                {replyList}
            </li>
        );
    }

    return (
        <div className={styles.comments}>
            {comments.length > 0 && <ul className={styles.threads} aria-label="Task comments">{threads.get(null)?.map(renderComment)}</ul>}
            {onSave && <CommentForm label={editor ? "Edit comment" : replyTarget ? "Write a reply" : "Write a comment"}
                submitLabel={editor ? "Save changes" : replyTarget ? "Post reply" : "Post comment"} members={mentionMembers}
                editTarget={editor} editBody={editBody} onEditBodyChange={setEditBody}
                composerId={composerId} composerField={composerField} replyingTo={replyTarget}
                onExitMode={editor ? () => closeEditor(editor) : replyTarget ? () => setReplyTarget(null) : undefined}
                onSave={saveComment} />}
        </div>
    );
}
