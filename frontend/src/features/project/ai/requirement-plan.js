const WORK_KINDS = new Set(["CODE", "NON_CODE"]);
const PRIORITIES = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);

export function planDraft(items) {
    if (!Array.isArray(items) || !items.length || items.length > 20) return [];
    const keys = new Set();
    const draft = [];
    for (const item of items) {
        const { key, title, description = "", estimateMinutes, dependsOn, workKind, priority } = item ?? {};
        if (typeof key !== "string" || !key.trim() || key.length > 64 || keys.has(key)
            || typeof title !== "string" || typeof description !== "string"
            || !Array.isArray(dependsOn) || dependsOn.some((name) => !keys.has(name))) return [];
        const parsedEstimate = typeof estimateMinutes === "number" || (typeof estimateMinutes === "string" && estimateMinutes.trim() !== "")
            ? Number(estimateMinutes) : NaN;
        const normalizedKind = typeof workKind === "string" ? workKind.trim().toUpperCase() : "";
        const normalizedPriority = typeof priority === "string" ? priority.trim().toUpperCase() : "";
        keys.add(key);
        draft.push({
            key,
            title,
            description,
            estimateMinutes: Number.isInteger(parsedEstimate) && parsedEstimate > 0 ? parsedEstimate : "",
            dependsOn: [...new Set(dependsOn)],
            workKind: WORK_KINDS.has(normalizedKind) ? normalizedKind : "NON_CODE",
            priority: PRIORITIES.has(normalizedPriority) ? normalizedPriority : "MEDIUM",
            selected: true,
        });
    }
    return draft;
}

export function reviewPlan(draft) {
    const selected = draft.filter((item) => item.selected);
    const keys = new Set(selected.map((item) => item.key));
    const items = selected.map(({ key, title, description, estimateMinutes, workKind, priority }) => ({
        key, title: title.trim(), description, estimateMinutes: Number(estimateMinutes), workKind, priority,
    }));
    let error = "";
    if (selected.some(({ dependsOn }) => dependsOn.some((key) => !keys.has(key)))) {
        error = "Select all required predecessors.";
    } else if (items.some(({ title, estimateMinutes, description }) => !title || title.length > 255
        || description.length > 8000 || !Number.isInteger(estimateMinutes) || estimateMinutes <= 0
        || estimateMinutes > 2147483647)) {
        error = "Check task titles and estimates.";
    } else if (new Set(items.map(({ title }) => title.toLowerCase())).size !== items.length) {
        error = "Task titles must be distinct.";
    }
    return { items, error, minutes: items.reduce((total, task) => total + task.estimateMinutes, 0) };
}
