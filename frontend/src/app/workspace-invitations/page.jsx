import RequireSession from "../../features/auth/components/RequireSession";
import WorkspaceInvitationReply from "../../features/governance/WorkspaceInvitationReply";

export const metadata = { title: "Workspace invitation | DevSphere" };

export default function WorkspaceInvitationPage() {
    return <RequireSession><WorkspaceInvitationReply /></RequireSession>;
}
