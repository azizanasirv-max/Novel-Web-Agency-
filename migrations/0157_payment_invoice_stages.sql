ALTER TABLE payments ADD COLUMN invoice_stage TEXT NOT NULL DEFAULT 'other'
  CHECK (invoice_stage IN ('deposit','final_balance','monthly_maintenance','other'));
