const palettes = {
    amber: ["#FBBF24", "#000000"],
    navy: ["#172554", "#FFFFFF"],
    sky: ["#7DD3FC", "#000000"],
    wine: ["#881337", "#FFFFFF"],
};

const colors = Object.keys(palettes);

export function randomAvatarColor() {
    return colors[Math.floor(Math.random() * colors.length)];
}

export function avatarStyle({ avatarColor, email, id, displayName }) {
    const identity = email?.trim().toLowerCase() || id || displayName || "";
    let hash = 0;
    for (const char of identity) {
        hash = Math.imul(hash, 31) + char.codePointAt(0);
    }
    const color = colors.includes(avatarColor) ? avatarColor : colors[(hash >>> 0) % colors.length];
    const [background, text] = palettes[color];
    return { "--avatar-background": background, "--avatar-text": text };
}

export function avatarInitials(displayName) {
    const words = displayName.trim().split(/\s+/);
    return [words[0], words.length > 1 ? words.at(-1) : ""]
        .map((word) => Array.from(word)[0] ?? "")
        .join("")
        .toUpperCase();
}
