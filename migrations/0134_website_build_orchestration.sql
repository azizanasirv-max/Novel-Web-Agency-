-- Durable prompt-to-GitHub website build orchestration.
CREATE TABLE IF NOT EXISTS website_build_jobs (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE REFERENCES website_production_requests(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('queued','dispatched','generating','deploying','preview_ready','failed','cancelled')),
  github_run_id TEXT,
  preview_url TEXT,
  error_message TEXT,
  source_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_website_build_jobs_status ON website_build_jobs(status,updated_at);
CREATE INDEX IF NOT EXISTS idx_website_build_jobs_tenant ON website_build_jobs(client_id,website_id,created_at DESC);
