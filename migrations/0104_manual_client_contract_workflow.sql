-- Manual external contract links, client return tracking, private signed documents and admin hold controls.
ALTER TABLE client_contracts ADD COLUMN manual_signing_url TEXT;
ALTER TABLE client_contracts ADD COLUMN opened_at TEXT;
ALTER TABLE client_contracts ADD COLUMN returned_at TEXT;
ALTER TABLE client_contracts ADD COLUMN signed_pdf_base64 TEXT;
ALTER TABLE client_contracts ADD COLUMN signed_pdf_filename TEXT;
ALTER TABLE client_contracts ADD COLUMN signed_pdf_uploaded_at TEXT;
ALTER TABLE client_contracts ADD COLUMN audit_certificate_base64 TEXT;
ALTER TABLE client_contracts ADD COLUMN audit_certificate_filename TEXT;
ALTER TABLE client_contracts ADD COLUMN audit_certificate_uploaded_at TEXT;
ALTER TABLE client_contracts ADD COLUMN verified_at TEXT;
ALTER TABLE client_contracts ADD COLUMN verified_by TEXT;
ALTER TABLE client_contracts ADD COLUMN contract_hold INTEGER NOT NULL DEFAULT 0;
ALTER TABLE client_contracts ADD COLUMN admin_note TEXT;
CREATE INDEX IF NOT EXISTS idx_client_contracts_manual_latest ON client_contracts(client_id, created_at DESC);
