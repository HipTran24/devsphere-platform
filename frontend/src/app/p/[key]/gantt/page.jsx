import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import GanttView from '../../../../features/planning/components/GanttView';

export const metadata = {
  title: 'Gantt Chart | DevSphere',
};

export default async function ProjectGanttPage({ params }) {
  const resolvedParams = await params;
  const projectKey = resolvedParams?.key || 'DSP';

  return <LegacyProjectLink original={`/p/${encodeURIComponent(projectKey)}/gantt`}
    target={{ projectKey: projectKey, section: 'gantt' }} preview={<GanttView projectKey={projectKey} />} />;
}
