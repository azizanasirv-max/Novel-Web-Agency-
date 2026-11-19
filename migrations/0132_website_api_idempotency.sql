-- Prevent duplicate side effects when a website backend retries a Novel API request.
CREATE TABLE IF NOT EXISTS website_api_idempotency (
  id TEXT PRIMARY KEY,
  website_api_key_id TEXT NOT NULL REFERENCES website_api_keys(id) ON DELETE CASCADE,
  idempotency_key_hash TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','completed')),
  response_json TEXT,
  response_status INTEGER,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(website_api_key_id,idempotency_key_hash)
);
CREATE INDEX IF NOT EXISTS idx_website_api_idempotency_expiry
  ON website_api_idempotency(expires_at);
