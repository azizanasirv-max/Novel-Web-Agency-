-- First-administrator credentials and single-use private activation.
CREATE TABLE IF NOT EXISTS admin_credentials (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 password_hash TEXT NOT NULL,
 password_salt TEXT NOT NULL,
 iterations INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS admin_setup_tokens (
 id INTEGER PRIMARY KEY CHECK (id = 1),
 token_hash TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 used_at TEXT
);
