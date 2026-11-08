import sqlite3 from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DBAdapter, setLocalDbFallbackHandler } from './db';

/**
 * Local SQLite Implementation (Node.js Dev Server & Vitest Test Runner ONLY)
 *
 * This file is NEVER imported by the production Cloudflare Worker (`src/worker.ts`),
 * keeping `better-sqlite3`, `node:fs`, and `node:path` completely out of the edge bundle.
 */

let localSqliteDb: sqlite3.Database | null = null;

export function getLocalSqliteDb(dbPath?: string): sqlite3.Database {
  if (!localSqliteDb) {
    const targetPath = dbPath || (typeof process !== 'undefined' && process.env?.SQLITE_DB_PATH) || ':memory:';
    localSqliteDb = new sqlite3(targetPath);
    localSqliteDb.pragma('foreign_keys = ON');

    runMigrationsLocal(localSqliteDb);
  }
  return localSqliteDb;
}

export function resetLocalDb() {
  if (localSqliteDb) {
    localSqliteDb.close();
    localSqliteDb = null;
  }
}

function runMigrationsLocal(db: sqlite3.Database) {
  const tableCheck = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
  if (!tableCheck) {
    const migrationPath = path.resolve(process.cwd(), 'migrations/0001_initial_schema.sql');
    if (fs.existsSync(migrationPath)) {
      const sql = fs.readFileSync(migrationPath, 'utf8');
      db.exec(sql);
      seedInitialDataLocal(db);
    }
  }
}

function seedInitialDataLocal(db: sqlite3.Database) {
  const now = new Date().toISOString();

  // Create Agency Admin user: admin@nexusweb.agency
  db.prepare(`
    INSERT OR IGNORE INTO users (id, email, name, role, client_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('user-admin-1', 'admin@nexusweb.agency', 'Alex Vance (Agency Admin)', 'admin', null, now, now);

  // Create Client A: Acme Corp
  db.prepare(`
    INSERT OR IGNORE INTO clients (id, name, company, contact_email, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('client-acme-101', 'Sarah Jenkins', 'Acme Corporation', 'sarah@acme.com', 'active', now, now);

  // Create Client User for Client A
  db.prepare(`
    INSERT OR IGNORE INTO users (id, email, name, role, client_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('user-client-1', 'sarah@acme.com', 'Sarah Jenkins', 'client', 'client-acme-101', now, now);

  // Create Client B: Zenith Tech
  db.prepare(`
    INSERT OR IGNORE INTO clients (id, name, company, contact_email, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('client-zenith-102', 'Marcus Brody', 'Zenith Technologies', 'marcus@zenithtech.io', 'active', now, now);

  // Create Client User for Client B
  db.prepare(`
    INSERT OR IGNORE INTO users (id, email, name, role, client_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('user-client-2', 'marcus@zenithtech.io', 'Marcus Brody', 'client', 'client-zenith-102', now, now);

  // Create Websites for Client A
  db.prepare(`
    INSERT OR IGNORE INTO websites (id, client_id, name, slug, status, config_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run('web-acme-main', 'client-acme-101', 'Acme Corporate Portal', 'acme-corporate', 'active', JSON.stringify({ theme: 'modern', pages: ['home', 'services', 'contact'] }), now, now);

  // Create Domain for Client A
  db.prepare(`
    INSERT OR IGNORE INTO domains (id, website_id, client_id, domain_name, is_primary, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run('dom-acme-1', 'web-acme-main', 'client-acme-101', 'acme-corp.com', 1, 'active', now, now);

  // Create Website for Client B
  db.prepare(`
    INSERT OR IGNORE INTO websites (id, client_id, name, slug, status, config_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run('web-zenith-app', 'client-zenith-102', 'Zenith SaaS Marketing Hub', 'zenith-hub', 'active', JSON.stringify({ theme: 'dark-neon', pages: ['landing', 'pricing'] }), now, now);

  // Create Domain for Client B
  db.prepare(`
    INSERT OR IGNORE INTO domains (id, website_id, client_id, domain_name, is_primary, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run('dom-zenith-1', 'web-zenith-app', 'client-zenith-102', 'zenithtech.io', 1, 'active', now, now);
}

export function createLocalSqliteAdapter(db: sqlite3.Database): DBAdapter {
  return {
    async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
      const stmt = db.prepare(sql);
      return stmt.all(...params) as T[];
    },
    async queryFirst<T = any>(sql: string, params: any[] = []): Promise<T | null> {
      const stmt = db.prepare(sql);
      const row = stmt.get(...params);
      return (row as T) || null;
    },
    async execute(sql: string, params: any[] = []): Promise<{ success: boolean; changes: number }> {
      const stmt = db.prepare(sql);
      const info = stmt.run(...params);
      return { success: true, changes: info.changes };
    },
    async exec(sql: string): Promise<void> {
      db.exec(sql);
    }
  };
}

// Register local fallback for Node.js environments
setLocalDbFallbackHandler(() => createLocalSqliteAdapter(getLocalSqliteDb()));
