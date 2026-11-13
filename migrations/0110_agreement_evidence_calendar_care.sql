-- Immutable evidence for the exact client agreement and separate calendar-month care consent.
CREATE TABLE IF NOT EXISTS client_order_agreement_acceptances (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES client_orders(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  agreement_version TEXT NOT NULL,
  agreement_snapshot_json TEXT NOT NULL,
  agreement_sha256 TEXT NOT NULL,
  signer_name TEXT NOT NULL,
  accepted_checkbox INTEGER NOT NULL CHECK (accepted_checkbox = 1),
  accepted_at TEXT NOT NULL,
  accepted_ip TEXT,
  accepted_user_agent TEXT,
  email_status TEXT NOT NULL DEFAULT 'pending_configuration'
    CHECK (email_status IN ('pending_configuration','pending','sent','failed')),
  email_sent_at TEXT,
  email_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_agreement_acceptances_client
  ON client_order_agreement_acceptances(client_id, accepted_at DESC);

CREATE TABLE IF NOT EXISTS client_order_care_consents (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES client_orders(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL CHECK (plan_key IN ('starter','growth','pro')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  first_charge_date TEXT NOT NULL,
  renewal_rule TEXT NOT NULL,
  cancellation_terms TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  consent_snapshot_json TEXT NOT NULL,
  signer_name TEXT NOT NULL,
  accepted_checkbox INTEGER NOT NULL CHECK (accepted_checkbox = 1),
  accepted_at TEXT NOT NULL,
  accepted_ip TEXT,
  accepted_user_agent TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_care_consents_order
  ON client_order_care_consents(order_id, accepted_at DESC);

ALTER TABLE client_order_care_intents ADD COLUMN payment_method_id TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN member_id TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN billing_day INTEGER;
ALTER TABLE client_order_care_intents ADD COLUMN next_charge_date TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN first_charge_date TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN last_charge_date TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN cancelled_at TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN consent_id TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN setup_intent_id TEXT;
ALTER TABLE client_order_care_intents ADD COLUMN one_time_checkout_configuration_id TEXT;

CREATE TABLE IF NOT EXISTS client_order_care_charges (
  id TEXT PRIMARY KEY,
  care_intent_id TEXT NOT NULL REFERENCES client_order_care_intents(id) ON DELETE CASCADE,
  due_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  payment_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','succeeded','failed')),
  failure_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(care_intent_id, due_date)
);
CREATE INDEX IF NOT EXISTS idx_order_care_charges_due
  ON client_order_care_charges(status, due_date);
CREATE INDEX IF NOT EXISTS idx_order_care_charges_payment
  ON client_order_care_charges(payment_id);
