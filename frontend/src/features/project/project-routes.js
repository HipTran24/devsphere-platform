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
    "workspace-members": "Workspace members",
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

export function availableProjectLinks(slug, roles) {
    const manager = roles.includes("PM");
    const scheduled = manager || roles.includes("DEVELOPER");
    return Object.fromEntries(Object.entries(projectSections)
        .filter(([key]) => {
            if (["planning", "milestones", "client", "settings", "workspace-members"].includes(key)) return manager;
            if (["gantt", "capacity"].includes(key)) return scheduled;
            return true;
        })
        .map(([key, name]) => [name, projectHref(slug, key)]));
}
