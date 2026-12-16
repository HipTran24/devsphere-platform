import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import PlanApprovalView from '../../../../features/planning/components/PlanApprovalView';

export const metadata = {
  title: 'Plan Approval | DevSphere',
};

export default async function ProjectPlanApprovalPage({ params }) {
  const resolvedParams = await params;
  const projectKey = resolvedParams?.key || 'DSP';

  return <LegacyProjectLink original={`/p/${encodeURIComponent(projectKey)}/plan-approval`}
    target={{ projectKey: projectKey, section: 'planning' }} preview={<PlanApprovalView projectKey={projectKey} />} />;
}
