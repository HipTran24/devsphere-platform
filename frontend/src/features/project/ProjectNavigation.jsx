"use client";

import { useLocale } from "../appearance/LocaleProvider";
import {
    ArrowUpRight, Bell, Bot, BriefcaseBusiness, ChartNoAxesColumn, Check, ChevronDown, ChevronLeft,
    CircuitBoard, ClipboardList, Flag, GitFork, House, LayoutDashboard, ListTodo, Menu, MessageSquare, RadioTower,
    Search, Settings, Sparkles, SquareKanban, UsersRound, X,
} from "lucide-react";
import Link from "next/link";
import BrandMark from "../../components/ui/BrandMark";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/components/AuthProvider";
import useFocusTrap from "../../hooks/useFocusTrap";
import WorkspaceAccountDropdown from "../workspace-home/components/WorkspaceAccountDropdown";
import styles from "./ProjectNavigation.module.css";


const navigationGroups = [
    {
        label: "Project",
        items: [
            ["Overview", LayoutDashboard],
            ["Members", UsersRound],
            ["Requirements", ClipboardList],
            ["Backlog", ListTodo],
            ["Board", SquareKanban],
            ["Sprints", ClipboardList],
            ["Gantt", ChartNoAxesColumn],
            ["Milestones", Flag],
        ],
    },
    {
        label: "Monitoring",
        items: [
            ["Control Tower", RadioTower],
            ["GitHub", GitFork],
            ["Reports", ChartNoAxesColumn],
            ["Client portal", House],
        ],
    },
    {
        label: "Tools",
        items: [
            ["AI Planning", Sparkles],
            ["Capacity", UsersRound],
            ["Workspace members", UsersRound],
            ["AI settings", CircuitBoard],
            ["AI Assistant", Bot],
            ["Chat", MessageSquare],
            ["Settings", Settings],
        ],
    },
];

const ROLE_LABELS = {
    PM: "Project Manager",
    DEVELOPER: "Developer",
    QA: "QA Engineer",
    PO: "Product Owner",
    BA: "Business Analyst",
    SCRUM_MASTER: "Scrum Master",
    VIEWER: "Viewer",
    CLIENT: "Client",
};

export default function ProjectNavigation({ workspace, project, workspaces, section, canViewBoard, canViewControlTower, sectionLinks: releasedLinks, roles, positionName, children }) {
    const { t } = useLocale();
    const { session } = useAuth();
    const notificationsHref = session?.isReal ? "/notifications" : "/workspace-home#notifications";
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [search, setSearch] = useState("");
    const searchDialog = useRef(null);
    const pickerRef = useRef(null);
    const menuButtonRef = useRef(null);
    const sidebarRef = useRef(null);
    const closeSidebarButtonRef = useRef(null);
    const navRef = useRef(null);
    const hoverTrackRef = useRef(null);
    const overviewHref = `/w/${encodeURIComponent(workspace.slug)}/projects`;
    const sectionLinks = releasedLinks ?? {
        Overview: overviewHref,
        Members: `${overviewHref}?section=members`,
        Requirements: `${overviewHref}?section=requirements`,
        Backlog: `${overviewHref}?section=backlog`,
        ...(canViewBoard ? { Board: `${overviewHref}?section=board` } : {}),
        ...(canViewBoard ? { Gantt: `${overviewHref}?section=gantt` } : {}),
        ...(canViewControlTower ? { "Control Tower": `${overviewHref}?section=control-tower` } : {}),
    };
    const activeGroup = navigationGroups.find(({ items }) => items.some(([name]) => name === section));
    const searchTerm = search.trim().toLocaleLowerCase();
    const matchingSections = Object.entries(sectionLinks).filter(([name]) =>
        [name, t(name)].some((label) => label.toLocaleLowerCase().includes(searchTerm)));
    const availableWorkspaces = workspaces.filter((item) => item.slug && (releasedLinks || item.status === "ACTIVE"));

    useEffect(() => {
        function closePicker(event) {
            const picker = pickerRef.current;
            if (picker?.open && !picker.contains(event.target)) picker.open = false;
        }

        document.addEventListener("pointerdown", closePicker);
        return () => document.removeEventListener("pointerdown", closePicker);
    }, []);

    useEffect(() => {
        const desktop = window.matchMedia("(width > 768px)");
        function resetMobileDrawer(event) {
            if (event.matches) setSidebarOpen(false);
        }
        desktop.addEventListener("change", resetMobileDrawer);
        return () => desktop.removeEventListener("change", resetMobileDrawer);
    }, []);

    function closeSidebar() {
        setSidebarOpen(false);
        window.requestAnimationFrame(() => menuButtonRef.current?.focus());
    }

    useFocusTrap({ active: sidebarOpen, containerRef: sidebarRef, initialFocusRef: closeSidebarButtonRef,
        onEscape: closeSidebar, restoreFocus: false });

    function handleEscape(event) {
        if (event.key !== "Escape" || sidebarOpen) return;
        const picker = pickerRef.current;
        if (picker?.open) {
            picker.open = false;
            picker.querySelector("summary").focus();
        }
    }

    const primaryRole = Array.isArray(roles)
        ? (roles.includes("PM") ? "PM" : roles.find(Boolean) ?? null)
        : null;
    const roleLabel = primaryRole ? t(ROLE_LABELS[primaryRole] ?? primaryRole) : null;

    function moveHover(event) {
        if (event.pointerType === "touch") return;
        const track = hoverTrackRef.current;
        const nav = navRef.current;
        if (!track || !nav) return;
        const row = event.currentTarget;
        const top = row.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop;
        track.style.setProperty("--hover-top", `${top}px`);
        track.dataset.visible = "true";
    }

    function hideHover() {
        const track = hoverTrackRef.current;
        if (track?.dataset.visible === "true") {
            track.dataset.visible = "false";
        }
    }

    return (
        <div
            className={styles.shell}
            data-collapsed={sidebarCollapsed}
            data-mobile-open={sidebarOpen}
            onKeyDown={handleEscape}
        >
            <header className={styles.topbar} inert={sidebarOpen}>
                <button
                    ref={menuButtonRef}
                    className={`${styles.iconButton} ${styles.menuButton}`}
                    type="button"
                    aria-label={t("Project navigation")}
                    aria-expanded={sidebarOpen}
                    aria-controls="project-sidebar"
                    onClick={() => setSidebarOpen((open) => !open)}
                >
                    <Menu size={20} aria-hidden="true" />
                </button>
                <Link href="/workspace-home" className={`devsphere-brand ${styles.brand}`} aria-label={t("DevSphere Workspace Home")}>
                    <BrandMark />
                    <span>DevSphere</span>
                </Link>
                <span className={styles.brandDivider} aria-hidden="true" />

                <nav className={styles.breadcrumb} aria-label={t("Breadcrumb")}>
                    <details ref={pickerRef} className={styles.workspacePicker}>
                        <summary aria-label={t("Switch workspace, current workspace {name}", {name: workspace.name})}>
                            <span>{workspace.name}</span>
                            <ChevronDown size={14} aria-hidden="true" />
                        </summary>
                        <div className={styles.workspacePopover}>
                            <div className={styles.pickerHeading}>
                                <BriefcaseBusiness size={15} aria-hidden="true" />
                                {t("Workspaces")}
                            </div>
                            <ul className={styles.workspaceList}>
                                {availableWorkspaces.map((item) => (
                                    <li key={item.slug}>
                                        {item.slug === workspace.slug ? (
                                            <span className={styles.currentWorkspace} aria-current="true" title={item.name}>
                                                <span>{item.name}</span>
                                                <Check size={14} aria-hidden="true" />
                                            </span>
                                        ) : (
                                            <Link href={`/w/${encodeURIComponent(item.slug)}/projects`} title={item.name}>
                                                <span>{item.name}</span>
                                            </Link>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            <div className={styles.pickerHome}>
                                <Link href="/workspace-home#my-workspaces">
                                    <House size={15} aria-hidden="true" />
                                    {t("Workspace Home")}
                                    <ArrowUpRight size={14} aria-hidden="true" />
                                </Link>
                            </div>
                        </div>
                    </details>
                    <span aria-hidden="true">/</span>
                    <span className={styles.projectCrumb} title={project.name}>{project.name}</span>
                    <span className={styles.sectionCrumb} aria-hidden="true">/</span>
                    <span className={styles.sectionCrumb} aria-current="page">{t(section)}</span>
                </nav>

                <div className={styles.actions}>
                    <button className={styles.iconButton} type="button" disabled={!releasedLinks}
                        aria-label={t(releasedLinks ? "Find a project section" : "Search (not available yet)")}
                        onClick={() => { setSearch(""); searchDialog.current.showModal(); }}>
                        <Search size={18} aria-hidden="true" />
                    </button>
                    {releasedLinks && <dialog className={styles.searchDialog} ref={searchDialog} aria-labelledby="project-search-title">
                        <div className={styles.searchHeading}>
                            <h2 id="project-search-title">{t("Find a project section")}</h2>
                            <button type="button" className="devsphere-button" onClick={() => searchDialog.current.close()}>{t("Close")}</button>
                        </div>
                        <input type="search" aria-label={t("Filter project sections")} autoFocus value={search}
                            onChange={(event) => setSearch(event.target.value)} />
                        <ul>{matchingSections.map(([sectionName, href]) => <li key={sectionName}><Link href={href}
                                onClick={() => searchDialog.current.close()}>{t(sectionName)}</Link></li>)}</ul>
                        {matchingSections.length === 0 && <p>{t("No sections match.")}</p>}
                    </dialog>}
                    <Link className={styles.iconButton} href={notificationsHref} aria-label={t("Notifications")}>
                        <Bell size={18} aria-hidden="true" />
                    </Link>
                    <WorkspaceAccountDropdown notificationsHref={notificationsHref} />
                </div>
            </header>

            <div className={styles.backdrop} aria-hidden="true" onClick={closeSidebar} />
            <aside id="project-sidebar" className={styles.sidebar} ref={sidebarRef}
                role={sidebarOpen ? "dialog" : undefined} aria-modal={sidebarOpen || undefined}
                aria-label={sidebarOpen ? t("Project navigation") : undefined}>
                <button ref={closeSidebarButtonRef} className={`${styles.iconButton} ${styles.drawerClose}`}
                    type="button" onClick={closeSidebar}>
                    <X size={18} aria-hidden="true" /> {t("Close")}
                </button>
                <button
                    className={styles.collapseButton}
                    type="button"
                    aria-label={t(sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar")}
                    aria-expanded={!sidebarCollapsed}
                    aria-controls="project-sections"
                    onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
                >
                    <ChevronLeft size={14} aria-hidden="true" />
                </button>
                <nav
                    id="project-sections"
                    ref={navRef}
                    className={styles.sidebarNav}
                    aria-label={t("Project sections")}
                    onPointerLeave={hideHover}
                >
                    <span
                        ref={hoverTrackRef}
                        className={styles.hoverTrack}
                        data-visible="false"
                        aria-hidden="true"
                    />
                    {roleLabel && (
                        <div className={styles.roleBanner} data-role={primaryRole}>
                            <span className={styles.roleBadge}>{roleLabel}</span>
                            {positionName && positionName !== roleLabel && (
                                <span className={styles.rolePosition} title={positionName}>{positionName}</span>
                            )}
                        </div>
                    )}
                    {navigationGroups.map(({ label, items }) => {
                        const links = (
                            <ul className={styles.navList}>
                                {items.filter(([name]) => {
                                    if (releasedLinks) return Boolean(sectionLinks[name]);
                                    return (name !== "Gantt" || canViewBoard)
                                        && !["Sprints", "Capacity", "Client portal", "Workspace members", "AI settings"].includes(name);
                                }).map(([name, Icon]) => (
                                    <li key={name} onPointerEnter={moveHover}>
                                        {sectionLinks[name] ? (
                                            <Link className={styles.navItem} href={sectionLinks[name]} aria-current={name === section ? "page" : undefined}
                                                onClick={() => { if (sidebarOpen) closeSidebar(); }}>
                                                <Icon size={16} aria-hidden="true" />
                                                <span className={styles.navLabel}>{t(name)}</span>
                                            </Link>
                                        ) : (
                                            <span className={styles.navItem} aria-disabled="true" title={`${t(name)} · ${t("Not available yet")}`}>
                                                <Icon size={16} aria-hidden="true" />
                                                <span className={styles.navLabel}>{t(name)}</span>
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        );

                        return label === "Project" ? (
                            <div key={label} className={styles.group}>
                                <p className={styles.groupLabel}>{t(label)}</p>
                                {links}
                            </div>
                        ) : (
                            <details key={label} className={styles.group} open onToggle={hideHover}>
                                <summary className={styles.groupLabel} onPointerEnter={hideHover}>
                                    {t(label)} <ChevronDown size={14} aria-hidden="true" />
                                </summary>
                                {links}
                            </details>
                        );
                    })}
                </nav>
            </aside>

            <div className={styles.content} data-group={activeGroup?.label}
                data-neutral-tools={activeGroup?.label === "Tools" && section !== "AI settings" ? "" : undefined}
                inert={sidebarOpen}>{children}</div>
        </div>
    );
}
