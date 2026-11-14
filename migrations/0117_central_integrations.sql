-- Central tenant-scoped integration credentials and media metadata.
CREATE TABLE IF NOT EXISTS client_integration_credentials (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT REFERENCES websites(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google_business_profile','google_maps','google_analytics','meta','stripe','other')),
  label TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  iv TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_client_credentials_tenant ON client_integration_credentials(client_id, website_id, provider, revoked_at);
CREATE INDEX IF NOT EXISTS idx_client_credentials_updated ON client_integration_credentials(updated_at DESC);
