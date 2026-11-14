-- Client media library, provider-neutral integrations, and native booking.
CREATE TABLE IF NOT EXISTS website_bookings (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  customer_phone TEXT NOT NULL,
  service TEXT,
  booking_date TEXT NOT NULL,
  booking_time TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','confirmed','completed','cancelled','declined')),
  source TEXT NOT NULL DEFAULT 'native',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_website_bookings_tenant ON website_bookings(client_id, website_id, booking_date, booking_time);
CREATE INDEX IF NOT EXISTS idx_website_bookings_status ON website_bookings(website_id, status, created_at DESC);

-- Provider-neutral integration configuration. Existing credential rows are retained.
CREATE TABLE IF NOT EXISTS website_integrations (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  feature TEXT NOT NULL CHECK (feature IN ('booking','email','sms','payments','maps','analytics','chat','other')),
  provider TEXT NOT NULL,
  credential_owner TEXT NOT NULL DEFAULT 'client' CHECK (credential_owner IN ('agency','client')),
  mode TEXT NOT NULL DEFAULT 'external' CHECK (mode IN ('native','external')),
  status TEXT NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected','pending_authorization','connected','needs_reauthorization','revoked','error')),
  credential_id TEXT REFERENCES client_integration_credentials(id) ON DELETE SET NULL,
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(website_id, feature)
);
CREATE INDEX IF NOT EXISTS idx_website_integrations_tenant ON website_integrations(client_id, website_id, feature, status);

-- Explicit per-website agent permissions. Deny by default.
CREATE TABLE IF NOT EXISTS integration_agent_permissions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  integration_id TEXT NOT NULL REFERENCES website_integrations(id) ON DELETE CASCADE,
  can_read_metadata INTEGER NOT NULL DEFAULT 0 CHECK (can_read_metadata IN (0,1)),
  can_execute_actions INTEGER NOT NULL DEFAULT 0 CHECK (can_execute_actions IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(website_id, integration_id)
);

ALTER TABLE client_integration_credentials ADD COLUMN credential_owner TEXT NOT NULL DEFAULT 'client' CHECK (credential_owner IN ('agency','client'));
ALTER TABLE client_integration_credentials ADD COLUMN connection_method TEXT NOT NULL DEFAULT 'api_key' CHECK (connection_method IN ('api_key','oauth','delegated'));
ALTER TABLE client_integration_credentials ADD COLUMN connection_status TEXT NOT NULL DEFAULT 'connected' CHECK (connection_status IN ('not_connected','pending_authorization','connected','needs_reauthorization','revoked','error'));
