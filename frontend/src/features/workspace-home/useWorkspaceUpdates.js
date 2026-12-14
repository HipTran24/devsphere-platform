"use client";

import { useSyncExternalStore } from "react";
import { workspaceStorageKey } from "./demo-workspaces";

function subscribe(onChange) {
    function handleStorage(event) {
        if (event.key === workspaceStorageKey || event.key === null) onChange();
    }
    window.addEventListener("storage", handleStorage);
    window.addEventListener(workspaceStorageKey, onChange);
    return () => {
        window.removeEventListener("storage", handleStorage);
        window.removeEventListener(workspaceStorageKey, onChange);
    };
}

function snapshot() {
    try {
        return window.localStorage.getItem(workspaceStorageKey);
    } catch {
        return null;
    }
}

export default function useWorkspaceUpdates() {
    useSyncExternalStore(subscribe, snapshot, () => null);
}
