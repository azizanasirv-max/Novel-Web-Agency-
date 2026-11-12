-- Extend the seven-stage order payment lifecycle while preserving every existing order.
CREATE TABLE client_orders_new (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
  package_key TEXT,
  package_name_snapshot TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  upfront_cents INTEGER NOT NULL DEFAULT 0,
  payment_choice TEXT CHECK (payment_choice IN ('deposit','full') OR payment_choice IS NULL),
  payment_status TEXT NOT NULL DEFAULT 'not_requested' CHECK (payment_status IN ('not_requested','pending','partially_paid','paid','skipped_test')),
  paid_cents INTEGER NOT NULL DEFAULT 0,
  business_details_json TEXT NOT NULL DEFAULT '{}',
  agreement_version INTEGER NOT NULL DEFAULT 1,
  agreement_accepted_at TEXT,
  agreement_signer TEXT,
  agreement_snapshot_json TEXT,
  project_status TEXT NOT NULL DEFAULT 'not_started',
  project_progress INTEGER NOT NULL DEFAULT 0 CHECK (project_progress BETWEEN 0 AND 100),
  delivery_url TEXT,
  delivery_approved_at TEXT,
  care_subscription_url TEXT,
  review_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO client_orders_new (
 id,client_id,package_key,package_name_snapshot,total_cents,upfront_cents,payment_choice,payment_status,paid_cents,
 business_details_json,agreement_version,agreement_accepted_at,agreement_signer,agreement_snapshot_json,
 project_status,project_progress,delivery_url,delivery_approved_at,care_subscription_url,review_url,created_at,updated_at
)
SELECT
 id,client_id,package_key,package_name_snapshot,total_cents,upfront_cents,payment_choice,payment_status,paid_cents,
 business_details_json,agreement_version,agreement_accepted_at,agreement_signer,agreement_snapshot_json,
 project_status,project_progress,delivery_url,delivery_approved_at,care_subscription_url,review_url,created_at,updated_at
FROM client_orders;
DROP TABLE client_orders;
ALTER TABLE client_orders_new RENAME TO client_orders;
CREATE INDEX IF NOT EXISTS idx_client_orders_status ON client_orders(project_status,payment_status);

-- One pending Whop checkout per order prevents duplicate or conflicting charges.
CREATE TABLE IF NOT EXISTS client_order_payment_intents (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES client_orders(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL UNIQUE,
  choice TEXT NOT NULL CHECK (choice IN ('deposit','full')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  checkout_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_order_one_pending_intent
  ON client_order_payment_intents(order_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS idx_client_order_payment_intents_plan
  ON client_order_payment_intents(plan_id,status);
