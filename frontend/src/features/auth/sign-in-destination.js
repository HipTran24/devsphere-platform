import { projectSections, routeId } from "../project/project-routes.js";

const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const invitationPath = new RegExp(`^/project-invitations/${uuid}$`, "i");
const deadlinePath = new RegExp(`^/w/[a-z0-9]+(?:-[a-z0-9]+)*/deadline-review/${uuid}$`, "i");
const workspaceSlug = "[a-z0-9]+(?:-[a-z0-9]+)*";
const projectPath = new RegExp(`^/w/${workspaceSlug}/projects$`);
const legacyPaths = [
    new RegExp(`^/workspaces/${uuid}/projects/${uuid}/chat/${uuid}$`, "i"),
    new RegExp(`^/projects/${uuid}/work-items/${uuid}$`, "i"),
    new RegExp(`^/workspaces/${workspaceSlug}/(?:backlog|gantt|sprints|plan-approval)$`, "i"),
    /^\/p\/[a-z0-9]{2,16}\/(?:backlog|gantt|sprints|plan-approval)$/i,
];

export function safeSignInDestination(path) {
    if (typeof path !== "string" || path.length > 420 || /[\\\u0000-\u0020\u007f#]/u.test(path)) return undefined;
    if ([invitationPath, deadlinePath, ...legacyPaths].some((pattern) => pattern.test(path))) return path;
    const [pathname, query, extra] = path.split("?");
    if (!projectPath.test(pathname) || extra !== undefined) return undefined;
    const params = new URLSearchParams(query);
    const seen = new Set();
    for (const [key, value] of params) {
        if (seen.has(key) || (key === "section" ? !Object.hasOwn(projectSections, value)
            : !["task", "channel", "proposal", "project"].includes(key) || !routeId(value))) return undefined;
        seen.add(key);
    }
    return params.size ? `${pathname}?${params}` : pathname;
}

export function isSystemAdminSession(session) {
    return Boolean(session?.isReal && session.user?.systemRole === "ADMIN");
}

export function safePasswordSignInDestination(path) {
    return path === "/admin" ? path : safeSignInDestination(path);
}

export function signedInDestination(session, returnTo) {
    if (isSystemAdminSession(session)) return "/admin";
    return safePasswordSignInDestination(returnTo) ?? "/workspace-home";
}

export function loginHref(returnTo) {
    const safe = safePasswordSignInDestination(returnTo);
    return safe ? `/login?${new URLSearchParams({ returnTo: safe })}` : "/login";
}
