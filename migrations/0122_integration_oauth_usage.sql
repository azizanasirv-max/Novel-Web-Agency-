-- OAuth state, provider diagnostics, and auditable integration usage.
CREATE TABLE IF NOT EXISTS integration_oauth_states_v2 (
  id TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  credential_owner TEXT NOT NULL CHECK (credential_owner IN ('agency','client')),
  provider TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_oauth_expiry_v2 ON integration_oauth_states_v2(expires_at,used_at);

CREATE TABLE IF NOT EXISTS integration_usage_events (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  integration_id TEXT REFERENCES website_integrations(id) ON DELETE SET NULL,
  credential_id TEXT REFERENCES client_integration_credentials(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  feature TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('success','error','denied')),
  http_status INTEGER,
  latency_ms INTEGER,
  units INTEGER NOT NULL DEFAULT 1,
  error_code TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_usage_tenant ON integration_usage_events(client_id,website_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_usage_provider ON integration_usage_events(provider,feature,created_at DESC);
