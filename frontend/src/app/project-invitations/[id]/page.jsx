import { notFound } from "next/navigation";
import ProjectInvitationRecipient from "../../../features/project/members/ProjectInvitationRecipient";
import { invitationIdPattern } from "../../../features/project/members/project-invitations-api";

export const metadata = { title: "Project invitation | DevSphere", referrer: "no-referrer" };

export default async function ProjectInvitationPage({ params }) {
    const { id } = await params;
    if (!invitationIdPattern.test(id)) notFound();
    return <ProjectInvitationRecipient id={id} />;
}
