CREATE TABLE IF NOT EXISTS website_enquiries (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_website_enquiries_website_created
  ON website_enquiries(website_id, created_at DESC);

INSERT OR IGNORE INTO websites
  (id, client_id, name, slug, status, config_json, created_at, updated_at)
SELECT
  'web-test-site',
  id,
  'Northstar Home Services — Test Website',
  'northstar-test',
  'active',
  '{"business_name":"Northstar Home Services","tagline":"Make your home work better.","intro":"Reliable home care, thoughtful improvements, and straightforward service from a team that respects your time.","about":"A demonstration business website built and hosted separately by NexusWeb.","services":[{"name":"Home maintenance","description":"Seasonal upkeep and everyday repairs."},{"name":"Home improvements","description":"Thoughtful upgrades for your home."},{"name":"Project support","description":"Practical guidance and coordination."}]}',
  datetime('now'),
  datetime('now')
FROM clients
WHERE LOWER(contact_email) = 'novelwebagency@gmail.com'
LIMIT 1;
