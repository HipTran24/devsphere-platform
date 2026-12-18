-- Existing refresh cookies were persistent. New sessions must explicitly opt in.
ALTER TABLE auth_sessions
    ADD COLUMN remember_me boolean NOT NULL DEFAULT true,
    ADD COLUMN browser_tab_id uuid,
    ADD CONSTRAINT persistent_session_not_tab_bound CHECK (NOT remember_me OR browser_tab_id IS NULL);

ALTER TABLE auth_sessions ALTER COLUMN remember_me SET DEFAULT false;
