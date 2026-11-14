-- OAuth state, provider diagnostics/usage, and explicit media approval metadata.
CREATE TABLE IF NOT EXISTS integration_oauth_states (
  id TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  integration_id TEXT NOT NULL REFERENCES website_integrations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  feature TEXT NOT NULL,
  credential_owner TEXT NOT NULL CHECK (credential_owner IN ('agency','client')),
  created_by TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON integration_oauth_states(expires_at,consumed_at);

CREATE TABLE IF NOT EXISTS integration_diagnostics (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  integration_id TEXT REFERENCES website_integrations(id) ON DELETE SET NULL,
  credential_id TEXT REFERENCES client_integration_credentials(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  feature TEXT NOT NULL,
  success INTEGER NOT NULL CHECK (success IN (0,1)),
  http_status INTEGER,
  error_code TEXT,
  message TEXT NOT NULL,
  tested_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_diagnostics_tenant ON integration_diagnostics(client_id,website_id,tested_at DESC);

CREATE TABLE IF NOT EXISTS integration_usage (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  integration_id TEXT REFERENCES website_integrations(id) ON DELETE SET NULL,
  credential_id TEXT REFERENCES client_integration_credentials(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  feature TEXT NOT NULL,
  action TEXT NOT NULL,
  success INTEGER NOT NULL CHECK (success IN (0,1)),
  units INTEGER NOT NULL DEFAULT 1,
  duration_ms INTEGER,
  provider_request_id TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_usage_tenant ON integration_usage(client_id,website_id,created_at DESC);

ALTER TABLE website_assets ADD COLUMN asset_role TEXT NOT NULL DEFAULT 'general';
ALTER TABLE website_assets ADD COLUMN is_approved INTEGER NOT NULL DEFAULT 0 CHECK (is_approved IN (0,1));
ALTER TABLE website_assets ADD COLUMN alt_text TEXT;
ALTER TABLE website_assets ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
CREATE INDEX IF NOT EXISTS idx_website_assets_approved ON website_assets(client_id,website_id,is_approved,asset_role,created_at DESC);
