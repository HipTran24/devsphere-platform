"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "./AuthProvider";

export default function RequireSession({ children }) {
    const { ready, session } = useAuth();
    const router = useRouter();

    useEffect(() => {
        if (ready && !session) router.replace("/login");
    }, [ready, session, router]);

    return ready && session ? children : null;
}
