import { DBAdapter } from './db';
import crypto from 'node:crypto';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

export interface RateLimitOptions {
  secret?: string;
  isProduction?: boolean;
}

const DEV_FALLBACK_SECRET = 'nexusweb-local-dev-hmac-secret-3b8f1a2c';

/**
 * Hash rate limit identifiers (IPs, emails) using HMAC-SHA-256 with a dedicated server-side secret.
 * This prevents precomputation dictionary attacks on low-entropy identifiers (like IP addresses)
 * and keeps PII out of database logs.
 */
export function hashIdentifier(
  id: string,
  secret?: string,
  isProduction: boolean = false
): string {
  const activeSecret = secret !== undefined
    ? (secret.trim().length > 0 ? secret : undefined)
    : (typeof process !== 'undefined' && process.env?.RATE_LIMIT_SECRET ? process.env.RATE_LIMIT_SECRET : undefined);

  if (!activeSecret) {
    if (isProduction) {
      // Security enforcement: Never silently disable rate limiting or use weak fallbacks in production.
      // Throwing an explicit error ensures fail-closed behavior instead of unthrottled access.
      throw new Error(
        'CRITICAL_CONFIG_ERROR: RATE_LIMIT_SECRET environment variable is missing in production. ' +
        'Rate limiting cannot operate securely without a configured server secret.'
      );
    }
    // Safe deterministic key for local development and test environments only
    return crypto
      .createHmac('sha256', DEV_FALLBACK_SECRET)
      .update(id.trim().toLowerCase())
      .digest('hex')
      .slice(0, 32);
  }

  return crypto
    .createHmac('sha256', activeSecret)
    .update(id.trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

/**
 * Safely clean up expired rate-limit records from the database.
 * Deletes all records whose reset_at timestamp has passed.
 */
export async function cleanupExpiredRateLimits(
  db: DBAdapter,
  now: number = Date.now()
): Promise<number> {
  const res = await db.execute('DELETE FROM rate_limits WHERE reset_at < ?', [now]);
  return res.changes || 0;
}

/**
 * Distributed D1-backed Rate Limiter.
 * Works uniformly across distributed Cloudflare Worker isolates as well as local Node/SQLite.
 * Records are identified by action:hmac_sha256(identifier).
 */
export async function checkRateLimit(
  db: DBAdapter,
  action: string,
  identifier: string,
  limit: number,
  windowMs: number,
  options: RateLimitOptions = {}
): Promise<RateLimitResult> {
  const now = Date.now();
  const isProd = options.isProduction ?? false;

  // Compute HMAC-SHA-256 identifier hash.
  // Fails safe (throws) if secret is missing in production, preventing silent rate limiting bypass.
  const idHash = hashIdentifier(identifier, options.secret, isProd);
  const key = `${action}:${idHash}`;

  // Periodic opportunistic cleanup (~2% probability) to prevent unbounded table growth without a cron dependency
  if (Math.random() < 0.02) {
    cleanupExpiredRateLimits(db, now).catch((err) => {
      console.warn('[RATE_LIMITER] Prune expired records warning:', err);
    });
  }

  try {
    // 1. Fetch current counter record
    const record = await db.queryFirst<{ key: string; count: number; reset_at: number }>(
      'SELECT key, count, reset_at FROM rate_limits WHERE key = ?',
      [key]
    );

    if (!record || now >= record.reset_at) {
      // Create or reset window atomically
      const newResetAt = now + windowMs;
      await db.execute(
        `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at`,
        [key, newResetAt]
      );
      return {
        allowed: true,
        remaining: limit - 1,
        resetAt: newResetAt
      };
    }

    if (record.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: record.reset_at
      };
    }

    // Increment count within active window
    await db.execute('UPDATE rate_limits SET count = count + 1 WHERE key = ?', [key]);

    return {
      allowed: true,
      remaining: limit - (record.count + 1),
      resetAt: record.reset_at
    };
  } catch (err) {
    console.error('[RATE_LIMITER] Rate limit database check error:', err);
    // In production: Fail-closed to prevent brute-force attacks if database errors occur
    if (isProd) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: now + windowMs
      };
    }
    // In development only: Allow request to continue
    return {
      allowed: true,
      remaining: 1,
      resetAt: now + windowMs
    };
  }
}
