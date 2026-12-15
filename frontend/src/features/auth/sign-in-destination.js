const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const invitationPath = new RegExp(`^/project-invitations/${uuid}$`, "i");
const deadlinePath = new RegExp(`^/w/[a-z0-9]+(?:-[a-z0-9]+)*/deadline-review/${uuid}$`, "i");

export function safeSignInDestination(path) {
    if (typeof path !== "string" || path.length > 156) return undefined;
    // Full-string comparison also rejects a final newline, which RegExp $ can ignore.
    if (path.match(invitationPath)?.[0] === path || path.match(deadlinePath)?.[0] === path) return path;
    return undefined;
}
