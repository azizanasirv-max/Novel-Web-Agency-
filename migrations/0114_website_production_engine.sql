-- Immutable website builds, staged approvals and verifiable custom-domain status.
CREATE TABLE IF NOT EXISTS website_builds (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  build_number INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ready','client_review','approved','published','failed','superseded')),
  preview_token_hash TEXT NOT NULL,
  preview_expires_at TEXT NOT NULL,
  test_results_json TEXT NOT NULL,
  internal_approved_at TEXT,
  client_approved_at TEXT,
  published_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (website_id, build_number)
);
CREATE INDEX IF NOT EXISTS idx_website_builds_tenant ON website_builds(client_id, website_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_website_builds_status ON website_builds(status, updated_at DESC);

ALTER TABLE domains ADD COLUMN dns_verified_at TEXT;
ALTER TABLE domains ADD COLUMN https_verified_at TEXT;
ALTER TABLE domains ADD COLUMN last_verification_error TEXT;
