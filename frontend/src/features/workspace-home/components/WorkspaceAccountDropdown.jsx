"use client";

import { Bell, GitFork, Languages, LogOut, Shield, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { isKeyboardListKey, nextKeyboardIndex } from "../../../hooks/useKeyboardList";
import { avatarStyle } from "../../../lib/avatar";
import UserAvatar from "../../../components/ui/UserAvatar";
import { useAuth } from "../../auth/components/AuthProvider";
import { useLocale } from "../../appearance/LocaleProvider";
import styles from "../styles/WorkspaceHomeNavbar.module.css";

const pendingItems = [
    { label: "Profile", Icon: UserRound, href: "/account/profile" },
    { label: "Security", Icon: Shield, href: "/account/security" },
    { label: "GitHub integration", Icon: GitFork, href: "/account/github" },
    { label: "Language", Icon: Languages, href: "/account/language", isLocal: true },
];

const previewUser = {
    displayName: "An Tuấn",
    email: "antuan@example.com",
};

export default function WorkspaceAccountDropdown({ notificationsHref = "#notifications", hideWorkspaceItems = false }) {
    const { session, logout } = useAuth();
    const { t } = useLocale();
    const router = useRouter();
    const user = session?.user ?? previewUser;
    const baseItems = hideWorkspaceItems
        ? pendingItems.filter((item) => item.href !== "/account/github")
        : pendingItems;
    const items = !session?.isReal ? baseItems : [
        ...baseItems,
        ...(!hideWorkspaceItems ? [{ label: "Workspace invitation", Icon: UserRound, href: "/workspace-invitations" }] : []),
        ...(user.systemRole === "ADMIN" ? [{ label: "Administration", Icon: Shield, href: "/admin" }] : []),
    ];
    const itemCount = items.length + 2;
    const colors = avatarStyle(user);
    const panelId = useId();
    const accountRef = useRef(null);
    const triggerRef = useRef(null);
    const itemRefs = useRef([]);
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);

    useEffect(() => {
        if (!open) return;

        function closeOutside(event) {
            if (!accountRef.current?.contains(event.target)) setOpen(false);
        }

        document.addEventListener("pointerdown", closeOutside);
        return () => document.removeEventListener("pointerdown", closeOutside);
    }, [open]);

    useEffect(() => {
        if (!open) return;
        itemRefs.current[activeIndex]?.focus();
    }, [open, activeIndex]);

    function closeAndRestoreFocus() {
        setOpen(false);
        triggerRef.current?.focus();
    }

    function openAtIndex(index) {
        setActiveIndex(index);
        setOpen(true);
    }

    function handleContainerKeyDown(event) {
        if (!open) return;

        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeAndRestoreFocus();
            return;
        }

        if (isKeyboardListKey(event.key, "vertical")) {
            event.preventDefault();
            const currentFocused = itemRefs.current.indexOf(document.activeElement);
            const baseIndex = currentFocused >= 0 ? currentFocused : activeIndex;
            const next = nextKeyboardIndex(baseIndex, event.key, itemCount, { wrap: true });
            if (next >= 0) {
                setActiveIndex(next);
                itemRefs.current[next]?.focus();
            }
        }
    }

    function handleTriggerKeyDown(event) {
        if (open) return;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            openAtIndex(0);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            openAtIndex(itemCount - 1);
        }
    }

    async function signOut() {
        setOpen(false);
        await logout();
        router.replace("/login");
    }

    const notificationsIndex = items.length;
    const signOutIndex = items.length + 1;

    return (
        <div
            ref={accountRef}
            className={styles.account}
            style={colors}
            onKeyDown={handleContainerKeyDown}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
            }}
        >
            <button
                ref={triggerRef}
                type="button"
                className={styles.avatar}
                aria-label={t("Account")}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={panelId}
                onKeyDown={handleTriggerKeyDown}
                onClick={() => {
                    if (open) {
                        setOpen(false);
                    } else {
                        openAtIndex(0);
                    }
                }}
            >
                {user.avatarKey ? (
                    <UserAvatar
                        userId={user.id}
                        displayName={user.displayName || user.email}
                        email={user.email}
                        avatarKey={user.avatarKey}
                        avatarColor={user.avatarColor}
                        size={32}
                    />
                ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <circle cx="12" cy="7" r="4" />
                        <path d="M4 21v-2a8 6 0 0 1 16 0v2z" />
                    </svg>
                )}
            </button>

            <div
                id={panelId}
                role="menu"
                aria-label={t("Account menu")}
                className={styles.accountDropdown}
                hidden={!open}
            >
                <div className={styles.accountIdentity}>
                    <div className={styles.accountPortrait} aria-hidden="true">
                        {user.avatarKey ? (
                            <UserAvatar
                                userId={user.id}
                                displayName={user.displayName || user.email}
                                email={user.email}
                                avatarKey={user.avatarKey}
                                avatarColor={user.avatarColor}
                                size={36}
                            />
                        ) : (
                            <UserRound size={18} />
                        )}
                    </div>
                    <div className={styles.accountDetails}>
                        <strong>{user.displayName || user.email}</strong>
                        <span>{user.email}</span>
                        {user.provider === "google-demo" && <span>{t("Frontend demo · No real Google sign-in, account or server session.")}</span>}
                    </div>
                </div>
                <ul className={styles.accountActions} role="none">
                    {items.map(({ label, Icon, href, isLocal }, index) => (
                        <li key={label} role="none">
                            {session?.isReal || isLocal ? <a
                                ref={(element) => { itemRefs.current[index] = element; }}
                                role="menuitem"
                                tabIndex={activeIndex === index ? 0 : -1}
                                className={styles.accountAction}
                                href={href}
                                onClick={() => setOpen(false)}
                            ><Icon size={16} aria-hidden="true" /><span>{t(label)}</span></a> : <button
                                ref={(element) => {
                                    itemRefs.current[index] = element;
                                }}
                                type="button"
                                role="menuitem"
                                aria-disabled="true"
                                tabIndex={activeIndex === index ? 0 : -1}
                                className={styles.accountPending}
                                onClick={(event) => event.preventDefault()}
                            >
                                <Icon size={16} aria-hidden="true" />
                                <span>{t(label)}</span>
                                <span className={styles.accountPendingTag}>{t("Soon")}</span>
                            </button>}
                        </li>
                    ))}
                    <li role="none">
                        <a
                            ref={(element) => {
                                itemRefs.current[notificationsIndex] = element;
                            }}
                            role="menuitem"
                            tabIndex={activeIndex === notificationsIndex ? 0 : -1}
                            className={styles.accountAction}
                            href={session?.isReal ? "/notifications" : notificationsHref}
                            onClick={() => setOpen(false)}
                        >
                            <Bell size={16} aria-hidden="true" />
                            {t("Notifications")}
                        </a>
                    </li>
                </ul>
                <div className={styles.accountSession} role="none">
                    <button
                        ref={(element) => {
                            itemRefs.current[signOutIndex] = element;
                        }}
                        type="button"
                        role="menuitem"
                        tabIndex={activeIndex === signOutIndex ? 0 : -1}
                        className={styles.accountAction}
                        onClick={signOut}
                    >
                        <LogOut size={16} aria-hidden="true" />
                        {t("Sign out")}
                    </button>
                </div>
            </div>
        </div>
    );
}
