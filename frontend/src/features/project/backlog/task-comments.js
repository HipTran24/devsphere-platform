import { projectMemberRole } from "../../workspace-home/demo-workspaces.js";
import { usesTaskReview } from "./task-review.js";

export const taskCommentLimit = 4000;

export function taskMentionMembers(project, members) {
    return members.filter((member) => member.status === "ACTIVE" && member.email
        && ["PM", "Developer"].includes(projectMemberRole(project, member)));
}

export function findTaskMentions(body) {
    return body.matchAll(/(^|[\s([{])(@[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+)(?![\w@-])/g);
}

function removeTaskComment(item, comments, commentId, authorEmail) {
    const comment = comments.find(({ id }) => id === commentId);
    if (!comment || comment.deletedAt) return { error: "This comment is no longer available." };
    if (comment.authorEmail !== authorEmail) return { error: "You can only delete your own comments." };

    if (comments.some(({ replyTo }) => replyTo === commentId)) {
        const marker = { id: commentId, deletedAt: new Date().toISOString() };
        return { item: { ...item, comments: comments.map((entry) => entry === comment ? marker : entry) } };
    }

    const remaining = comments.filter((entry) => entry !== comment);
    const parent = comment.replyTo && remaining.find(({ id }) => id === comment.replyTo);
    const removeMarker = parent?.deletedAt && !remaining.some(({ replyTo }) => replyTo === parent.id);
    return { item: { ...item, comments: removeMarker ? remaining.filter((entry) => entry !== parent) : remaining } };
}

export function applyTaskComment(item, author, values, mentionMembers = []) {
    if (!usesTaskReview(item) || !author) return { error: "You can’t comment on this work item." };
    const comments = item.comments ?? [];
    if (values.deleteCommentId) {
        return removeTaskComment(item, comments, values.deleteCommentId, author.email);
    }

    const body = values.body?.trim();
    if (!body || body.length > taskCommentLimit) return { error: "Enter a comment of up to 4,000 characters." };

    const now = new Date().toISOString();
    const comment = values.commentId && comments.find(({ id }) => id === values.commentId);
    if (values.commentId) {
        if (!comment || comment.deletedAt) return { error: "This comment is no longer available." };
        if (comment.authorEmail !== author.email) return { error: "You can only edit your own comments." };
        if (comment.body !== values.originalBody) return { error: "This comment changed. Reopen the editor to try again." };
        if (body === comment.body) return { item };
    }

    const replyTo = comment ? comment.replyTo : values.replyTo ?? null;
    if (!comment && replyTo && !comments.some(({ id, replyTo: parent, deletedAt }) => id === replyTo && !parent && !deletedAt)) {
        return { error: "This comment is no longer available for replies." };
    }
    const available = new Map(mentionMembers.map(({ email, displayName }) => [email.toLowerCase(), displayName || email]));
    const previous = new Map((comment?.mentions ?? []).map(({ email, name }) => [email, name]));
    const addresses = new Set([...findTaskMentions(body)].map(([, , token]) => token.slice(1).toLowerCase()));
    const mentions = [...addresses].filter((email) => available.has(email) || previous.has(email))
        .map((email) => ({ email, name: available.get(email) ?? previous.get(email) }));
    const recipients = mentions.filter(({ email }) => email !== author.email && available.has(email) && !previous.has(email))
        .map(({ email }) => email);
    const updated = comment ? { ...comment, body, mentions, editedAt: now } : {
        id: crypto.randomUUID(), authorEmail: author.email, authorName: author.displayName,
        body, mentions, replyTo, createdAt: now,
    };
    return {
        item: { ...item, comments: comment ? comments.map((entry) => entry === comment ? updated : entry) : [...comments, updated] },
        recipients, at: now,
    };
}
