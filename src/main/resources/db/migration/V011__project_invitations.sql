ALTER TABLE background_jobs DROP CONSTRAINT background_jobs_job_kind_check;
ALTER TABLE background_jobs ADD CONSTRAINT background_jobs_job_kind_check CHECK (
    job_kind IN ('OUTBOX_EVENT', 'WEBHOOK_RETRY', 'NOTIFICATION_EMAIL', 'GITHUB_BACKFILL',
                 'REPORT_EXPORT', 'SCHEDULE_SOLVE', 'IDEMPOTENCY', 'BACKUP_CHECK',
                 'AUTH_VERIFY_EMAIL', 'AUTH_RESET_PASSWORD', 'PROJECT_INVITATION_EMAIL')
);

CREATE TABLE project_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    project_id uuid NOT NULL,
    email citext NOT NULL,
    role varchar(12) NOT NULL CHECK (role IN ('DEVELOPER','CLIENT','VIEWER')),
    invited_by uuid NOT NULL REFERENCES users(id),
    status varchar(12) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING','ACCEPTED','DECLINED','EXPIRED','REVOKED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    resend_at timestamptz NOT NULL,
    accepted_by uuid REFERENCES users(id),
    mail_job_id uuid UNIQUE,
    mail_generation integer NOT NULL DEFAULT 1 CHECK (mail_generation > 0),
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id),
    FOREIGN KEY (project_id, mail_job_id) REFERENCES background_jobs(project_id, id),
    CHECK (expires_at > created_at),
    CHECK ((status = 'ACCEPTED') = (accepted_by IS NOT NULL))
);

CREATE UNIQUE INDEX uq_project_invitation_pending ON project_invitations(project_id,email) WHERE status='PENDING';
CREATE INDEX idx_project_invitation_list ON project_invitations(project_id,created_at DESC,id);
CREATE INDEX idx_project_invitation_mail_leases ON background_jobs(locked_until,id)
    WHERE job_kind='PROJECT_INVITATION_EMAIL' AND status='RUNNING';
