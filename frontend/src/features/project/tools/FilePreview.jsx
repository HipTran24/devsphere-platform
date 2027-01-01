"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, BookOpen, Code2, Download, FileText, LoaderCircle, Maximize2, Minimize2, X } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import AiMarkdown from "../ai/AiMarkdown";
import { downloadChatFileDirect, fileExtensionLabel, formatFileSize } from "./chat-files";
import { previewType, readPreview } from "./file-preview";
import { saveReportDownload } from "./tools-api";
import { ToolsActionError, useToolsAction } from "./tools-ui";
import chat from "./ProjectChat.module.css";
import styles from "./FilePreview.module.css";

export function FilePreviewButton({ file, onPreview, children }) {
    const { t, locale } = useLocale();
    const details = children ?? <>
        <span className={chat.fileExtBadge} aria-hidden="true">{fileExtensionLabel(file.filename)}</span>
        <span className={chat.fileCardInfo}>
            <span className={chat.fileCardName} title={file.filename}>{file.filename}</span>
            <span className={chat.fileCardMeta}>{formatFileSize(file.fileSize, locale)}</span>
        </span>
    </>;
    if (file.scanStatus !== "CLEAN") return details;
    return (
        <button type="button" className={styles.trigger} aria-haspopup="dialog"
            aria-label={t("Preview {name}", { name: file.filename })} onClick={() => onPreview(file)}>
            {details}
        </button>
    );
}

export default function FilePreview({ scope, file, onClose }) {
    const { t, locale } = useLocale();
    const dialog = useRef(null);
    const action = useToolsAction();
    const [expanded, setExpanded] = useState(false);
    const [source, setSource] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [preview, setPreview] = useState(null);
    const type = previewType(file);
    const label = t("Preview {name}", { name: file.filename });
    const resizeLabel = t(expanded ? "Collapse preview" : "Expand preview");

    useLayoutEffect(() => {
        const element = dialog.current;
        const opener = document.activeElement;
        element.showModal();
        return () => {
            element.close();
            if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);

    useEffect(() => {
        if (!type) return;
        const controller = new AbortController();
        const { signal } = controller;
        let objectUrl;
        async function load() {
            try {
                const download = await downloadChatFileDirect({ scope, file, signal });
                signal.throwIfAborted();
                const result = await readPreview(download.blob, type);
                if (signal.aborted) {
                    if (result.url) URL.revokeObjectURL(result.url);
                    return;
                }
                objectUrl = result.url;
                setPreview({ ...result, download });
            } catch {
                if (!signal.aborted) setPreview({ error: true });
            }
        }
        load();
        return () => {
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [scope, file, type, attempt]);

    const loading = Boolean(type && !preview);
    const message = type ? preview?.message : "Preview unavailable for this file.";
    function download() {
        if (preview?.download) saveReportDownload(preview.download);
        else action.run(signal => downloadChatFileDirect({ scope, file, signal }), saveReportDownload);
    }

    function mediaFailed() {
        setPreview(current => ({ ...current, message: "Preview unavailable for this file." }));
    }

    return (
        <dialog ref={dialog} className={styles.panel} data-expanded={expanded} aria-label={label}
            onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
            <div className={styles.shell}>
                <header className={styles.header}>
                    <span className={chat.fileExtBadge} aria-hidden="true">{fileExtensionLabel(file.filename)}</span>
                    <div className={styles.title}>
                        <h2 title={file.filename}>{file.filename}</h2>
                        <span>{formatFileSize(file.fileSize, locale)}</span>
                    </div>
                    <button className={chat.iconBtn} type="button" title={t("Download")}
                        aria-label={t("Download {name}", { name: file.filename })} disabled={loading || action.pending}
                        onClick={download}>
                        <Download size={18} />
                    </button>
                    <button className={chat.iconBtn + " " + styles.resize} type="button" title={resizeLabel}
                        aria-label={resizeLabel} onClick={() => setExpanded(!expanded)}>
                        {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                    </button>
                    <button className={chat.iconBtn} type="button" aria-label={t("Close preview")}
                        title={t("Close preview")} onClick={onClose}>
                        <X size={20} />
                    </button>
                </header>
                <ToolsActionError error={action.error} fallback="Could not download this file." />
                {preview?.markdown && (
                    <div className={styles.modes}>
                        <button type="button" aria-pressed={!source} onClick={() => setSource(false)}>
                            <BookOpen size={16} />{t("Preview")}
                        </button>
                        <button type="button" aria-pressed={source} onClick={() => setSource(true)}>
                            <Code2 size={16} />{t("Source text")}
                        </button>
                    </div>
                )}
                <div className={styles.body} key={source ? "source" : "preview"}>
                    {loading && <div className={styles.state} role="status">
                        <LoaderCircle className={styles.spinner} size={26} />{t("Loading preview…")}
                    </div>}
                    {preview?.error && <div className={styles.state} role="alert">
                        <AlertCircle size={28} />{t("Could not open this file.")}
                        <button className={chat.ghostBtn} type="button" onClick={() => {
                            setPreview(null);
                            setAttempt(value => value + 1);
                        }}>{t("Retry")}</button>
                    </div>}
                    {message && <div className={styles.state} role="status">
                        <FileText size={32} />{t(message)}
                    </div>}
                    {preview?.sheets && <SpreadsheetPreview sheets={preview.sheets} />}
                    {preview?.pages && <>
                        <p className={styles.notice}>{t("Text preview")}</p>
                        <article className={styles.document}>
                            {preview.pages.map((text, index) => (
                                <section className={styles.officePage} key={index}>
                                    {type === "pptx" && <h4>{t("Slide {number}", { number: index + 1 })}</h4>}
                                    <p>{text || t("No text to preview.")}</p>
                                </section>
                            ))}
                        </article>
                    </>}
                    {preview?.truncated && <p className={styles.notice}>{t("Showing the first 256 KB.")}</p>}
                    {preview?.text != null && (preview.markdown && !source
                        ? <article className={styles.document}><AiMarkdown text={preview.text} taskList /></article>
                        : <pre className={styles.text}>{preview.text}</pre>)}
                    {preview?.url && !message && (
                        <div className={styles.media}>
                            {type === "application/pdf" && <iframe title={file.filename} src={preview.url} />}
                            {type.startsWith("image/") && <img alt={file.filename} src={preview.url} onError={mediaFailed} />}
                            {type.startsWith("audio/") && <audio controls src={preview.url} onError={mediaFailed} />}
                            {type.startsWith("video/") && <video controls playsInline src={preview.url} onError={mediaFailed} />}
                        </div>
                    )}
                </div>
            </div>
        </dialog>
    );
}

function SpreadsheetPreview({ sheets }) {
    const { t } = useLocale();
    const [index, setIndex] = useState(0);
    const sheet = sheets[index];
    const columns = Array.from({ length: sheet.width }, (_, index) => String.fromCharCode(65 + index));
    return (
        <div className={styles.workbook}>
            <div className={styles.notice}>
                <select aria-label={t("Worksheet")} value={index} onChange={event => setIndex(Number(event.target.value))}>
                    {sheets.map((item, i) => <option key={i} value={i}>{item.name}</option>)}
                </select>
                <p>{t("Stored values · Up to 100 rows, columns A–Z, 500 characters per cell")}</p>
            </div>
            <div className={styles.grid} key={index}>
                <table aria-label={sheet.name}>
                    <thead>
                        <tr><th />{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr>
                    </thead>
                    <tbody>
                        {sheet.rows.map(({ cells, number }, row) => (
                            <tr key={row}>
                                <th scope="row">{number}</th>
                                {columns.map((column, i) => <td key={column}>{cells[i]}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
