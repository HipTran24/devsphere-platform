"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import LoadingState from "../../../../components/ui/LoadingState";
import { useAuth } from "../../../../features/auth/components/AuthProvider";
import ClientMilestones from "../../../../features/project/gantt/ClientMilestones";

export default function ClientPortalRouteView({ slug }) {
    const { session } = useAuth();
    const router = useRouter();
    const isReal = Boolean(session?.isReal);

    useEffect(() => {
        if (!isReal) return;
        router.replace(`/w/${encodeURIComponent(slug)}/projects?section=client`);
    }, [isReal, router, slug]);

    if (isReal) {
        return (
            <main id="main-content" tabIndex={-1}>
                <LoadingState label="Opening Client Delivery Portal…" />
            </main>
        );
    }

    return <ClientMilestones key={slug} slug={slug} />;
}
