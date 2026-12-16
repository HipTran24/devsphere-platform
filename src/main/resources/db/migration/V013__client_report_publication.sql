ALTER TABLE reports ADD COLUMN client_publication jsonb;

ALTER TABLE reports ADD CONSTRAINT report_client_publication_shape CHECK (
    client_publication IS NULL OR
    (jsonb_typeof(client_publication) = 'object' AND status = 'PUBLISHED')
);
