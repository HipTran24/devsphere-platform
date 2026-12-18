CREATE OR REPLACE FUNCTION ds_work_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_type text; allowed boolean;
BEGIN
    IF NEW.parent_id IS NOT NULL THEN
        SELECT type INTO parent_type FROM work_items WHERE id=NEW.parent_id AND project_id=NEW.project_id AND deleted_at IS NULL;
        allowed := (NEW.type='USER_STORY' AND parent_type='EPIC')
          OR (NEW.type IN ('TASK','BUG') AND parent_type='USER_STORY')
          OR (NEW.type='SUBTASK' AND parent_type IN ('TASK','BUG'));
        IF NOT COALESCE(allowed,false) THEN RAISE EXCEPTION 'Invalid Work Item hierarchy' USING ERRCODE='23514'; END IF;
        IF EXISTS (WITH RECURSIVE ancestors(id,parent_id) AS (
          SELECT id,parent_id FROM work_items WHERE id=NEW.parent_id
          UNION SELECT w.id,w.parent_id FROM work_items w JOIN ancestors a ON w.id=a.parent_id
        ) SELECT 1 FROM ancestors WHERE id=NEW.id) THEN
          RAISE EXCEPTION 'Work Item hierarchy cycle' USING ERRCODE='23514';
        END IF;
    END IF;
    IF NEW.assignee_id IS NOT NULL AND NOT ds_has_project_role(NEW.project_id,NEW.assignee_id,'DEVELOPER') THEN
        -- Historical DONE assignments survive later role revocation.
        IF TG_OP='INSERT' OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id THEN
            RAISE EXCEPTION 'Assignee requires active DEVELOPER role' USING ERRCODE='23514';
        END IF;
    END IF;
    IF TG_OP='UPDATE' AND OLD.status='DONE' AND (
        NEW.status IS DISTINCT FROM OLD.status OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
        OR NEW.estimate_minutes IS DISTINCT FROM OLD.estimate_minutes OR NEW.remaining_minutes IS DISTINCT FROM OLD.remaining_minutes
        OR NEW.parent_id IS DISTINCT FROM OLD.parent_id OR NEW.sprint_id IS DISTINCT FROM OLD.sprint_id
        OR NEW.requirement_id IS DISTINCT FROM OLD.requirement_id OR NEW.due_at IS DISTINCT FROM OLD.due_at
        OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
        OR NEW.accepted_by IS DISTINCT FROM OLD.accepted_by OR NEW.is_blocked) THEN
        RAISE EXCEPTION 'DONE Work Item scope and schedule are frozen' USING ERRCODE='23514';
    END IF;
    IF NEW.type IN ('TASK','SUBTASK','BUG') THEN
        IF TG_OP='INSERT' AND NEW.status<>'TO_DO' THEN
            RAISE EXCEPTION 'New Task starts TO_DO' USING ERRCODE='23514';
        END IF;
        IF TG_OP='UPDATE' AND NEW.status<>OLD.status AND NOT (
            (OLD.status='TO_DO' AND NEW.status='IN_PROGRESS') OR
            (OLD.status='IN_PROGRESS' AND NEW.status IN ('TO_DO','IN_REVIEW')) OR
            (OLD.status='IN_REVIEW' AND NEW.status IN ('DONE','IN_PROGRESS'))
        ) THEN RAISE EXCEPTION 'Invalid Task state transition' USING ERRCODE='23514'; END IF;
        IF NEW.status='DONE' AND (TG_OP='INSERT' OR OLD.status<>'DONE') AND NOT ds_has_project_role(NEW.project_id,NEW.accepted_by,'PM') THEN
            RAISE EXCEPTION 'Task acceptance requires active PM' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
