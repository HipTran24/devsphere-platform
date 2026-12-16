import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import BacklogView from '../../../../features/backlog/components/BacklogView';

export const metadata = {
  title: 'Project Backlog | DevSphere',
};

export default async function ProjectBacklogPage({ params }) {
  const resolvedParams = await params;
  const projectKey = resolvedParams?.key || 'DSP';

  return <LegacyProjectLink original={`/p/${encodeURIComponent(projectKey)}/backlog`}
    target={{ projectKey: projectKey, section: 'backlog' }} preview={<BacklogView projectKey={projectKey} />} />;
}
