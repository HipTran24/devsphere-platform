"use client";

import { useCallback, useEffect, useRef } from 'react';
import useRefreshableResource from '../../hooks/useRefreshableResource';

// Resources and mutations are discarded on unmount or account change by AccountShell.
export function useAccountResource(loader, options = { interval: 0 }) {
    const load = useCallback((signal) => loader({ signal }), [loader]);
    return useRefreshableResource(load, options);
}

export function useAccountMounted() {
    const mounted = useRef(false);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    return mounted;
}
