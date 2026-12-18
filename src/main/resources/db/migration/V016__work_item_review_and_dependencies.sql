ALTER TABLE work_items ADD COLUMN rejection_reason text;

-- Preserve the task for historical reporting, but remove incident edges from
-- the live graph, including edges left over by older versions.
DELETE FROM work_item_dependencies d USING work_items w
WHERE w.project_id = d.project_id AND w.deleted_at IS NOT NULL
  AND w.id IN (d.predecessor_id, d.successor_id);

CREATE FUNCTION ds_remove_deleted_item_edges() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM work_item_dependencies
    WHERE project_id = NEW.project_id AND NEW.id IN (predecessor_id, successor_id);
    RETURN NULL;
END $$;

CREATE TRIGGER remove_deleted_item_edges AFTER UPDATE OF deleted_at ON work_items
    FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
    EXECUTE FUNCTION ds_remove_deleted_item_edges();

-- Runs after a_project_scope locks the project, including for writes that
-- started before another transaction finished deleting a task.
CREATE FUNCTION ds_require_live_dependency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM work_items WHERE project_id = NEW.project_id
        AND id IN (NEW.predecessor_id, NEW.successor_id) AND deleted_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Dependency references a deleted item' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER live_dependency BEFORE INSERT OR UPDATE ON work_item_dependencies
    FOR EACH ROW EXECUTE FUNCTION ds_require_live_dependency();
