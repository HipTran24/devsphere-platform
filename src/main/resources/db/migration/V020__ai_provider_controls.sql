CREATE TABLE ai_provider_policy (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    official_only boolean NOT NULL,
    deepseek boolean NOT NULL,
    codex boolean NOT NULL,
    gemini boolean NOT NULL,
    claude boolean NOT NULL,
    custom boolean NOT NULL,
    self_host boolean NOT NULL,
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_ai_connections (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    name varchar(80) NOT NULL,
    provider text NOT NULL CHECK (provider IN ('DEEPSEEK','CODEX','GEMINI','CLAUDE','CUSTOM','VLLM_SELF_HOST')),
    base_url varchar(1024) NOT NULL,
    model varchar(140) NOT NULL,
    encrypted_credential text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (encrypted_credential IS NOT NULL OR provider = 'VLLM_SELF_HOST')
);

CREATE TABLE project_ai_preferences (
    workspace_id uuid NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode text NOT NULL CHECK (mode IN ('AUTO','WORKSPACE','OFF')),
    PRIMARY KEY (project_id, user_id),
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id) ON DELETE CASCADE
);
