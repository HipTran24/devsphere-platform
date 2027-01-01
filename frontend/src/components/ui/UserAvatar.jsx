"use client";

import { useEffect, useState } from "react";
import { avatarInitials, avatarStyle } from "../../lib/avatar";
import { getCachedAvatarUrl, loadUserAvatarUrl, subscribeAvatarCache } from "../../lib/avatar-cache";
import styles from "./UserAvatar.module.css";

export default function UserAvatar({
    userId,
    displayName = "",
    email = "",
    avatarKey = null,
    avatarColor = null,
    size = 36,
    shape = "circle",
    className = "",
    alt = "",
}) {
    const [src, setSrc] = useState(() => getCachedAvatarUrl(userId, avatarKey));
    const [broken, setBroken] = useState(false);

    useEffect(() => {
        setBroken(false);
        if (!userId || !avatarKey) {
            setSrc(null);
            return undefined;
        }
        let cancelled = false;
        const sync = () => {
            if (!cancelled) {
                setSrc(getCachedAvatarUrl(userId, avatarKey));
            }
        };
        const unsubscribe = subscribeAvatarCache(sync);
        const existing = getCachedAvatarUrl(userId, avatarKey);
        if (existing) {
            setSrc(existing);
        } else {
            void loadUserAvatarUrl(userId, avatarKey).then((url) => {
                if (!cancelled) setSrc(url);
            });
        }
        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [userId, avatarKey]);

    const colorVars = avatarStyle({ avatarColor, email, id: userId, displayName });
    const initials = avatarInitials(displayName || email || "?");
    const fontSize = Math.max(11, Math.round(size * 0.36));
    const shapeClass = shape === "rounded" ? styles.rounded : styles.circle;

    return (
        <span
            className={`${styles.avatar} ${shapeClass} ${className}`.trim()}
            style={{
                ...colorVars,
                width: `${size}px`,
                height: `${size}px`,
                fontSize: `${fontSize}px`,
            }}
            aria-hidden={alt ? undefined : "true"}
        >
            {src && !broken ? (
                <img
                    className={styles.image}
                    src={src}
                    alt={alt}
                    onError={() => setBroken(true)}
                />
            ) : (
                <span className={styles.initials}>{initials || "?"}</span>
            )}
        </span>
    );
}
