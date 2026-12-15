import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import BacklogView from '../../../../features/backlog/components/BacklogView';

export const metadata = {
  title: 'Workspace Backlog | DevSphere',
};

export default async function WorkspaceBacklogPage({ params }) {
  const resolvedParams = await params;
  const workspaceId = resolvedParams?.id || 'devsphere-core';

  return <LegacyProjectLink original={`/workspaces/${encodeURIComponent(workspaceId)}/backlog`}
    target={{ workspace: workspaceId, section: 'backlog' }} preview={<BacklogView workspaceId={workspaceId} />} />;
}
