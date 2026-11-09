import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { getDb } from './db';
import {
  requestMagicLink,
  verifyMagicLink,
  revokeSession,
  logAuditEvent,
  maskEmail,
  SESSION_COOKIE_NAME
} from './auth';
import {
  sessionMiddleware,
  requireAuth,
  requireAdmin,
  Env
} from './middleware/authMiddleware';
import {
  RequestMagicLinkSchema,
  VerifyMagicLinkSchema,
  CreateClientSchema,
  CreateWebsiteSchema,
  CreateDomainSchema,
  CreateProspectSchema,
  UpdateProspectSchema,
  CreateProjectSchema,
  CreatePaymentSchema,
  CreateClientRequestSchema,
  UpdateClientRequestSchema
} from '../shared/schemas';
import { Client, Website, Domain, AuditEvent, User, Prospect, Project, Payment, ClientRequest, WebsiteHandover } from '../shared/types';
import { checkRateLimit } from './rateLimiter';
import crypto from 'node:crypto';

export const app = new Hono<Env>();

/** Resolve the browser-visible origin behind the Express preview proxy or Worker edge. */
function getPublicOrigin(c: any): string {
  const requestUrl = new URL(c.req.url);
  // Trust forwarded origin metadata only on the loopback request created by
  // our own Express adapter. Never let arbitrary browser headers override a
  // Cloudflare Worker request's real origin.
  if (requestUrl.hostname === '127.0.0.1' || requestUrl.hostname === 'localhost') {
    const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0].trim();
    const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0].trim().toLowerCase();
    if (forwardedHost && (forwardedProto === 'https' || forwardedProto === 'http')) {
      try {
        return new URL(`${forwardedProto}://${forwardedHost}`).origin;
      } catch {
        // Fall through to the internal request origin if proxy metadata is malformed.
      }
    }
  }
  return requestUrl.origin;
}

// Apply defensive response headers and prevent auth responses from being cached.
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (c.req.path.startsWith('/api/auth/')) {
    c.header('Cache-Control', 'no-store, max-age=0');
    c.header('Pragma', 'no-cache');
  }
});

// Apply session middleware to all incoming requests
app.use('*', sessionMiddleware);

/**
 * Global Error Handler: Ensure ALL exceptions return a JSON response.
 * Prevents Hono from returning plain text or HTML on unexpected failures.
 */
app.onError((err, c) => {
  console.error('[API_EXCEPTION]', err);
  const status = (err as any).status || 500;
  return c.json({
    error: 'Internal Server Error',
    message: err.message || 'An unexpected server error occurred.',
    status
  }, status);
});

/**
 * Global Not Found Handler: Return JSON 404 for unknown API routes.
 */
app.notFound((c) => {
  return c.json({
    error: 'Not Found',
    message: `API route not found: ${c.req.method} ${c.req.path}`
  }, 404);
});

/**
 * Determine if current runtime context is production.
 * Evaluates Cloudflare Worker c.env.ENVIRONMENT first, then process.env.NODE_ENV.
 */
export function isProductionEnv(c: { env?: Env['Bindings'] }): boolean {
  // Production is a one-way safety override: a development/preview flag must
  // never downgrade a runtime that is actually deployed with NODE_ENV=production.
  if (c.env?.ENVIRONMENT === 'production') return true;
  if (typeof process !== 'undefined') {
    return process.env?.NODE_ENV === 'production' || process.env?.ENVIRONMENT === 'production';
  }
  return false;
}

/** True only for the explicitly configured preview deployment with no D1 binding. */
function isNoStoragePreview(c: any): boolean {
  return c.env?.ENVIRONMENT === 'preview' && !c.env?.DB;
}

function encodePreviewSession(payload: Record<string, any>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Verifies development authorization for preview/dev diagnostic endpoints.
 * Requires an active Agency Admin session in development/preview mode.
 * Returns false in production.
 */
export function isDevAuthorized(c: any): boolean {
  if (isProductionEnv(c)) {
    return false;
  }
  
  // 1. Authenticated Agency Admin session (Standard Path)
  const user = c.get('user');
  if (user && user.role === 'admin') {
    return true;
  }

  // 2. Server-side secret bypass (For bootstrapping initial admin in Preview/Dev)
  // To use this, manually add the 'x-dev-secret' header in your browser/client
  // matching the DEV_AUTH_SECRET environment variable.
  const secret = c.req.header('x-dev-secret');
  const expected = c.env?.DEV_AUTH_SECRET || (typeof process !== 'undefined' ? process.env?.DEV_AUTH_SECRET : undefined);
  if (expected && secret === expected) {
    return true;
  }

  return false;
}

// ----------------------------------------------------
// 1. Health & Infrastructure Route
// ----------------------------------------------------
app.get('/api/health', async (c) => {
  const db = getDb(c.env?.DB);
  let dbStatus = 'healthy';
  try {
    await db.queryFirst('SELECT 1');
  } catch (err) {
    dbStatus = 'degraded';
  }

  return c.json({
    status: 'ok',
    service: 'NexusWeb Agency API Engine',
    environment: c.env?.ENVIRONMENT || 'development',
    database: dbStatus,
    timestamp: new Date().toISOString()
  });
});

/**
 * Diagnostic Ping: Verify API connectivity and method support.
 */
app.get('/api/auth/ping', (c) => c.json({ pong: true, method: 'GET' }));
app.post('/api/auth/ping', (c) => c.json({ pong: true, method: 'POST' }));

/**
 * Phase 5: Comprehensive Diagnostic Self-Test
 * Tests DB, Rate Limiter, and Env state.
 */
app.get('/api/dev/diag-test', async (c) => {
  if (isProductionEnv(c)) {
    return c.json({ error: 'Forbidden', message: 'Diagnostic restricted to non-production.' }, 403);
  }

  const results: any = {
    timestamp: new Date().toISOString(),
    env: {
      ENVIRONMENT: c.env?.ENVIRONMENT,
      NODE_ENV: typeof process !== 'undefined' ? process.env?.NODE_ENV : 'unknown',
      HAS_RATE_LIMIT_SECRET: Boolean(c.env?.RATE_LIMIT_SECRET),
      HAS_RESEND_KEY: Boolean(c.env?.RESEND_API_KEY)
    },
    checks: {}
  };

  const db = getDb(c.env?.DB);
  
  // 1. DB Connectivity
  try {
    const dbTest = await db.queryFirst('SELECT 1 + 1 as val');
    results.checks.database = { status: 'ok', val: dbTest?.val };
  } catch (err: any) {
    results.checks.database = { status: 'fail', error: err.message };
  }

  // 2. Rate Limiter (Write Test)
  try {
    const rlTest = await checkRateLimit(db, 'diag_test', '127.0.0.1', 100, 60000, {
      secret: c.env?.RATE_LIMIT_SECRET,
      isProduction: isProductionEnv(c)
    });
    results.checks.rate_limiter = { status: 'ok', allowed: rlTest.allowed };
  } catch (err: any) {
    results.checks.rate_limiter = { status: 'fail', error: err.message };
  }

  // 3. User Table Inspection
  try {
    const users = await db.query('SELECT role, COUNT(*) as count FROM users GROUP BY role');
    results.checks.users = { status: 'ok', breakdown: users };
  } catch (err: any) {
    results.checks.users = { status: 'fail', error: err.message };
  }

  return c.json(results);
});

// ----------------------------------------------------
// 2. Authentication Routes
// ----------------------------------------------------

/**
 * Request Magic Link
 */
app.post('/api/auth/request-magic-link', async (c) => {
  const db = getDb(c.env?.DB);
  const clientIp = c.req.header('x-forwarded-for') || c.req.header('cf-connecting-ip') || '127.0.0.1';
  const isProd = isProductionEnv(c);

  console.log(`[AUTH_START] Magic link request from ${clientIp} (Prod: ${isProd})`);
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const resendKey = c.env?.RESEND_API_KEY || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined);
  
  console.log(`[AUTH_CONFIG] RateLimitSecret: ${Boolean(rateLimitSecret)}, ResendKey: ${Boolean(resendKey)}, Env: ${c.env?.ENVIRONMENT}`);

  const rateLimitOpts = { secret: rateLimitSecret, isProduction: isProd };

  // Distributed rate limiting by IP (max 10 requests per minute)
  const ipLimit = await checkRateLimit(db, 'magic_link_req_ip', clientIp, 10, 60000, rateLimitOpts);
  if (!ipLimit.allowed) {
    return c.json({ error: 'Too Many Requests', message: 'Rate limit exceeded. Please wait a minute before requesting another magic link.' }, 429);
  }

  const body = await c.req.json().catch(() => ({}));
  const parse = RequestMagicLinkSchema.safeParse(body);

  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  // Distributed rate limiting by normalized email (max 5 requests per 10 minutes)
  const emailLimit = await checkRateLimit(db, 'magic_link_req_email', parse.data.email, 5, 10 * 60000, rateLimitOpts);
  if (!emailLimit.allowed) {
    return c.json({ error: 'Too Many Requests', message: 'Too many login attempts for this email. Please wait before retrying.' }, 429);
  }

  // Use an explicitly configured canonical URL when present; otherwise use the
  // current request origin so preview emails never point to localhost or a stale preview.
  const requestOrigin = getPublicOrigin(c);
  const configuredAppUrl = c.env?.APP_URL || (typeof process !== 'undefined' ? process.env?.APP_URL : undefined);
  // Preview deployments change URLs frequently; bind test emails to the actual
  // browser-visible origin. Production uses its explicitly configured canonical URL.
  const appUrl = isProd ? (configuredAppUrl || requestOrigin) : requestOrigin;

  console.log(`[AUTH_DB_CHECK] Looking up user: ${maskEmail(parse.data.email)}`);
  const result = await requestMagicLink(db, parse.data.email, {
    isProduction: isProd,
    appUrl,
    emailConfig: {
      resendApiKey: resendKey,
      fromEmail: c.env?.EMAIL_FROM || (typeof process !== 'undefined' ? process.env?.EMAIL_FROM : undefined),
      appUrl
    }
  });

  console.log(`[AUTH_RESULT] Success: ${result.success}, Delivery: ${result.deliveryStatus}, Error: ${result.error || 'none'}`);

  // Server-side audit event logging
  await logAuditEvent(
    db,
    null,
    null,
    result.deliveryStatus === 'failed' ? 'MAGIC_LINK_DELIVERY_FAILED' : 'MAGIC_LINK_REQUESTED',
    'AUTH',
    null,
    { recipient: maskEmail(parse.data.email), deliveryStatus: result.deliveryStatus },
    clientIp
  );

  // In production: Always return HTTP 200 with the exact same generic message regardless of account existence
  // or email delivery outcome. This strictly prevents account enumeration attacks.
  if (isProd) {
    return c.json({
      success: true,
      message: 'If an account exists with this email address, a secure magic link has been sent.'
    }, 200);
  }

  if (!result.success) {
    return c.json({ 
      success: false, 
      error: result.error || 'DELIVERY_FAILED', 
      message: result.message 
    }, 400);
  }

  // Local development mode: return token for dev sandbox drawer
  return c.json({
    success: true,
    message: result.message,
    token: result.token
  }, 200);
});

/**
 * Verify Magic Link Token & Establish Session Cookie
 */
app.post('/api/auth/verify-magic-link', async (c) => {
  const db = getDb(c.env?.DB);
  const clientIp = c.req.header('x-forwarded-for') || c.req.header('cf-connecting-ip') || '127.0.0.1';
  const isProd = isProductionEnv(c);
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const rateLimitOpts = { secret: rateLimitSecret, isProduction: isProd };

  // Distributed rate limiting on verification attempts (max 20 per minute per IP to prevent brute-force)
  const verifyLimit = await checkRateLimit(db, 'magic_link_verify_ip', clientIp, 20, 60000, rateLimitOpts);
  if (!verifyLimit.allowed) {
    return c.json({ error: 'Too Many Requests', message: 'Too many verification attempts. Please wait before retrying.' }, 429);
  }

  const body = await c.req.json().catch(() => ({}));
  const parse = VerifyMagicLinkSchema.safeParse(body);

  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const ipAddress = clientIp;
  const userAgent = c.req.header('user-agent') || null;

  // F-03: Atomic claim inside verifyMagicLink
  const authResult = await verifyMagicLink(db, parse.data.token, ipAddress, userAgent);

  if (!authResult) {
    return c.json(
      {
        error: 'Invalid or Expired Link',
        message: 'This magic link is invalid, expired, or has already been used. Please request a new link.'
      },
      400
    );
  }

  // F-05: Set HTTP-only Cookie with production flag derived from c.env.ENVIRONMENT
  setCookie(c, SESSION_COOKIE_NAME, authResult.cookieValue, {
    httpOnly: true,
    secure: isProd || getPublicOrigin(c).startsWith('https://'),
    sameSite: 'Lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 // 7 days
  });

  await logAuditEvent(
    db,
    authResult.user.id,
    authResult.user.client_id,
    'USER_AUTHENTICATED',
    'SESSION',
    authResult.session.id,
    { role: authResult.user.role },
    ipAddress
  );

  // The browser receives the credential only as an HttpOnly cookie.
  // Never duplicate a session secret in a JavaScript-readable JSON response.
  return c.json({
    success: true,
    user: authResult.user
  });
});

/**
 * Get Current User Session
 */
app.get('/api/auth/session', requireAuth, async (c) => {
  const user = c.get('user');
  const session = c.get('session');
  if (isNoStoragePreview(c)) {
    return c.json({
      authenticated: true,
      temporary: true,
      user,
      session: session ? { id: session.id, expires_at: session.expires_at, created_at: session.created_at } : null,
      client: user.client_id ? {
        id: user.client_id, name: user.name, company: user.company || user.name,
        contact_email: user.email, status: 'preview',
        created_at: user.created_at, updated_at: user.updated_at
      } : null
    });
  }
  const db = getDb(c.env?.DB);

  let client: Client | null = null;
  if (user.client_id) {
    client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [user.client_id]);
  }

  return c.json({
    authenticated: true,
    user,
    session: session ? {
      id: session.id,
      expires_at: session.expires_at,
      created_at: session.created_at
    } : null,
    client
  });
});

/**
 * Logout Session
 */
app.post('/api/auth/logout', requireAuth, async (c) => {
  const session = c.get('session');
  const user = c.get('user');
  if (isNoStoragePreview(c)) {
    deleteCookie(c, 'nexus_preview_session', {
      path: '/',
      secure: getPublicOrigin(c).startsWith('https://')
    });
    return c.json({ success: true, temporary: true, message: 'Temporary preview session ended.' });
  }
  const db = getDb(c.env?.DB);

  if (session) {
    await revokeSession(db, session.token);
  }

  // F-05: Delete cookie using matching path and security attributes
  const isProd = isProductionEnv(c);
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    secure: isProd || getPublicOrigin(c).startsWith('https://')
  });

  if (user) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'USER_LOGGED_OUT',
      'SESSION',
      session?.id || null,
      null,
      c.req.header('x-forwarded-for') || null
    );
  }

  return c.json({ success: true, message: 'Logged out successfully' });
});

/**
 * Dev-Only Magic Links Listing (for local testing without SMTP)
 * F-01: Inaccessible in production. Returns 404 in production environment.
 */
app.get('/api/auth/dev-magic-links', async (c) => {
  if (isProductionEnv(c)) {
    return c.json({ error: 'Not Found', message: 'Endpoint not available in production' }, 404);
  }

  if (!isDevAuthorized(c)) {
    return c.json({
      error: 'Forbidden',
      message: 'Development authorization header (x-dev-secret) or active Agency Admin session required to access raw magic tokens.'
    }, 403);
  }

  const db = getDb(c.env?.DB);
  const links = await db.query<{
    id: string;
    email: string;
    token_hash: string;
    expires_at: string;
    used: number;
    created_at: string;
  }>('SELECT * FROM access_tokens WHERE used = 0 ORDER BY created_at DESC LIMIT 10');

  return c.json({
    dev_notice: 'This endpoint exposes recent magic tokens for local testing.',
    tokens: links
  });
});

/**
 * Dev-Only Preview Diagnostics Status
 * Exposes environment readiness, database connectivity, and configured status WITHOUT revealing secrets.
 * Strictly 404 in production. Requires dev authorization to inspect test user list.
 */
app.get('/api/dev/preview-status', async (c) => {
  if (isNoStoragePreview(c)) {
    return c.json({
      environment: 'preview',
      isProductionMode: false,
      appUrl: getPublicOrigin(c),
      configuredAppUrl: false,
      envStatus: { APP_URL: false, RESEND_API_KEY: false, EMAIL_FROM: false, RATE_LIMIT_SECRET: false },
      emailConfig: { configured: false, sender: null },
      database: { status: 'disabled for temporary no-storage test', userCount: null },
      testUsers: []
    });
  }
  if (isProductionEnv(c)) {
    return c.json({ error: 'Not Found', message: 'Endpoint not available in production' }, 404);
  }

  const authorized = isDevAuthorized(c);
  const db = getDb(c.env?.DB);
  let dbStatus = 'healthy';
  let userCount = 0;
  let testUsers: any[] = [];
  try {
    const users = await db.query('SELECT id, email, name, role FROM users ORDER BY created_at ASC');
    userCount = users.length;
    // Never expose even a user count or email metadata to unauthenticated preview visitors.
    if (authorized) {
      testUsers = users;
    }
  } catch (err) {
    dbStatus = 'degraded';
  }

  const appUrl = c.env?.APP_URL || (typeof process !== 'undefined' ? process.env?.APP_URL : undefined);
  const resendApiKey = c.env?.RESEND_API_KEY || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined);
  const emailFrom = c.env?.EMAIL_FROM || (typeof process !== 'undefined' ? process.env?.EMAIL_FROM : undefined);
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const environment = c.env?.ENVIRONMENT || (typeof process !== 'undefined' ? (process.env?.ENVIRONMENT || process.env?.NODE_ENV) : undefined) || 'development';
  const resolvedAppUrl = isProductionEnv(c) ? (appUrl || getPublicOrigin(c)) : getPublicOrigin(c);

  return c.json({
    appUrl: resolvedAppUrl,
    configuredAppUrl: Boolean(appUrl),
    environment,
    isProductionMode: isProductionEnv(c),
    isDevAuthorized: authorized,
    envStatus: {
      APP_URL: Boolean(appUrl),
      RESEND_API_KEY: Boolean(resendApiKey),
      EMAIL_FROM: Boolean(emailFrom),
      RATE_LIMIT_SECRET: Boolean(rateLimitSecret)
    },
    emailConfig: {
      configured: Boolean(resendApiKey),
      sender: emailFrom ? maskEmail(emailFrom) : 'Not configured (default: auth@nexusweb.agency)'
    },
    database: {
      status: dbStatus,
      userCount: authorized ? userCount : null
    },
    testUsers: authorized ? testUsers : []
  });
});

/**
 * Preview-only client self-registration for end-to-end email testing.
 * This endpoint can create CLIENT accounts only; it cannot grant admin access.
 * It is disabled in production and creates a private tenant for each new test email.
 */
app.post('/api/dev/register-test-client', async (c) => {
  if (isNoStoragePreview(c)) {
    const body = await c.req.json().catch(() => ({}));
    const parsed = RequestMagicLinkSchema.safeParse({ email: body.email });
    if (!parsed.success) {
      return c.json({ error: 'Validation Error', message: 'Enter a valid email address.' }, 400);
    }
    const email = parsed.data.email.trim().toLowerCase();
    const name = typeof body.name === 'string' && body.name.trim().length >= 2
      ? body.name.trim().slice(0, 100)
      : 'Preview Client';
    const domain = email.split('@')[1] || 'preview.test';
    const company = typeof body.company === 'string' && body.company.trim().length >= 2
      ? body.company.trim().slice(0, 120)
      : domain.split('.')[0].replace(/[^a-z0-9 -]/gi, '').trim() || 'Preview Test Client';
    const now = new Date().toISOString();
    const user = {
      id: 'preview-user-' + crypto.randomUUID(),
      email,
      name,
      company,
      role: 'client' as const,
      client_id: 'preview-client-' + crypto.randomUUID(),
      created_at: now,
      updated_at: now
    };
    const previewCookie = encodePreviewSession({
      user,
      sid: 'preview-session-' + crypto.randomUUID(),
      createdAt: now,
      exp: Date.now() + 4 * 60 * 60 * 1000
    });
    setCookie(c, 'nexus_preview_session', previewCookie, {
      httpOnly: true,
      secure: getPublicOrigin(c).startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      maxAge: 4 * 60 * 60
    });
    return c.json({
      success: true,
      temporary: true,
      user,
      message: 'Temporary preview client created. No account data is stored; this session expires after four hours.'
    }, 201);
  }

  if (isProductionEnv(c)) {
    return c.json({ error: 'Not Found', message: 'Endpoint not available in production' }, 404);
  }

  const body = await c.req.json().catch(() => ({}));
  const parsed = RequestMagicLinkSchema.safeParse({ email: body.email });
  if (!parsed.success) {
    return c.json({ error: 'Validation Error', message: 'Enter a valid email address.' }, 400);
  }

  const db = getDb(c.env?.DB);
  const email = parsed.data.email.trim().toLowerCase();
  const clientIp = c.req.header('cf-connecting-ip') || 'preview-client';
  const secret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const limitOptions = { secret, isProduction: false };

  const ipLimit = await checkRateLimit(db, 'preview_client_register_ip', clientIp, 5, 60 * 60 * 1000, limitOptions);
  const emailLimit = await checkRateLimit(db, 'preview_client_register_email', email, 3, 60 * 60 * 1000, limitOptions);
  if (!ipLimit.allowed || !emailLimit.allowed) {
    return c.json({ error: 'Too Many Requests', message: 'Preview registration limit reached. Try again later.' }, 429);
  }

  const existing = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (existing) {
    if (existing.role === 'client' && existing.client_id) {
      return c.json({ success: true, message: 'This client test account is already registered. You can request a sign-in link.' });
    }
    return c.json({ error: 'Account Already Exists', message: 'This email is already assigned to another account. Use a different test email or ask the agency admin to provision it.' }, 409);
  }

  const now = new Date().toISOString();
  const clientId = 'preview-client-' + crypto.randomUUID();
  const userId = 'preview-user-' + crypto.randomUUID();
  const name = typeof body.name === 'string' && body.name.trim().length >= 2
    ? body.name.trim().slice(0, 100)
    : 'Preview Client';
  const domain = email.split('@')[1] || 'preview.test';
  const company = typeof body.company === 'string' && body.company.trim().length >= 2
    ? body.company.trim().slice(0, 120)
    : domain.split('.')[0].replace(/[^a-z0-9 -]/gi, '').trim() || 'Preview Test Client';

  await db.execute(
    'INSERT INTO clients (id, name, company, contact_email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [clientId, name, company, email, 'active', now, now]
  );

  try {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, email, name, 'client', clientId, now, now]
    );
  } catch (error) {
    await db.execute('DELETE FROM clients WHERE id = ?', [clientId]).catch(() => undefined);
    throw error;
  }

  await logAuditEvent(db, userId, clientId, 'PREVIEW_CLIENT_REGISTERED', 'AUTH', userId, null, clientIp);
  return c.json({ success: true, message: 'Preview client account created. Request a magic link to verify the email address and sign in.' }, 201);
});

/**
 * Dev-Only: Add / Register a Test User to Local SQLite DB for Real Preview Verification
 * Strictly 404 in production. Requires dev authorization to seed admin accounts.
 */
app.post('/api/dev/seed-test-user', async (c) => {
  if (isProductionEnv(c)) {
    return c.json({ error: 'Not Found', message: 'Endpoint not available in production' }, 404);
  }

  if (!isDevAuthorized(c)) {
    return c.json({
      error: 'Forbidden',
      message: 'Development authorization header (x-dev-secret) or active Agency Admin session required to seed test users.'
    }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const name = typeof body.name === 'string' && body.name ? body.name : 'Test Preview User';
  const role = body.role === 'client' ? 'client' : 'admin';

  if (!email || !email.includes('@')) {
    return c.json({ error: 'Validation Error', message: 'Valid email address required' }, 400);
  }

  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (existing) {
    return c.json({ success: true, message: `User ${email} already exists in database.` });
  }

  const now = new Date().toISOString();
  const userId = 'usr-test-' + crypto.randomUUID().slice(0, 8);
  await db.execute(
    'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, null, ?, ?)',
    [userId, email, name, role, now, now]
  );

  return c.json({
    success: true,
    message: `User ${email} created successfully as ${role}. You can now send a real magic link to this address.`
  });
});

// ----------------------------------------------------
// 3. Admin API Routes (Protected: Admin Role Only)
// ----------------------------------------------------

/**
 * Admin: List All Clients
 */
app.get('/api/admin/clients', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const clients = await db.query<Client>('SELECT * FROM clients ORDER BY created_at DESC');

  // Attach count of websites per client
  const websites = await db.query<{ client_id: string; cnt: number }>(
    'SELECT client_id, COUNT(*) as cnt FROM websites GROUP BY client_id'
  );
  const countsMap = new Map(websites.map((w) => [w.client_id, w.cnt]));

  const clientsWithStats = clients.map((cl) => ({
    ...cl,
    website_count: countsMap.get(cl.id) || 0
  }));

  return c.json({ clients: clientsWithStats });
});

/**
 * Admin: Create New Client Tenant & Provision Client User
 */
app.post('/api/admin/clients', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateClientSchema.safeParse(body);

  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const now = new Date().toISOString();
  const clientId = 'client-' + crypto.randomUUID().slice(0, 8);
  const userId = 'user-client-' + crypto.randomUUID().slice(0, 8);

  const { name, company, contact_email } = parse.data;

  // Insert Client record
  await db.execute(
    'INSERT INTO clients (id, name, company, contact_email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [clientId, name, company, contact_email.toLowerCase(), 'active', now, now]
  );

  // Auto-create Client User record if user with this email doesn't exist
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [contact_email.toLowerCase()]);
  if (!existingUser) {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, contact_email.toLowerCase(), name, 'client', clientId, now, now]
    );
  }

  const adminUser = c.get('user');
  await logAuditEvent(
    db,
    adminUser.id,
    clientId,
    'CLIENT_CREATED',
    'CLIENT',
    clientId,
    { company, contact_email },
    c.req.header('x-forwarded-for') || null
  );

  const newClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  return c.json({ success: true, client: newClient }, 201);
});

/**
 * Admin: List All Websites Across Agency
 */
app.get('/api/admin/websites', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const websites = await db.query<
    Website & { client_company?: string; client_name?: string }
  >(
    `SELECT w.*, c.company as client_company, c.name as client_name 
     FROM websites w
     JOIN clients c ON w.client_id = c.id
     ORDER BY w.created_at DESC`
  );

  return c.json({ websites });
});

/**
 * Admin: Create Website for Client
 */
app.post('/api/admin/websites', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateWebsiteSchema.safeParse(body);

  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const { client_id, name, slug, config_json } = parse.data;

  // Verify target client exists
  const targetClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [client_id]);
  if (!targetClient) {
    return c.json({ error: 'Not Found', message: 'Specified Client ID does not exist.' }, 404);
  }

  const websiteId = 'web-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();

  await db.execute(
    'INSERT INTO websites (id, client_id, name, slug, status, config_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [websiteId, client_id, name, slug, 'draft', config_json || '{}', now, now]
  );

  const adminUser = c.get('user');
  await logAuditEvent(
    db,
    adminUser.id,
    client_id,
    'WEBSITE_CREATED',
    'WEBSITE',
    websiteId,
    { name, slug },
    c.req.header('x-forwarded-for') || null
  );

  const newWebsite = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
  return c.json({ success: true, website: newWebsite }, 201);
});

/**
 * Admin: View System Security Audit Events
 */
app.get('/api/admin/audit-logs', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const events = await db.query<AuditEvent>('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 50');
  return c.json({ audit_events: events });
});

// ----------------------------------------------------
// 4. Client Portal API Routes (Protected: Tenant Isolated!)
// ----------------------------------------------------

// Test the real client portal UI without persisting client records or portal data.
app.use('/api/portal/*', async (c, next) => {
  if (!isNoStoragePreview(c)) return next();
  const user = c.get('user');
  if (!user || user.role !== 'client' || !user.client_id) {
    return c.json({ error: 'Unauthorized', message: 'Register a temporary preview client first.' }, 401);
  }
  const path = c.req.path;
  if (c.req.method === 'GET') {
    if (path === '/api/portal/my-client') {
      return c.json({ client: {
        id: user.client_id, name: user.name, company: user.company || user.name,
        contact_email: user.email, status: 'preview',
        created_at: user.created_at, updated_at: user.updated_at
      }});
    }
    if (path === '/api/portal/websites') return c.json({ websites: [] });
    if (path === '/api/portal/domains') return c.json({ domains: [] });
    if (path === '/api/portal/projects') return c.json({ projects: [] });
    if (path === '/api/portal/payments') return c.json({ payments: [] });
    if (path === '/api/portal/client-requests') return c.json({ requests: [] });
    if (path === '/api/portal/website-handovers') return c.json({ handovers: [] });
    return c.json({});
  }
  if (c.req.method === 'POST') {
    return c.json({
      success: true,
      temporary: true,
      message: 'Preview action accepted for interface testing only. No data was saved.'
    }, 202);
  }
  return c.json({ error: 'Method Not Allowed' }, 405);
});


/**
 * Client Portal: Get Current Client's Profile & Organization
 */
app.get('/api/portal/my-client', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  if (user.role !== 'admin' && !user.client_id) {
    return c.json({ error: 'Forbidden', message: 'No client tenant linked to this user account.' }, 403);
  }

  const requestedClientId = c.req.query('client_id');

  // Multi-tenant check: Non-admin users can ONLY query their own client_id!
  if (user.role === 'client' && requestedClientId && requestedClientId !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'CLIENT_DATA',
      requestedClientId,
      { attempt: 'GET /api/portal/my-client' },
      c.req.header('x-forwarded-for') || null
    );
    return c.json({ error: 'Forbidden', message: 'Tenant boundary violation: Access denied.' }, 403);
  }

  const clientId = user.role === 'client' ? user.client_id : (requestedClientId || user.client_id);
  if (!clientId) {
    return c.json({ error: 'Bad Request', message: 'Client ID parameter required.' }, 400);
  }

  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) {
    return c.json({ error: 'Not Found', message: 'Client record not found.' }, 404);
  }

  return c.json({ client });
});

/**
 * Client Portal: List Websites Belonging Strictly to Current Client Tenant
 */
app.get('/api/portal/websites', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  // Multi-tenant enforcement: Must resolve client_id from user context!
  let clientId: string | null = null;
  if (user.role === 'client') {
    clientId = user.client_id;
  } else if (user.role === 'admin') {
    clientId = c.req.query('client_id') || null;
  }

  if (!clientId) {
    return c.json({ websites: [] });
  }

  const websites = await db.query<Website>('SELECT * FROM websites WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ websites });
});

/**
 * Client Portal: Get Specific Website Details (Strict Multi-Tenant Verification)
 */
app.get('/api/portal/websites/:id', requireAuth, async (c) => {
  const websiteId = c.req.param('id');
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
  if (!website) {
    return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  }

  // CRITICAL MULTI-TENANT ISOLATION CHECK:
  // If request comes from a client user, website.client_id MUST match user.client_id!
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'WEBSITE',
      websiteId,
      { target_website_client_id: website.client_id },
      c.req.header('x-forwarded-for') || null
    );
    return c.json({ error: 'Forbidden', message: 'Access denied: You do not own this website.' }, 403);
  }

  const domains = await db.query<Domain>('SELECT * FROM domains WHERE website_id = ?', [websiteId]);

  return c.json({ website, domains });
});

/**
 * Client Portal: List Custom Domains for Current Client Tenant
 */
app.get('/api/portal/domains', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  let clientId: string | null = null;
  if (user.role === 'client') {
    clientId = user.client_id;
  } else if (user.role === 'admin') {
    clientId = c.req.query('client_id') || null;
  }

  if (!clientId) {
    return c.json({ domains: [] });
  }

  const domains = await db.query<Domain>('SELECT * FROM domains WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ domains });
});

/**
 * Client Portal: Create Domain Request for Client Website (Strict Multi-Tenant Verification)
 */
app.post('/api/portal/domains', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateDomainSchema.safeParse(body);

  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const user = c.get('user');
  const db = getDb(c.env?.DB);
  const { website_id, client_id, domain_name, is_primary } = parse.data;

  // CRITICAL MULTI-TENANT CHECK: Client user cannot specify a client_id different from their own!
  if (user.role === 'client' && client_id !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'DOMAIN_CREATION',
      null,
      { supplied_client_id: client_id, actual_client_id: user.client_id },
      c.req.header('x-forwarded-for') || null
    );
    return c.json({ error: 'Forbidden', message: 'Tenant boundary violation: Cannot create domain for another client.' }, 403);
  }

  // Also verify website belongs to target client
  const targetWebsite = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website_id]);
  if (!targetWebsite) {
    return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  }

  if (targetWebsite.client_id !== client_id) {
    return c.json({ error: 'Forbidden', message: 'Website does not belong to specified client.' }, 403);
  }

  const domainId = 'dom-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();

  try {
    await db.execute(
      'INSERT INTO domains (id, website_id, client_id, domain_name, is_primary, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [domainId, website_id, client_id, domain_name.toLowerCase(), is_primary ? 1 : 0, 'pending', now, now]
    );
  } catch (err: any) {
    if (err?.message?.includes('UNIQUE')) {
      return c.json({ error: 'Conflict', message: 'Domain name is already registered.' }, 409);
    }
    throw err;
  }

  await logAuditEvent(
    db,
    user.id,
    client_id,
    'DOMAIN_REGISTERED',
    'DOMAIN',
    domainId,
    { domain_name },
    c.req.header('x-forwarded-for') || null
  );

  const newDomain = await db.queryFirst<Domain>('SELECT * FROM domains WHERE id = ?', [domainId]);
  return c.json({ success: true, domain: newDomain }, 201);
});

// ----------------------------------------------------
// 5. Stage 2 Agency Operations & Portal API Routes
// ----------------------------------------------------

/**
 * Admin: Overview Metrics & Dashboard Analytics
 */
app.get('/api/admin/overview', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const clients = await db.query<Client>('SELECT * FROM clients');
  const prospects = await db.query<Prospect>('SELECT * FROM prospects');
  const projects = await db.query<Project>('SELECT * FROM projects');
  const websites = await db.query<Website>('SELECT * FROM websites');
  const payments = await db.query<Payment>('SELECT * FROM payments WHERE status = \'succeeded\'');

  const totalProspects = prospects.length;
  const qualifiedProspects = prospects.filter(p => p.qualification_status === 'qualified').length;
  const activeClients = clients.filter(c => c.status === 'active').length;
  const activeProjects = projects.filter(pr => pr.status !== 'completed').length;
  const publishedWebsites = websites.filter(w => w.status === 'active').length;

  // Monthly Recurring Revenue (MRR) from succeeded maintenance subscriptions (amount in cents / 100)
  const mrrCents = payments
    .filter(p => p.payment_type === 'maintenance_subscription')
    .reduce((sum, p) => sum + p.amount_cents, 0);

  const recentActivity = await db.query<AuditEvent>('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 10');

  return c.json({
    metrics: {
      total_prospects: totalProspects,
      qualified_prospects: qualifiedProspects,
      active_clients: activeClients,
      active_projects: activeProjects,
      published_websites: publishedWebsites,
      mrr_usd: mrrCents / 100
    },
    recent_activity: recentActivity
  });
});

/**
 * Admin: Prospects CRUD & Conversion Pipeline
 */
app.get('/api/admin/prospects', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const statusFilter = c.req.query('status');
  let query = 'SELECT * FROM prospects';
  const params: any[] = [];
  if (statusFilter) {
    query += ' WHERE qualification_status = ?';
    params.push(statusFilter);
  }
  query += ' ORDER BY created_at DESC';
  const prospects = await db.query<Prospect>(query, params);
  return c.json({ prospects });
});

app.post('/api/admin/prospects', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateProspectSchema.safeParse(body);
  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const id = 'pros-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();
  const d = parse.data;

  await db.execute(
    `INSERT INTO prospects (id, business_name, contact_name, contact_email, phone, location, website_status, source, qualification_status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, d.business_name, d.contact_name, d.contact_email.toLowerCase(), d.phone || null, d.location || null, d.website_status, d.source, d.qualification_status, d.notes || null, now, now]
  );

  const prospect = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  return c.json({ success: true, prospect }, 201);
});

app.put('/api/admin/prospects/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parse = UpdateProspectSchema.safeParse(body);
  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  if (!existing) {
    return c.json({ error: 'Not Found', message: 'Prospect not found.' }, 404);
  }

  const d = parse.data;
  const now = new Date().toISOString();

  await db.execute(
    `UPDATE prospects SET business_name = COALESCE(?, business_name), contact_name = COALESCE(?, contact_name), contact_email = COALESCE(?, contact_email),
     phone = COALESCE(?, phone), location = COALESCE(?, location), website_status = COALESCE(?, website_status), source = COALESCE(?, source),
     qualification_status = COALESCE(?, qualification_status), notes = COALESCE(?, notes), updated_at = ? WHERE id = ?`,
    [d.business_name, d.contact_name, d.contact_email?.toLowerCase(), d.phone, d.location, d.website_status, d.source, d.qualification_status, d.notes, now, id]
  );

  const updated = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  return c.json({ success: true, prospect: updated });
});

app.delete('/api/admin/prospects/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const db = getDb(c.env?.DB);
  await db.execute('DELETE FROM prospects WHERE id = ?', [id]);
  return c.json({ success: true, message: 'Prospect deleted successfully.' });
});

/**
 * Admin: Convert Prospect to Active Client Tenant (No duplicates)
 */
app.post('/api/admin/prospects/:id/convert', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const db = getDb(c.env?.DB);
  const prospect = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  if (!prospect) {
    return c.json({ error: 'Not Found', message: 'Prospect not found.' }, 404);
  }

  if (prospect.converted_client_id) {
    return c.json({ error: 'Conflict', message: 'Prospect has already been converted to a client.' }, 409);
  }

  // Check if client with email already exists
  let client = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [prospect.contact_email.toLowerCase()]);
  const now = new Date().toISOString();
  let clientId = client ? client.id : 'client-' + crypto.randomUUID().slice(0, 8);

  if (!client) {
    await db.execute(
      'INSERT INTO clients (id, name, company, contact_email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [clientId, prospect.contact_name, prospect.business_name, prospect.contact_email.toLowerCase(), 'active', now, now]
    );
  }

  // Check/create user account for client
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [prospect.contact_email.toLowerCase()]);
  if (!existingUser) {
    const userId = 'user-client-' + crypto.randomUUID().slice(0, 8);
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, prospect.contact_email.toLowerCase(), prospect.contact_name, 'client', clientId, now, now]
    );
  } else if (!existingUser.client_id) {
    await db.execute('UPDATE users SET client_id = ? WHERE id = ?', [clientId, existingUser.id]);
  }

  // Update prospect status
  await db.execute('UPDATE prospects SET qualification_status = ?, converted_client_id = ?, updated_at = ? WHERE id = ?', ['converted', clientId, now, id]);

  const updatedClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  return c.json({ success: true, client: updatedClient, message: 'Prospect successfully converted to client tenant.' });
});

/**
 * Projects API (Admin & Client Portal)
 */
app.get('/api/admin/projects', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const projects = await db.query<Project & { client_company?: string; client_name?: string }>(
    `SELECT p.*, c.company as client_company, c.name as client_name
     FROM projects p JOIN clients c ON p.client_id = c.id ORDER BY p.created_at DESC`
  );
  return c.json({ projects });
});

app.post('/api/admin/projects', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateProjectSchema.safeParse(body);
  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const d = parse.data;
  const id = 'proj-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();

  await db.execute(
    'INSERT INTO projects (id, client_id, website_id, name, status, setup_payment_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, d.client_id, d.website_id || null, d.name, d.status, d.setup_payment_status, now, now]
  );

  const project = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  return c.json({ success: true, project }, 201);
});

app.put('/api/admin/projects/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const db = getDb(c.env?.DB);
  const now = new Date().toISOString();

  await db.execute(
    'UPDATE projects SET name = COALESCE(?, name), status = COALESCE(?, status), setup_payment_status = COALESCE(?, setup_payment_status), updated_at = ? WHERE id = ?',
    [body.name, body.status, body.setup_payment_status, now, id]
  );

  const updated = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  return c.json({ success: true, project: updated });
});

app.get('/api/portal/projects', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  let clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ projects: [] });
  }

  const projects = await db.query<Project>('SELECT * FROM projects WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ projects });
});

/**
 * Payments API & Whop Webhook
 */
app.get('/api/admin/payments', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const payments = await db.query<Payment & { client_company?: string }>(
    `SELECT p.*, c.company as client_company FROM payments p JOIN clients c ON p.client_id = c.id ORDER BY p.created_at DESC`
  );
  return c.json({ payments });
});

app.post('/api/admin/payments', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const db = getDb(c.env?.DB);
  const id = 'pay-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();

  await db.execute(
    'INSERT INTO payments (id, client_id, project_id, amount_cents, currency, payment_type, status, whop_transaction_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, body.client_id, body.project_id || null, body.amount_cents, body.currency || 'USD', body.payment_type || 'setup', body.status || 'succeeded', body.whop_transaction_id || null, now, now]
  );

  const payment = await db.queryFirst<Payment>('SELECT * FROM payments WHERE id = ?', [id]);
  return c.json({ success: true, payment }, 201);
});

app.get('/api/portal/payments', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  let clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ payments: [] });
  }

  const payments = await db.query<Payment>('SELECT * FROM payments WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ payments });
});

/**
 * Whop Webhook Listener (Payment success & subscription events)
 */
app.post('/api/webhooks/whop', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const db = getDb(c.env?.DB);
  const eventType = body.action || body.type || 'payment.succeeded';
  const data = body.data || body;

  const email = data.customer_email || data.email;
  const amountCents = data.amount_cents || data.amount || 29900;
  const txId = data.id || data.transaction_id || 'whop_' + crypto.randomUUID().slice(0, 8);
  const paymentType = data.payment_type || 'maintenance_subscription';

  if (email) {
    const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [email.toLowerCase()]);
    if (client) {
      const now = new Date().toISOString();
      const payId = 'pay-whop-' + crypto.randomUUID().slice(0, 8);
      await db.execute(
        'INSERT OR IGNORE INTO payments (id, client_id, amount_cents, currency, payment_type, status, whop_transaction_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [payId, client.id, amountCents, 'USD', paymentType, 'succeeded', txId, now, now]
      );
    }
  }

  return c.json({ received: true, event: eventType });
});

/**
 * Client Change Requests API
 */
app.get('/api/admin/client-requests', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const requests = await db.query<ClientRequest & { client_company?: string }>(
    `SELECT r.*, c.company as client_company FROM client_requests r JOIN clients c ON r.client_id = c.id ORDER BY r.created_at DESC`
  );
  return c.json({ requests });
});

app.put('/api/admin/client-requests/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const db = getDb(c.env?.DB);
  const now = new Date().toISOString();

  await db.execute(
    'UPDATE client_requests SET status = COALESCE(?, status), agency_response = COALESCE(?, agency_response), updated_at = ? WHERE id = ?',
    [body.status, body.agency_response, now, id]
  );

  const updated = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  return c.json({ success: true, request: updated });
});

app.get('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  let clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ requests: [] });
  }

  const requests = await db.query<ClientRequest>('SELECT * FROM client_requests WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ requests });
});

app.post('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' && user.role !== 'admin') {
    return c.json({ error: 'Forbidden', message: 'Unauthorized client request submission.' }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const parse = CreateClientRequestSchema.safeParse(body);
  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const clientId = user.client_id;
  if (!clientId && user.role !== 'admin') {
    return c.json({ error: 'Forbidden', message: 'No client tenant linked.' }, 403);
  }

  const db = getDb(c.env?.DB);
  const id = 'req-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();
  const d = parse.data;

  await db.execute(
    'INSERT INTO client_requests (id, client_id, website_id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, clientId || body.client_id, d.website_id || null, d.title, d.description, 'submitted', now, now]
  );

  const request = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  return c.json({ success: true, request }, 201);
});

/**
 * Website Handovers & Code Exports API
 */
app.get('/api/admin/website-handovers', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const handovers = await db.query<WebsiteHandover & { client_company?: string; website_name?: string }>(
    `SELECT h.*, c.company as client_company, w.name as website_name 
     FROM website_handovers h 
     JOIN clients c ON h.client_id = c.id 
     JOIN websites w ON h.website_id = w.id 
     ORDER BY h.created_at DESC`
  );
  return c.json({ handovers });
});

app.post('/api/admin/website-handovers', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const db = getDb(c.env?.DB);
  const id = 'hand-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();

  await db.execute(
    'INSERT INTO website_handovers (id, client_id, website_id, domain_ownership_info, handover_status, export_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, body.client_id, body.website_id, body.domain_ownership_info || 'Cloudflare Registrar & DNS Handover', body.handover_status || 'active', body.export_url || null, now, now]
  );

  const handover = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE id = ?', [id]);
  return c.json({ success: true, handover }, 201);
});

app.get('/api/portal/website-handovers', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  let clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ handovers: [] });
  }

  const handovers = await db.query<WebsiteHandover>('SELECT * FROM website_handovers WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ handovers });
});

app.post('/api/portal/websites/:id/export-request', requireAuth, async (c) => {
  const websiteId = c.req.param('id');
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
  if (!website) {
    return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  }

  if (user.role === 'client' && website.client_id !== user.client_id) {
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }

  const now = new Date().toISOString();
  let handover = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE website_id = ?', [websiteId]);
  
  if (handover) {
    await db.execute('UPDATE website_handovers SET handover_status = ?, updated_at = ? WHERE id = ?', ['transfer_requested', now, handover.id]);
  } else {
    const handId = 'hand-' + crypto.randomUUID().slice(0, 8);
    await db.execute(
      'INSERT INTO website_handovers (id, client_id, website_id, domain_ownership_info, handover_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [handId, website.client_id, websiteId, 'Transfer requested by client. Awaiting agency release.', 'transfer_requested', now, now]
    );
  }

  await logAuditEvent(
    db,
    user.id,
    website.client_id,
    'WEBSITE_TRANSFER_REQUESTED',
    'WEBSITE',
    websiteId,
    { website_name: website.name },
    c.req.header('x-forwarded-for') || null
  );

  return c.json({ success: true, message: 'Website ownership transfer / code export requested successfully. Agency admin will review within 24 hours.' });
});

