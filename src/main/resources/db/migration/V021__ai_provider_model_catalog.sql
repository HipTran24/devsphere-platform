ALTER TABLE ai_provider_policy
    ADD COLUMN models jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(models) = 'object');
