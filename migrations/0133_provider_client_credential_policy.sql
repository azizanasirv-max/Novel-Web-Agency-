-- Let the agency independently control whether a provider accepts client-owned credentials.
ALTER TABLE integration_provider_catalogue
  ADD COLUMN client_credentials_allowed INTEGER NOT NULL DEFAULT 1
  CHECK (client_credentials_allowed IN (0,1));
