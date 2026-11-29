-- Persist agency-collected business onboarding details and allow media uploads before website creation.
ALTER TABLE clients ADD COLUMN onboarding_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS client_media_assets (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  imagekit_file_id TEXT NOT NULL,
  imagekit_url TEXT NOT NULL,
  imagekit_file_path TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected')),
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  media_purpose TEXT NOT NULL DEFAULT 'general' CHECK (media_purpose IN ('general','logo','business_photo','team_photo','product_service','other')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_client_media_assets_client ON client_media_assets(client_id,created_at DESC);
