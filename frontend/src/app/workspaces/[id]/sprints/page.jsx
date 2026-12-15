import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import SprintView from '../../../../features/sprints/components/SprintView';

export const metadata = {
  title: 'Sprint Board | DevSphere',
};

export default async function WorkspaceSprintsPage({ params }) {
  const resolvedParams = await params;
  const workspaceId = resolvedParams?.id || 'devsphere-core';

  return <LegacyProjectLink original={`/workspaces/${encodeURIComponent(workspaceId)}/sprints`}
    target={{ workspace: workspaceId, section: 'sprints' }} preview={<SprintView workspaceId={workspaceId} />} />;
}
