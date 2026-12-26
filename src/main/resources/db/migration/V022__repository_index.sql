-- Only a project creator with an approved repository grant can schedule indexing.
CREATE TABLE ai_source_scans (
    project_id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    repository_id uuid NOT NULL UNIQUE,
    requested_by uuid NOT NULL REFERENCES users(id),
    session_id uuid NOT NULL,
    grant_id uuid NOT NULL REFERENCES project_ai_access(id) ON DELETE CASCADE,
    automatic boolean NOT NULL,
    run_id uuid NOT NULL DEFAULT gen_random_uuid(),
    state text NOT NULL CHECK (state IN ('QUEUED','RUNNING','READY','PARTIAL','FAILED')),
    error_code text,
    started_at timestamptz,
    finished_at timestamptz,
    due_at timestamptz,
    lease_until timestamptz,
    FOREIGN KEY (workspace_id,project_id) REFERENCES projects(workspace_id,id),
    FOREIGN KEY (project_id,repository_id) REFERENCES github_repositories(project_id,id) ON DELETE CASCADE
);
CREATE INDEX ai_scan_due ON ai_source_scans(due_at);

CREATE TABLE ai_source_heads (
    repository_id uuid NOT NULL REFERENCES ai_source_scans(repository_id) ON DELETE CASCADE,
    branch text NOT NULL,
    sha varchar(40) NOT NULL,
    is_default boolean NOT NULL,
    error_code text,
    PRIMARY KEY(repository_id,branch)
);
CREATE INDEX ai_source_heads_revision ON ai_source_heads(repository_id,sha);

-- One encrypted structural inventory for branches sharing a commit. Never persist source bodies.
CREATE TABLE ai_source_graphs (
    repository_id uuid NOT NULL REFERENCES ai_source_scans(repository_id) ON DELETE CASCADE,
    sha varchar(40) NOT NULL,
    file_count integer NOT NULL,
    omitted integer NOT NULL,
    line_count integer NOT NULL,
    symbols integer NOT NULL,
    links integer NOT NULL,
    truncated boolean NOT NULL,
    encrypted_graph text NOT NULL,
    indexed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (repository_id,sha)
);

CREATE FUNCTION ds_refresh_source_heads() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.process_status='DONE' AND NEW.event_type IN ('push','create','delete') THEN
        UPDATE ai_source_scans SET due_at=clock_timestamp()
        WHERE repository_id=NEW.repository_id AND project_id=NEW.project_id AND automatic;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER refresh_source_heads AFTER INSERT OR UPDATE OF process_status ON github_events
FOR EACH ROW EXECUTE FUNCTION ds_refresh_source_heads();

CREATE FUNCTION ds_drop_disconnected_index() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT NEW.active OR NEW.github_installation_id<>OLD.github_installation_id
        OR NEW.github_repo_id<>OLD.github_repo_id OR NEW.full_name<>OLD.full_name OR NEW.private<>OLD.private THEN
        DELETE FROM ai_source_scans WHERE repository_id=OLD.id;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER drop_disconnected_index AFTER UPDATE ON github_repositories
FOR EACH ROW EXECUTE FUNCTION ds_drop_disconnected_index();
