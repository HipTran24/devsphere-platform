"use client";

import { useCallback, useEffect, useRef, useState } from 'react';

// Resources and mutations are discarded on unmount or account change by AccountShell.
export function useAccountResource(loader) {
    const [state, setState] = useState({ data: null, loading: true, error: null });
    const [revision, setRevision] = useState(0);
    const mounted = useRef(false);
    const generation = useRef(0);
    useEffect(() => {
        mounted.current = true;
        const request = ++generation.current;
        const controller = new AbortController();
        setState({ data: null, loading: true, error: null });
        loader({ signal: controller.signal }).then(data => {
            if (mounted.current && generation.current === request) setState({ data, loading: false, error: null });
        }).catch(error => {
            if (!controller.signal.aborted && mounted.current && generation.current === request) setState({ data: null, loading: false, error });
        });
        return () => { mounted.current = false; controller.abort(); };
    }, [loader, revision]);
    const reload = useCallback(() => setRevision(value => value + 1), []);
    return { ...state, reload, mounted };
}

export function useAccountMounted() {
    const mounted = useRef(false);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    return mounted;
}
