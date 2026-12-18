-- A workspace membership created solely to accept a project invitation carries
-- no independent workspace access after the user's last project grant ends.
ALTER TABLE workspace_members ADD COLUMN project_only boolean NOT NULL DEFAULT false;

-- On first acceptance the membership and role were both inserted using now()
-- in the same transaction. Preserve independently joined members and owners.
UPDATE workspace_members wm SET project_only = true
WHERE wm.role = 'MEMBER' AND wm.status = 'ACTIVE'
  AND EXISTS (
    SELECT 1 FROM project_invitations i
    JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = i.accepted_by
    JOIN project_member_roles r ON r.project_member_id = pm.id AND r.role = i.role
    WHERE i.workspace_id = wm.workspace_id AND i.accepted_by = wm.user_id
      AND i.status = 'ACCEPTED' AND r.granted_at = wm.joined_at
  )
  AND NOT EXISTS (
    SELECT 1 FROM workspace_invitations wi JOIN users u ON u.email = wi.email
    WHERE wi.workspace_id = wm.workspace_id AND u.id = wm.user_id
      AND wi.status = 'ACCEPTED' AND wi.accepted_at >= wm.joined_at
  );

UPDATE workspace_members wm SET status = 'REMOVED'
WHERE wm.project_only AND NOT EXISTS (
    SELECT 1 FROM project_members pm
    JOIN project_member_roles r ON r.project_member_id = pm.id AND r.revoked_at IS NULL
    WHERE pm.workspace_id = wm.workspace_id AND pm.user_id = wm.user_id AND pm.status = 'ACTIVE'
);
