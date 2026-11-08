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
  CreateDomainSchema
} from '../shared/schemas';
import { Client, Website, Domain, AuditEvent, User } from '../shared/types';
import { checkRateLimit } from './rateLimiter';
import crypto from 'node:crypto';

export const app = new Hono<Env>();

// Apply session middleware to all incoming requests
app.use('*', sessionMiddleware);

/**
 * Determine if current runtime context is production.
 * Evaluates Cloudflare Worker c.env.ENVIRONMENT first, then process.env.NODE_ENV.
 */
export function isProductionEnv(c: { env?: Env['Bindings'] }): boolean {
  if (c.env?.ENVIRONMENT) {
    return c.env.ENVIRONMENT === 'production';
  }
  return typeof process !== 'undefined' && process.env?.NODE_ENV === 'production';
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
    environment: process.env.NODE_ENV || 'development',
    database: dbStatus,
    timestamp: new Date().toISOString()
  });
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
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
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

  const appUrl = c.env?.APP_URL || (typeof process !== 'undefined' ? process.env?.APP_URL : undefined) || 'http://localhost:3000';

  const result = await requestMagicLink(db, parse.data.email, {
    isProduction: isProd,
    appUrl,
    emailConfig: {
      resendApiKey: c.env?.RESEND_API_KEY || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined),
      fromEmail: c.env?.EMAIL_FROM || (typeof process !== 'undefined' ? process.env?.EMAIL_FROM : undefined),
      appUrl
    }
  });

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
    secure: isProd,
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

  return c.json({
    success: true,
    user: authResult.user,
    token: authResult.cookieValue
  });
});

/**
 * Get Current User Session
 */
app.get('/api/auth/session', requireAuth, async (c) => {
  const user = c.get('user');
  const session = c.get('session');
  const db = getDb(c.env?.DB);

  let client: Client | null = null;
  if (user.client_id) {
    client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [user.client_id]);
  }

  return c.json({
    authenticated: true,
    user,
    session,
    client
  });
});

/**
 * Logout Session
 */
app.post('/api/auth/logout', requireAuth, async (c) => {
  const session = c.get('session');
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  if (session) {
    await revokeSession(db, session.token);
  }

  // F-05: Delete cookie using matching path and security attributes
  const isProd = isProductionEnv(c);
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    secure: isProd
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
 * Strictly 404 in production.
 */
app.get('/api/dev/preview-status', async (c) => {
  if (isProductionEnv(c)) {
    return c.json({ error: 'Not Found', message: 'Endpoint not available in production' }, 404);
  }

  const db = getDb(c.env?.DB);
  let dbStatus = 'healthy';
  let userCount = 0;
  let testUsers: any[] = [];
  try {
    const users = await db.query('SELECT id, email, name, role FROM users ORDER BY created_at ASC');
    userCount = users.length;
    testUsers = users;
  } catch (err) {
    dbStatus = 'degraded';
  }

  const appUrl = c.env?.APP_URL || (typeof process !== 'undefined' ? process.env?.APP_URL : undefined);
  const resendApiKey = c.env?.RESEND_API_KEY || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined);
  const emailFrom = c.env?.EMAIL_FROM || (typeof process !== 'undefined' ? process.env?.EMAIL_FROM : undefined);
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const environment = c.env?.ENVIRONMENT || (typeof process !== 'undefined' ? (process.env?.ENVIRONMENT || process.env?.NODE_ENV) : undefined) || 'development';

  return c.json({
    appUrl: appUrl || 'Not configured (defaulting to http://localhost:3000)',
    configuredAppUrl: Boolean(appUrl),
    environment,
    isProductionMode: isProductionEnv(c),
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
      userCount
    },
    testUsers
  });
});

/**
 * Dev-Only: Add / Register a Test User to Local SQLite DB for Real Preview Verification
 * Strictly 404 in production.
 */
app.post('/api/dev/seed-test-user', async (c) => {
  if (isProductionEnv(c)) {
    return c.json({ error: 'Not Found', message: 'Endpoint not available in production' }, 404);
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
