import { useEffect, useState } from "react";
import { requestGanttCriticalPath } from "./gantt-backend";

export function useCriticalPathImpact(config, taskId, dates) {
    const { slug, revision, scopeKey, ready, updateSnapshot, error: syncError } = config ?? {};
    const { plannedStart, plannedEnd } = dates ?? {};
    const key = config && dates ? JSON.stringify([revision, scopeKey, taskId, plannedStart, plannedEnd]) : null;
    const [attempt, setAttempt] = useState(0);
    const [response, setResponse] = useState(null);

    useEffect(() => {
        if (!key || !ready) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const itemIds = JSON.parse(scopeKey).map(({ id }) => id);
                const proposed = { taskId, plannedStart, plannedEnd };
                const { result, snapshot, error } = await requestGanttCriticalPath(slug, revision, itemIds, controller.signal, proposed);
                if (controller.signal.aborted) return;
                if (snapshot?.revision > revision) {
                    updateSnapshot((previous) => snapshot.revision > previous?.revision ? snapshot : previous);
                } else {
                    setResponse({ key, attempt, result, error });
                }
            } catch {
                if (!controller.signal.aborted) setResponse({ key, attempt, error: "Could not check the impact. Try again." });
            }
        }, 180);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [key, ready, attempt, slug, revision, scopeKey, taskId, plannedStart, plannedEnd, updateSnapshot]);

    if (!key) return null;
    const current = ready && response?.key === key && response.attempt === attempt ? response : null;
    return {
        result: current?.result,
        error: ready ? current?.error : syncError,
        retry: ready ? () => setAttempt((previous) => previous + 1) : null,
    };
}
