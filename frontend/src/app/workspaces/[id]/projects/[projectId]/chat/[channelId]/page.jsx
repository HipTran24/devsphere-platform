import LegacyProjectLink from "../../../../../../../features/project/LegacyProjectLink";

export const metadata = { title: "Project chat | DevSphere" };

export default async function ChatLinkPage({ params }) {
    const { id, projectId, channelId } = await params;
    const original = `/workspaces/${encodeURIComponent(id)}/projects/${encodeURIComponent(projectId)}/chat/${encodeURIComponent(channelId)}`;
    return <LegacyProjectLink original={original} target={{ workspace: id, project: projectId, channel: channelId, section: "chat" }} />;
}
