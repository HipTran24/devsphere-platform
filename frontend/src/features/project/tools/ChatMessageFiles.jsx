"use client";

import { useState } from "react";
import { Download, Paperclip, RefreshCw } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import { CHAT_FILE_ACCEPT, chatFileProblem, confirmChatFile, downloadChatFile, uploadChatFile } from "./chat-files.js";
import { ToolsActionError, ToolsResource, useToolsAction, useToolsResource } from "./tools-ui";
import styles from "./Tools.module.css";

export default function ChatMessageFiles({ scope, messageId, canAttach, onClose }) {
    const { t } = useLocale();
    const [file, setFile] = useState(null);
    const [pendingId, setPendingId] = useState(null);
    const [fileInput, setFileInput] = useState(0);
    const [phase, setPhase] = useState("");
    const [notice, setNotice] = useState("");
    const action = useToolsAction();
    const files = useToolsResource(scope, `/attachments/chat-messages/${encodeURIComponent(messageId)}`);
    const [, , , , workspaceId, , projectId] = scope.split("/");
    const fileProblem = file ? chatFileProblem(file) : null;
    const accessDenied = [401, 403, 404].includes(files.error?.status);

    function attach(event) {
        event.preventDefault();
        if ((!file || fileProblem) && !pendingId) return;
        setNotice("");
        action.run(async (signal) => {
            const id = pendingId ?? await uploadChatFile({
                scope, workspaceId, projectId, messageId, file, signal, onPhase: setPhase,
            });
            signal.throwIfAborted();
            setPendingId(id);
            setPhase("Confirming upload…");
            const confirmed = await confirmChatFile(scope, id, signal);
            if (confirmed?.id !== id || confirmed.scanStatus !== "CLEAN") {
                throw new Error("The upload is still awaiting confirmation.");
            }
        }, () => {
            setFile(null);
            setPendingId(null);
            setFileInput((value) => value + 1);
            setNotice("File attached.");
            files.refresh();
        }, (error) => {
            if (error.code === "ATTACHMENT_NOT_CLEAN") {
                setNotice("This attachment was rejected. Choose another file.");
                files.refresh();
            }
            if (error.code === "STORAGE_OBJECT_MISSING") {
                setPendingId(null);
                setNotice("Storage could not find the uploaded file. Upload the file again.");
            }
        });
    }

    function download(attachment) {
        setPhase("Preparing download…");
        setNotice("");
        action.run((signal) => downloadChatFile({ scope, workspaceId, projectId, file: attachment, signal }), ({ blob, filename }) => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = filename;
            link.referrerPolicy = "no-referrer";
            document.body.append(link);
            try {
                link.click();
                setNotice("Download started.");
            } finally {
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
        });
    }

    const retryableConfirmation = action.error?.code !== "ATTACHMENT_NOT_CLEAN" && ![401, 403, 404].includes(action.error?.status);
    return (
        <section className={styles.chatFiles} aria-label={t("Message attachments")}>
            <div className={styles.actions}>
                <h3>{t("Message attachments")}</h3>
                <button className={styles.iconButton} aria-label={t("Refresh message attachments")} type="button" disabled={action.pending} onClick={files.refresh}>
                    <RefreshCw size={15} aria-hidden="true" />
                </button>
                <button type="button" disabled={action.pending} onClick={onClose}>{t("Close attachments")}</button>
            </div>
            <ToolsResource resource={files} label="message attachments">
                {(rows) => rows?.length ? (
                    <ul className={styles.chatFileList}>{rows.map((attachment) => (
                        <li key={attachment.id}>
                            <span>{attachment.filename}</span>
                            {attachment.scanStatus === "CLEAN" ? (
                                <button type="button" disabled={action.pending} onClick={() => download(attachment)}>
                                    <Download size={15} aria-hidden="true" /> {t("Download")}
                                </button>
                            ) : (
                                <span>{t(attachment.scanStatus === "REJECTED" ? "Rejected" : "Awaiting confirmation")}</span>
                            )}
                        </li>
                    ))}</ul>
                ) : <p>{t("No files attached.")}</p>}
            </ToolsResource>
            {canAttach && files.data && !accessDenied && (
                <form onSubmit={attach} className={styles.attachForm}>
                    {!pendingId && <label>{t("Choose a file")}
                        <input key={fileInput} type="file" disabled={action.pending} accept={CHAT_FILE_ACCEPT} onChange={(event) => {
                            action.clear();
                            setNotice("");
                            setFile(event.target.files?.[0] ?? null);
                        }} />
                    </label>}
                    {file && pendingId && <span className={styles.attachmentName}>{file.name}</span>}
                    {fileProblem && <p className={styles.error} role="alert">{t(fileProblem)}</p>}
                    <div className={styles.actions}>
                        <button type="submit" disabled={action.pending || (pendingId ? !retryableConfirmation : !file || Boolean(fileProblem))}>
                            <Paperclip size={15} aria-hidden="true" /> {t(pendingId ? "Retry confirmation" : "Attach file")}
                        </button>
                        {pendingId && !action.pending && <button type="button" onClick={() => { setPendingId(null); setFile(null); action.clear(); }}>{t("Choose another file")}</button>}
                    </div>
                </form>
            )}
            <ToolsActionError error={action.error} fallback={pendingId
                ? "The upload finished, but confirmation is unavailable. Retry confirmation."
                : "The file transfer could not be completed. Check that file storage is configured and try again."} />
            <p className={styles.notice} role="status">{t(action.pending ? phase : notice)}</p>
        </section>
    );
}
