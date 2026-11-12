-- Seven-stage client order workflow. Isolated from the existing Whop plan and checkout tables.
CREATE TABLE IF NOT EXISTS order_packages (
  package_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  description TEXT NOT NULL DEFAULT '',
  features_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO order_packages (package_key,name,price_cents,description,features_json,is_active,sort_order,updated_at) VALUES
 ('basic','Basic',49900,'A professional website foundation.','["Website design and development","Mobile responsive layout","Launch support"]',1,1,datetime('now')),
 ('standard','Standard',79900,'A more complete business website.','["Everything in Basic","Expanded page structure","Content and conversion refinement"]',1,2,datetime('now')),
 ('premium','Premium',119900,'A complete premium website experience.','["Everything in Standard","Advanced page design","Priority launch support"]',1,3,datetime('now'));
CREATE TABLE IF NOT EXISTS client_orders (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
  package_key TEXT,
  package_name_snapshot TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  upfront_cents INTEGER NOT NULL DEFAULT 0,
  payment_choice TEXT CHECK (payment_choice IN ('deposit','full') OR payment_choice IS NULL),
  payment_status TEXT NOT NULL DEFAULT 'not_requested' CHECK (payment_status IN ('not_requested','pending','partially_paid','paid')),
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
CREATE INDEX IF NOT EXISTS idx_client_orders_status ON client_orders(project_status,payment_status);
