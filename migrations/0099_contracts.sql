CREATE TABLE IF NOT EXISTS contract_templates (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS client_contracts (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  template_version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body_snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  signwell_document_id TEXT,
  agency_signing_url TEXT,
  client_signing_url TEXT,
  completed_pdf_url TEXT,
  signed_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(client_id) REFERENCES clients(id)
);
CREATE INDEX IF NOT EXISTS idx_client_contracts_client ON client_contracts(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_contracts_signwell ON client_contracts(signwell_document_id);
CREATE TABLE IF NOT EXISTS contract_template_versions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(template_id, version)
);
CREATE TABLE IF NOT EXISTS contract_template_drafts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contract_webhook_config (
  id TEXT PRIMARY KEY,
  callback_url TEXT NOT NULL,
  webhook_id TEXT,
  created_at TEXT NOT NULL
);
