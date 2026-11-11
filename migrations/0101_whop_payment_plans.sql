-- Whop plan identifiers are stored server-side so fixed plans are reused across client checkouts.
CREATE TABLE IF NOT EXISTS whop_company_config (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS whop_plan_config (
  plan_key TEXT PRIMARY KEY CHECK (plan_key IN ('setup','essential','growth')),
  company_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_whop_plan_config_plan_id ON whop_plan_config(plan_id);
