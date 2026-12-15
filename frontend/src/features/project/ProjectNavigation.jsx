"use client";

import {
    ArrowUpRight, Bell, BriefcaseBusiness, ChartNoAxesColumn, Check, ChevronDown, ChevronLeft,
    ClipboardList, Flag, GitFork, House, LayoutDashboard, ListTodo, Menu, MessageSquare, RadioTower,
    Search, Settings, Sparkles, SquareKanban, UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/components/AuthProvider";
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
            ["Chat", MessageSquare],
            ["Settings", Settings],
        ],
    },
];

export default function ProjectNavigation({ workspace, project, workspaces, section, canViewBoard, canViewControlTower, sectionLinks: releasedLinks, children }) {
    const { session } = useAuth();
    const notificationsHref = session?.isReal ? "/notifications" : "/workspace-home#notifications";
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [hoverTrack, setHoverTrack] = useState({ top: 0, visible: false });
    const [search, setSearch] = useState("");
    const searchDialog = useRef(null);
    const pickerRef = useRef(null);
    const menuButtonRef = useRef(null);
    const navRef = useRef(null);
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
    const availableWorkspaces = workspaces.filter((item) => item.slug && (releasedLinks || item.status === "ACTIVE"));

    useEffect(() => {
        function closePicker(event) {
            const picker = pickerRef.current;
            if (picker?.open && !picker.contains(event.target)) picker.open = false;
        }

        document.addEventListener("pointerdown", closePicker);
        return () => document.removeEventListener("pointerdown", closePicker);
    }, []);

    function handleEscape(event) {
        if (event.key !== "Escape") return;
        const picker = pickerRef.current;
        if (picker?.open) {
            picker.open = false;
            picker.querySelector("summary").focus();
        } else if (sidebarOpen && menuButtonRef.current?.getClientRects().length) {
            setSidebarOpen(false);
            menuButtonRef.current.focus();
        }
    }

    function moveHover(event) {
        if (event.pointerType === "touch") return;
        const row = event.currentTarget;
        const nav = navRef.current;
        const top = row.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop;
        setHoverTrack({ top, visible: true });
    }

    function hideHover() {
        setHoverTrack((track) => track.visible ? { ...track, visible: false } : track);
    }

    return (
        <div
            className={styles.shell}
            data-collapsed={sidebarCollapsed}
            data-mobile-open={sidebarOpen}
            onKeyDown={handleEscape}
        >
            <header className={styles.topbar}>
                <button
                    ref={menuButtonRef}
                    className={`${styles.iconButton} ${styles.menuButton}`}
                    type="button"
                    aria-label="Project navigation"
                    aria-expanded={sidebarOpen}
                    aria-controls="project-sidebar"
                    onClick={() => setSidebarOpen((open) => !open)}
                >
                    <Menu size={20} aria-hidden="true" />
                </button>
                <Link href="/workspace-home" className={`devsphere-brand ${styles.brand}`} aria-label="DevSphere Workspace Home">
                    <span className="devsphere-logo-frame" aria-hidden="true" />
                    <span>DEVSPHERE</span>
                </Link>
                <span className={styles.brandDivider} aria-hidden="true" />

                <nav className={styles.breadcrumb} aria-label="Breadcrumb">
                    <details ref={pickerRef} className={styles.workspacePicker}>
                        <summary aria-label={`Switch workspace, current workspace ${workspace.name}`}>
                            <span>{workspace.name}</span>
                            <ChevronDown size={14} aria-hidden="true" />
                        </summary>
                        <div className={styles.workspacePopover}>
                            <div className={styles.pickerHeading}>
                                <BriefcaseBusiness size={15} aria-hidden="true" />
                                Workspaces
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
                                    Workspace Home
                                    <ArrowUpRight size={14} aria-hidden="true" />
                                </Link>
                            </div>
                        </div>
                    </details>
                    <span aria-hidden="true">/</span>
                    <span className={styles.projectCrumb} title={project.name}>{project.name}</span>
                    <span className={styles.sectionCrumb} aria-hidden="true">/</span>
                    <span className={styles.sectionCrumb} aria-current="page">{section}</span>
                </nav>

                <div className={styles.actions}>
                    <button className={styles.iconButton} type="button" disabled={!releasedLinks}
                        aria-label={releasedLinks ? "Find a project section" : "Search (not available yet)"}
                        onClick={() => { setSearch(""); searchDialog.current.showModal(); }}>
                        <Search size={18} aria-hidden="true" />
                    </button>
                    {releasedLinks && <dialog className={styles.searchDialog} ref={searchDialog} aria-labelledby="project-search-title">
                        <div className={styles.searchHeading}>
                            <h2 id="project-search-title">Find a project section</h2>
                            <button type="button" className="devsphere-button" onClick={() => searchDialog.current.close()}>Close</button>
                        </div>
                        <input type="search" aria-label="Filter project sections" autoFocus value={search}
                            onChange={(event) => setSearch(event.target.value)} />
                        <ul>{Object.entries(sectionLinks)
                            .filter(([sectionName]) => sectionName.toLowerCase().includes(search.trim().toLowerCase()))
                            .map(([sectionName, href]) => <li key={sectionName}><Link href={href}
                                onClick={() => searchDialog.current.close()}>{sectionName}</Link></li>)}</ul>
                        {!Object.keys(sectionLinks).some((name) => name.toLowerCase().includes(search.trim().toLowerCase())) && <p>No sections match.</p>}
                    </dialog>}
                    <Link className={styles.iconButton} href={notificationsHref} aria-label="Notifications">
                        <Bell size={18} aria-hidden="true" />
                    </Link>
                    <WorkspaceAccountDropdown notificationsHref={notificationsHref} />
                </div>
            </header>

            <div className={styles.backdrop} aria-hidden="true" onClick={() => setSidebarOpen(false)} />
            <aside id="project-sidebar" className={styles.sidebar}>
                <button
                    className={styles.collapseButton}
                    type="button"
                    aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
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
                    aria-label="Project sections"
                    onPointerLeave={hideHover}
                >
                    <span
                        className={styles.hoverTrack}
                        data-visible={hoverTrack.visible}
                        style={{ "--hover-top": `${hoverTrack.top}px` }}
                        aria-hidden="true"
                    />
                    {navigationGroups.map(({ label, items }) => {
                        const links = (
                            <ul className={styles.navList}>
                                {items.filter(([name]) => {
                                    if (releasedLinks) return Boolean(sectionLinks[name]);
                                    return (name !== "Gantt" || canViewBoard)
                                        && !["Sprints", "Capacity", "Client portal", "Workspace members"].includes(name);
                                }).map(([name, Icon]) => (
                                    <li key={name} onPointerEnter={moveHover}>
                                        {sectionLinks[name] ? (
                                            <Link className={styles.navItem} href={sectionLinks[name]} aria-current={name === section ? "page" : undefined} onClick={() => setSidebarOpen(false)}>
                                                <Icon size={16} aria-hidden="true" />
                                                <span className={styles.navLabel}>{name}</span>
                                            </Link>
                                        ) : (
                                            <span className={styles.navItem} aria-disabled="true" title={`${name} · Not available yet`}>
                                                <Icon size={16} aria-hidden="true" />
                                                <span className={styles.navLabel}>{name}</span>
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        );

                        return label === "Project" ? (
                            <div key={label} className={styles.group}>
                                <p className={styles.groupLabel}>{label}</p>
                                {links}
                            </div>
                        ) : (
                            <details key={label} className={styles.group} open onToggle={hideHover}>
                                <summary className={styles.groupLabel} onPointerEnter={hideHover}>
                                    {label} <ChevronDown size={14} aria-hidden="true" />
                                </summary>
                                {links}
                            </details>
                        );
                    })}
                </nav>
            </aside>

            <div className={styles.content}>{children}</div>
        </div>
    );
}
