CREATE TABLE IF NOT EXISTS website_source_files (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
 file_name TEXT NOT NULL CHECK(file_name IN ('index.html','styles.css','app.js','backend.js','schema.sql')),
 content TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(website_id,file_name)
);
CREATE INDEX IF NOT EXISTS idx_website_source_files_site ON website_source_files(website_id,file_name);
CREATE TABLE IF NOT EXISTS website_source_runtime (
 website_id TEXT PRIMARY KEY REFERENCES websites(id) ON DELETE CASCADE, database_id TEXT, database_name TEXT,
 preview_worker_name TEXT, preview_url TEXT, production_worker_name TEXT, last_build_status TEXT NOT NULL DEFAULT 'not_built',
 last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS website_source_builds (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE, source_hash TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('deployed_preview','failed','published','superseded')), preview_url TEXT NOT NULL,
 test_results_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_website_source_builds_site ON website_source_builds(website_id,created_at DESC);
