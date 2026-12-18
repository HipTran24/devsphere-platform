function asList(payload) {
    if (Array.isArray(payload)) return payload;
    for (const key of ["content", "items", "entries"]) {
        if (Array.isArray(payload?.[key])) return payload[key];
    }
    throw new TypeError("Unexpected overview response");
}

export async function loadOverview(read, { schedule, milestones }) {
    const issues = {};
    async function list(key, path, allowed = true) {
        if (!allowed) {
            issues[key] = "Access restricted";
            return null;
        }
        try {
            return asList(await read(path));
        } catch (error) {
            if (error.name === "AbortError") throw error;
            issues[key] = error.status === 403 ? "Access restricted" : "Could not load data";
            return null;
        }
    }
    const [items, sprints, milestoneRows, alerts, scheduleEntries, channels] = await Promise.all([
        list("items", "/work-items"),
        list("sprints", "/sprints"),
        list("milestones", "/milestones", milestones),
        list("alerts", "/alerts"),
        list("schedule", "/schedule", schedule),
        list("messages", "/chat/channels"),
    ]);
    const activeSprint = sprints?.find((sprint) => sprint.status === "ACTIVE") ?? null;
    const primaryChannel = channels?.find((channel) => channel.type === "PROJECT") ?? channels?.[0];
    const recentMessages = primaryChannel?.id
        ? (await list("messages", `/chat/channels/${encodeURIComponent(primaryChannel.id)}/messages?page=0&size=4&sort=sentAt,desc`))
            ?.filter((message) => message?.senderKind !== "AI") ?? null
        : channels;
    return { items, activeSprint, milestones: milestoneRows, alerts, scheduleEntries, primaryChannel, recentMessages, issues };
}
