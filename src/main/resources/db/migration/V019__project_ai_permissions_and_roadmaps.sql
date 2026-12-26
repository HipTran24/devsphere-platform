CREATE TABLE project_ai_access (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    project_id uuid NOT NULL,
    requester_id uuid NOT NULL REFERENCES users(id),
    capability text NOT NULL CHECK (capability IN ('REPOSITORY_CONTEXT', 'FULL_ACCESS')),
    reason varchar(500) NOT NULL,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'REVOKED')),
    decided_by uuid REFERENCES users(id),
    decided_at timestamptz,
    one_run boolean,
    expires_at timestamptz,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id),
    CHECK (status <> 'APPROVED' OR (decided_by IS NOT NULL AND one_run IS NOT NULL AND expires_at IS NOT NULL))
);

CREATE UNIQUE INDEX uq_project_ai_pending
    ON project_ai_access(project_id, requester_id, capability) WHERE status = 'PENDING';
CREATE INDEX idx_project_ai_active
    ON project_ai_access(project_id, requester_id, capability, expires_at) WHERE status = 'APPROVED';

CREATE TABLE project_ai_roadmaps (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    project_id uuid NOT NULL,
    created_by uuid NOT NULL REFERENCES users(id),
    ai_job_id uuid NOT NULL,
    source_project_version bigint NOT NULL,
    content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id),
    FOREIGN KEY (project_id, ai_job_id) REFERENCES ai_jobs(project_id, id),
    UNIQUE (project_id, id)
);

CREATE TABLE project_ai_roadmap_proposals (
    project_id uuid NOT NULL,
    roadmap_id uuid NOT NULL,
    proposal_id uuid PRIMARY KEY,
    phase_no integer NOT NULL CHECK (phase_no >= 0),
    applied_keys jsonb CHECK (applied_keys IS NULL OR jsonb_typeof(applied_keys) = 'object'),
    FOREIGN KEY (project_id, roadmap_id) REFERENCES project_ai_roadmaps(project_id, id),
    FOREIGN KEY (project_id, proposal_id) REFERENCES plan_proposals(project_id, id)
);

CREATE INDEX idx_project_ai_roadmap_proposals ON project_ai_roadmap_proposals(roadmap_id, phase_no);
