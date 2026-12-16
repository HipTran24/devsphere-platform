"use client";

import { useMemo } from "react";
import { useAuth } from "../../auth/components/AuthProvider";
import { projectDeliveryApi } from "./delivery-api";
import { getDeliveryAccess } from "./delivery-model";
import { NoRecords } from "./DeliveryUI";
import RequirementsDelivery from "./RequirementsDelivery";
import WorkDelivery from "./WorkDelivery";
import SprintDelivery from "./SprintDelivery";
import ControlTowerDelivery from "./ControlTowerDelivery";
import styles from "./Delivery.module.css";

const deliverySections = {
    Requirements: RequirementsDelivery,
    "Change Requests": RequirementsDelivery,
    Backlog: WorkDelivery,
    Board: WorkDelivery,
    Sprints: SprintDelivery,
    "Control Tower": ControlTowerDelivery,
};

export default function ProjectDelivery({ workspaceId, projectId, userId, roles, members, section, slug, linkedTaskId }) {
    const { session } = useAuth();
    const api = useMemo(() => projectDeliveryApi(workspaceId, projectId), [workspaceId, projectId]);
    const access = getDeliveryAccess(roles);
    const View = Object.hasOwn(deliverySections, section) ? deliverySections[section] : null;
    const live = session?.isReal && session.user.id === userId && workspaceId && projectId && access.allowed;
    return (
        <main className={styles.page} id="main-content" tabIndex={-1}>
            {live && View ? <View key={JSON.stringify([userId, workspaceId, projectId, section, linkedTaskId, roles])}
                api={api} access={access} userId={userId} members={members} slug={slug} linkedTaskId={linkedTaskId}
                board={section === "Board"} initialTab={section} /> :
                <NoRecords title="Project section unavailable" description="Open this section from an authorized project." />}
        </main>
    );
}
