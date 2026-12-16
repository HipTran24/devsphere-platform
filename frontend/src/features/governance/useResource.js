"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api-client";

export default function useResource(path) {
    const [version, setVersion] = useState(0);
    const [result, setResult] = useState(null);
    const key = JSON.stringify([path, version]);

    useEffect(() => {
        if (!path) return;
        const controller = new AbortController();
        apiFetch(path, { signal: controller.signal, cache: "no-store" }).then(
            (data) => { if (!controller.signal.aborted) setResult({ key, data }); },
            (error) => { if (!controller.signal.aborted) setResult({ key, error }); },
        );
        return () => controller.abort();
    }, [key, path]);

    return {
        data: result?.key === key ? result.data : undefined,
        error: result?.key === key ? result.error : undefined,
        pending: !!path && result?.key !== key,
        reload: () => setVersion((current) => current + 1),
    };
}
