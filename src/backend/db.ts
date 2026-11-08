/**
 * Database Abstraction Layer for Cloudflare D1
 *
 * In production Cloudflare Workers, database operations exclusively use
 * the native D1 binding (`c.env.DB`).
 */

export interface DBAdapter {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>;
  queryFirst<T = any>(sql: string, params?: any[]): Promise<T | null>;
  execute(sql: string, params?: any[]): Promise<{ success: boolean; changes: number }>;
  exec(sql: string): Promise<void>;
}

/**
 * Native Cloudflare D1 Database Adapter
 */
export function getD1Adapter(d1Binding: any): DBAdapter {
  if (!d1Binding || typeof d1Binding.prepare !== 'function') {
    throw new Error(
      "Cloudflare D1 Database binding 'env.DB' is missing or uninitialized in Worker context."
    );
  }

  return {
    async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
      const stmt = d1Binding.prepare(sql).bind(...params);
      const res = await stmt.all();
      return (res.results as T[]) || [];
    },
    async queryFirst<T = any>(sql: string, params: any[] = []): Promise<T | null> {
      const stmt = d1Binding.prepare(sql).bind(...params);
      const res = await stmt.first();
      return (res as T) || null;
    },
    async execute(sql: string, params: any[] = []): Promise<{ success: boolean; changes: number }> {
      const stmt = d1Binding.prepare(sql).bind(...params);
      const res = await stmt.run();
      return { success: res.success ?? true, changes: res.meta?.changes || 0 };
    },
    async exec(sql: string): Promise<void> {
      await d1Binding.exec(sql);
    }
  };
}

// Local fallback handler registered strictly in Node.js dev / test environments
let localDbFallbackHandler: ((d1Binding?: any) => DBAdapter) | null = null;

export function setLocalDbFallbackHandler(handler: (d1Binding?: any) => DBAdapter) {
  localDbFallbackHandler = handler;
}

/**
 * Get active database adapter for current request context.
 * In Cloudflare Workers, d1Binding (`c.env.DB`) MUST be provided.
 */
export function getDb(d1Binding?: any): DBAdapter {
  if (d1Binding && typeof d1Binding.prepare === 'function') {
    return getD1Adapter(d1Binding);
  }

  if (localDbFallbackHandler) {
    return localDbFallbackHandler(d1Binding);
  }

  throw new Error(
    "Cloudflare D1 Database binding 'env.DB' was not provided to request context."
  );
}
