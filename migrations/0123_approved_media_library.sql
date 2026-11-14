-- Explicit review state before website builders can use client-uploaded assets.
ALTER TABLE website_assets ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending','approved','rejected'));
ALTER TABLE website_assets ADD COLUMN approved_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE website_assets ADD COLUMN approved_at TEXT;
CREATE INDEX IF NOT EXISTS idx_website_assets_approved ON website_assets(client_id,website_id,approval_status,created_at DESC);
