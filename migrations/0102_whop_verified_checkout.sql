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

-- Upgrade only the untouched legacy default price paragraph. Preserve issued contract snapshots and custom templates.
UPDATE contract_templates
SET body = replace(
  body,
  'Initial setup fee: USD $499.
Monthly maintenance: USD $149 per month.
The setup fee is due before development begins. Monthly maintenance begins after publication and Client approval. Additional work requires written approval and may incur additional fees.',
  'The Client will select one fixed-price option at checkout: Website Launch at USD $499.99 one-time; Essential Website Care at USD $99.99 per month; or Growth Website Care at USD $149.99 per month. The selected Whop plan and its payment receipt form the fee schedule for this Agreement. The applicable selected-plan charge must be successfully paid before development begins. Monthly subscriptions renew every 30 days and may be cancelled before the next billing period under the terms below. Additional work requires written approval and may incur additional fees.'
),
version = version + 1,
updated_at = datetime('now')
WHERE id = 'contract-master'
  AND body LIKE '%Initial setup fee: USD $499.%'
  AND body LIKE '%Monthly maintenance: USD $149 per month.%';

UPDATE contract_template_drafts
SET body = replace(
  body,
  'Initial setup fee: USD $499.
Monthly maintenance: USD $149 per month.
The setup fee is due before development begins. Monthly maintenance begins after publication and Client approval. Additional work requires written approval and may incur additional fees.',
  'The Client will select one fixed-price option at checkout: Website Launch at USD $499.99 one-time; Essential Website Care at USD $99.99 per month; or Growth Website Care at USD $149.99 per month. The selected Whop plan and its payment receipt form the fee schedule for this Agreement. The one-time launch fee is due before development begins. Monthly care renews every 30 days and may be cancelled before the next billing period under the terms below. Additional work requires written approval and may incur additional fees.'
)
WHERE id = 'contract-master'
  AND body LIKE '%Initial setup fee: USD $499.%'
  AND body LIKE '%Monthly maintenance: USD $149 per month.%';

INSERT OR IGNORE INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at)
SELECT 'contract-version-0102-pricing',id,version,title,body,updated_by,datetime('now')
FROM contract_templates
WHERE id='contract-master'
  AND body LIKE '%The Client will select one fixed-price option at checkout%';
