import RequireSession from "../../features/auth/components/RequireSession";
import WorkspaceSprintMotion from "../../features/workspace-home/components/WorkspaceSprintMotion";
import WorkspaceHomeMain from "../../features/workspace-home/components/WorkspaceHomeMain";

export const metadata = {
    title: "Workspace Home | DevSphere",
};

export default function WorkspaceHomePage() {
    return (
        <RequireSession>
            <WorkspaceHomeMain>
                <WorkspaceSprintMotion />
            </WorkspaceHomeMain>
        </RequireSession>
    );
}
