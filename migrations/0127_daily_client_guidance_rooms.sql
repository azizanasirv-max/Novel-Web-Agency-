-- Persist one private Daily guidance room per client.
CREATE TABLE IF NOT EXISTS client_guidance_rooms (
  client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  room_name TEXT NOT NULL UNIQUE,
  room_url TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_client_guidance_rooms_expiry ON client_guidance_rooms(expires_at);
