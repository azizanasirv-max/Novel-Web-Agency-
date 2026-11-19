-- The original credential table constrains provider to a small legacy list.
-- Keep that compatibility column, and store the actual provider identifier in
-- provider_key so the curated REST catalogue can grow without rebuilding a
-- parent table referenced by website integrations and usage records.
ALTER TABLE client_integration_credentials ADD COLUMN provider_key TEXT;

UPDATE client_integration_credentials
SET provider_key = provider
WHERE provider_key IS NULL;

CREATE INDEX IF NOT EXISTS idx_client_credentials_provider_key
  ON client_integration_credentials(client_id,provider_key,website_id,revoked_at);
