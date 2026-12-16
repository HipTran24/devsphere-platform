import LegacyProjectLink from '../../../../features/project/LegacyProjectLink';
import PlanApprovalView from '../../../../features/planning/components/PlanApprovalView';

export const metadata = {
  title: 'Plan Approval | DevSphere',
};

export default async function WorkspacePlanApprovalPage({ params }) {
  const resolvedParams = await params;
  const workspaceId = resolvedParams?.id || 'devsphere-core';

  return <LegacyProjectLink original={`/workspaces/${encodeURIComponent(workspaceId)}/plan-approval`}
    target={{ workspace: workspaceId, section: 'planning' }} preview={<PlanApprovalView workspaceId={workspaceId} />} />;
}
