-- Client-requested hosting cancellation workflow. The Agency confirms cancellation only
-- after the matching Whop membership has been cancelled in the provider dashboard/API.
CREATE TABLE IF NOT EXISTS client_order_hosting_cancellation_requests (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES client_orders(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  hosting_intent_id TEXT NOT NULL REFERENCES client_order_hosting_intents(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  requested_at TEXT NOT NULL,
  processed_at TEXT,
  processed_by TEXT,
  client_note TEXT,
  agency_note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_pending_hosting_cancel_per_order
  ON client_order_hosting_cancellation_requests(order_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS idx_hosting_cancel_status
  ON client_order_hosting_cancellation_requests(status,requested_at);
