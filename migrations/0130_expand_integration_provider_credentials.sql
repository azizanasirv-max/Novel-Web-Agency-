-- Expand the credential vault to accept the curated REST provider IDs.
-- The original 0117 constraint predates the provider catalogue and rejects
-- every newer provider (Twilio, Sinch, Geoapify, LocationIQ, Places, PostHog,
-- and Chatwoot). Rebuild while preserving encrypted values and tenant metadata.
PRAGMA foreign_keys=OFF;

CREATE TABLE client_integration_credentials_new (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id TEXT REFERENCES websites(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  iv TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  credential_owner TEXT NOT NULL DEFAULT 'client' CHECK (credential_owner IN ('agency','client')),
  connection_method TEXT NOT NULL DEFAULT 'api_key' CHECK (connection_method IN ('api_key','oauth','delegated')),
  integration_kind TEXT NOT NULL DEFAULT 'other' CHECK (integration_kind IN ('booking','email','sms','payments','maps','analytics','other')),
  connection_status TEXT NOT NULL DEFAULT 'stored' CHECK (connection_status IN ('stored','connected','needs_reauth','revoked','error'))
);

INSERT INTO client_integration_credentials_new (
  id,client_id,website_id,provider,label,encrypted_value,iv,created_by,
  created_at,updated_at,last_used_at,revoked_at,credential_owner,
  connection_method,integration_kind,connection_status
)
SELECT
  id,client_id,website_id,provider,label,encrypted_value,iv,created_by,
  created_at,updated_at,last_used_at,revoked_at,credential_owner,
  connection_method,integration_kind,connection_status
FROM client_integration_credentials;

DROP TABLE client_integration_credentials;
ALTER TABLE client_integration_credentials_new RENAME TO client_integration_credentials;

CREATE INDEX IF NOT EXISTS idx_client_credentials_tenant
  ON client_integration_credentials(client_id,website_id,provider,revoked_at);
CREATE INDEX IF NOT EXISTS idx_client_credentials_updated
  ON client_integration_credentials(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_integrations_scope
  ON client_integration_credentials(client_id,website_id,integration_kind,credential_owner,revoked_at);

PRAGMA foreign_keys=ON;
