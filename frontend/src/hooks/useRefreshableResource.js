"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";

export const resourceRefreshInterval = 30_000;

function isTemporary(error) {
    const status = error?.status;
    return status === 0 || status === 408 || status === 429 || status >= 500;
}

export default function useRefreshableResource(load, {
    revision = 0, interval = resourceRefreshInterval, staleTime = 15_000, paused = false,
} = {}) {
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState(null);
    const reload = useCallback(() => setAttempt((value) => value + 1), []);
    const current = result?.load === load ? result : null;
    const isPaused = useEffectEvent(() => paused);

    useEffect(() => {
        if (!load) return;
        const controller = new AbortController();
        const { signal } = controller;
        let timer;
        let inFlight = false;
        let nextRequestAt = 0;
        let retryAfter = 0;

        function schedule() {
            window.clearTimeout(timer);
            if (interval > 0 && !signal.aborted && !document.hidden && navigator.onLine) {
                timer = window.setTimeout(refresh, Math.max(interval, retryAfter - Date.now()));
            }
        }

        async function read(background) {
            inFlight = true;
            window.clearTimeout(timer);
            try {
                const data = await load(signal);
                if (signal.aborted || (background && isPaused())) return;
                retryAfter = 0;
                setResult((previous) => {
                    if (background && previous?.load === load && !previous.error) {
                        try {
                            if (JSON.stringify(previous.data) === JSON.stringify(data)) return previous;
                        } catch { /* fall through */ }
                    }
                    return { load, data };
                });
            } catch (error) {
                if (signal.aborted) return;
                if (error?.status === 429) retryAfter = Date.now() + (error.retryAfterSeconds || 0) * 1000;
                setResult((previous) => (
                    background && isTemporary(error) && previous?.load === load && !previous.error
                        ? previous : { load, error }
                ));
            } finally {
                inFlight = false;
                nextRequestAt = Date.now() + staleTime;
                schedule();
            }
        }

        function refresh(event) {
            if (document.hidden || !navigator.onLine || inFlight || signal.aborted) return;
            const minTime = event?.type === "online" ? retryAfter : Math.max(nextRequestAt, retryAfter);
            if (isPaused() || Date.now() < minTime) {
                schedule();
                return;
            }
            void read(true);
        }

        void read(false);
        if (interval > 0) {
            window.addEventListener("focus", refresh);
            window.addEventListener("online", refresh);
            document.addEventListener("visibilitychange", refresh);
        }
        return () => {
            controller.abort();
            window.clearTimeout(timer);
            window.removeEventListener("focus", refresh);
            window.removeEventListener("online", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [load, interval, staleTime, revision, attempt]);

    return { data: current?.data, error: current?.error, loading: Boolean(load && !current), reload };
}
