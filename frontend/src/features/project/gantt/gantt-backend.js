export function usesGanttBackend(slug) {
    return slug === process.env.NEXT_PUBLIC_GANTT_BACKEND_PROJECT;
}

export async function requestGanttSchedule(slug, { change, signal } = {}) {
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}`, {
        cache: "no-store", signal,
        ...(change && { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && Number.isSafeInteger(data?.revision) && Array.isArray(data.tasks)) return { snapshot: data };
    return {
        snapshot: response.status === 409 ? data?.latest : null,
        status: response.status,
        error: data?.message || (response.status === 403 ? "You do not have access to change this schedule."
            : "The schedule could not be loaded or saved. Try again."),
    };
}

export async function requestGanttCriticalPath(slug, expectedRevision, itemIds, signal, proposed) {
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision, itemIds, proposed }), cache: "no-store", signal,
    });
    const data = await response.json().catch(() => null);
    if (response.ok && (proposed ? data?.impact : data?.analysis)) return { result: data };
    return { snapshot: response.status === 409 ? data?.latest : null,
        error: data?.message || "Critical path could not be analyzed. Try again." };
}

export async function requestScheduleProposal(slug, action, payload, signal) {
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}?view=schedule-proposal`, {
        cache: "no-store", signal,
        ...(action && {
            method: action === "preview-proposal" || action === "optimize-proposal" ? "POST" : "PATCH",
            headers: { "Content-Type": "application/json",
                ...(action === "apply-proposal" && payload?.draftToken && { "Idempotency-Key": payload.draftToken }) },
            body: JSON.stringify({ action, ...payload }),
        }),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && Number.isSafeInteger(data?.revision)) return data;
    return {
        snapshot: data?.latest,
        conflict: response.status === 409,
        retryable: response.ok || response.status >= 500,
        error: data?.message || (response.status === 409 ? "The draft changed in another tab. Reopen Schedule proposals."
            : response.status === 400 ? "Check the tasks and proposed dates." : "Could not load or update the draft. Try again."),
    };
}

export function applyGanttSchedule(backlog, snapshot) {
    const scheduleTasks = snapshot?.tasks ?? [];
    const tasks = new Map(scheduleTasks.map((task) => [task.id, task]));
    const hasRemoteMilestones = Array.isArray(snapshot?.milestones);
    return {
        ...backlog,
        scheduleHistory: snapshot?.scheduleHistory,
        milestones: hasRemoteMilestones ? snapshot.milestones : snapshot ? backlog.milestones : [],
        milestoneScheduleTasks: hasRemoteMilestones ? scheduleTasks : undefined,
        items: backlog.items.map((item) => {
            const task = tasks.get(item.id);
            return { ...item, plannedStart: task?.plannedStart ?? undefined, plannedEnd: task?.plannedEnd ?? undefined,
                scheduleFrozen: task?.frozen ?? false,
                milestoneId: hasRemoteMilestones || !snapshot ? task?.milestoneId ?? undefined : item.milestoneId };
        }),
    };
}
