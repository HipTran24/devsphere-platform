"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, ChevronLeft, ChevronRight, Download, FileText, FolderOpen, ImageIcon, Search, Trash2, X } from "lucide-react";
import { useLocale } from "../../appearance/LocaleProvider";
import useResource from "../../governance/useResource";
import { downloadChatFileDirect, formatFileSize } from "./chat-files";
import FilePreview, { FilePreviewButton } from "./FilePreview";
import { saveReportDownload, toolsDelete } from "./tools-api";
import styles from "./ProjectChat.module.css";

const kinds = { CHAT_FILE: "Chat", TASK_FILE: "Task", REPORT_EXPORT: "Report", CI_ARTIFACT: "CI artifact" };

export default function ProjectFiles({ scope, onDelete }) {
    const dialog = useRef(null);
    const { t, locale } = useLocale();
    const [open, setOpen] = useState(false);
    const [preview, setPreview] = useState(null);
    const [mine, setMine] = useState(false);
    const [kind, setKind] = useState("");
    const [query, setQuery] = useState("");
    const [search, setSearch] = useState("");
    const [offset, setOffset] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => { setSearch(query.trim()); setOffset(0); }, 250);
        return () => clearTimeout(timer);
    }, [query]);
    const params = new URLSearchParams({ q: search, mine, kind, offset });
    const library = useResource(open ? scope + "/files?" + params : null, { interval: 0 });
    const { data } = library;
    const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
    async function act(file, remove) {
        if (busy || (remove && !window.confirm(t("Permanently delete {file} for everyone?", { file: file.filename })))) return;
        setBusy(true);
        setError("");
        try {
            if (remove) {
                await toolsDelete(scope, "/files/" + encodeURIComponent(file.id));
                if (offset && data.files.length === 1) setOffset(offset - 40);
                else library.reload();
                onDelete(file.id);
            } else {
                saveReportDownload(await downloadChatFileDirect({ scope, file }));
            }
        } catch {
            setError(remove ? "Could not delete this file." : "Could not download this file.");
        } finally { setBusy(false); }
    }
    return <>
        <button className={styles.ghostBtn} type="button" onClick={() => {
            setOpen(true); setError(""); dialog.current.showModal();
        }}><FolderOpen size={17} />{t("Project files")}</button>
        <dialog ref={dialog} className={styles.library} aria-labelledby="library-title" onClose={() => setOpen(false)}>
            <header>
                <FolderOpen size={22} /><h2 id="library-title">{t("Project files")}</h2>
                <button className={styles.iconBtn} type="button" aria-label={t("Close")} onClick={() => dialog.current.close()}><X size={18}/></button>
            </header>
            <div className={styles.fileFilters}>
                <label><Search size={16}/><input type="search" maxLength={200} value={query} onChange={e => setQuery(e.target.value)}
                    aria-label={t("Find a file")} placeholder={t("Find a file")}/></label>
                <select aria-label={t("File source")} value={kind} onChange={e => { setKind(e.target.value); setOffset(0); }}>
                    <option value="">{t("All sources")}</option>
                    {Object.entries(kinds).map(([key,name]) => <option key={key} value={key}>{t(name)}</option>)}
                </select>
                <button className={styles.ghostBtn} type="button" aria-pressed={mine} onClick={() => { setMine(!mine); setOffset(0); }}>{t("My files")}</button>
            </div>
            {error && <p role="alert">{t(error)}</p>}
            {library.error ? <button type="button" className={styles.ghostBtn} onClick={library.reload}>{t("Retry")}</button>
                : !data ? <p role="status">{t("Loading…")}</p> : <>
                    <ul className={styles.libraryItems}>
                        {!data.files.length && <li>{t("No files found.")}</li>}
                        {data.files.map(item => {
                            // The library lists only clean files and omits scanStatus.
                            const file = { scanStatus: "CLEAN", ...item };
                            const metadata = [t(kinds[file.kind]), file.uploader, formatFileSize(file.fileSize, locale),
                                date.format(new Date(file.createdAt))];
                            return (
                                <li key={file.id}>
                                    <FilePreviewButton file={file} onPreview={setPreview}>
                                        <span className={styles.fileGlyph}>
                                            {file.contentType.startsWith("image/") ? <ImageIcon size={20} /> : <FileText size={20} />}
                                        </span>
                                        <span className={styles.libraryInfo}>
                                            <strong title={file.filename}>{file.filename}</strong>
                                            <small>{metadata.filter(Boolean).join(" · ")}</small>
                                        </span>
                                    </FilePreviewButton>
                                    <button type="button" disabled={busy} className={styles.iconBtn} aria-label={t("Download {name}", { name: file.filename })}
                                        onClick={() => act(file, false)}><Download size={17} /></button>
                                    {file.mine && <button type="button" disabled={busy} className={styles.iconBtn} aria-label={t("Delete") + " " + file.filename}
                                        onClick={() => act(file, true)}><Trash2 size={16} /></button>}
                                </li>
                            );
                        })}
                    </ul>
                    <footer><Archive size={16}/><span>{data.days == null ? t("Keep forever") : data.expiresAt
                        ? t("Scheduled for deletion on {date}", { date: date.format(new Date(data.expiresAt)) })
                        : t("Kept for {days} days after project closure.", { days: data.days })}</span>
                        {(offset > 0 || data.more) && <>
                            <button type="button" className={styles.iconBtn} disabled={!offset} aria-label={t("Previous")} onClick={() => setOffset(offset-40)}><ChevronLeft size={16}/></button>
                            <button type="button" className={styles.iconBtn} disabled={!data.more} aria-label={t("Next")} onClick={() => setOffset(offset+40)}><ChevronRight size={16}/></button>
                        </>}
                    </footer>
                </>}
        </dialog>
        {preview && <FilePreview key={preview.id} scope={scope} file={preview} onClose={() => setPreview(null)} />}
    </>;
}
