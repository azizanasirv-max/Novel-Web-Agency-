-- Coordinator lifecycle for new client onboarding.
ALTER TABLE clients ADD COLUMN onboarding_stage TEXT NOT NULL DEFAULT 'existing';
ALTER TABLE clients ADD COLUMN business_profile_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE clients ADD COLUMN payment_stage TEXT NOT NULL DEFAULT 'not_applicable';
ALTER TABLE clients ADD COLUMN onboarding_completed_at TEXT;
ALTER TABLE clients ADD COLUMN invitation_sent_at TEXT;

CREATE INDEX IF NOT EXISTS idx_clients_onboarding_stage ON clients(onboarding_stage);
