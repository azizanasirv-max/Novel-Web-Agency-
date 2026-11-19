-- Permanent, revocable client portal access and threaded client questions.
-- Access links intentionally have no expiry, but are stored only as hashes and can be rotated/revoked by an admin.
CREATE TABLE IF NOT EXISTS client_portal_access (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_client_portal_access_user ON client_portal_access(user_id,revoked_at);
CREATE INDEX IF NOT EXISTS idx_client_portal_access_client ON client_portal_access(client_id,revoked_at);

CREATE TABLE IF NOT EXISTS client_request_messages (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES client_requests(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(id),
  author_role TEXT NOT NULL CHECK(author_role IN ('admin','client')),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_client_request_messages_thread ON client_request_messages(request_id,created_at);
UPDATE order_packages SET
 description=CASE package_key
  WHEN 'basic' THEN 'For a small business that needs a polished, mobile-friendly website to explain its services and turn visitors into enquiries.'
  WHEN 'standard' THEN 'For a growing business with several services or pages that needs clearer service journeys, stronger lead capture and room to add booking workflows.'
  WHEN 'premium' THEN 'For a business that depends on its website for leads and bookings and needs tailored page layouts, advanced functionality and integrations.'
  ELSE description END,
 features_json=CASE package_key
  WHEN 'basic' THEN '["Professional business website","Mobile-friendly design","Core service and contact pages","Enquiry form","Launch setup"]'
  WHEN 'standard' THEN '["Everything in Basic","More service and information pages","Improved enquiry and conversion flows","Booking-ready structure","Expanded content presentation"]'
  WHEN 'premium' THEN '["Everything in Standard","Custom page layouts and sections","Advanced website functionality","Integration-ready workflows","Priority launch coordination"]'
  ELSE features_json END,
 updated_at=datetime('now')
WHERE package_key IN ('basic','standard','premium');
