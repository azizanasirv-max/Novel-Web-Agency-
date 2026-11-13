-- Mandatory managed hosting and recurring care subscriptions (Whop 30-day periods).
ALTER TABLE client_orders ADD COLUMN hosting_plan_key TEXT CHECK (hosting_plan_key IN ('hosting','essential','growth','pro') OR hosting_plan_key IS NULL);
ALTER TABLE client_orders ADD COLUMN hosting_status TEXT NOT NULL DEFAULT 'not_started'
  CHECK (hosting_status IN ('not_started','checkout_pending','active','past_due','cancelled','suspended'));
ALTER TABLE client_orders ADD COLUMN hosting_membership_id TEXT;
ALTER TABLE client_orders ADD COLUMN hosting_activated_at TEXT;
ALTER TABLE client_orders ADD COLUMN hosting_next_billing_at TEXT;

CREATE TABLE IF NOT EXISTS client_order_hosting_intents (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES client_orders(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL CHECK (plan_key IN ('hosting','essential','growth','pro')),
  plan_id TEXT NOT NULL,
  checkout_configuration_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents IN (2500,4900,8900,13900)),
  checkout_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','failed','cancelled')),
  membership_id TEXT,
  first_payment_id TEXT,
  activated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(order_id,status)
);
CREATE INDEX IF NOT EXISTS idx_hosting_intents_client_status
  ON client_order_hosting_intents(client_id,status);
CREATE INDEX IF NOT EXISTS idx_hosting_intents_plan
  ON client_order_hosting_intents(plan_id,status);

CREATE TABLE IF NOT EXISTS client_order_hosting_events (
  id TEXT PRIMARY KEY,
  hosting_intent_id TEXT NOT NULL REFERENCES client_order_hosting_intents(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payment_id TEXT,
  membership_id TEXT,
  amount_cents INTEGER,
  occurred_at TEXT NOT NULL,
  details_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_hosting_events_intent
  ON client_order_hosting_events(hosting_intent_id,occurred_at DESC);
