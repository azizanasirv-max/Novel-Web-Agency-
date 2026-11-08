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
  const migrationDir = path.resolve(process.cwd(), 'migrations');
  if (fs.existsSync(migrationDir)) {
    const files = fs.readdirSync(migrationDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationDir, file), 'utf8');
      try {
        db.exec(sql);
      } catch (err) {
        console.warn(`[MIGRATION] Migration ${file} notice / notice on re-run:`, err);
      }
    }
  }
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
