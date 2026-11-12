-- Version checkout intents so legacy broken URLs are never reused.
ALTER TABLE client_order_payment_intents
  ADD COLUMN checkout_version INTEGER NOT NULL DEFAULT 1;
