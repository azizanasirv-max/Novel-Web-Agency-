CREATE TABLE IF NOT EXISTS client_messages (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  sender_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK(sender_role IN ('admin','client')),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL,
  read_at_admin TEXT,
  read_at_client TEXT
);
CREATE INDEX IF NOT EXISTS idx_client_messages_conversation ON client_messages(client_id,created_at);
CREATE INDEX IF NOT EXISTS idx_client_messages_unread_admin ON client_messages(client_id,sender_role,read_at_admin);
CREATE INDEX IF NOT EXISTS idx_client_messages_unread_client ON client_messages(client_id,sender_role,read_at_client);
