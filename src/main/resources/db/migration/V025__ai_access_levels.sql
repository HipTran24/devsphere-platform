ALTER TABLE project_ai_preferences
    ADD COLUMN access_level text NOT NULL DEFAULT 'FULL_WORKSPACE'
        CHECK (access_level IN ('NONE', 'LIMITED_ASK', 'FULL_WORKSPACE')),
    ADD COLUMN chat_auto_expand boolean NOT NULL DEFAULT false;

-- Standing FULL_WORKSPACE / chat_auto_expand policies authorize repository scans directly
-- without requiring a separate legacy one-off approval row in project_ai_access.
ALTER TABLE ai_source_scans
    ALTER COLUMN grant_id DROP NOT NULL;
