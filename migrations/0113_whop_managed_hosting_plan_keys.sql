-- Extend the Whop plan registry for mandatory hosting and all three care tiers.
DROP INDEX IF EXISTS idx_whop_plan_config_plan_id;
ALTER TABLE whop_plan_config RENAME TO whop_plan_config_legacy;
CREATE TABLE whop_plan_config (
  plan_key TEXT PRIMARY KEY CHECK (plan_key IN ('setup','hosting','essential','growth','pro')),
  company_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  checkout_url TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO whop_plan_config (plan_key,company_id,plan_id,checkout_url,created_at)
SELECT plan_key,company_id,plan_id,NULL,created_at FROM whop_plan_config_legacy;
DROP TABLE whop_plan_config_legacy;
CREATE UNIQUE INDEX IF NOT EXISTS idx_whop_plan_config_plan_id ON whop_plan_config(plan_id);
