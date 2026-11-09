import { app } from './backend/app';
import { getDb } from './backend/db';
import { cleanupExpiredRateLimits } from './backend/rateLimiter';

/**
 * Cloudflare Worker Entry Point
 * Handles HTTP fetch requests and scheduled background maintenance tasks.
 */
export default {
  async fetch(request: Request, env: any, ctx: any): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith('/api/')) {
      return app.fetch(request, env, ctx);
    }
    if (env?.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return app.fetch(request, env, ctx);
  },

  /**
   * Scheduled cron trigger handler for background database maintenance.
   * Cleans up expired rate-limit records to maintain optimal D1 query performance.
   */
  async scheduled(event: any, env: any, ctx: any): Promise<void> {
    if (env?.DB) {
      try {
        const db = getDb(env.DB);
        const deleted = await cleanupExpiredRateLimits(db);
        console.log(`[WORKER_MAINTENANCE] Scheduled cleanup purged ${deleted} expired rate limit entries.`);
      } catch (err) {
        console.error('[WORKER_MAINTENANCE] Scheduled cleanup failed:', err);
      }
    }
  }
};
