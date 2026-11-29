CREATE TABLE IF NOT EXISTS client_gbp_monthly_reports (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  report_month TEXT NOT NULL,
  summary TEXT NOT NULL,
  work_completed TEXT,
  next_steps TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(client_id,report_month)
);
CREATE INDEX IF NOT EXISTS idx_client_gbp_reports_month ON client_gbp_monthly_reports(client_id,report_month DESC);
