import { Context, Next } from 'hono';
import { getCookie } from 'hono/cookie';
import { getDb } from '../db';
import { validateSession, SESSION_COOKIE_NAME, logAuditEvent } from '../auth';
import { User, Session } from '../../shared/types';

export interface Env {
  Bindings: {
    DB?: any;
    STORAGE?: any;
    ENVIRONMENT?: string;
    APP_URL?: string;
    ADMIN_PASSWORD?: string;
    ADMIN_EMAIL?: string;
    SIGNWELL_API_KEY?: string;
    SIGNWELL_WEBHOOK_SECRET?: string;
    WHOP_API_KEY?: string;
    WHOP_WEBHOOK_SECRET?: string;
    RESEND_API_KEY?: string;
    RESEND_FROM_EMAIL?: string;
    RATE_LIMIT_SECRET?: string;
    CF_API_TOKEN?: string;
    CF_SAAS_ZONE_ID?: string;
    CF_SAAS_ORIGIN?: string;
    CF_SAAS_TARGET?: string;
  };
  Variables: {
    user: User;
    session: Session;
  };
}

/**
 * Middleware: Extract and attach authenticated session to context if present
 */
export async function sessionMiddleware(c: Context<Env>, next: Next) {
  const d1 = c.env?.DB;
  const db = getDb(d1);

  // 1. Try Cookie
  let token = getCookie(c, SESSION_COOKIE_NAME);

  // 2. Fallback to Authorization Header
  if (!token) {
    const authHeader = c.req.header('Authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    }
  }

  if (token) {
    const authCtx = await validateSession(db, token);
    if (authCtx) {
      c.set('user', authCtx.user);
      c.set('session', authCtx.session);
    }
  }

  await next();
}

/**
 * Guard Middleware: Require valid logged-in user session
 */
export async function requireAuth(c: Context<Env>, next: Next) {
  const user = c.get('user');
  if (!user) {
    return c.json(
      {
        error: 'Unauthorized',
        message: 'Authentication required. Please log in with a magic link.'
      },
      401
    );
  }

  // Suspended or archived client tenants must not retain portal access.
  // Admin accounts are unaffected by client lifecycle status.
  if (user.role === 'client') {
    if (!user.client_id) {
      return c.json({ error: 'Forbidden', message: 'This client account is not linked to an active organization.' }, 403);
    }
    const db = getDb(c.env?.DB);
    const client = await db.queryFirst<{ status: string }>(
      'SELECT status FROM clients WHERE id = ?',
      [user.client_id]
    );
    if (!client || client.status !== 'active') {
      return c.json({ error: 'Forbidden', message: 'Client portal access is unavailable because this organization is not active. Contact the agency administrator.' }, 403);
    }
  }

  await next();
}

/**
 * Guard Middleware: Require Agency Admin role
 */
export async function requireAdmin(c: Context<Env>, next: Next) {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Unauthorized', message: 'Authentication required.' }, 401);
  }

  if (user.role !== 'admin') {
    const d1 = c.env?.DB;
    const db = getDb(d1);
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'UNAUTHORIZED_ADMIN_ACCESS_ATTEMPT',
      'ADMIN_ROUTE',
      null,
      { route: c.req.path },
      c.req.header('x-forwarded-for') || null
    );

    return c.json(
      {
        error: 'Forbidden',
        message: 'Access denied. Admin role required.'
      },
      403
    );
  }

  await next();
}

/**
 * Multi-Tenant Security Guard: Enforce strict client ownership boundary.
 * Clients can ONLY read or modify records associated with their assigned client_id.
 */
export function enforceTenantAccess(targetClientId: string) {
  return async (c: Context<Env>, next: Next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Unauthorized', message: 'Authentication required.' }, 401);
    }

    // Agency admins have multi-tenant administrative oversight
    if (user.role === 'admin') {
      await next();
      return;
    }

    // Client user role check
    if (user.role === 'client') {
      if (!user.client_id || user.client_id !== targetClientId) {
        const d1 = c.env?.DB;
        const db = getDb(d1);
        await logAuditEvent(
          db,
          user.id,
          user.client_id,
          'TENANT_ISOLATION_VIOLATION_BLOCKED',
          'CLIENT_RESOURCE',
          targetClientId,
          {
            user_client_id: user.client_id,
            attempted_target_client_id: targetClientId,
            path: c.req.path
          },
          c.req.header('x-forwarded-for') || null
        );

        return c.json(
          {
            error: 'Forbidden',
            message: 'Access denied. You do not have permission to view or modify this client resource.'
          },
          403
        );
      }
    }

    await next();
  };
}
