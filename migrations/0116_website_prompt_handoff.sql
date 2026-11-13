-- Versioned client website prompts and auditable production handoffs.
CREATE TABLE IF NOT EXISTS website_prompts (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_website_prompts_tenant ON website_prompts(client_id, website_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS website_prompt_versions (
  id TEXT PRIMARY KEY,
  prompt_id TEXT NOT NULL REFERENCES website_prompts(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  prompt_text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE(prompt_id, version_number)
);
CREATE INDEX IF NOT EXISTS idx_website_prompt_versions_prompt ON website_prompt_versions(prompt_id, version_number DESC);

CREATE TABLE IF NOT EXISTS website_production_requests (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  prompt_id TEXT NOT NULL REFERENCES website_prompts(id),
  prompt_version_id TEXT NOT NULL REFERENCES website_prompt_versions(id),
  prompt_snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','building','preview_ready','internal_approved','client_review','changes_requested','client_approved','published','failed','cancelled')),
  deployment_url TEXT,
  github_repository TEXT,
  cloudflare_deployment_id TEXT,
  agency_notes TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(website_id, prompt_version_id, id)
);
CREATE INDEX IF NOT EXISTS idx_website_production_requests_tenant ON website_production_requests(client_id, website_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_website_production_requests_status ON website_production_requests(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS website_production_handoffs (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES website_production_requests(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_website_production_handoffs_expiry ON website_production_handoffs(expires_at, used_at);
