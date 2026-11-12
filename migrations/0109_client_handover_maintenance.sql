-- Persist client handover and delayed maintenance activation without changing existing Whop plans.
ALTER TABLE client_orders ADD COLUMN handover_choice TEXT CHECK (handover_choice IN ('handover','maintenance') OR handover_choice IS NULL);
ALTER TABLE client_orders ADD COLUMN care_plan_key TEXT CHECK (care_plan_key IN ('starter','growth','pro') OR care_plan_key IS NULL);
ALTER TABLE client_orders ADD COLUMN care_status TEXT NOT NULL DEFAULT 'not_selected' CHECK (care_status IN ('not_selected','pending_activation','checkout_pending','active','declined','failed'));
ALTER TABLE client_orders ADD COLUMN care_selected_at TEXT;
ALTER TABLE client_orders ADD COLUMN care_activated_at TEXT;
ALTER TABLE client_orders ADD COLUMN care_membership_id TEXT;

CREATE TABLE IF NOT EXISTS client_order_care_intents (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES client_orders(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL CHECK (plan_key IN ('starter','growth','pro')),
  variant_id TEXT NOT NULL UNIQUE,
  checkout_configuration_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  checkout_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed')),
  membership_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_care_intents_order ON client_order_care_intents(order_id,status);
CREATE INDEX IF NOT EXISTS idx_order_care_intents_variant ON client_order_care_intents(variant_id,status);
