"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api-client";

const EVENT_NAME = "devsphere:active-ai-changed";
const CACHE_TTL_MS = 30_000;

let cachedProfile = null;
let cachedAt = 0;
let inflight = null;

export function resolveActiveAiInfo(profile) {
    if (profile?.activeSource === "PERSONAL") {
        const connections = Array.isArray(profile.connections) ? profile.connections : [];
        const active = connections.find((item) => item?.connectionId === profile.activeConnectionId)
            || connections.find((item) => item?.enabled);
        const model = typeof active?.model === "string" ? active.model.trim() : "";
        if (model) {
            return { name: model, model, isPersonal: true };
        }
    }
    return { name: "Mi", model: "", isPersonal: false };
}

export function resolveActiveAiName(profile) {
    return resolveActiveAiInfo(profile).name;
}

export function notifyActiveAiChanged(profile) {
    if (profile && typeof profile === "object") {
        cachedProfile = profile;
        cachedAt = Date.now();
    } else {
        cachedProfile = null;
        cachedAt = 0;
    }
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: profile ?? null }));
    }
}

async function fetchActiveAiProfile() {
    const now = Date.now();
    if (cachedProfile && now - cachedAt < CACHE_TTL_MS) {
        return cachedProfile;
    }
    if (inflight) {
        return inflight;
    }
    inflight = apiFetch("/api/v1/users/me/ai/provider", { cache: "no-store" })
        .then((view) => {
            if (view && (Array.isArray(view.connections) || view.systemAi || view.quota || view.activeSource)) {
                cachedProfile = view;
                cachedAt = Date.now();
                return view;
            }
            return null;
        })
        .catch(() => null)
        .finally(() => {
            inflight = null;
        });
    return inflight;
}

export function useActiveAiName(externalProfile) {
    const [profile, setProfile] = useState(() => (externalProfile !== undefined ? externalProfile : cachedProfile));

    useEffect(() => {
        if (externalProfile !== undefined) {
            return undefined;
        }
        let active = true;

        function onChange(event) {
            if (!active) return;
            if (event?.detail && typeof event.detail === "object") {
                setProfile(event.detail);
            } else {
                void fetchActiveAiProfile().then((view) => {
                    if (active) setProfile(view);
                });
            }
        }

        window.addEventListener(EVENT_NAME, onChange);
        void fetchActiveAiProfile().then((view) => {
            if (active && view) setProfile(view);
        });
        return () => {
            active = false;
            window.removeEventListener(EVENT_NAME, onChange);
        };
    }, [externalProfile]);

    return resolveActiveAiInfo(externalProfile !== undefined ? externalProfile : profile);
}
