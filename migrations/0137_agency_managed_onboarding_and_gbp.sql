-- Agency-managed sales and onboarding with external payments and client media upload.
ALTER TABLE clients ADD COLUMN service_scope TEXT NOT NULL DEFAULT 'website_only'
  CHECK (service_scope IN ('website_only','website_gbp'));
ALTER TABLE website_assets ADD COLUMN media_purpose TEXT NOT NULL DEFAULT 'general'
  CHECK (media_purpose IN ('general','logo','business_photo','team_photo','product_service','other'));
ALTER TABLE payments ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'legacy'
  CHECK (payment_method IN ('legacy','cbe','telebirr','bank_transfer','cash','other'));
ALTER TABLE payments ADD COLUMN transaction_reference TEXT;
ALTER TABLE payments ADD COLUMN invoice_reference TEXT;
ALTER TABLE payments ADD COLUMN verified_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payments ADD COLUMN verified_at TEXT;

CREATE TABLE IF NOT EXISTS client_gbp_profiles (
  client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  profile_url TEXT,
  location_name TEXT,
  access_status TEXT NOT NULL DEFAULT 'not_requested'
    CHECK (access_status IN ('not_requested','requested','granted','restricted','not_applicable')),
  optimization_status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (optimization_status IN ('not_started','audit','in_progress','completed','paused')),
  audit_json TEXT NOT NULL DEFAULT '{}',
  last_audit_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS client_gbp_tasks (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','in_progress','completed','blocked')),
  due_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_client_gbp_tasks_client ON client_gbp_tasks(client_id,status,due_at);
CREATE TABLE IF NOT EXISTS client_review_activity (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  review_date TEXT,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  review_text TEXT,
  response_status TEXT NOT NULL DEFAULT 'needs_response'
    CHECK (response_status IN ('needs_response','drafted','responded','flagged')),
  response_text TEXT,
  responded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_client_review_activity_client ON client_review_activity(client_id,review_date DESC);
