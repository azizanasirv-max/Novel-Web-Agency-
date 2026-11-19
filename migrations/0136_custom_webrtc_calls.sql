-- Private one-to-one WebRTC calls. Signaling is stored in D1 and polled by authenticated participants.
CREATE TABLE IF NOT EXISTS call_sessions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id),
  operator_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','active','ended','expired')),
  invite_token_hash TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_call_sessions_client ON call_sessions(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_sessions_expiry ON call_sessions(expires_at, status);
CREATE INDEX IF NOT EXISTS idx_call_sessions_operator ON call_sessions(operator_id,status,created_at DESC);

CREATE TABLE IF NOT EXISTS call_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  call_id TEXT NOT NULL REFERENCES call_sessions(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK(sender_role IN ('admin','client')),
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signal_type TEXT NOT NULL CHECK(signal_type IN ('offer','answer','ice')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_call_signals_call_cursor ON call_signals(call_id,id);
