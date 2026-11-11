-- Verified Whop checkout lifecycle. Existing client/payment records are preserved.
CREATE TABLE IF NOT EXISTS whop_checkout_intents (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL CHECK (plan_key IN ('setup','essential','growth')),
  plan_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','expired','failed')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_whop_checkout_intents_client ON whop_checkout_intents(client_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_whop_checkout_intents_plan ON whop_checkout_intents(plan_id,status,expires_at);

CREATE TABLE IF NOT EXISTS whop_webhook_config (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS whop_webhook_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  payment_id TEXT,
  processed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_whop_webhook_events_payment ON whop_webhook_events(payment_id);
