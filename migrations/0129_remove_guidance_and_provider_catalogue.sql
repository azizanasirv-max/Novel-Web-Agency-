-- Remove the retired Daily and LiveKit guidance-room persistence.
DROP TABLE IF EXISTS client_guidance_rooms;
DROP TABLE IF EXISTS client_livekit_rooms;

-- Agency-controlled provider availability. Missing rows default to enabled.
CREATE TABLE IF NOT EXISTS integration_provider_catalogue (
  provider TEXT PRIMARY KEY,
  feature TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_provider_catalogue_feature
  ON integration_provider_catalogue(feature, enabled);
