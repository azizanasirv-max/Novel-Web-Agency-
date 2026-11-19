-- Private one-to-one WebRTC calls with agency-only Boson copilot.
CREATE TABLE IF NOT EXISTS call_sessions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','active','ended','expired')),
  invite_token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_call_sessions_client ON call_sessions(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_sessions_expiry ON call_sessions(expires_at, status);
