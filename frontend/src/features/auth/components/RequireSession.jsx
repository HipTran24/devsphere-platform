"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "./AuthProvider";

export default function RequireSession({ children, signInHref = "/login" }) {
    const { ready, session } = useAuth();
    const router = useRouter();

    useEffect(() => {
        if (ready && !session) router.replace(signInHref);
    }, [ready, session, router, signInHref]);

    return ready && session ? children : null;
}
