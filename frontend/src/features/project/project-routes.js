export const projectSections = Object.freeze({
    overview: "Overview",
    members: "Members",
    requirements: "Requirements",
    backlog: "Backlog",
    board: "Board",
    sprints: "Sprints",
    gantt: "Gantt",
    milestones: "Milestones",
    "control-tower": "Control Tower",
    github: "GitHub",
    reports: "Reports",
    client: "Client portal",
    planning: "AI Planning",
    capacity: "Capacity",
    "ai-policy": "AI policy",
    "ai-settings": "AI settings",
    "workspace-members": "Workspace members",
    "ai-assistant": "AI Assistant",
    chat: "Chat",
    settings: "Settings",
});

const uuidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function routeId(value) {
    return typeof value === "string" && value.length === 36 && uuidPattern.test(value) ? value.toLowerCase() : null;
}

export function projectHref(slug, section = "overview", selection = {}) {
    const base = `/w/${encodeURIComponent(slug)}/projects`;
    const query = new URLSearchParams();
    if (section !== "overview" && Object.hasOwn(projectSections, section)) query.set("section", section);
    for (const name of ["task", "channel", "proposal", "project"]) {
        const id = routeId(selection[name]);
        if (id) query.set(name, id);
    }
    return query.size ? `${base}?${query}` : base;
}

export function availableProjectLinks(slug, roles, isOwner = false, isProjectCreator = isOwner) {
    const manager = roles.includes("PM");
    const scheduled = manager || roles.includes("DEVELOPER");
    const internalMember = roles.some((role) => role !== "CLIENT");
    return Object.fromEntries(Object.entries(projectSections)
        .filter(([key]) => {
            if (key === "ai-policy") return false;
            if (key === "ai-assistant") return Boolean(isProjectCreator);
            if (key === "ai-settings") return Boolean(isOwner) || internalMember;
            if (key === "workspace-members" || key === "settings") return isOwner || manager;
            if (["planning", "milestones", "client"].includes(key)) return manager;
            if (["gantt", "capacity"].includes(key)) return scheduled;
            return true;
        })
        .map(([key, name]) => [name, projectHref(slug, key)]));
}
