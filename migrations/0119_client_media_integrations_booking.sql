-- Client media, provider ownership and native booking foundation.
ALTER TABLE client_integration_credentials ADD COLUMN credential_owner TEXT NOT NULL DEFAULT 'client' CHECK (credential_owner IN ('agency','client'));
ALTER TABLE client_integration_credentials ADD COLUMN connection_method TEXT NOT NULL DEFAULT 'api_key' CHECK (connection_method IN ('api_key','oauth','delegated'));
ALTER TABLE client_integration_credentials ADD COLUMN integration_kind TEXT NOT NULL DEFAULT 'other' CHECK (integration_kind IN ('booking','email','sms','payments','maps','analytics','other'));
ALTER TABLE client_integration_credentials ADD COLUMN connection_status TEXT NOT NULL DEFAULT 'stored' CHECK (connection_status IN ('stored','connected','needs_reauth','revoked','error'));
CREATE INDEX IF NOT EXISTS idx_client_integrations_scope ON client_integration_credentials(client_id,website_id,integration_kind,credential_owner,revoked_at);

CREATE TABLE IF NOT EXISTS website_bookings (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  customer_phone TEXT NOT NULL,
  service TEXT,
  requested_date TEXT NOT NULL,
  requested_time TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','completed','cancelled','declined')),
  source TEXT NOT NULL DEFAULT 'nexusweb',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_website_bookings_tenant ON website_bookings(client_id,website_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_website_bookings_date ON website_bookings(website_id,requested_date,status);
