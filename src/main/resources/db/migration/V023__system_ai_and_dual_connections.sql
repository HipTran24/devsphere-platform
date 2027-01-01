-- V023: System AI providers managed by System Admin, per-user daily + 30-day quota,
-- multi-connection personal AI keys with dual switching, and fast usage log indexes.

CREATE TABLE system_ai_providers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name varchar(80) NOT NULL UNIQUE,
    provider text NOT NULL CHECK (provider IN ('DEEPSEEK','CODEX','GEMINI','CLAUDE','CUSTOM','VLLM_SELF_HOST')),
    base_url varchar(1024) NOT NULL,
    model varchar(140) NOT NULL,
    encrypted_credential text,
    enabled boolean NOT NULL DEFAULT true,
    is_active boolean NOT NULL DEFAULT false,
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (encrypted_credential IS NOT NULL OR provider = 'VLLM_SELF_HOST')
);

CREATE UNIQUE INDEX uq_system_ai_providers_active
    ON system_ai_providers (is_active)
    WHERE is_active = true;

CREATE TABLE system_ai_quota_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    daily_token_limit bigint NOT NULL DEFAULT 50000 CHECK (daily_token_limit >= 0),
    total_30d_token_limit bigint NOT NULL DEFAULT 1000000 CHECK (total_30d_token_limit >= 0),
    window_days integer NOT NULL DEFAULT 30 CHECK (window_days BETWEEN 1 AND 365),
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO system_ai_quota_config (singleton, daily_token_limit, total_30d_token_limit, window_days)
VALUES (true, 50000, 1000000, 30)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE user_system_ai_quotas (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    first_used_at timestamptz,
    expires_at timestamptz,
    total_tokens_used bigint NOT NULL DEFAULT 0 CHECK (total_tokens_used >= 0),
    daily_date date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
    daily_tokens_used bigint NOT NULL DEFAULT 0 CHECK (daily_tokens_used >= 0),
    bonus_tokens bigint NOT NULL DEFAULT 0 CHECK (bonus_tokens >= 0),
    reset_count integer NOT NULL DEFAULT 0 CHECK (reset_count >= 0),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Upgrade user_ai_connections from 1-per-user to multi-connection per user while preserving
-- existing column names and rows.
ALTER TABLE user_ai_connections
    ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE user_ai_connections
    DROP CONSTRAINT user_ai_connections_pkey;

ALTER TABLE user_ai_connections
    ADD PRIMARY KEY (id);

ALTER TABLE user_ai_connections
    ADD CONSTRAINT uq_user_ai_connections_user_name UNIQUE (user_id, name);

CREATE INDEX idx_user_ai_connections_user
    ON user_ai_connections (user_id, updated_at DESC);

CREATE TABLE user_ai_preferences (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    active_source text NOT NULL DEFAULT 'SYSTEM' CHECK (active_source IN ('SYSTEM', 'PERSONAL')),
    active_connection_id uuid REFERENCES user_ai_connections(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Backfill existing personal connection owners so their active source remains PERSONAL.
INSERT INTO user_ai_preferences (user_id, active_source, active_connection_id)
SELECT user_id, 'PERSONAL', id
FROM user_ai_connections
ON CONFLICT (user_id) DO NOTHING;

-- Speed up per-user and per-workspace AI usage log queries.
CREATE INDEX idx_ai_jobs_requested_by_created
    ON ai_jobs (requested_by, created_at DESC)
    WHERE requested_by IS NOT NULL;

CREATE INDEX idx_ai_jobs_workspace_created
    ON ai_jobs (workspace_id, created_at DESC);
