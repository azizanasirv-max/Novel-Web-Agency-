-- Stage 4 project operations, private notes and client-visible updates.
ALTER TABLE projects ADD COLUMN due_date TEXT;
ALTER TABLE projects ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent'));
ALTER TABLE projects ADD COLUMN assigned_to TEXT;
ALTER TABLE projects ADD COLUMN internal_notes TEXT;
CREATE TABLE IF NOT EXISTS project_updates (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
 message TEXT NOT NULL,
 visibility TEXT NOT NULL DEFAULT 'client' CHECK (visibility IN ('client','internal')),
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_project_updates_project_created ON project_updates(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_updates_client_visibility ON project_updates(client_id, visibility, created_at DESC);
