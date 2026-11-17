-- Persist private LiveKit guidance rooms separately from legacy Daily rooms.
CREATE TABLE IF NOT EXISTS client_livekit_rooms (
  client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  room_name TEXT NOT NULL UNIQUE,
  server_url TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_client_livekit_rooms_expiry ON client_livekit_rooms(expires_at);
