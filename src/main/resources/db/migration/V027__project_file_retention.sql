-- NULL means keep forever. If the policy has never been set, the service uses 15 days.
CREATE TABLE project_file_retention (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    days integer CHECK (days BETWEEN 1 AND 36500),
    version bigint NOT NULL DEFAULT 1,
    updated_by uuid NOT NULL REFERENCES users(id),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE projects ADD COLUMN files_closed_at timestamptz;
-- Previously closed projects receive a full grace period starting at rollout.
UPDATE projects SET files_closed_at=now() WHERE status IN ('COMPLETED','ARCHIVED');
CREATE FUNCTION ds_file_retention_clock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status NOT IN ('COMPLETED','ARCHIVED') THEN
        NEW.files_closed_at := NULL;
    ELSIF TG_OP='INSERT' OR OLD.files_closed_at IS NULL THEN
        NEW.files_closed_at := now();
    ELSE
        NEW.files_closed_at := OLD.files_closed_at;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER project_file_clock BEFORE INSERT OR UPDATE OF status ON projects
    FOR EACH ROW EXECUTE FUNCTION ds_file_retention_clock();
CREATE INDEX projects_files_due ON projects(files_closed_at) WHERE files_closed_at IS NOT NULL;
ALTER TABLE attachments ADD COLUMN staging_key varchar(512);
ALTER TABLE attachments ADD COLUMN purge_retry_at timestamptz;
CREATE INDEX attachments_file_list ON attachments(project_id, created_at DESC,id DESC);
