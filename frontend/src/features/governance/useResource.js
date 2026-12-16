"use client";

import { useCallback } from "react";
import useRefreshableResource from "../../hooks/useRefreshableResource";
import { apiFetch } from "../../lib/api-client";

export default function useResource(path, options) {
    const load = useCallback((signal) => apiFetch(path, { signal, cache: "no-store" }), [path]);
    const { loading, ...resource } = useRefreshableResource(path ? load : null, options);
    return { ...resource, pending: loading };
}
