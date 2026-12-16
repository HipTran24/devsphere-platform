"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api-client";

export default function useResource(path, { keepPreviousData = false } = {}) {
    const [version, setVersion] = useState(0);
    const [result, setResult] = useState(null);
    const key = JSON.stringify([path, version]);

    useEffect(() => {
        if (!path) return;
        const controller = new AbortController();
        apiFetch(path, { signal: controller.signal, cache: "no-store" }).then(
            (data) => { if (!controller.signal.aborted) setResult({ key, path, data }); },
            (error) => { if (!controller.signal.aborted) setResult({ key, path, error }); },
        );
        return () => controller.abort();
    }, [key, path]);

    const currentData = result?.key === key || (keepPreviousData && result?.path === path) ? result?.data : undefined;
    return {
        data: currentData,
        error: result?.key === key ? result.error : undefined,
        pending: !!path && result?.key !== key && currentData === undefined,
        reload: () => setVersion((current) => current + 1),
    };
}
