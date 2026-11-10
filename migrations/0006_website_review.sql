-- Minimal website review workflow: agency preview URL and client approval state.
ALTER TABLE websites ADD COLUMN preview_url TEXT;
ALTER TABLE websites ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'not_ready'
  CHECK (approval_status IN ('not_ready','review','approved'));
ALTER TABLE websites ADD COLUMN approved_at TEXT;
