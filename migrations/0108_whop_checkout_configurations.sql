-- Persist the Whop hosted checkout configuration separately from its one-time variant.
ALTER TABLE client_order_payment_intents
  ADD COLUMN checkout_configuration_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_client_order_checkout_configuration
  ON client_order_payment_intents(checkout_configuration_id)
  WHERE checkout_configuration_id IS NOT NULL;
