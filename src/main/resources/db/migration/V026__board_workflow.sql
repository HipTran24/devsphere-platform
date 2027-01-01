-- No implicit delegation. A grant alone must never switch on an owner's automation.
CREATE TABLE board_workflows (
    project_id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    done_locked boolean NOT NULL DEFAULT false,
    granted_by uuid REFERENCES users(id),
    enabled_by uuid REFERENCES users(id),
    version bigint NOT NULL DEFAULT 0,
    last_scan_at timestamptz,
    last_result varchar(32),
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id,id) ON DELETE CASCADE,
    CHECK (enabled_by IS NULL OR (granted_by IS NOT NULL AND done_locked))
);
CREATE INDEX board_workflows_due ON board_workflows(last_scan_at) WHERE enabled_by IS NOT NULL;

-- Keep only a fingerprint and the most recent decision. Do not retain prompt text.
CREATE TABLE board_ai_checks (
    project_id uuid NOT NULL,
    work_item_id uuid PRIMARY KEY,
    fingerprint text NOT NULL,
    checked_at timestamptz NOT NULL DEFAULT now(),
    decision varchar(24) NOT NULL,
    FOREIGN KEY (project_id, work_item_id) REFERENCES work_items(project_id,id) ON DELETE CASCADE
);

CREATE FUNCTION ds_board_done_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM board_workflows WHERE project_id=NEW.project_id AND done_locked)
       AND (TG_OP = 'INSERT' OR OLD.status <> 'IN_REVIEW' OR NEW.is_blocked OR NOT EXISTS (
           SELECT 1 FROM projects p JOIN workspaces w ON w.id=p.workspace_id
           WHERE p.id=NEW.project_id AND w.owner_id=NEW.accepted_by
             AND NEW.accepted_by=NULLIF(current_setting('devsphere.actor_id', true),'')::uuid
             AND ds_has_project_role(p.id,w.owner_id,'PM')
       )) THEN
        RAISE EXCEPTION 'Done column is locked' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER board_done_insert BEFORE INSERT ON work_items
    FOR EACH ROW WHEN (NEW.status='DONE') EXECUTE FUNCTION ds_board_done_lock();
CREATE TRIGGER board_done_update BEFORE UPDATE OF status ON work_items
    FOR EACH ROW WHEN (NEW.status='DONE' AND OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION ds_board_done_lock();

-- Reducing access cancels delegation. Restoring a wider policy must not silently resume it.
CREATE FUNCTION ds_pause_board_ai() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE board_workflows SET enabled_by=NULL, version=version+1, last_result='ACCESS_REQUIRED'
    WHERE project_id=NEW.project_id AND workspace_id=NEW.workspace_id AND enabled_by=NEW.user_id;
    RETURN NEW;
END $$;
CREATE TRIGGER pause_board_ai AFTER INSERT OR UPDATE OF access_level,mode ON project_ai_preferences
    FOR EACH ROW WHEN (NEW.mode='OFF' OR NEW.access_level<>'FULL_WORKSPACE')
    EXECUTE FUNCTION ds_pause_board_ai();
