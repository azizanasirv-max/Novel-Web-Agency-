-- Expand capability registry for native and generic external local-business modules.
-- Rebuild dependent permission table so its foreign key always targets the new registry.
CREATE TABLE website_integrations_v2 (
 id TEXT PRIMARY KEY,
 client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
 feature TEXT NOT NULL CHECK(feature IN ('booking','enquiries','estimates','email','sms','notifications','maps','analytics','chat','crm','scheduling','forms','reviews','other')),
 provider TEXT NOT NULL,
 credential_owner TEXT NOT NULL DEFAULT 'client' CHECK(credential_owner IN ('agency','client')),
 mode TEXT NOT NULL DEFAULT 'native' CHECK(mode IN ('native','external')),
 status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('not_connected','pending_authorization','connected','needs_reauthorization','revoked','error')),
 credential_id TEXT REFERENCES client_integration_credentials(id) ON DELETE SET NULL,
 settings_json TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(website_id,feature)
);
INSERT INTO website_integrations_v2(id,client_id,website_id,feature,provider,credential_owner,mode,status,credential_id,settings_json,created_at,updated_at)
 SELECT id,client_id,website_id,feature,provider,credential_owner,mode,status,credential_id,settings_json,created_at,updated_at
 FROM website_integrations WHERE feature!='payments';

CREATE TABLE integration_agent_permissions_v2 (
 id TEXT PRIMARY KEY,
 client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
 integration_id TEXT NOT NULL REFERENCES website_integrations_v2(id) ON DELETE CASCADE,
 can_read_metadata INTEGER NOT NULL DEFAULT 0 CHECK(can_read_metadata IN (0,1)),
 can_execute_actions INTEGER NOT NULL DEFAULT 0 CHECK(can_execute_actions IN (0,1)),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(website_id,integration_id)
);
INSERT INTO integration_agent_permissions_v2(id,client_id,website_id,integration_id,can_read_metadata,can_execute_actions,created_at,updated_at)
 SELECT p.id,p.client_id,p.website_id,p.integration_id,p.can_read_metadata,p.can_execute_actions,p.created_at,p.updated_at
 FROM integration_agent_permissions p JOIN website_integrations_v2 i ON i.id=p.integration_id;

DROP TABLE integration_agent_permissions;
DROP TABLE website_integrations;
ALTER TABLE website_integrations_v2 RENAME TO website_integrations;
ALTER TABLE integration_agent_permissions_v2 RENAME TO integration_agent_permissions;
CREATE INDEX idx_website_integrations_tenant ON website_integrations(client_id,website_id,feature,status);
CREATE INDEX idx_agent_integration_permissions_tenant ON integration_agent_permissions(client_id,website_id);
