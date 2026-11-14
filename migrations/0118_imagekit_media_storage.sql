-- ImageKit-backed media assets. Existing inline/R2 assets remain readable during migration.
ALTER TABLE website_assets ADD COLUMN imagekit_file_id TEXT;
ALTER TABLE website_assets ADD COLUMN imagekit_url TEXT;
ALTER TABLE website_assets ADD COLUMN imagekit_file_path TEXT;
CREATE INDEX IF NOT EXISTS idx_website_assets_imagekit_file ON website_assets(imagekit_file_id);
