"use client";

import { useState } from "react";
import { Download, FileText, Paperclip, RefreshCw, X } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import {
    directChatFileProblem,
    downloadChatFileDirect,
    uploadChatFileDirect,
} from "./chat-files.js";
import { ToolsActionError, ToolsResource, useToolsAction, useToolsResource } from "./tools-ui";
import { FilePreviewButton } from "./FilePreview";
import { saveReportDownload } from "./tools-api";
import styles from "./ProjectChat.module.css";

export default function ChatMessageFiles({ scope, messageId, canAttach, onClose, onUploaded, onPreview }) {
    const { t } = useLocale();
    const [file, setFile] = useState(null);
    const [fileInput, setFileInput] = useState(0);
    const [phase, setPhase] = useState("");
    const [notice, setNotice] = useState("");
    const action = useToolsAction();
    const files = useToolsResource(scope, `/attachments/chat-messages/${encodeURIComponent(messageId)}`);
    const fileProblem = file ? directChatFileProblem(file) : null;
    const accessDenied = [401, 403, 404].includes(files.error?.status);

    function attach(event) {
        event.preventDefault();
        if (!file || fileProblem) return;
        setNotice("");
        setPhase("Uploading file…");
        action.run(
            (signal) => uploadChatFileDirect({ scope, messageId, file, signal }),
            () => {
                setFile(null);
                setFileInput((value) => value + 1);
                setNotice("File attached.");
                files.refresh();
                onUploaded?.();
            },
            (error) => {
                if (error.code === "ATTACHMENT_NOT_CLEAN") {
                    setNotice("This attachment was rejected. Choose another file.");
                    files.refresh();
                }
            },
        );
    }

    function download(attachment) {
        setPhase("Preparing download…");
        setNotice("");
        action.run(
            (signal) => downloadChatFileDirect({ scope, file: attachment, signal }),
            (download) => {
                saveReportDownload(download);
                setNotice("Download started.");
            },
        );
    }

    return (
        <section className={styles.filesSheet} aria-label={t("Message attachments")}>
            <div className={styles.filesSheetHead}>
                <div className={styles.filesSheetTitle}>
                    <Paperclip size={15} aria-hidden="true" />
                    <h3>{t("Message attachments")}</h3>
                </div>
                <div className={styles.filesSheetActions}>
                    <button
                        className={styles.iconBtn}
                        aria-label={t("Refresh message attachments")}
                        type="button"
                        disabled={action.pending}
                        onClick={files.refresh}
                    >
                        <RefreshCw size={14} aria-hidden="true" />
                    </button>
                    <button
                        className={styles.iconBtn}
                        aria-label={t("Close attachments")}
                        type="button"
                        disabled={action.pending}
                        onClick={onClose}
                    >
                        <X size={15} aria-hidden="true" />
                    </button>
                </div>
            </div>

            <ToolsResource resource={files} label="message attachments">
                {(rows) => rows?.length ? (
                    <ul className={styles.filesSheetList}>
                        {rows.map((attachment) => (
                            <li key={attachment.id} className={styles.filesSheetItem}>
                                <FilePreviewButton file={attachment} onPreview={onPreview} />
                                {attachment.scanStatus === "CLEAN" ? (
                                    <button
                                        type="button"
                                        className={styles.ghostBtn}
                                        disabled={action.pending}
                                        onClick={() => download(attachment)}
                                    >
                                        <Download size={14} aria-hidden="true" />
                                        <span>{t("Download")}</span>
                                    </button>
                                ) : (
                                    <span className={styles.fileStatusTag}>
                                        {t(attachment.scanStatus === "REJECTED" ? "Rejected" : "Awaiting confirmation")}
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className={styles.mutedLine}>
                        <FileText size={14} aria-hidden="true" />
                        <span>{t("No files attached.")}</span>
                    </p>
                )}
            </ToolsResource>

            {canAttach && files.data && !accessDenied && (
                <form onSubmit={attach} className={styles.filesUploadRow}>
                    <label className={styles.filePickerLabel}>
                        <span>{t("Choose a file")}</span>
                        <input
                            key={fileInput}
                            type="file"
                            disabled={action.pending}
                            onChange={(event) => {
                                action.clear();
                                setNotice("");
                                setFile(event.target.files?.[0] ?? null);
                            }}
                        />
                    </label>
                    <button
                        type="submit"
                        className={styles.primaryBtn}
                        disabled={action.pending || !file || Boolean(fileProblem)}
                    >
                        <Paperclip size={14} aria-hidden="true" />
                        <span>{t(action.pending ? "Uploading…" : "Attach file")}</span>
                    </button>
                </form>
            )}

            {fileProblem && <p className={styles.inlineAlert} role="alert">{t(fileProblem)}</p>}
            <ToolsActionError
                error={action.error}
                fallback="The file transfer could not be completed. Try again."
            />
            {(action.pending ? phase : notice) && (
                <p className={styles.statusText} role="status">{t(action.pending ? phase : notice)}</p>
            )}
        </section>
    );
}
