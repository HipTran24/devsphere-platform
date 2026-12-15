"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import ErrorState from "../../components/ui/ErrorState";
import EmptyState from "../../components/ui/EmptyState";
import LoadingState from "../../components/ui/LoadingState";
import RequireSession from "../auth/components/RequireSession";
import { isAuthMock } from "../auth/api";
import { loginHref } from "../auth/sign-in-destination";
import { useAuth } from "../auth/components/AuthProvider";
import { resolveProjectLink } from "./legacy-project-link";
import styles from "./ProjectPage.module.css";

export default function LegacyProjectLink({ original, target, preview }) {
    const { session } = useAuth();
    if (isAuthMock && preview && !session?.isReal) return preview;
    return <RequireSession signInHref={loginHref(original)}>
        <ProjectLinkLookup key={JSON.stringify([session?.user.id, target])} target={target} isReal={session?.isReal} />
    </RequireSession>;
}

function ProjectLinkLookup({ target, isReal }) {
    const router = useRouter();
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState(null);
    useEffect(() => {
        if (!isReal) return;
        const controller = new AbortController();
        resolveProjectLink(target, { signal: controller.signal }).then((href) => {
            if (controller.signal.aborted) return;
            if (href) router.replace(href);
            else setResult({ attempt, unavailable: true });
        }, (error) => {
            if (!controller.signal.aborted) setResult({ attempt, error });
        });
        return () => controller.abort();
    }, [attempt, isReal, router, target]);

    return <main id="main-content" tabIndex={-1} className={styles.page}>
        {!isReal || result?.unavailable ? <EmptyState title="Project link unavailable"
            description="Open a workspace to find the project and its available sections."
            actionLabel="Open workspaces" actionHref="/workspace-home#my-workspaces" />
            : result?.error && result.attempt === attempt ? <ErrorState title="Could not open project"
                message="Check your connection and try again." onRetry={() => setAttempt((value) => value + 1)} />
                : <LoadingState label="Opening project…" />}
    </main>;
}
