import LegacyProjectLink from "../../../../../features/project/LegacyProjectLink";

export const metadata = { title: "Project work item | DevSphere" };

export default async function WorkItemLinkPage({ params }) {
    const { projectId, taskId } = await params;
    const original = `/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(taskId)}`;
    return <LegacyProjectLink original={original} target={{ project: projectId, task: taskId, section: "backlog" }} />;
}
