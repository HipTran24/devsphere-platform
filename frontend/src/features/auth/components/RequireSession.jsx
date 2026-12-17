"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { isSystemAdminSession } from "../sign-in-destination";

export default function RequireSession({ children, signInHref = "/login", allowAdmin = false }) {
    const { ready, session } = useAuth();
    const router = useRouter();
    const blockedAdmin = Boolean(ready && session && !allowAdmin && isSystemAdminSession(session));

    useEffect(() => {
        if (!ready) return;
        if (!session) router.replace(signInHref);
        else if (blockedAdmin) router.replace("/admin");
    }, [blockedAdmin, ready, router, session, signInHref]);

    return ready && session && !blockedAdmin ? children : null;
}
