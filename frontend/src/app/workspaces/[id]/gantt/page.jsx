import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import GanttView from '../../../../features/planning/components/GanttView';

export const metadata = {
  title: 'Gantt Chart | DevSphere',
};

export default async function WorkspaceGanttPage({ params }) {
  const resolvedParams = await params;
  const workspaceId = resolvedParams?.id || 'devsphere-core';

  return <LegacyProjectLink original={`/workspaces/${encodeURIComponent(workspaceId)}/gantt`}
    target={{ workspace: workspaceId, section: 'gantt' }} preview={<GanttView workspaceId={workspaceId} />} />;
}
