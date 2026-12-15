import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import SprintView from '../../../../features/sprints/components/SprintView';

export const metadata = {
  title: 'Sprint Board | DevSphere',
};

export default async function ProjectSprintsPage({ params }) {
  const resolvedParams = await params;
  const projectKey = resolvedParams?.key || 'DSP';

  return <LegacyProjectLink original={`/p/${encodeURIComponent(projectKey)}/sprints`}
    target={{ projectKey: projectKey, section: 'sprints' }} preview={<SprintView projectKey={projectKey} />} />;
}
