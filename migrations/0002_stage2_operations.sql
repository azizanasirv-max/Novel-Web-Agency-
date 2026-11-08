-- Migration 0002: Stage 2 Agency Operations (Prospects, Projects, Payments, Client Requests, Handovers)

PRAGMA foreign_keys = ON;

-- 1. Prospects Table (Sales pipeline)
CREATE TABLE IF NOT EXISTS prospects (
    id TEXT PRIMARY KEY,
    business_name TEXT NOT NULL,
    contact_name TEXT NOT NULL,
    contact_email TEXT NOT NULL,
    phone TEXT,
    location TEXT,
    website_status TEXT NOT NULL DEFAULT 'none' CHECK (website_status IN ('none', 'outdated', 'active', 'redesign')),
    source TEXT NOT NULL DEFAULT 'direct' CHECK (source IN ('direct', 'referral', 'outbound', 'ads')),
    qualification_status TEXT NOT NULL DEFAULT 'lead' CHECK (qualification_status IN ('lead', 'qualified', 'converted', 'archived')),
    notes TEXT,
    converted_client_id TEXT REFERENCES clients(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_prospects_status ON prospects(qualification_status);
CREATE INDEX IF NOT EXISTS idx_prospects_email ON prospects(contact_email);

-- 2. Projects Table (Client website delivery tracking)
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    website_id TEXT REFERENCES websites(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'development', 'approval', 'launch', 'completed')),
    setup_payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (setup_payment_status IN ('pending', 'paid', 'refunded')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_client_id ON projects(client_id);
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);

-- 3. Payments Table (Invoices, setup fees & recurring maintenance subscriptions)
CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    amount_cents INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    payment_type TEXT NOT NULL DEFAULT 'setup' CHECK (payment_type IN ('setup', 'maintenance_subscription')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
    whop_transaction_id TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_payments_client_id ON payments(client_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

-- 4. Client Requests Table (Change requests & agency communication)
CREATE TABLE IF NOT EXISTS client_requests (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    website_id TEXT REFERENCES websites(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'in_progress', 'completed', 'declined')),
    agency_response TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_client_requests_client_id ON client_requests(client_id);
CREATE INDEX IF NOT EXISTS idx_client_requests_status ON client_requests(status);

-- 5. Website Handovers & Ownership Table
CREATE TABLE IF NOT EXISTS website_handovers (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
    domain_ownership_info TEXT NOT NULL,
    handover_status TEXT NOT NULL DEFAULT 'active' CHECK (handover_status IN ('active', 'transfer_requested', 'exported')),
    export_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_website_handovers_client_id ON website_handovers(client_id);
