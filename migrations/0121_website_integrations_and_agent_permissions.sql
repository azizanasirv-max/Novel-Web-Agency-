-- Website feature integrations and explicit agent access grants.
CREATE TABLE IF NOT EXISTS website_integrations (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  feature TEXT NOT NULL CHECK (feature IN ('booking','email','sms','payments','maps','analytics','chat','other')),
  provider TEXT NOT NULL,
  credential_owner TEXT NOT NULL DEFAULT 'client' CHECK (credential_owner IN ('agency','client')),
  mode TEXT NOT NULL DEFAULT 'native' CHECK (mode IN ('native','external')),
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('not_connected','pending_authorization','connected','needs_reauthorization','revoked','error')),
  credential_id TEXT REFERENCES client_integration_credentials(id) ON DELETE SET NULL,
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(website_id, feature)
);
CREATE INDEX IF NOT EXISTS idx_website_integrations_tenant ON website_integrations(client_id, website_id, feature, status);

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
CREATE INDEX IF NOT EXISTS idx_agent_integration_permissions_tenant ON integration_agent_permissions(client_id,website_id);
