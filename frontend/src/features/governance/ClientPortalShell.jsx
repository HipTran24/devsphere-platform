"use client";

import Link from "next/link";
import {
    BarChart3, BriefcaseBusiness, CalendarCheck2, FileEdit, FileSpreadsheet,
    Flag, LayoutDashboard, Menu, MessageSquare, ShieldCheck, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import BrandMark from "../../components/ui/BrandMark";
import useFocusTrap from "../../hooks/useFocusTrap";
import { apiFetch } from "../../lib/api-client";
import { useLocale } from "../appearance/LocaleProvider";
import ThemeControl from "../appearance/ThemeControl";
import { projectHref as routeToProject } from "../project/project-routes";
import WorkspaceAccountDropdown from "../workspace-home/components/WorkspaceAccountDropdown";
import styles from "./ClientPortal.module.css";

const portalSections = [
    {
        group: "Contract & progress",
        items: [
            { id: "overview", label: "Contract overview", hash: "", Icon: LayoutDashboard },
            { id: "analytics", label: "Progress charts", hash: "#client-analytics", Icon: BarChart3 },
            { id: "roadmap", label: "Published roadmap", hash: "#client-roadmap", Icon: Flag },
        ],
    },
    {
        group: "Deliverables & governance",
        items: [
            { id: "reports", label: "Published reports", hash: "#client-reports", Icon: FileSpreadsheet },
            { id: "requests", label: "Change requests", hash: "#client-requests", Icon: FileEdit },
        ],
    },
];

export default function ClientPortalShell({ workspace, project, slug, section, children, isOwner }) {
    const { locale, setLocale, t, formatDate } = useLocale();
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [activeSection, setActiveSection] = useState("overview");
    const [contracts, setContracts] = useState([]);
    const sidebarRef = useRef(null);
    const closeBtnRef = useRef(null);
    const menuBtnRef = useRef(null);

    const portalBaseHref = `${routeToProject(slug)}?section=client`;
    const chatHref = routeToProject(slug, "chat");
    const onChat = section === "Chat";

    useEffect(() => {
        const controller = new AbortController();
        apiFetch("/api/v1/client-portal/portfolio", { signal: controller.signal, cache: "no-store" })
            .then((data) => {
                if (!controller.signal.aborted && Array.isArray(data?.contracts)) {
                    setContracts(data.contracts);
                }
            })
            .catch(() => {});
        return () => controller.abort();
    }, []);

    useEffect(() => {
        const desktop = window.matchMedia("(width > 860px)");
        function handleMedia(event) {
            if (event.matches) setDrawerOpen(false);
        }
        desktop.addEventListener("change", handleMedia);
        return () => desktop.removeEventListener("change", handleMedia);
    }, []);

    function closeDrawer() {
        setDrawerOpen(false);
        window.requestAnimationFrame(() => menuBtnRef.current?.focus());
    }

    useFocusTrap({
        active: drawerOpen,
        containerRef: sidebarRef,
        initialFocusRef: closeBtnRef,
        onEscape: closeDrawer,
        restoreFocus: false,
    });

    function jumpToSection(item) {
        setActiveSection(item.id);
        setDrawerOpen(false);
        if (!item.hash) {
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }
        const target = document.querySelector(item.hash);
        if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    }

    const otherContracts = contracts.filter((item) => item.workspaceSlug && item.workspaceSlug !== slug);

    return (
        <div className={styles.shell}>
            <header className={styles.topbar} inert={drawerOpen || undefined}>
                <div className={styles.topbarLeft}>
                    <button
                        ref={menuBtnRef}
                        type="button"
                        className={styles.menuButton}
                        aria-label={t("Client portal navigation")}
                        aria-expanded={drawerOpen}
                        aria-controls="client-portal-sidebar"
                        onClick={() => setDrawerOpen((prev) => !prev)}
                    >
                        <Menu size={19} aria-hidden="true" />
                    </button>
                    <Link href={portalBaseHref} className={styles.brandLink} aria-label={t("DevSphere Client Delivery Portal")}>
                        <BrandMark size={26} />
                        <span>DevSphere</span>
                    </Link>
                    <span className={styles.portalBadge}>
                        <ShieldCheck size={13} aria-hidden="true" />
                        {t("Client Delivery Portal")}
                    </span>
                    {project?.name && (
                        <span className={styles.breadcrumbPill} title={project.name}>
                            {project.projectKey ? `${project.projectKey} · ` : ""}{project.name}
                        </span>
                    )}
                </div>

                <div className={styles.topbarRight}>
                    <div className={styles.localeSwitch} role="group" aria-label={t("Display language")}>
                        <button type="button" aria-pressed={locale === "en"} onClick={() => setLocale("en")}>EN</button>
                        <button type="button" aria-pressed={locale === "vi"} onClick={() => setLocale("vi")}>VI</button>
                    </div>
                    <ThemeControl inline />
                    <WorkspaceAccountDropdown notificationsHref="/notifications" hideWorkspaceItems />
                </div>
            </header>

            <div
                className={styles.sidebarBackdrop}
                data-open={drawerOpen ? "true" : "false"}
                aria-hidden="true"
                onClick={closeDrawer}
            />

            <aside
                id="client-portal-sidebar"
                ref={sidebarRef}
                className={styles.sidebar}
                data-open={drawerOpen ? "true" : "false"}
                aria-label={t("Client portal sidebar")}
            >
                <div className={styles.sidebarMobileHead}>
                    <span className={styles.portalBadge}>
                        <ShieldCheck size={13} aria-hidden="true" />
                        {t("Client Delivery Portal")}
                    </span>
                    <button
                        ref={closeBtnRef}
                        type="button"
                        className={styles.closeDrawerBtn}
                        aria-label={t("Close navigation")}
                        onClick={closeDrawer}
                    >
                        <X size={17} aria-hidden="true" />
                    </button>
                </div>

                <div className={styles.contractCard}>
                    <div className={styles.contractCardTop}>
                        <span className={styles.stakeholderTag}>{t("Client Stakeholder")}</span>
                        {project?.projectKey && <span className={styles.keyPill}>{project.projectKey}</span>}
                    </div>
                    <p className={styles.contractName}>{project?.name || workspace?.name}</p>
                    {workspace?.name && <p className={styles.contractVendor}>{t("Delivery team")}: {workspace.name}</p>}
                    {project?.committedDeadline && (
                        <div className={styles.contractDeadlineRow}>
                            <CalendarCheck2 size={13} aria-hidden="true" />
                            <span>{t("Committed deadline")}: <strong>{formatDate(project.committedDeadline)}</strong></span>
                        </div>
                    )}
                </div>

                <nav className={styles.nav} aria-label={t("Client portal navigation")}>
                    {isOwner && <Link href={routeToProject(slug, "workspace-members")} className={styles.navItem}>
                        <BriefcaseBusiness size={17} aria-hidden="true" /> {t("Workspace members")}
                    </Link>}
                    {portalSections.map(({ group, items }) => (
                        <div className={styles.navGroup} key={group}>
                            <p className={styles.navGroupLabel}>{t(group)}</p>
                            {items.map((item) => {
                                const Icon = item.Icon;
                                const isActive = !onChat && activeSection === item.id;
                                if (onChat) {
                                    return (
                                        <Link
                                            key={item.id}
                                            href={`${portalBaseHref}${item.hash}`}
                                            className={styles.navItem}
                                            onClick={() => setDrawerOpen(false)}
                                        >
                                            <Icon size={17} aria-hidden="true" />
                                            <span>{t(item.label)}</span>
                                        </Link>
                                    );
                                }
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        className={styles.navItem}
                                        data-active={isActive ? "true" : "false"}
                                        onClick={() => jumpToSection(item)}
                                    >
                                        <Icon size={17} aria-hidden="true" />
                                        <span>{t(item.label)}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ))}

                    <div className={styles.navGroup}>
                        <p className={styles.navGroupLabel}>{t("Communication")}</p>
                        <Link
                            href={chatHref}
                            className={styles.navItem}
                            aria-current={onChat ? "page" : undefined}
                            data-active={onChat ? "true" : "false"}
                            onClick={() => setDrawerOpen(false)}
                        >
                            <MessageSquare size={17} aria-hidden="true" />
                            <span>{t("PM communication")}</span>
                        </Link>
                    </div>

                    {otherContracts.length > 0 && (
                        <div className={styles.contractSwitcher}>
                            <p className={styles.navGroupLabel}>{t("Other contracts")}</p>
                            {otherContracts.map((contract) => (
                                <Link
                                    key={contract.projectId}
                                    href={`/w/${encodeURIComponent(contract.workspaceSlug)}/projects?section=client`}
                                    className={styles.navItem}
                                    onClick={() => setDrawerOpen(false)}
                                >
                                    <BriefcaseBusiness size={16} aria-hidden="true" />
                                    <span>{contract.projectKey} · {contract.projectName}</span>
                                </Link>
                            ))}
                        </div>
                    )}
                </nav>

                <div className={styles.sidebarFooter}>
                    <div className={styles.sidebarFooterTitle}>
                        <ShieldCheck size={14} aria-hidden="true" />
                        <span>{t("Verified Client Scope")}</span>
                    </div>
                    <small>{t("Published milestones, deliverable progress, and approved reports.")}</small>
                </div>
            </aside>

            <div className={styles.contentColumn} inert={drawerOpen || undefined}>
                {children}
            </div>
        </div>
    );
}
