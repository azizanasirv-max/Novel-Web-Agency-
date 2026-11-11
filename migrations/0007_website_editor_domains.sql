-- Stage 7: tenant website content, media and real custom-domain lifecycle.
ALTER TABLE domains ADD COLUMN cf_custom_hostname_id TEXT;
ALTER TABLE domains ADD COLUMN cf_ssl_status TEXT;
ALTER TABLE domains ADD COLUMN dns_instructions_json TEXT;
ALTER TABLE domains ADD COLUMN last_checked_at TEXT;

CREATE TABLE IF NOT EXISTS website_assets (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp','image/avif')),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  object_key TEXT,
  data_base64 TEXT,
  data_base64 TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_website_assets_tenant ON website_assets(client_id, website_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_domains_hostname_status ON domains(domain_name, status);
