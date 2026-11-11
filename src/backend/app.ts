import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { getDb } from './db';
import {
  verifyMagicLink,
  revokeSession,
  logAuditEvent,
  maskEmail,
  SESSION_COOKIE_NAME,
  generateToken,
  hashToken,
  MAGIC_LINK_EXPIRY_MINUTES,
  SESSION_EXPIRY_DAYS,
  hashAdminPassword,
  secureHashEquals
} from './auth';
import {
  sessionMiddleware,
  requireAuth,
  requireAdmin,
  Env
} from './middleware/authMiddleware';
import {
  VerifyMagicLinkSchema,
  CreateClientSchema,
  CreateWebsiteSchema,
  CreateDomainSchema,
  CreateProspectSchema,
  UpdateProspectSchema,
  CreateProjectSchema,
  CreatePaymentSchema,
  CreateClientRequestSchema,
  UpdateClientRequestSchema,
  CreateServiceSchema,
  UpdateServiceSchema,
  AssignClientServiceSchema,
  UpdateClientServiceSchema,
  UpdateClientStatusSchema,
  UpdateProjectOperationsSchema,
  CreateProjectUpdateSchema
} from '../shared/schemas';
import { Client, Website, Domain, AuditEvent, User, Prospect, Project, Payment, ClientRequest, WebsiteHandover, Service, ClientService, ProjectUpdate } from '../shared/types';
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
    service: 'Novel Web Agency API Engine',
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
 * Administrator password login.
 * The single configured agency admin is provisioned on first successful login.
 * The password is held only as a Worker secret; no plaintext password is stored.
 */
app.post('/api/auth/admin-login', async (c) => {
  const db = getDb(c.env?.DB);
  const body = await c.req.json().catch(() => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const adminEmail = (c.env?.ADMIN_EMAIL || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' ? 'admin@nexusweb.agency' : 'aziza.nasir.v@gmail.com')).trim().toLowerCase();
  const configuredPassword = c.env?.ADMIN_PASSWORD || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' ? process.env?.ADMIN_PASSWORD : undefined);
  const isProd = isProductionEnv(c);
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const rateLimitOpts = { secret: rateLimitSecret, isProduction: isProd };
  const clientIp = c.req.header('cf-connecting-ip') || '127.0.0.1';

  if (!configuredPassword) {
    return c.json({ error: 'Service Unavailable', message: 'Administrator sign-in is not configured on this deployment.' }, 503);
  }

  const ipLimit = await checkRateLimit(db, 'admin_login_ip', clientIp, 10, 15 * 60 * 1000, rateLimitOpts);
  const emailLimit = await checkRateLimit(db, 'admin_login_email', email || 'invalid', 8, 15 * 60 * 1000, rateLimitOpts);
  if (!ipLimit.allowed || !emailLimit.allowed) {
    return c.json({ error: 'Too Many Requests', message: 'Too many sign-in attempts. Please wait 15 minutes before trying again.' }, 429);
  }

  if (!email || !password || email !== adminEmail || !secureHashEquals(password, configuredPassword)) {
    return c.json({ error: 'Unauthorized', message: 'The administrator email or password is incorrect.' }, 401);
  }

  let user = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [adminEmail]);
  if (user && (user.role !== 'admin' || user.client_id)) {
    return c.json({ error: 'Forbidden', message: 'This email is already assigned to a non-administrator account.' }, 403);
  }

  const now = new Date().toISOString();
  if (!user) {
    const userId = 'user-admin-' + crypto.randomUUID();
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?)',
      [userId, adminEmail, 'Novel Web Agency Administrator', 'admin', now, now]
    );
    user = await db.queryFirst<User>('SELECT * FROM users WHERE id = ?', [userId]);
  }
  if (!user) {
    return c.json({ error: 'Internal Server Error', message: 'Administrator account could not be initialized.' }, 500);
  }

  const sessionToken = generateToken();
  const sessionId = 'sess-' + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.execute(
    'INSERT INTO sessions (id, user_id, token, expires_at, ip_address, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sessionId, user.id, hashToken(sessionToken), expiresAt, clientIp, c.req.header('user-agent') || null, now]
  );

  setCookie(c, SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: isProd || getPublicOrigin(c).startsWith('https://'),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_EXPIRY_DAYS * 24 * 60 * 60
  });

  await logAuditEvent(db, user.id, null, 'ADMIN_AUTHENTICATED', 'SESSION', sessionId, null, clientIp);
  return c.json({ success: true, user });
});

// ----------------------------------------------------
// 2. Authentication Routes
// ----------------------------------------------------

/**
 * Redeem a one-time client invitation link and establish a session.
 */
/**
 * Verify Client Invitation Token & Establish Session Cookie
 */
app.post('/api/auth/verify-invitation', async (c) => {
  const db = getDb(c.env?.DB);
  const clientIp = c.req.header('cf-connecting-ip') || '127.0.0.1';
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
    maxAge: 30 * 24 * 60 * 60 // 30 days; clients stay signed in on trusted devices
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
      c.req.header('cf-connecting-ip') || null
    );
  }

  return c.json({ success: true, message: 'Logged out successfully' });
});

// ----------------------------------------------------
// ----------------------------------------------------
// 3. Admin API Routes (Protected: Admin Role Only)
// ----------------------------------------------------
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
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);

  const db = getDb(c.env?.DB);
  const { name, company, contact_email } = parse.data;
  const email = contact_email.trim().toLowerCase();
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (existingUser && (existingUser.role !== 'client' || existingUser.client_id)) {
    return c.json({ error: 'Conflict', message: 'This email already belongs to an existing account. A client account cannot be reassigned to another tenant.' }, 409);
  }

  const existingClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [email]);
  if (existingClient) return c.json({ error: 'Conflict', message: 'A client with this contact email already exists.' }, 409);

  const now = new Date().toISOString();
  const clientId = 'client-' + crypto.randomUUID();
  const userId = existingUser?.id || 'user-client-' + crypto.randomUUID();
  await db.execute(
    'INSERT INTO clients (id, name, company, contact_email, status, onboarding_stage, payment_stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [clientId, name, company, email, 'active', 'invited', 'not_started', now, now]
  );
  if (existingUser) {
    await db.execute('UPDATE users SET name = ?, client_id = ?, updated_at = ? WHERE id = ? AND role = ? AND client_id IS NULL',
      [name, clientId, now, existingUser.id, 'client']);
  } else {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, email, name, 'client', clientId, now, now]
    );
  }

  const adminUser = c.get('user');
  await logAuditEvent(db, adminUser.id, clientId, 'CLIENT_CREATED', 'CLIENT', clientId, { company, contact_email: email }, c.req.header('cf-connecting-ip') || null);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  return c.json({ success: true, client, login_link_available: true }, 201);
});

// Admin-only manual invitation: create a single-use link for the admin to copy and send.
app.post('/api/admin/clients/:id/manual-login-link', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [c.req.param('id')]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);

  const user = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [client.contact_email.toLowerCase()]);
  if (!user || user.role !== 'client' || user.client_id !== client.id) {
    return c.json({ error: 'Conflict', message: 'No correctly linked client login account exists for this tenant.' }, 409);
  }

  // Invalidate previous unused links before issuing a fresh invitation.
  await db.execute(
    "UPDATE access_tokens SET used = 1 WHERE email = ? AND type = 'magic_link' AND used = 0",
    [user.email.toLowerCase()]
  );

  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + MAGIC_LINK_EXPIRY_MINUTES * 60 * 1000).toISOString();
  const tokenId = 'tok-' + crypto.randomUUID();

  await db.execute(
    'INSERT INTO access_tokens (id, email, token_hash, type, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    [tokenId, user.email.toLowerCase(), tokenHash, 'magic_link', expiresAt, now.toISOString()]
  );

  const configuredAppUrl = c.env?.APP_URL || getPublicOrigin(c);
  const appUrl = configuredAppUrl.replace(/\/+$/, '');
  const loginUrl = `${appUrl}/login#token=${rawToken}`;

  await logAuditEvent(
    db,
    c.get('user').id,
    client.id,
    'CLIENT_MANUAL_LOGIN_LINK_CREATED',
    'AUTH',
    user.id,
    { recipient: maskEmail(user.email), expires_at: expiresAt },
    c.req.header('cf-connecting-ip') || null
  );

  // The raw bearer token is disclosed only to the authenticated admin, once, for manual delivery.
  return c.json({
    success: true,
    login_url: loginUrl,
    expires_at: expiresAt,
    message: 'Login link created. Copy it and send it to the client. It expires in 12 hours and works only once.'
  });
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
    c.req.header('cf-connecting-ip') || null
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
      c.req.header('cf-connecting-ip') || null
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
      c.req.header('cf-connecting-ip') || null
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
  const websiteId = c.req.query('website_id');
  let clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (websiteId) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
    if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
    if (user.role === 'client' && website.client_id !== user.client_id) return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
    clientId = website.client_id;
  }
  if (!clientId) return c.json({ domains: [] });
  const params: any[] = [clientId];
  let sql = 'SELECT * FROM domains WHERE client_id = ?';
  if (websiteId) { sql += ' AND website_id = ?'; params.push(websiteId); }
  sql += ' ORDER BY created_at DESC';
  return c.json({ domains: await db.query<Domain>(sql, params) });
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
  const { website_id, domain_name, is_primary } = parse.data;
  const client_id = user.role === 'client' ? user.client_id : parse.data.client_id;
  if (!client_id) return c.json({ error: 'Validation Error', message: 'Client tenant is required.' }, 400);

  // Client identity is derived from the authenticated session, never trusted from the browser.
  if (user.role === 'client' && parse.data.client_id !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'DOMAIN_CREATION',
      null,
      { supplied_client_id: client_id, actual_client_id: user.client_id },
      c.req.header('cf-connecting-ip') || null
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
    c.req.header('cf-connecting-ip') || null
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

  // Estimated MRR: use the latest successful maintenance payment per client.
  // This is an estimate until a payment provider supplies authoritative active/canceled subscription state.
  const latestMaintenanceByClient = new Map<string, Payment>();
  for (const payment of payments
    .filter(p => p.payment_type === 'maintenance_subscription')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    latestMaintenanceByClient.set(payment.client_id, payment);
  }
  const mrrCents = Array.from(latestMaintenanceByClient.values())
    .reduce((sum, payment) => sum + payment.amount_cents, 0);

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
    [id, d.business_name, d.contact_name, d.contact_email.toLowerCase(), d.phone || null, d.location || null, d.website_status, d.source, d.qualification_status, d.notes ?? null, now, now]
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
  if (!prospect) return c.json({ error: 'Not Found', message: 'Prospect not found.' }, 404);
  if (prospect.converted_client_id) return c.json({ error: 'Conflict', message: 'Prospect has already been converted to a client.' }, 409);

  const email = prospect.contact_email.trim().toLowerCase();
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  const existingClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [email]);

  // Resolve all identity conflicts before creating or changing any records.
  if (existingUser && existingUser.role !== 'client') {
    return c.json({ error: 'Conflict', message: 'This email belongs to an agency admin account and cannot be converted into a client.' }, 409);
  }
  if (existingUser?.client_id && (!existingClient || existingUser.client_id !== existingClient.id)) {
    return c.json({ error: 'Conflict', message: 'This email is already assigned to another client tenant.' }, 409);
  }

  const now = new Date().toISOString();
  const clientId = existingClient?.id || 'client-' + crypto.randomUUID();
  if (!existingClient) {
    await db.execute(
      'INSERT INTO clients (id, name, company, contact_email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [clientId, prospect.contact_name, prospect.business_name, email, 'active', now, now]
    );
  }

  if (!existingUser) {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['user-client-' + crypto.randomUUID(), email, prospect.contact_name, 'client', clientId, now, now]
    );
  } else if (!existingUser.client_id) {
    await db.execute('UPDATE users SET client_id = ?, updated_at = ? WHERE id = ? AND role = ?', [clientId, now, existingUser.id, 'client']);
  }

  await db.execute(
    'UPDATE prospects SET qualification_status = ?, converted_client_id = ?, updated_at = ? WHERE id = ?',
    ['converted', clientId, now, id]
  );
  await logAuditEvent(db, c.get('user').id, clientId, 'PROSPECT_CONVERTED', 'PROSPECT', id, { email }, c.req.header('cf-connecting-ip') || null);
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
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [d.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  if (d.website_id) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [d.website_id, d.client_id]);
    if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  }
  const id = 'proj-' + crypto.randomUUID();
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
  const patchSchema = CreateProjectSchema.partial();
  const parse = patchSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const d = parse.data;
  const clientId = d.client_id || existing.client_id;
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const websiteId = d.website_id === undefined ? existing.website_id : d.website_id;
  if (websiteId) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [websiteId, clientId]);
    if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  }
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE projects SET client_id = ?, website_id = ?, name = ?, status = ?, setup_payment_status = ?, updated_at = ? WHERE id = ?',
    [clientId, websiteId || null, d.name ?? existing.name, d.status ?? existing.status, d.setup_payment_status ?? existing.setup_payment_status, now, id]
  );
  const updated = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  return c.json({ success: true, project: updated });
});


/** Stage 4: secure project scheduling, private notes and visibility-controlled updates. */
app.put('/api/admin/projects/:id/operations', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const parse = UpdateProjectOperationsSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const d = parse.data;
  const websiteId = d.website_id === undefined ? existing.website_id : d.website_id;
  if (websiteId && !await db.queryFirst<Website>('SELECT id FROM websites WHERE id = ? AND client_id = ?', [websiteId, existing.client_id])) {
    return c.json({ error: 'Validation Error', message: 'Website does not belong to this project client.' }, 400);
  }
  const now = new Date().toISOString();
  await db.execute(`UPDATE projects SET name=?, website_id=?, status=?, setup_payment_status=?, due_date=?, priority=?, assigned_to=?, internal_notes=?, updated_at=? WHERE id=?`,
    [d.name ?? existing.name, websiteId, d.status ?? existing.status, d.setup_payment_status ?? existing.setup_payment_status,
     d.due_date === undefined ? (existing as any).due_date ?? null : d.due_date,
     d.priority ?? (existing as any).priority ?? 'normal',
     d.assigned_to === undefined ? (existing as any).assigned_to ?? null : d.assigned_to,
     d.internal_notes === undefined ? (existing as any).internal_notes ?? null : d.internal_notes, now, id]);
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'PROJECT_OPERATIONS_UPDATED', 'PROJECT', id, { changed_fields: Object.keys(d) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, project: await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]) });
});

app.get('/api/admin/projects/:id/updates', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const project = await db.queryFirst<Project>('SELECT id FROM projects WHERE id = ?', [c.req.param('id')]);
  if (!project) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const updates = await db.query<ProjectUpdate>('SELECT * FROM project_updates WHERE project_id = ? ORDER BY created_at DESC LIMIT 100', [project.id]);
  return c.json({ updates });
});

app.post('/api/admin/projects/:id/updates', requireAdmin, async (c) => {
  const parse = CreateProjectUpdateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const project = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [c.req.param('id')]);
  if (!project) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const id = 'pupd-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute('INSERT INTO project_updates (id, project_id, client_id, author_user_id, message, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, project.id, project.client_id, c.get('user').id, parse.data.message, parse.data.visibility, now]);
  await logAuditEvent(db, c.get('user').id, project.client_id, 'PROJECT_UPDATE_POSTED', 'PROJECT', project.id, { update_id: id, visibility: parse.data.visibility }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, update: await db.queryFirst<ProjectUpdate>('SELECT * FROM project_updates WHERE id = ?', [id]) }, 201);
});

app.get('/api/portal/project-updates', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ updates: [] });
  const db = getDb(c.env?.DB);
  const updates = await db.query<ProjectUpdate & { project_name: string }>(
    `SELECT u.id,u.project_id,u.client_id,u.author_user_id,u.message,u.visibility,u.created_at,p.name AS project_name
     FROM project_updates u JOIN projects p ON p.id=u.project_id
     WHERE u.client_id=? AND u.visibility='client' ORDER BY u.created_at DESC LIMIT 100`, [user.client_id]);
  return c.json({ updates });
});

app.get('/api/portal/projects', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ projects: [] });
  }

  const projects = await db.query<Project>('SELECT id, client_id, website_id, name, status, setup_payment_status, due_date, priority, created_at, updated_at FROM projects WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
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
  const parse = CreatePaymentSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const d = parse.data;
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [d.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  if (d.project_id) {
    const project = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ? AND client_id = ?', [d.project_id, d.client_id]);
    if (!project) return c.json({ error: 'Validation Error', message: 'Project does not belong to the selected client.' }, 400);
  }
  const id = 'pay-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO payments (id, client_id, project_id, amount_cents, currency, payment_type, status, whop_transaction_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, d.client_id, d.project_id || null, d.amount_cents, d.currency.toUpperCase(), d.payment_type, d.status, d.whop_transaction_id || null, now, now]
  );
  const payment = await db.queryFirst<Payment>('SELECT * FROM payments WHERE id = ?', [id]);
  await logAuditEvent(db, c.get('user').id, d.client_id, 'PAYMENT_RECORDED', 'PAYMENT', id, { amount_cents: d.amount_cents, currency: d.currency, payment_type: d.payment_type }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, payment }, 201);
});

app.get('/api/portal/payments', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ payments: [] });
  }

  const payments = await db.query<Payment>('SELECT * FROM payments WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ payments });
});

/**
 * Whop Webhook Listener (Payment success & subscription events)
 */
app.post('/api/webhooks/whop', (c) => {
  return c.json({
    error: 'Webhook Disabled',
    message: 'Payment provider webhook processing is disabled until signature verification is configured.'
  }, 503);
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
  const parse = UpdateClientRequestSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Client request not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE client_requests SET status = COALESCE(?, status), agency_response = COALESCE(?, agency_response), updated_at = ? WHERE id = ?',
    [parse.data.status ?? null, parse.data.agency_response ?? null, now, id]
  );
  const updated = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'CLIENT_REQUEST_UPDATED', 'CLIENT_REQUEST', id, parse.data, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, request: updated });
});

app.get('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ requests: [] });
  }

  const requests = await db.query<ClientRequest>('SELECT * FROM client_requests WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ requests });
});

app.post('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) {
    return c.json({ error: 'Forbidden', message: 'Only a linked client account can submit a client request.' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateClientRequestSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);

  const db = getDb(c.env?.DB);
  if (parse.data.website_id) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [parse.data.website_id, user.client_id]);
    if (!website) return c.json({ error: 'Not Found', message: 'The selected website was not found in your account.' }, 404);
  }
  const id = 'req-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO client_requests (id, client_id, website_id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, user.client_id, parse.data.website_id || null, parse.data.title, parse.data.description, 'submitted', now, now]
  );
  const request = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  await logAuditEvent(db, user.id, user.client_id, 'CLIENT_REQUEST_SUBMITTED', 'CLIENT_REQUEST', id, null, c.req.header('cf-connecting-ip') || null);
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
  if (typeof body.client_id !== 'string' || typeof body.website_id !== 'string') {
    return c.json({ error: 'Validation Error', message: 'Client ID and website ID are required.' }, 400);
  }
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [body.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [body.website_id, body.client_id]);
  if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  const existing = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE website_id = ?', [body.website_id]);
  if (existing) return c.json({ error: 'Conflict', message: 'A handover record already exists for this website.' }, 409);
  const id = 'hand-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO website_handovers (id, client_id, website_id, domain_ownership_info, handover_status, export_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, body.client_id, body.website_id, typeof body.domain_ownership_info === 'string' ? body.domain_ownership_info.slice(0, 500) : 'Website ownership and DNS handover', 'active', null, now, now]
  );
  const handover = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE id = ?', [id]);
  return c.json({ success: true, handover }, 201);
});

app.get('/api/portal/website-handovers', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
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
    c.req.header('cf-connecting-ip') || null
  );

  return c.json({ success: true, message: 'Website ownership transfer / code export requested successfully. Agency admin will review within 24 hours.' });
});



// ----------------------------------------------------
// Stage 3: Service catalogue, client assignments and lifecycle
// ----------------------------------------------------

app.get('/api/admin/services', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const services = await db.query<Service>('SELECT * FROM services ORDER BY is_active DESC, name ASC');
  return c.json({ services });
});

app.post('/api/admin/services', requireAdmin, async (c) => {
  const parsed = CreateServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const d = parsed.data;
  const id = 'svc-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO services (id, name, description, category, pricing_model, base_price_cents, currency, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, d.name, d.description || null, d.category, d.pricing_model, d.base_price_cents, d.currency, d.is_active ? 1 : 0, now, now]
  );
  await logAuditEvent(db, c.get('user').id, null, 'SERVICE_CREATED', 'SERVICE', id, { name: d.name }, c.req.header('cf-connecting-ip') || null);
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [id]);
  return c.json({ success: true, service }, 201);
});

app.put('/api/admin/services/:id', requireAdmin, async (c) => {
  const parsed = UpdateServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [c.req.param('id')]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Service not found.' }, 404);
  const d = parsed.data;
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE services SET name = ?, description = ?, category = ?, pricing_model = ?, base_price_cents = ?, currency = ?, is_active = ?, updated_at = ? WHERE id = ?',
    [d.name ?? existing.name, d.description === undefined ? existing.description : d.description, d.category ?? existing.category, d.pricing_model ?? existing.pricing_model, d.base_price_cents ?? existing.base_price_cents, d.currency ?? existing.currency, d.is_active === undefined ? existing.is_active : (d.is_active ? 1 : 0), now, existing.id]
  );
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [existing.id]);
  return c.json({ success: true, service });
});

app.get('/api/admin/clients/:id/services', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [c.req.param('id')]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const services = await db.query<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.client_id = ? ORDER BY cs.created_at DESC',
    [client.id]
  );
  return c.json({ client_services: services });
});

app.post('/api/admin/clients/:id/services', requireAdmin, async (c) => {
  const parsed = AssignClientServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const clientId = c.req.param('id') || '';
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const d = parsed.data;
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ? AND is_active = 1', [d.service_id]);
  if (!service) return c.json({ error: 'Not Found', message: 'Active service not found.' }, 404);
  const existing = await db.queryFirst<ClientService>('SELECT * FROM client_services WHERE client_id = ? AND service_id = ?', [clientId, d.service_id]);
  if (existing) return c.json({ error: 'Conflict', message: 'This service is already assigned to this client. Update the existing assignment instead.' }, 409);
  const id = 'cservice-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO client_services (id, client_id, service_id, status, agreed_price_cents, billing_frequency, start_date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, clientId, d.service_id, 'active', d.agreed_price_cents, d.billing_frequency, d.start_date || now.slice(0, 10), d.notes || null, now, now]
  );
  await logAuditEvent(db, c.get('user').id, clientId, 'CLIENT_SERVICE_ASSIGNED', 'CLIENT_SERVICE', id, { service_id: d.service_id, agreed_price_cents: d.agreed_price_cents }, c.req.header('cf-connecting-ip') || null);
  const assignment = await db.queryFirst<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.id = ?', [id]
  );
  return c.json({ success: true, client_service: assignment }, 201);
});

app.put('/api/admin/client-services/:id', requireAdmin, async (c) => {
  const parsed = UpdateClientServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<ClientService>('SELECT * FROM client_services WHERE id = ?', [c.req.param('id')]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Client service assignment not found.' }, 404);
  const d = parsed.data;
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE client_services SET status = ?, agreed_price_cents = ?, billing_frequency = ?, notes = ?, updated_at = ? WHERE id = ?',
    [d.status ?? existing.status, d.agreed_price_cents ?? existing.agreed_price_cents, d.billing_frequency ?? existing.billing_frequency, d.notes ?? existing.notes ?? null, now, existing.id]
  );
  const updated = await db.queryFirst<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.id = ?', [existing.id]
  );
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'CLIENT_SERVICE_UPDATED', 'CLIENT_SERVICE', existing.id, d, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, client_service: updated });
});

app.patch('/api/admin/clients/:id/status', requireAdmin, async (c) => {
  const parsed = UpdateClientStatusSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const id = c.req.param('id') || '';
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute('UPDATE clients SET status = ?, updated_at = ? WHERE id = ?', [parsed.data.status, now, id]);
  await logAuditEvent(db, c.get('user').id, id, 'CLIENT_STATUS_UPDATED', 'CLIENT', id, { from: client.status, to: parsed.data.status }, c.req.header('cf-connecting-ip') || null);
  const updated = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [id]);
  return c.json({ success: true, client: updated });
});

app.get('/api/portal/my-services', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden', message: 'Client account required.' }, 403);
  const db = getDb(c.env?.DB);
  const services = await db.query<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.description AS service_description, s.category AS service_category, s.pricing_model FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.client_id = ? ORDER BY cs.created_at DESC',
    [user.client_id]
  );
  return c.json({ client_services: services });
});


// Website preview and client approval are part of the existing website record.
app.put('/api/admin/websites/:id/preview', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const previewUrl = typeof body.preview_url === 'string' ? body.preview_url.trim() : '';
  if (previewUrl && (!/^https?:\/\//i.test(previewUrl) || previewUrl.length > 2048)) {
    return c.json({ error: 'Validation Error', message: 'Enter a valid http or https preview URL.' }, 400);
  }
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute(
    "UPDATE websites SET preview_url = ?, approval_status = ?, approved_at = NULL, updated_at = ? WHERE id = ?",
    [previewUrl || null, previewUrl ? 'review' : 'not_ready', now, website.id]
  );
  await logAuditEvent(db, c.get('user').id, website.client_id, 'WEBSITE_PREVIEW_UPDATED', 'WEBSITE', website.id, { preview_url_set: Boolean(previewUrl) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, website: await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website.id]) });
});

app.post('/api/portal/websites/:id/approve', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden' }, 403);
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>("SELECT * FROM websites WHERE id = ? AND client_id = ?", [c.req.param('id'), user.client_id]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (!website.preview_url || website.approval_status !== 'review') {
    return c.json({ error: 'Conflict', message: 'This website is not currently waiting for your approval.' }, 409);
  }
  const now = new Date().toISOString();
  await db.execute("UPDATE websites SET approval_status = 'approved', status = 'active', approved_at = ?, updated_at = ? WHERE id = ?", [now, now, website.id]);
  await logAuditEvent(db, user.id, user.client_id, 'WEBSITE_PREVIEW_APPROVED', 'WEBSITE', website.id, null, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, website: await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website.id]) });
});


// ----------------------------------------------------
// Stage 7: Tenant website editor, media and domain provisioning
// ----------------------------------------------------
function parseWebsiteContent(raw: string): any {
  try { const value = JSON.parse(raw || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
function boundedText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
app.get('/api/portal/websites/:id/content', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(db, user.id, user.client_id, 'TENANT_ISOLATION_VIOLATION_BLOCKED', 'WEBSITE_CONTENT', website.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }
  return c.json({ content: parseWebsiteContent(website.config_json) });
});
app.put('/api/portal/websites/:id/content', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(db, user.id, user.client_id, 'TENANT_ISOLATION_VIOLATION_BLOCKED', 'WEBSITE_CONTENT', website.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const current = parseWebsiteContent(website.config_json);
  const content = body && typeof body === 'object' && body.content && typeof body.content === 'object' ? body.content : body;
  const next = { ...current };
  const fields = ['business_name','tagline','intro','about','phone','email','address'];
  for (const field of fields) next[field] = boundedText(content[field], field === 'about' || field === 'intro' ? 3000 : 240);
  if (Array.isArray(content.services)) {
    if (content.services.length > 20) return c.json({ error: 'Validation Error', message: 'A website can have up to 20 services.' }, 400);
    next.services = content.services.map((item: any) => ({ name: boundedText(item?.name,100), description: boundedText(item?.description,600), price: boundedText(item?.price,100) })).filter((item: any) => item.name);
  }
  if (user.role === 'admin') {
    if (typeof content.primary_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(content.primary_color)) next.primary_color = content.primary_color;
    if (content.hero_asset_id === null || typeof content.hero_asset_id === 'string') {
      if (content.hero_asset_id) {
        const asset = await db.queryFirst('SELECT id FROM website_assets WHERE id = ? AND website_id = ? AND client_id = ?', [content.hero_asset_id, website.id, website.client_id]);
        if (!asset) return c.json({ error: 'Validation Error', message: 'Image does not belong to this website.' }, 400);
      }
      next.hero_asset_id = content.hero_asset_id;
    }
  }
  const now = new Date().toISOString();
  await db.execute('UPDATE websites SET config_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(next), now, website.id]);
  await logAuditEvent(db, user.id, website.client_id, 'WEBSITE_CONTENT_UPDATED', 'WEBSITE', website.id, { fields: fields.filter(f => content[f] !== undefined) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, content: next, updated_at: now });
});
app.post('/api/admin/websites/:id/assets', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const dataUrl = typeof body.data_url === 'string' ? body.data_url : '';
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|avif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return c.json({ error: 'Validation Error', message: 'Upload a JPG, PNG, WebP or AVIF image.' }, 400);
  const binary = atob(match[2]); const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) return c.json({ error: 'Validation Error', message: 'Images must be smaller than 5 MB.' }, 400);
  const id = 'asset-' + crypto.randomUUID(); const fileName = boundedText(body.file_name,160) || 'website-image';
  const storage = c.env?.STORAGE; let objectKey: string | null = null; let dataBase64: string | null = null;
  if (storage && typeof storage.put === 'function') {
    objectKey = `${website.client_id}/${website.id}/${id}`;
    await storage.put(objectKey, bytes, { httpMetadata: { contentType: match[1] } });
  } else {
    if (bytes.byteLength > 600 * 1024) return c.json({ error: 'Storage Not Configured', message: 'Connect the R2 STORAGE binding to upload images larger than 600 KB.' }, 413);
    dataBase64 = match[2];
  }
  const now = new Date().toISOString();
  await db.execute('INSERT INTO website_assets (id, website_id, client_id, file_name, content_type, byte_size, object_key, data_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id,website.id,website.client_id,fileName,match[1],bytes.byteLength,objectKey,dataBase64,now]);
  await logAuditEvent(db,c.get('user').id,website.client_id,'WEBSITE_ASSET_UPLOADED','WEBSITE_ASSET',id,{content_type:match[1],byte_size:bytes.byteLength},c.req.header('cf-connecting-ip')||null);
  return c.json({ success:true, asset:{ id,file_name:fileName,content_type:match[1],byte_size:bytes.byteLength,url:`/media/${id}` } },201);
});

app.post('/api/admin/domains/:id/provision', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const domain = await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [c.req.param('id')]);
  if (!domain) return c.json({ error: 'Not Found', message: 'Domain request not found.' }, 404);

  const token = c.env?.CF_API_TOKEN;
  const zoneId = c.env?.CF_SAAS_ZONE_ID;
  const origin = (c.env?.CF_SAAS_ORIGIN || '').trim().toLowerCase();
  const workerName = 'novel-web-agency';
  if (!token || !zoneId || !origin) {
    const instructions = {
      state: 'configuration_required',
      message: 'Configure a dedicated Cloudflare for SaaS zone and its fallback hostname before provisioning customer domains.',
      required: ['CF_API_TOKEN', 'CF_SAAS_ZONE_ID', 'CF_SAAS_ORIGIN']
    };
    await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]);
    return c.json({ error: 'Configuration Required', instructions }, 409);
  }

  const cf = async (path: string, method = 'GET', body?: any) => {
    const response = await fetch('https://api.cloudflare.com/client/v4' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    const result: any = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
      const detail = Array.isArray(result.errors) ? result.errors.map((item: any) => item.message).join('; ') : 'Cloudflare API request failed.';
      throw new Error(detail);
    }
    return result.result;
  };

  try {
    // The SaaS fallback hostname must be a proxied originless AAAA record.
    const dnsRows = await cf('/zones/' + encodeURIComponent(zoneId) + '/dns_records?type=AAAA&name=' + encodeURIComponent(origin));
    if (!Array.isArray(dnsRows) || dnsRows.length === 0) {
      await cf('/zones/' + encodeURIComponent(zoneId) + '/dns_records', 'POST', {
        type: 'AAAA', name: origin, content: '100::', proxied: true, ttl: 1
      });
    } else if (dnsRows[0].content !== '100::' || dnsRows[0].proxied !== true) {
      return c.json({ error: 'Fallback DNS Conflict', message: 'The configured SaaS fallback hostname already has a different DNS record. Use a dedicated hostname with a proxied AAAA record pointing to 100::; existing records were not changed.' }, 409);
    }

    await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames/fallback_origin', 'PUT', { origin });
    const fallbackState = await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames/fallback_origin');
    if (fallbackState?.status !== 'active') {
      const instructions = { state: fallbackState?.status || 'pending', fallback_origin: origin, errors: fallbackState?.errors || [], message: 'Cloudflare is still activating the SaaS fallback origin. Retry domain provisioning after its status becomes active.' };
      await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]);
      return c.json({ error: 'Fallback Origin Not Ready', instructions }, 409);
    }

    // Route all hostnames in the dedicated SaaS zone through this Worker.
    const routes = await cf('/zones/' + encodeURIComponent(zoneId) + '/workers/routes');
    const wildcard = Array.isArray(routes) ? routes.find((route: any) => route.pattern === '*/*') : null;
    if (wildcard && wildcard.script !== workerName) {
      return c.json({ error: 'Worker Route Conflict', message: 'The dedicated SaaS zone already has a wildcard Worker route assigned to another script. No existing route was replaced.' }, 409);
    }
    if (!wildcard) {
      await cf('/zones/' + encodeURIComponent(zoneId) + '/workers/routes', 'POST', { pattern: '*/*', script: workerName });
    }

    const hostname = await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames', 'POST', {
      hostname: domain.domain_name,
      ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
      custom_metadata: { website_id: domain.website_id, client_id: domain.client_id }
    });
    if (!hostname?.id) throw new Error('Cloudflare did not return a custom hostname ID.');

    const records = [
      { type: 'CNAME', name: domain.domain_name, content: origin, proxied: true },
      ...(hostname.ownership_verification ? [{ type: 'TXT', name: hostname.ownership_verification.name, content: hostname.ownership_verification.value, proxied: false }] : [])
    ];
    const instructions = {
      state: hostname.status,
      fallback_origin: origin,
      records,
      ssl_validation: hostname.ssl?.validation_records || [],
      message: 'Add the listed DNS records at the customer domain provider. Cloudflare will activate the hostname and TLS certificate after validation. The SaaS zone wildcard route sends customer traffic to this Worker.'
    };
    await db.execute(
      'UPDATE domains SET cf_custom_hostname_id = ?, cf_ssl_status = ?, status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?',
      [hostname.id, hostname.ssl?.status || 'pending_validation', 'dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]
    );
    await logAuditEvent(db, c.get('user').id, domain.client_id, 'DOMAIN_CLOUDFLARE_PROVISION_REQUESTED', 'DOMAIN', domain.id, { hostname: domain.domain_name, cloudflare_hostname_id: hostname.id }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, domain: await db.queryFirst('SELECT * FROM domains WHERE id = ?', [domain.id]), instructions });
  } catch (error: any) {
    const message = String(error?.message || 'Cloudflare domain provisioning failed.');
    await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['failed', JSON.stringify({ state: 'failed', message }), new Date().toISOString(), domain.id]);
    return c.json({ error: 'Cloudflare Provisioning Failed', message }, 502);
  }
});


// Publish an approved website to its stable public URL.
app.post('/api/admin/websites/:id/publish', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute("UPDATE websites SET status = 'active', updated_at = ? WHERE id = ?", [now, website.id]);
  await logAuditEvent(db, c.get('user').id, website.client_id, 'WEBSITE_PUBLISHED', 'WEBSITE', website.id, { slug: website.slug }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, website: await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website.id]), public_url: '/site/' + website.slug });
});

app.post('/api/public/websites/:id/enquiries', async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>("SELECT * FROM websites WHERE id = ? AND status = 'active'", [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  if (boundedText(body.website_url, 200)) return c.json({ success: true });
  const name = boundedText(body.name, 100);
  const phone = boundedText(body.phone, 50);
  const email = boundedText(body.email, 180).toLowerCase();
  const service = boundedText(body.service, 120);
  const message = boundedText(body.message, 2000);
  if (!name || !phone || message.length < 8 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return c.json({ error: 'Validation Error', message: 'Enter your name, phone and a message of at least 8 characters.' }, 400);
  }
  const ip = c.req.header('cf-connecting-ip') || 'unknown';
  const limitKey = 'public_enquiry:' + hashToken(ip + ':' + website.id).slice(0, 48);
  const now = Date.now();
  const limit = await checkRateLimit(db, 'public_enquiry', limitKey, 6, 60 * 60 * 1000, { secret: c.env?.RATE_LIMIT_SECRET, isProduction: isProductionEnv(c) });
  if (!limit.allowed) return c.json({ error: 'Too Many Requests', message: 'Please wait before sending another enquiry.' }, 429);
  const id = 'enq-' + crypto.randomUUID();
  await db.execute('INSERT INTO website_enquiries (id, client_id, website_id, name, email, phone, service, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, website.client_id, website.id, name, email || null, phone, service || null, message, new Date(now).toISOString()]);
  return c.json({ success: true, message: 'Your enquiry has been sent.' }, 201);
});

app.get('/api/portal/websites/:id/enquiries', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  return c.json({ enquiries: await db.query('SELECT id,name,email,phone,service,message,status,created_at FROM website_enquiries WHERE website_id = ? AND client_id = ? ORDER BY created_at DESC LIMIT 100', [website.id, website.client_id]) });
});


app.post('/api/admin/domains/:id/refresh', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const domain = await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [c.req.param('id')]);
  if (!domain) return c.json({ error: 'Not Found', message: 'Domain request not found.' }, 404);
  if (!domain.cf_custom_hostname_id || !c.env?.CF_API_TOKEN || !c.env?.CF_SAAS_ZONE_ID) {
    return c.json({ error: 'Not Ready', message: 'Cloudflare hostname provisioning has not been configured for this domain.' }, 409);
  }
  const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(c.env.CF_SAAS_ZONE_ID)}/custom_hostnames/${encodeURIComponent(domain.cf_custom_hostname_id)}`, {
    headers: { Authorization: `Bearer ${c.env.CF_API_TOKEN}` }
  });
  const result: any = await response.json().catch(() => ({}));
  if (!response.ok || !result.success || !result.result) return c.json({ error: 'Cloudflare Lookup Failed', message: 'Could not refresh the domain status.' }, 502);
  const item = result.result;
  const active = item.status === 'active' && item.ssl?.status === 'active';
  const now = new Date().toISOString();
  await db.execute('UPDATE domains SET status = ?, cf_ssl_status = ?, dns_instructions_json = ?, last_checked_at = ?, updated_at = ? WHERE id = ?', [
    active ? 'active' : 'dns_verification', item.ssl?.status || item.status || 'pending',
    JSON.stringify({ state: item.status, ssl_status: item.ssl?.status, validation_records: item.ssl?.validation_records || [], ownership_verification: item.ownership_verification || null, verification_errors: item.verification_errors || [] }),
    now, now, domain.id
  ]);
  return c.json({ success: true, status: active ? 'active' : 'dns_verification', ssl_status: item.ssl?.status || item.status });
});


/* ----------------------------------------------------
 * Contract management — versioned master and immutable client snapshots
 * ---------------------------------------------------- */
const DEFAULT_CONTRACT_BODY = `WEBSITE DESIGN, DEVELOPMENT & MAINTENANCE AGREEMENT

1. PARTIES
Service Provider: Novel Web Agency
Agency legal name: [AGENCY LEGAL NAME]
Agency address: [AGENCY ADDRESS]
Agency email: [AGENCY EMAIL]
Client legal name: [CLIENT FULL NAME]
Business name: [CLIENT BUSINESS NAME]
Client address: [CLIENT ADDRESS]
Client email: [CLIENT EMAIL]
Effective date: [DATE]

2. SERVICES AND SCOPE
The Service Provider will provide only the website design, development, publishing and maintenance services expressly listed in the Project Scope.

3. FEES AND PAYMENT
Initial setup fee: USD $499.
Monthly maintenance: USD $149 per month.
The setup fee is due before development begins. Monthly maintenance begins after publication and Client approval. Additional work requires written approval and may incur additional fees.

4. TIMELINE
Work begins after signature, confirmed setup payment and receipt of required materials. Estimated delivery: [DELIVERY DATE]. Client delays and third-party dependencies may extend this estimate.

5. CLIENT RESPONSIBILITIES
The Client will provide accurate business information, lawful content and images, timely feedback, and required access.

6. REVISIONS AND APPROVAL
Included revision rounds: [NUMBER]. Revisions must remain within the agreed scope. New features require a written change agreement. Client approval is required before publication.

7. OWNERSHIP AND HANDOVER
After all amounts due are paid, the Client owns the final custom website materials specifically created and paid for, excluding third-party materials, pre-existing tools and reusable components. Client-supplied content remains Client property. Domain ownership should remain with the Client wherever practicable. The Service Provider will provide the agreed handover after completion and payment.

8. HOSTING AND MAINTENANCE
Maintenance includes only the routine updates, reasonable content corrections and troubleshooting specified in the scope. Domain registration, premium licenses, third-party services and external costs are excluded unless listed. Uninterrupted availability is not guaranteed.

9. THIRD-PARTY SERVICES AND RESULTS
Third-party services remain subject to their own terms and availability. No search ranking, traffic, lead, sales or revenue outcome is guaranteed unless expressly agreed in writing.

10. CONFIDENTIALITY
Each Party will reasonably protect confidential information received during this engagement and use it only for this Agreement.

11. CANCELLATION AND REFUNDS
Either Party may request termination by written notice. Client remains responsible for work performed and approved expenses. Refunds are assessed according to work completed, applicable law and mandatory consumer rights. Outstanding amounts remain payable.

12. LIMITATION OF LIABILITY
To the extent permitted by law, neither Party is liable for indirect or consequential losses. Nothing excludes liability that cannot legally be excluded.

13. GOVERNING LAW AND DISPUTES
The Parties will first attempt good-faith resolution. Governing law and venue: [COUNTRY / STATE / JURISDICTION].

14. ELECTRONIC SIGNATURES
The Parties agree to electronic signing. This Agreement takes effect when both required signers have completed signing, subject to applicable law.

15. ENTIRE AGREEMENT
This Agreement and the Project Scope form the entire agreement. Changes must be recorded in writing and accepted by both Parties.

PROJECT SCOPE
Project: [PROJECT NAME]
Website type: [WEBSITE TYPE]
Deliverables: [DELIVERABLES]
Exclusions: [EXCLUSIONS]
Start date: [START DATE]
Delivery date: [DELIVERY DATE]
Revision rounds: [NUMBER]
Setup fee: [SETUP FEE]
Monthly maintenance: [MONTHLY FEE]
Additional terms: [ADDITIONAL TERMS]

SIGNATURES
SERVICE PROVIDER — Novel Web Agency
Authorized representative: [AGENCY REPRESENTATIVE]
CLIENT
Full legal name: [CLIENT FULL NAME]
Authorized representative: [CLIENT REPRESENTATIVE]`;

function contractHtml(title: string, body: string) {
  const escape = (v: string) => v.replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch] as string));
  return '<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;color:#17212b;font-size:12pt;line-height:1.55;margin:48px}h1{font-size:20pt}pre{white-space:pre-wrap;font:inherit;overflow-wrap:anywhere}</style></head><body><h1>'+escape(title)+'</h1><pre>'+escape(body)+'</pre></body></html>';
}
function contractStatus(status: string) {
  const s=(status||'').toLowerCase();
  if (s==='completed') return 'completed';
  if (s==='declined' || s==='canceled' || s==='cancelled') return 'declined';
  if (s==='expired') return 'expired';
  if (s==='pending' || s==='in_progress') return 'partially_signed';
  if (s==='sent' || s==='viewed' || s==='bounced') return s;
  return 'sent';
}
async function getContractForUser(db: ReturnType<typeof getDb>, id: string, user: User) {
  const row=await db.queryFirst<any>('SELECT * FROM client_contracts WHERE id = ?', [id]);
  if (!row) return null;
  if (user.role==='client' && row.client_id!==user.client_id) return null;
  return row;
}

app.get('/api/contracts/template', requireAdmin, async (c) => {
  const db=getDb(c.env?.DB);
  let template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?', ['contract-master']);
  if (!template) {
    const now=new Date().toISOString();
    await db.execute('INSERT INTO contract_templates (id,title,body,version,updated_by,updated_at) VALUES (?,?,?,?,?,?)',
      ['contract-master', 'Website Design, Development & Maintenance Agreement', DEFAULT_CONTRACT_BODY, 1, c.get('user').id, now]);
    template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?', ['contract-master']);
    await db.execute('INSERT OR IGNORE INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)', ['contract-version-1','contract-master',1,template.title,template.body,c.get('user').id,now]);
  }
  const draft=await db.queryFirst<any>('SELECT * FROM contract_template_drafts WHERE id = ?', ['contract-master']);
  const versions=await db.query<any>('SELECT version,title,updated_by,created_at FROM contract_template_versions WHERE template_id = ? ORDER BY version DESC LIMIT 30',['contract-master']);
  return c.json({template,draft:draft||null,versions});
});

app.put('/api/contracts/template', requireAdmin, async (c) => {
  const body=await c.req.json().catch(()=>({}));
  const title=boundedText(body.title,160) || 'Service Agreement';
  const text=typeof body.body==='string' ? body.body : '';
  if (text.trim().length<100 || text.length>60000) return c.json({error:'Validation Error',message:'Contract text must be between 100 and 60,000 characters.'},400);
  const db=getDb(c.env?.DB); const now=new Date().toISOString();
  await db.execute('INSERT INTO contract_template_drafts (id,title,body,updated_by,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,updated_by=excluded.updated_by,updated_at=excluded.updated_at',
    ['contract-master',title,text,c.get('user').id,now]);
  await logAuditEvent(db,c.get('user').id,null,'CONTRACT_TEMPLATE_DRAFT_SAVED','CONTRACT_TEMPLATE','contract-master',null,c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,draft:{id:'contract-master',title,body:text,updated_at:now}});
});

app.post('/api/contracts/template/publish', requireAdmin, async (c) => {
  const db=getDb(c.env?.DB); const draft=await db.queryFirst<any>('SELECT * FROM contract_template_drafts WHERE id = ?',['contract-master']);
  if (!draft) return c.json({error:'Not Found',message:'Save a contract draft before publishing.'},409);
  const current=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
  const version=(current?.version||0)+1; const now=new Date().toISOString();
  await db.execute('UPDATE contract_templates SET title=?,body=?,version=?,updated_by=?,updated_at=? WHERE id=?',[draft.title,draft.body,version,c.get('user').id,now,'contract-master']);
  await db.execute('INSERT INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)',['contract-version-'+version,'contract-master',version,draft.title,draft.body,c.get('user').id,now]);
  await db.execute('DELETE FROM contract_template_drafts WHERE id = ?',['contract-master']);
  await logAuditEvent(db,c.get('user').id,null,'CONTRACT_TEMPLATE_PUBLISHED','CONTRACT_TEMPLATE','contract-master',{version},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,template:{id:'contract-master',title:draft.title,body:draft.body,version,updated_at:now}});
});

app.get('/api/contracts', requireAuth, async (c) => {
  const user=c.get('user'); const db=getDb(c.env?.DB);
  const rows=user.role==='admin'
    ? await db.query<any>('SELECT cc.*, cl.name AS client_name, cl.company AS client_company, cl.contact_email FROM client_contracts cc JOIN clients cl ON cl.id=cc.client_id ORDER BY cc.created_at DESC LIMIT 200')
    : await db.query<any>('SELECT * FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 100',[user.client_id]);
  return c.json({contracts:rows});
});

app.post('/api/contracts', requireAdmin, async (c) => {
  const body=await c.req.json().catch(()=>({}));
  const clientId=boundedText(body.client_id,100);
  if (!clientId) return c.json({error:'Validation Error',message:'Select a client.'},400);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ? AND status = ?', [clientId,'active']);
  if (!client) return c.json({error:'Not Found',message:'Active client not found.'},404);
  const adminEmail=(c.env?.ADMIN_EMAIL || (typeof process!=='undefined'?process.env?.ADMIN_EMAIL:undefined) || 'aziza.nasir.v@gmail.com').trim().toLowerCase();
  const adminName='Novel Web Agency';
  if (!adminEmail) return c.json({error:'Configuration Required',message:'ADMIN_EMAIL must be configured before sending contracts.'},503);
  const apiKey=c.env?.SIGNWELL_API_KEY || (typeof process!=='undefined'?process.env?.SIGNWELL_API_KEY:undefined);
  if (!apiKey) return c.json({error:'Configuration Required',message:'SIGNWELL_API_KEY is not configured on this Worker.'},503);
  let template=await db.queryFirst<any>('SELECT * FROM contract_templates ORDER BY updated_at DESC LIMIT 1');
  if (!template) {
    const now=new Date().toISOString();
    await db.execute('INSERT INTO contract_templates (id,title,body,version,updated_by,updated_at) VALUES (?,?,?,?,?,?)',
      ['contract-master','Website Design, Development & Maintenance Agreement',DEFAULT_CONTRACT_BODY,1,c.get('user').id,now]);
    template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
    await db.execute('INSERT OR IGNORE INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)',['contract-version-1','contract-master',1,template.title,template.body,c.get('user').id,now]);
  }
  const id='contract-'+crypto.randomUUID(); const now=new Date().toISOString();
  const title=template.title+' — '+(client.company||client.name);
  const issuedBody=template.body
    .replaceAll('[CLIENT FULL NAME]',client.name)
    .replaceAll('[CLIENT BUSINESS NAME]',client.company||client.name)
    .replaceAll('[CLIENT EMAIL]',client.contact_email)
    .replaceAll('[AGENCY EMAIL]',adminEmail)
    .replaceAll('[DATE]',new Date().toISOString().slice(0,10));
  const html=contractHtml(title,issuedBody);
  const base64=btoa(unescape(encodeURIComponent(html)));
  const response=await fetch('https://www.signwell.com/api/v1/documents', {
    method:'POST',
    headers:{'X-Api-Key':apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({
      test_mode:false,
      name:title,
      subject:'Please review and sign your service agreement',
      message:'Please review the attached service agreement and complete your electronic signature.',
      files:[{name:'service-agreement.html',file_base64:base64}],
      recipients:[
        {id:'1',placeholder_name:'Agency',name:adminName,email:adminEmail},
        {id:'2',placeholder_name:'Client',name:client.name,email:client.contact_email}
      ],
      draft:false,
      with_signature_page:true,
      embedded_signing:true,
      embedded_signing_notifications:true,
      apply_signing_order:false,
      reminders:true,
      metadata:{nexus_contract_id:id,client_id:client.id,template_version:String(template.version)}
    })
  });
  const result:any=await response.json().catch(()=>({}));
  if (!response.ok || !result.id) {
    console.error('[SIGNWELL_CREATE_FAILED]',response.status,result);
    return c.json({error:'SignWell Error',message:'SignWell could not create the signature request. Check the API key, account quota and SignWell response.'},502);
  }
  const recipients=Array.isArray(result.recipients)?result.recipients:[];
  const agency=recipients.find((r:any)=>String(r.id)==='1')||recipients[0];
  const customer=recipients.find((r:any)=>String(r.id)==='2')||recipients[1];
  await db.execute('INSERT INTO client_contracts (id,client_id,template_version,title,body_snapshot,status,signwell_document_id,agency_signing_url,client_signing_url,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [id,client.id,template.version,title,issuedBody,'sent',result.id,agency?.signing_url||agency?.embedded_signing_url||null,customer?.signing_url||customer?.embedded_signing_url||null,c.get('user').id,now,now]);
  await logAuditEvent(db,c.get('user').id,client.id,'CONTRACT_SENT','CONTRACT',id,{signwell_document_id:result.id,template_version:template.version},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,contract_id:id,signwell_document_id:result.id,status:'sent',agency_signing_url:agency?.signing_url||agency?.embedded_signing_url||null},201);
});

app.get('/api/contracts/:id', requireAuth, async (c) => {
  const row=await getContractForUser(getDb(c.env?.DB),c.req.param('id'),c.get('user'));
  if (!row) return c.json({error:'Not Found',message:'Contract not found.'},404);
  return c.json({contract:row});
});

app.post('/api/contracts/:id/refresh', requireAuth, async (c) => {
  const db=getDb(c.env?.DB); const row=await getContractForUser(db,c.req.param('id'),c.get('user'));
  if (!row) return c.json({error:'Not Found',message:'Contract not found.'},404);
  const apiKey=c.env?.SIGNWELL_API_KEY || (typeof process!=='undefined'?process.env?.SIGNWELL_API_KEY:undefined);
  if (!apiKey || !row.signwell_document_id) return c.json({error:'Not Ready',message:'SignWell document is not configured.'},409);
  const response=await fetch('https://www.signwell.com/api/v1/documents/'+encodeURIComponent(row.signwell_document_id),{headers:{'X-Api-Key':apiKey}});
  const data:any=await response.json().catch(()=>({}));
  if (!response.ok) return c.json({error:'SignWell Error',message:'Could not refresh document status.'},502);
  const status=contractStatus(data.status||data.state);
  const now=new Date().toISOString();
  await db.execute('UPDATE client_contracts SET status=?,signed_at=CASE WHEN ? = \'completed\' THEN COALESCE(signed_at,?) ELSE signed_at END,updated_at=? WHERE id=?',
    [status,status,now,now,row.id]);
  if(status==='completed') await db.execute("UPDATE clients SET onboarding_stage='payment',updated_at=? WHERE id=? AND onboarding_stage IN ('contract','business_info')",[now,row.client_id]);
  return c.json({success:true,status});
});

app.get('/api/contracts/:id/pdf', requireAuth, async (c) => {
  const row=await getContractForUser(getDb(c.env?.DB),c.req.param('id'),c.get('user'));
  if (!row) return c.json({error:'Not Found',message:'Contract not found.'},404);
  if (row.status!=='completed') return c.json({error:'Not Ready',message:'The signed PDF is available after all required signers complete the agreement.'},409);
  const apiKey=c.env?.SIGNWELL_API_KEY || (typeof process!=='undefined'?process.env?.SIGNWELL_API_KEY:undefined);
  if (!apiKey || !row.signwell_document_id) return c.json({error:'Not Ready',message:'SignWell document is not configured.'},409);
  const response=await fetch('https://www.signwell.com/api/v1/documents/'+encodeURIComponent(row.signwell_document_id)+'/completed_pdf',{headers:{'X-Api-Key':apiKey}});
  if (!response.ok) return c.json({error:'SignWell Error',message:'Could not retrieve the completed contract PDF.'},502);
  return new Response(response.body,{status:200,headers:{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="signed-contract.pdf"','Cache-Control':'private, no-store'}});
});

app.post('/api/webhooks/signwell', async (c) => {
  const db=getDb(c.env?.DB);
  const webhookConfig=await db.queryFirst<any>('SELECT callback_url,webhook_id FROM contract_webhook_config WHERE id = ?',['signwell']);
  const event:any=await c.req.json().catch(()=>({}));
  const eventMeta=event.event||{};
  if(webhookConfig?.webhook_id) {
    const eventType=String(eventMeta.type||'');
    const eventTime=String(eventMeta.time||'');
    const suppliedHash=String(eventMeta.hash||'').toLowerCase();
    if(!eventType||!eventTime||!suppliedHash) return c.json({error:'Unauthorized'},401);
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(String(webhookConfig.webhook_id)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const signed=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(eventType+'@'+eventTime));
    const expectedHash=Array.from(new Uint8Array(signed),b=>b.toString(16).padStart(2,'0')).join('');
    if(expectedHash.length!==suppliedHash.length) return c.json({error:'Unauthorized'},401);
    let diff=0;for(let i=0;i<expectedHash.length;i++)diff|=expectedHash.charCodeAt(i)^suppliedHash.charCodeAt(i);
    if(diff!==0) return c.json({error:'Unauthorized'},401);
  } else {
    let expectedSecret='';
    try{expectedSecret=new URL(webhookConfig?.callback_url||'').searchParams.get('secret')||'';}catch{}
    const secret=c.env?.SIGNWELL_WEBHOOK_SECRET || expectedSecret;
    if (!secret || c.req.query('secret')!==secret) return c.json({error:'Unauthorized'},401);
  }
  const documentId=event.data?.object?.id || event.document?.id || event.document_id || event.id;
  if (!documentId) return c.json({received:true});
  const row=await db.queryFirst<any>('SELECT * FROM client_contracts WHERE signwell_document_id = ?',[String(documentId)]);
  if (!row) return c.json({received:true});
  const eventName=String(eventMeta.type||event.event_type||event.type||'').toLowerCase();
  const status=eventName.includes('completed')?'completed':eventName.includes('declined')||eventName.includes('canceled')?'declined':eventName.includes('expired')?'expired':eventName.includes('signed')||eventName.includes('in_progress')?'partially_signed':eventName.includes('viewed')?'viewed':row.status;
  const now=new Date().toISOString();
  await db.execute('UPDATE client_contracts SET status=?,signed_at=CASE WHEN ? = \'completed\' THEN COALESCE(signed_at,?) ELSE signed_at END,updated_at=? WHERE id=?',[status,status,now,now,row.id]);
  if(status==='completed') await db.execute("UPDATE clients SET onboarding_stage='payment',updated_at=? WHERE id=? AND onboarding_stage IN ('contract','business_info')",[now,row.client_id]);
  return c.json({received:true});
});


// ----------------------------------------------------
// Client onboarding coordinator: invitation -> profile -> contract -> payment -> dashboard
// ----------------------------------------------------
async function ensureSignWellWebhook(db: ReturnType<typeof getDb>, apiKey: string, appUrl: string) {
  const existing=await db.queryFirst<any>('SELECT * FROM contract_webhook_config WHERE id = ?',['signwell']);
  if (existing?.webhook_id) return;
  const secret=crypto.randomBytes(32).toString('hex');
  const callbackUrl=appUrl.replace(/\/+$/,'')+'/api/webhooks/signwell?secret='+secret;
  const listResponse=await fetch('https://www.signwell.com/api/v1/hooks',{headers:{'X-Api-Key':apiKey}});
  if (!listResponse.ok) throw new Error('Could not inspect SignWell webhook registrations.');
  const list:any=await listResponse.json().catch(()=>({}));
  const hooks=Array.isArray(list)?list:(list.hooks||list.data||list.results||list.result||[]);
  let hook=hooks.find((item:any)=>item.callback_url===callbackUrl);
  if (!hook) {
    const created=await fetch('https://www.signwell.com/api/v1/hooks',{method:'POST',headers:{'X-Api-Key':apiKey,'Content-Type':'application/json'},body:JSON.stringify({callback_url:callbackUrl})});
    const result:any=await created.json().catch(()=>({}));
    if (!created.ok) throw new Error('Could not register the SignWell completion webhook.');
    hook=result.hook||result.data||result.result||result;
  }
  if(!hook?.id) throw new Error('SignWell webhook registration did not return its webhook ID.');
  await db.execute('INSERT INTO contract_webhook_config (id,callback_url,webhook_id,created_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET callback_url=excluded.callback_url,webhook_id=excluded.webhook_id,created_at=excluded.created_at',['signwell',callbackUrl,String(hook.id),new Date().toISOString()]);
}

app.get('/api/portal/onboarding', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id) return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client) return c.json({error:'Not Found'},404);
  const contract=await db.queryFirst<any>('SELECT id,title,status,client_signing_url,template_version,created_at FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 1',[client.id]);
  let profile:Record<string,any>={};
  try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  return c.json({client:{id:client.id,name:client.name,company:client.company,contact_email:client.contact_email,onboarding_stage:client.onboarding_stage||'existing',payment_stage:client.payment_stage||'not_started',profile},contract});
});


app.post('/api/portal/onboarding/portfolio-continue', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT onboarding_stage FROM clients WHERE id=?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  if(!['invited','portfolio'].includes(client.onboarding_stage||'invited'))return c.json({error:'Conflict',message:'Portfolio introduction has already been completed.'},409);
  await db.execute("UPDATE clients SET onboarding_stage='business_info',updated_at=? WHERE id=?",[new Date().toISOString(),user.client_id]);
  return c.json({success:true,next_stage:'business_info'});
});

app.put('/api/portal/onboarding/business-profile', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id) return c.json({error:'Forbidden'},403);
  const body=await c.req.json().catch(()=>({}));
  const company=boundedText(body.company,160);
  const category=boundedText(body.category,120);
  const phone=boundedText(body.phone,50);
  const email=boundedText(body.email,180).toLowerCase();
  const address=boundedText(body.address,300);
  const about=boundedText(body.about,3000);
  const services=boundedText(body.services,2000);
  const website=boundedText(body.website,300);
  const contactName=boundedText(body.contact_name,120);
  if(company.length<2||category.length<2||phone.length<5||!/^\S+@\S+\.\S+$/.test(email)||address.length<4||about.length<20){
    return c.json({error:'Validation Error',message:'Complete the required business name, category, phone, email, address and business description.'},400);
  }
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  const profile={company,category,phone,email,address,about,services,website,contact_name:contactName};
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET name=?,company=?,business_profile_json=?,onboarding_stage='contract',updated_at=? WHERE id=?",[contactName||client.name,company,JSON.stringify(profile),now,client.id]);
  await logAuditEvent(db,user.id,client.id,'CLIENT_BUSINESS_PROFILE_SAVED','CLIENT_ONBOARDING',client.id,{fields:['company','category','phone','email','address','about']},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,next_stage:'contract'});
});

app.post('/api/portal/onboarding/contract', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  let profile:Record<string,any>={};try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  if(!profile.company||!profile.category||!profile.phone||!profile.address||!profile.about)return c.json({error:'Conflict',message:'Complete business information before generating the contract.'},409);
  const latest=await db.queryFirst<any>('SELECT * FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 1',[client.id]);
  if(latest && latest.status!=='declined' && latest.status!=='expired')return c.json({success:true,contract_id:latest.id,status:latest.status,client_signing_url:latest.client_signing_url});
  const apiKey=c.env?.SIGNWELL_API_KEY;
  if(!apiKey)return c.json({error:'Configuration Required',message:'SignWell API key is not configured on the Worker.'},503);
  const adminEmail=(c.env?.ADMIN_EMAIL||'aziza.nasir.v@gmail.com').trim().toLowerCase();
  let template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
  if(!template){
    const now=new Date().toISOString();
    await db.execute('INSERT INTO contract_templates (id,title,body,version,updated_by,updated_at) VALUES (?,?,?,?,?,?)',['contract-master','Website Design, Development & Maintenance Agreement',DEFAULT_CONTRACT_BODY,1,user.id,now]);
    template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
    await db.execute('INSERT OR IGNORE INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)',['contract-version-1','contract-master',1,template.title,template.body,user.id,now]);
  }
  const id='contract-'+crypto.randomUUID(); const now=new Date().toISOString();
  const title=template.title+' — '+profile.company;
  const issuedBody=template.body
    .replaceAll('[CLIENT FULL NAME]',client.name)
    .replaceAll('[CLIENT BUSINESS NAME]',profile.company)
    .replaceAll('[CLIENT EMAIL]',profile.email||client.contact_email)
    .replaceAll('[CLIENT ADDRESS]',profile.address)
    .replaceAll('[CLIENT PHONE]',profile.phone)
    .replaceAll('[AGENCY EMAIL]',adminEmail)
    .replaceAll('[DATE]',now.slice(0,10))
    .replaceAll('[BUSINESS CATEGORY]',profile.category)
    .replaceAll('[BUSINESS DESCRIPTION]',profile.about)
    .replaceAll('[BUSINESS SERVICES]',profile.services||'As agreed in the project scope');
  const html=contractHtml(title,issuedBody);
  const fileBase64=btoa(unescape(encodeURIComponent(html)));
  const origin=(c.env?.APP_URL||getPublicOrigin(c)).replace(/\/+$/,'');
  try{await ensureSignWellWebhook(db,apiKey,origin);}catch(err){console.error('[SIGNWELL_WEBHOOK_SETUP]',err);}
  const response=await fetch('https://www.signwell.com/api/v1/documents',{
    method:'POST',headers:{'X-Api-Key':apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({
      test_mode:false,draft:false,name:title,
      subject:'Please review and sign your Novel Web Agency agreement',
      message:'Please review the service agreement and complete your electronic signature.',
      files:[{name:'service-agreement.html',file_base64:fileBase64}],
      recipients:[
        {id:'1',placeholder_name:'Agency',name:'Novel Web Agency',email:adminEmail},
        {id:'2',placeholder_name:'Client',name:client.name,email:profile.email||client.contact_email}
      ],
      with_signature_page:true,embedded_signing:true,embedded_signing_notifications:true,
      apply_signing_order:false,reminders:true,
      redirect_url:origin+'/welcome?step=contract-complete',
      metadata:{nexus_contract_id:id,client_id:client.id,template_version:String(template.version)}
    })
  });
  const result:any=await response.json().catch(()=>({}));
  if(!response.ok||!result.id){console.error('[SIGNWELL_CREATE_FAILED]',response.status,result);return c.json({error:'SignWell Error',message:'SignWell could not create the agreement. Check API access and account document quota.'},502);}
  const recipients=Array.isArray(result.recipients)?result.recipients:[];
  const agency=recipients.find((r:any)=>String(r.id)==='1')||recipients[0];
  const customer=recipients.find((r:any)=>String(r.id)==='2')||recipients[1];
  await db.execute('INSERT INTO client_contracts (id,client_id,template_version,title,body_snapshot,status,signwell_document_id,agency_signing_url,client_signing_url,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [id,client.id,template.version,title,issuedBody,'sent',result.id,agency?.embedded_signing_url||agency?.signing_url||null,customer?.embedded_signing_url||customer?.signing_url||null,user.id,now,now]);
  await db.execute("UPDATE clients SET onboarding_stage='contract',updated_at=? WHERE id=?",[now,client.id]);
  await logAuditEvent(db,user.id,client.id,'ONBOARDING_CONTRACT_SENT','CONTRACT',id,{signwell_document_id:result.id,template_version:template.version},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,contract_id:id,status:'sent',client_signing_url:customer?.embedded_signing_url||customer?.signing_url||null,agency_signing_url:agency?.embedded_signing_url||agency?.signing_url||null},201);
});

app.post('/api/portal/onboarding/payment-continue', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const contract=await db.queryFirst<any>("SELECT * FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 1",[user.client_id]);
  if(!contract||contract.status!=='completed')return c.json({error:'Conflict',message:'Both parties must sign the agreement before continuing.'},409);
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET onboarding_stage='onboarding',payment_stage='awaiting_gateway',updated_at=? WHERE id=?",[now,user.client_id]);
  return c.json({success:true,next_stage:'onboarding',payment_status:'awaiting_gateway'});
});

app.post('/api/portal/onboarding/complete', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
  const contract=await db.queryFirst<any>("SELECT * FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1",[user.client_id]);
  if(!client||!contract||contract.status!=='completed'||client.onboarding_stage!=='onboarding')return c.json({error:'Conflict',message:'Complete the signed agreement and payment continuation step before finishing onboarding.'},409);
  const body=await c.req.json().catch(()=>({}));
  let profile:Record<string,any>={};try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  profile.logo_url=boundedText(body.logo_url,1000);
  profile.brand_assets=boundedText(body.brand_assets,2000);
  profile.website_goals=boundedText(body.website_goals,2000);
  profile.additional_notes=boundedText(body.additional_notes,3000);
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET business_profile_json=?,onboarding_stage='complete',onboarding_completed_at=?,updated_at=? WHERE id=?",[JSON.stringify(profile),now,now,user.client_id]);
  await logAuditEvent(db,user.id,user.client_id,'CLIENT_ONBOARDING_COMPLETED','CLIENT_ONBOARDING',user.client_id,null,c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,next:'/portal'});
});



import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { getDb } from './db';
import {
  verifyMagicLink,
  revokeSession,
  logAuditEvent,
  maskEmail,
  SESSION_COOKIE_NAME,
  generateToken,
  hashToken,
  MAGIC_LINK_EXPIRY_MINUTES,
  SESSION_EXPIRY_DAYS,
  hashAdminPassword,
  secureHashEquals
} from './auth';
import {
  sessionMiddleware,
  requireAuth,
  requireAdmin,
  Env
} from './middleware/authMiddleware';
import {
  VerifyMagicLinkSchema,
  CreateClientSchema,
  CreateWebsiteSchema,
  CreateDomainSchema,
  CreateProspectSchema,
  UpdateProspectSchema,
  CreateProjectSchema,
  CreatePaymentSchema,
  CreateClientRequestSchema,
  UpdateClientRequestSchema,
  CreateServiceSchema,
  UpdateServiceSchema,
  AssignClientServiceSchema,
  UpdateClientServiceSchema,
  UpdateClientStatusSchema,
  UpdateProjectOperationsSchema,
  CreateProjectUpdateSchema
} from '../shared/schemas';
import { Client, Website, Domain, AuditEvent, User, Prospect, Project, Payment, ClientRequest, WebsiteHandover, Service, ClientService, ProjectUpdate } from '../shared/types';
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
    service: 'Novel Web Agency API Engine',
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
 * Administrator password login.
 * The single configured agency admin is provisioned on first successful login.
 * The password is held only as a Worker secret; no plaintext password is stored.
 */
app.post('/api/auth/admin-login', async (c) => {
  const db = getDb(c.env?.DB);
  const body = await c.req.json().catch(() => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const adminEmail = (c.env?.ADMIN_EMAIL || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' ? 'admin@nexusweb.agency' : 'aziza.nasir.v@gmail.com')).trim().toLowerCase();
  const configuredPassword = c.env?.ADMIN_PASSWORD || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' ? process.env?.ADMIN_PASSWORD : undefined);
  const isProd = isProductionEnv(c);
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const rateLimitOpts = { secret: rateLimitSecret, isProduction: isProd };
  const clientIp = c.req.header('cf-connecting-ip') || '127.0.0.1';

  if (!configuredPassword) {
    return c.json({ error: 'Service Unavailable', message: 'Administrator sign-in is not configured on this deployment.' }, 503);
  }

  const ipLimit = await checkRateLimit(db, 'admin_login_ip', clientIp, 10, 15 * 60 * 1000, rateLimitOpts);
  const emailLimit = await checkRateLimit(db, 'admin_login_email', email || 'invalid', 8, 15 * 60 * 1000, rateLimitOpts);
  if (!ipLimit.allowed || !emailLimit.allowed) {
    return c.json({ error: 'Too Many Requests', message: 'Too many sign-in attempts. Please wait 15 minutes before trying again.' }, 429);
  }

  if (!email || !password || email !== adminEmail || !secureHashEquals(password, configuredPassword)) {
    return c.json({ error: 'Unauthorized', message: 'The administrator email or password is incorrect.' }, 401);
  }

  let user = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [adminEmail]);
  if (user && (user.role !== 'admin' || user.client_id)) {
    return c.json({ error: 'Forbidden', message: 'This email is already assigned to a non-administrator account.' }, 403);
  }

  const now = new Date().toISOString();
  if (!user) {
    const userId = 'user-admin-' + crypto.randomUUID();
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?)',
      [userId, adminEmail, 'Novel Web Agency Administrator', 'admin', now, now]
    );
    user = await db.queryFirst<User>('SELECT * FROM users WHERE id = ?', [userId]);
  }
  if (!user) {
    return c.json({ error: 'Internal Server Error', message: 'Administrator account could not be initialized.' }, 500);
  }

  const sessionToken = generateToken();
  const sessionId = 'sess-' + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.execute(
    'INSERT INTO sessions (id, user_id, token, expires_at, ip_address, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sessionId, user.id, hashToken(sessionToken), expiresAt, clientIp, c.req.header('user-agent') || null, now]
  );

  setCookie(c, SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: isProd || getPublicOrigin(c).startsWith('https://'),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_EXPIRY_DAYS * 24 * 60 * 60
  });

  await logAuditEvent(db, user.id, null, 'ADMIN_AUTHENTICATED', 'SESSION', sessionId, null, clientIp);
  return c.json({ success: true, user });
});

// ----------------------------------------------------
// 2. Authentication Routes
// ----------------------------------------------------

/**
 * Redeem a one-time client invitation link and establish a session.
 */
/**
 * Verify Client Invitation Token & Establish Session Cookie
 */
app.post('/api/auth/verify-invitation', async (c) => {
  const db = getDb(c.env?.DB);
  const clientIp = c.req.header('cf-connecting-ip') || '127.0.0.1';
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
    maxAge: 30 * 24 * 60 * 60 // 30 days; clients stay signed in on trusted devices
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
      c.req.header('cf-connecting-ip') || null
    );
  }

  return c.json({ success: true, message: 'Logged out successfully' });
});

// ----------------------------------------------------
// ----------------------------------------------------
// 3. Admin API Routes (Protected: Admin Role Only)
// ----------------------------------------------------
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
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);

  const db = getDb(c.env?.DB);
  const { name, company, contact_email } = parse.data;
  const email = contact_email.trim().toLowerCase();
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (existingUser && (existingUser.role !== 'client' || existingUser.client_id)) {
    return c.json({ error: 'Conflict', message: 'This email already belongs to an existing account. A client account cannot be reassigned to another tenant.' }, 409);
  }

  const existingClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [email]);
  if (existingClient) return c.json({ error: 'Conflict', message: 'A client with this contact email already exists.' }, 409);

  const now = new Date().toISOString();
  const clientId = 'client-' + crypto.randomUUID();
  const userId = existingUser?.id || 'user-client-' + crypto.randomUUID();
  await db.execute(
    'INSERT INTO clients (id, name, company, contact_email, status, onboarding_stage, payment_stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [clientId, name, company, email, 'active', 'invited', 'not_started', now, now]
  );
  if (existingUser) {
    await db.execute('UPDATE users SET name = ?, client_id = ?, updated_at = ? WHERE id = ? AND role = ? AND client_id IS NULL',
      [name, clientId, now, existingUser.id, 'client']);
  } else {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, email, name, 'client', clientId, now, now]
    );
  }

  const adminUser = c.get('user');
  await logAuditEvent(db, adminUser.id, clientId, 'CLIENT_CREATED', 'CLIENT', clientId, { company, contact_email: email }, c.req.header('cf-connecting-ip') || null);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  return c.json({ success: true, client, login_link_available: true }, 201);
});

// Admin-only manual invitation: create a single-use link for the admin to copy and send.
app.post('/api/admin/clients/:id/manual-login-link', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [c.req.param('id')]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);

  const user = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [client.contact_email.toLowerCase()]);
  if (!user || user.role !== 'client' || user.client_id !== client.id) {
    return c.json({ error: 'Conflict', message: 'No correctly linked client login account exists for this tenant.' }, 409);
  }

  // Invalidate previous unused links before issuing a fresh invitation.
  await db.execute(
    "UPDATE access_tokens SET used = 1 WHERE email = ? AND type = 'magic_link' AND used = 0",
    [user.email.toLowerCase()]
  );

  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + MAGIC_LINK_EXPIRY_MINUTES * 60 * 1000).toISOString();
  const tokenId = 'tok-' + crypto.randomUUID();

  await db.execute(
    'INSERT INTO access_tokens (id, email, token_hash, type, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    [tokenId, user.email.toLowerCase(), tokenHash, 'magic_link', expiresAt, now.toISOString()]
  );

  const configuredAppUrl = c.env?.APP_URL || getPublicOrigin(c);
  const appUrl = configuredAppUrl.replace(/\/+$/, '');
  const loginUrl = `${appUrl}/login#token=${rawToken}`;

  await logAuditEvent(
    db,
    c.get('user').id,
    client.id,
    'CLIENT_MANUAL_LOGIN_LINK_CREATED',
    'AUTH',
    user.id,
    { recipient: maskEmail(user.email), expires_at: expiresAt },
    c.req.header('cf-connecting-ip') || null
  );

  // The raw bearer token is disclosed only to the authenticated admin, once, for manual delivery.
  return c.json({
    success: true,
    login_url: loginUrl,
    expires_at: expiresAt,
    message: 'Login link created. Copy it and send it to the client. It expires in 12 hours and works only once.'
  });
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
    c.req.header('cf-connecting-ip') || null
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
      c.req.header('cf-connecting-ip') || null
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
      c.req.header('cf-connecting-ip') || null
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
  const websiteId = c.req.query('website_id');
  let clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (websiteId) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
    if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
    if (user.role === 'client' && website.client_id !== user.client_id) return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
    clientId = website.client_id;
  }
  if (!clientId) return c.json({ domains: [] });
  const params: any[] = [clientId];
  let sql = 'SELECT * FROM domains WHERE client_id = ?';
  if (websiteId) { sql += ' AND website_id = ?'; params.push(websiteId); }
  sql += ' ORDER BY created_at DESC';
  return c.json({ domains: await db.query<Domain>(sql, params) });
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
  const { website_id, domain_name, is_primary } = parse.data;
  const client_id = user.role === 'client' ? user.client_id : parse.data.client_id;
  if (!client_id) return c.json({ error: 'Validation Error', message: 'Client tenant is required.' }, 400);

  // Client identity is derived from the authenticated session, never trusted from the browser.
  if (user.role === 'client' && parse.data.client_id !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'DOMAIN_CREATION',
      null,
      { supplied_client_id: client_id, actual_client_id: user.client_id },
      c.req.header('cf-connecting-ip') || null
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
    c.req.header('cf-connecting-ip') || null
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

  // Estimated MRR: use the latest successful maintenance payment per client.
  // This is an estimate until a payment provider supplies authoritative active/canceled subscription state.
  const latestMaintenanceByClient = new Map<string, Payment>();
  for (const payment of payments
    .filter(p => p.payment_type === 'maintenance_subscription')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    latestMaintenanceByClient.set(payment.client_id, payment);
  }
  const mrrCents = Array.from(latestMaintenanceByClient.values())
    .reduce((sum, payment) => sum + payment.amount_cents, 0);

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
    [id, d.business_name, d.contact_name, d.contact_email.toLowerCase(), d.phone || null, d.location || null, d.website_status, d.source, d.qualification_status, d.notes ?? null, now, now]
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
  if (!prospect) return c.json({ error: 'Not Found', message: 'Prospect not found.' }, 404);
  if (prospect.converted_client_id) return c.json({ error: 'Conflict', message: 'Prospect has already been converted to a client.' }, 409);

  const email = prospect.contact_email.trim().toLowerCase();
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  const existingClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [email]);

  // Resolve all identity conflicts before creating or changing any records.
  if (existingUser && existingUser.role !== 'client') {
    return c.json({ error: 'Conflict', message: 'This email belongs to an agency admin account and cannot be converted into a client.' }, 409);
  }
  if (existingUser?.client_id && (!existingClient || existingUser.client_id !== existingClient.id)) {
    return c.json({ error: 'Conflict', message: 'This email is already assigned to another client tenant.' }, 409);
  }

  const now = new Date().toISOString();
  const clientId = existingClient?.id || 'client-' + crypto.randomUUID();
  if (!existingClient) {
    await db.execute(
      'INSERT INTO clients (id, name, company, contact_email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [clientId, prospect.contact_name, prospect.business_name, email, 'active', now, now]
    );
  }

  if (!existingUser) {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['user-client-' + crypto.randomUUID(), email, prospect.contact_name, 'client', clientId, now, now]
    );
  } else if (!existingUser.client_id) {
    await db.execute('UPDATE users SET client_id = ?, updated_at = ? WHERE id = ? AND role = ?', [clientId, now, existingUser.id, 'client']);
  }

  await db.execute(
    'UPDATE prospects SET qualification_status = ?, converted_client_id = ?, updated_at = ? WHERE id = ?',
    ['converted', clientId, now, id]
  );
  await logAuditEvent(db, c.get('user').id, clientId, 'PROSPECT_CONVERTED', 'PROSPECT', id, { email }, c.req.header('cf-connecting-ip') || null);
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
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [d.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  if (d.website_id) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [d.website_id, d.client_id]);
    if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  }
  const id = 'proj-' + crypto.randomUUID();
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
  const patchSchema = CreateProjectSchema.partial();
  const parse = patchSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const d = parse.data;
  const clientId = d.client_id || existing.client_id;
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const websiteId = d.website_id === undefined ? existing.website_id : d.website_id;
  if (websiteId) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [websiteId, clientId]);
    if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  }
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE projects SET client_id = ?, website_id = ?, name = ?, status = ?, setup_payment_status = ?, updated_at = ? WHERE id = ?',
    [clientId, websiteId || null, d.name ?? existing.name, d.status ?? existing.status, d.setup_payment_status ?? existing.setup_payment_status, now, id]
  );
  const updated = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  return c.json({ success: true, project: updated });
});


/** Stage 4: secure project scheduling, private notes and visibility-controlled updates. */
app.put('/api/admin/projects/:id/operations', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const parse = UpdateProjectOperationsSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const d = parse.data;
  const websiteId = d.website_id === undefined ? existing.website_id : d.website_id;
  if (websiteId && !await db.queryFirst<Website>('SELECT id FROM websites WHERE id = ? AND client_id = ?', [websiteId, existing.client_id])) {
    return c.json({ error: 'Validation Error', message: 'Website does not belong to this project client.' }, 400);
  }
  const now = new Date().toISOString();
  await db.execute(`UPDATE projects SET name=?, website_id=?, status=?, setup_payment_status=?, due_date=?, priority=?, assigned_to=?, internal_notes=?, updated_at=? WHERE id=?`,
    [d.name ?? existing.name, websiteId, d.status ?? existing.status, d.setup_payment_status ?? existing.setup_payment_status,
     d.due_date === undefined ? (existing as any).due_date ?? null : d.due_date,
     d.priority ?? (existing as any).priority ?? 'normal',
     d.assigned_to === undefined ? (existing as any).assigned_to ?? null : d.assigned_to,
     d.internal_notes === undefined ? (existing as any).internal_notes ?? null : d.internal_notes, now, id]);
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'PROJECT_OPERATIONS_UPDATED', 'PROJECT', id, { changed_fields: Object.keys(d) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, project: await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]) });
});

app.get('/api/admin/projects/:id/updates', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const project = await db.queryFirst<Project>('SELECT id FROM projects WHERE id = ?', [c.req.param('id')]);
  if (!project) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const updates = await db.query<ProjectUpdate>('SELECT * FROM project_updates WHERE project_id = ? ORDER BY created_at DESC LIMIT 100', [project.id]);
  return c.json({ updates });
});

app.post('/api/admin/projects/:id/updates', requireAdmin, async (c) => {
  const parse = CreateProjectUpdateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const project = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [c.req.param('id')]);
  if (!project) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const id = 'pupd-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute('INSERT INTO project_updates (id, project_id, client_id, author_user_id, message, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, project.id, project.client_id, c.get('user').id, parse.data.message, parse.data.visibility, now]);
  await logAuditEvent(db, c.get('user').id, project.client_id, 'PROJECT_UPDATE_POSTED', 'PROJECT', project.id, { update_id: id, visibility: parse.data.visibility }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, update: await db.queryFirst<ProjectUpdate>('SELECT * FROM project_updates WHERE id = ?', [id]) }, 201);
});

app.get('/api/portal/project-updates', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ updates: [] });
  const db = getDb(c.env?.DB);
  const updates = await db.query<ProjectUpdate & { project_name: string }>(
    `SELECT u.id,u.project_id,u.client_id,u.author_user_id,u.message,u.visibility,u.created_at,p.name AS project_name
     FROM project_updates u JOIN projects p ON p.id=u.project_id
     WHERE u.client_id=? AND u.visibility='client' ORDER BY u.created_at DESC LIMIT 100`, [user.client_id]);
  return c.json({ updates });
});

app.get('/api/portal/projects', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ projects: [] });
  }

  const projects = await db.query<Project>('SELECT id, client_id, website_id, name, status, setup_payment_status, due_date, priority, created_at, updated_at FROM projects WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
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
  const parse = CreatePaymentSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const d = parse.data;
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [d.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  if (d.project_id) {
    const project = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ? AND client_id = ?', [d.project_id, d.client_id]);
    if (!project) return c.json({ error: 'Validation Error', message: 'Project does not belong to the selected client.' }, 400);
  }
  const id = 'pay-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO payments (id, client_id, project_id, amount_cents, currency, payment_type, status, whop_transaction_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, d.client_id, d.project_id || null, d.amount_cents, d.currency.toUpperCase(), d.payment_type, d.status, d.whop_transaction_id || null, now, now]
  );
  const payment = await db.queryFirst<Payment>('SELECT * FROM payments WHERE id = ?', [id]);
  await logAuditEvent(db, c.get('user').id, d.client_id, 'PAYMENT_RECORDED', 'PAYMENT', id, { amount_cents: d.amount_cents, currency: d.currency, payment_type: d.payment_type }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, payment }, 201);
});

app.get('/api/portal/payments', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ payments: [] });
  }

  const payments = await db.query<Payment>('SELECT * FROM payments WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ payments });
});

/**
 * Whop Webhook Listener (Payment success & subscription events)
 */
app.post('/api/webhooks/whop', (c) => {
  return c.json({
    error: 'Webhook Disabled',
    message: 'Payment provider webhook processing is disabled until signature verification is configured.'
  }, 503);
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
  const parse = UpdateClientRequestSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Client request not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE client_requests SET status = COALESCE(?, status), agency_response = COALESCE(?, agency_response), updated_at = ? WHERE id = ?',
    [parse.data.status ?? null, parse.data.agency_response ?? null, now, id]
  );
  const updated = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'CLIENT_REQUEST_UPDATED', 'CLIENT_REQUEST', id, parse.data, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, request: updated });
});

app.get('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ requests: [] });
  }

  const requests = await db.query<ClientRequest>('SELECT * FROM client_requests WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ requests });
});

app.post('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) {
    return c.json({ error: 'Forbidden', message: 'Only a linked client account can submit a client request.' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateClientRequestSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);

  const db = getDb(c.env?.DB);
  if (parse.data.website_id) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [parse.data.website_id, user.client_id]);
    if (!website) return c.json({ error: 'Not Found', message: 'The selected website was not found in your account.' }, 404);
  }
  const id = 'req-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO client_requests (id, client_id, website_id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, user.client_id, parse.data.website_id || null, parse.data.title, parse.data.description, 'submitted', now, now]
  );
  const request = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  await logAuditEvent(db, user.id, user.client_id, 'CLIENT_REQUEST_SUBMITTED', 'CLIENT_REQUEST', id, null, c.req.header('cf-connecting-ip') || null);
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
  if (typeof body.client_id !== 'string' || typeof body.website_id !== 'string') {
    return c.json({ error: 'Validation Error', message: 'Client ID and website ID are required.' }, 400);
  }
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [body.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [body.website_id, body.client_id]);
  if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  const existing = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE website_id = ?', [body.website_id]);
  if (existing) return c.json({ error: 'Conflict', message: 'A handover record already exists for this website.' }, 409);
  const id = 'hand-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO website_handovers (id, client_id, website_id, domain_ownership_info, handover_status, export_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, body.client_id, body.website_id, typeof body.domain_ownership_info === 'string' ? body.domain_ownership_info.slice(0, 500) : 'Website ownership and DNS handover', 'active', null, now, now]
  );
  const handover = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE id = ?', [id]);
  return c.json({ success: true, handover }, 201);
});

app.get('/api/portal/website-handovers', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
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
    c.req.header('cf-connecting-ip') || null
  );

  return c.json({ success: true, message: 'Website ownership transfer / code export requested successfully. Agency admin will review within 24 hours.' });
});



// ----------------------------------------------------
// Stage 3: Service catalogue, client assignments and lifecycle
// ----------------------------------------------------

app.get('/api/admin/services', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const services = await db.query<Service>('SELECT * FROM services ORDER BY is_active DESC, name ASC');
  return c.json({ services });
});

app.post('/api/admin/services', requireAdmin, async (c) => {
  const parsed = CreateServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const d = parsed.data;
  const id = 'svc-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO services (id, name, description, category, pricing_model, base_price_cents, currency, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, d.name, d.description || null, d.category, d.pricing_model, d.base_price_cents, d.currency, d.is_active ? 1 : 0, now, now]
  );
  await logAuditEvent(db, c.get('user').id, null, 'SERVICE_CREATED', 'SERVICE', id, { name: d.name }, c.req.header('cf-connecting-ip') || null);
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [id]);
  return c.json({ success: true, service }, 201);
});

app.put('/api/admin/services/:id', requireAdmin, async (c) => {
  const parsed = UpdateServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [c.req.param('id')]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Service not found.' }, 404);
  const d = parsed.data;
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE services SET name = ?, description = ?, category = ?, pricing_model = ?, base_price_cents = ?, currency = ?, is_active = ?, updated_at = ? WHERE id = ?',
    [d.name ?? existing.name, d.description === undefined ? existing.description : d.description, d.category ?? existing.category, d.pricing_model ?? existing.pricing_model, d.base_price_cents ?? existing.base_price_cents, d.currency ?? existing.currency, d.is_active === undefined ? existing.is_active : (d.is_active ? 1 : 0), now, existing.id]
  );
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [existing.id]);
  return c.json({ success: true, service });
});

app.get('/api/admin/clients/:id/services', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [c.req.param('id')]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const services = await db.query<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.client_id = ? ORDER BY cs.created_at DESC',
    [client.id]
  );
  return c.json({ client_services: services });
});

app.post('/api/admin/clients/:id/services', requireAdmin, async (c) => {
  const parsed = AssignClientServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const clientId = c.req.param('id') || '';
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const d = parsed.data;
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ? AND is_active = 1', [d.service_id]);
  if (!service) return c.json({ error: 'Not Found', message: 'Active service not found.' }, 404);
  const existing = await db.queryFirst<ClientService>('SELECT * FROM client_services WHERE client_id = ? AND service_id = ?', [clientId, d.service_id]);
  if (existing) return c.json({ error: 'Conflict', message: 'This service is already assigned to this client. Update the existing assignment instead.' }, 409);
  const id = 'cservice-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO client_services (id, client_id, service_id, status, agreed_price_cents, billing_frequency, start_date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, clientId, d.service_id, 'active', d.agreed_price_cents, d.billing_frequency, d.start_date || now.slice(0, 10), d.notes || null, now, now]
  );
  await logAuditEvent(db, c.get('user').id, clientId, 'CLIENT_SERVICE_ASSIGNED', 'CLIENT_SERVICE', id, { service_id: d.service_id, agreed_price_cents: d.agreed_price_cents }, c.req.header('cf-connecting-ip') || null);
  const assignment = await db.queryFirst<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.id = ?', [id]
  );
  return c.json({ success: true, client_service: assignment }, 201);
});

app.put('/api/admin/client-services/:id', requireAdmin, async (c) => {
  const parsed = UpdateClientServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<ClientService>('SELECT * FROM client_services WHERE id = ?', [c.req.param('id')]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Client service assignment not found.' }, 404);
  const d = parsed.data;
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE client_services SET status = ?, agreed_price_cents = ?, billing_frequency = ?, notes = ?, updated_at = ? WHERE id = ?',
    [d.status ?? existing.status, d.agreed_price_cents ?? existing.agreed_price_cents, d.billing_frequency ?? existing.billing_frequency, d.notes ?? existing.notes ?? null, now, existing.id]
  );
  const updated = await db.queryFirst<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.id = ?', [existing.id]
  );
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'CLIENT_SERVICE_UPDATED', 'CLIENT_SERVICE', existing.id, d, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, client_service: updated });
});

app.patch('/api/admin/clients/:id/status', requireAdmin, async (c) => {
  const parsed = UpdateClientStatusSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const id = c.req.param('id') || '';
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute('UPDATE clients SET status = ?, updated_at = ? WHERE id = ?', [parsed.data.status, now, id]);
  await logAuditEvent(db, c.get('user').id, id, 'CLIENT_STATUS_UPDATED', 'CLIENT', id, { from: client.status, to: parsed.data.status }, c.req.header('cf-connecting-ip') || null);
  const updated = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [id]);
  return c.json({ success: true, client: updated });
});

app.get('/api/portal/my-services', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden', message: 'Client account required.' }, 403);
  const db = getDb(c.env?.DB);
  const services = await db.query<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.description AS service_description, s.category AS service_category, s.pricing_model FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.client_id = ? ORDER BY cs.created_at DESC',
    [user.client_id]
  );
  return c.json({ client_services: services });
});


// Website preview and client approval are part of the existing website record.
app.put('/api/admin/websites/:id/preview', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const previewUrl = typeof body.preview_url === 'string' ? body.preview_url.trim() : '';
  if (previewUrl && (!/^https?:\/\//i.test(previewUrl) || previewUrl.length > 2048)) {
    return c.json({ error: 'Validation Error', message: 'Enter a valid http or https preview URL.' }, 400);
  }
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute(
    "UPDATE websites SET preview_url = ?, approval_status = ?, approved_at = NULL, updated_at = ? WHERE id = ?",
    [previewUrl || null, previewUrl ? 'review' : 'not_ready', now, website.id]
  );
  await logAuditEvent(db, c.get('user').id, website.client_id, 'WEBSITE_PREVIEW_UPDATED', 'WEBSITE', website.id, { preview_url_set: Boolean(previewUrl) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, website: await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website.id]) });
});

app.post('/api/portal/websites/:id/approve', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden' }, 403);
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>("SELECT * FROM websites WHERE id = ? AND client_id = ?", [c.req.param('id'), user.client_id]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (!website.preview_url || website.approval_status !== 'review') {
    return c.json({ error: 'Conflict', message: 'This website is not currently waiting for your approval.' }, 409);
  }
  const now = new Date().toISOString();
  await db.execute("UPDATE websites SET approval_status = 'approved', status = 'active', approved_at = ?, updated_at = ? WHERE id = ?", [now, now, website.id]);
  await logAuditEvent(db, user.id, user.client_id, 'WEBSITE_PREVIEW_APPROVED', 'WEBSITE', website.id, null, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, website: await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website.id]) });
});


// ----------------------------------------------------
// Stage 7: Tenant website editor, media and domain provisioning
// ----------------------------------------------------
function parseWebsiteContent(raw: string): any {
  try { const value = JSON.parse(raw || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
function boundedText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
app.get('/api/portal/websites/:id/content', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(db, user.id, user.client_id, 'TENANT_ISOLATION_VIOLATION_BLOCKED', 'WEBSITE_CONTENT', website.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }
  return c.json({ content: parseWebsiteContent(website.config_json) });
});
app.put('/api/portal/websites/:id/content', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(db, user.id, user.client_id, 'TENANT_ISOLATION_VIOLATION_BLOCKED', 'WEBSITE_CONTENT', website.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const current = parseWebsiteContent(website.config_json);
  const content = body && typeof body === 'object' && body.content && typeof body.content === 'object' ? body.content : body;
  const next = { ...current };
  const fields = ['business_name','tagline','intro','about','phone','email','address'];
  for (const field of fields) next[field] = boundedText(content[field], field === 'about' || field === 'intro' ? 3000 : 240);
  if (Array.isArray(content.services)) {
    if (content.services.length > 20) return c.json({ error: 'Validation Error', message: 'A website can have up to 20 services.' }, 400);
    next.services = content.services.map((item: any) => ({ name: boundedText(item?.name,100), description: boundedText(item?.description,600), price: boundedText(item?.price,100) })).filter((item: any) => item.name);
  }
  if (user.role === 'admin') {
    if (typeof content.primary_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(content.primary_color)) next.primary_color = content.primary_color;
    if (content.hero_asset_id === null || typeof content.hero_asset_id === 'string') {
      if (content.hero_asset_id) {
        const asset = await db.queryFirst('SELECT id FROM website_assets WHERE id = ? AND website_id = ? AND client_id = ?', [content.hero_asset_id, website.id, website.client_id]);
        if (!asset) return c.json({ error: 'Validation Error', message: 'Image does not belong to this website.' }, 400);
      }
      next.hero_asset_id = content.hero_asset_id;
    }
  }
  const now = new Date().toISOString();
  await db.execute('UPDATE websites SET config_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(next), now, website.id]);
  await logAuditEvent(db, user.id, website.client_id, 'WEBSITE_CONTENT_UPDATED', 'WEBSITE', website.id, { fields: fields.filter(f => content[f] !== undefined) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, content: next, updated_at: now });
});
app.post('/api/admin/websites/:id/assets', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const dataUrl = typeof body.data_url === 'string' ? body.data_url : '';
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|avif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return c.json({ error: 'Validation Error', message: 'Upload a JPG, PNG, WebP or AVIF image.' }, 400);
  const binary = atob(match[2]); const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) return c.json({ error: 'Validation Error', message: 'Images must be smaller than 5 MB.' }, 400);
  const id = 'asset-' + crypto.randomUUID(); const fileName = boundedText(body.file_name,160) || 'website-image';
  const storage = c.env?.STORAGE; let objectKey: string | null = null; let dataBase64: string | null = null;
  if (storage && typeof storage.put === 'function') {
    objectKey = `${website.client_id}/${website.id}/${id}`;
    await storage.put(objectKey, bytes, { httpMetadata: { contentType: match[1] } });
  } else {
    if (bytes.byteLength > 600 * 1024) return c.json({ error: 'Storage Not Configured', message: 'Connect the R2 STORAGE binding to upload images larger than 600 KB.' }, 413);
    dataBase64 = match[2];
  }
  const now = new Date().toISOString();
  await db.execute('INSERT INTO website_assets (id, website_id, client_id, file_name, content_type, byte_size, object_key, data_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id,website.id,website.client_id,fileName,match[1],bytes.byteLength,objectKey,dataBase64,now]);
  await logAuditEvent(db,c.get('user').id,website.client_id,'WEBSITE_ASSET_UPLOADED','WEBSITE_ASSET',id,{content_type:match[1],byte_size:bytes.byteLength},c.req.header('cf-connecting-ip')||null);
  return c.json({ success:true, asset:{ id,file_name:fileName,content_type:match[1],byte_size:bytes.byteLength,url:`/media/${id}` } },201);
});

app.post('/api/admin/domains/:id/provision', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const domain = await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [c.req.param('id')]);
  if (!domain) return c.json({ error: 'Not Found', message: 'Domain request not found.' }, 404);

  const token = c.env?.CF_API_TOKEN;
  const zoneId = c.env?.CF_SAAS_ZONE_ID;
  const origin = (c.env?.CF_SAAS_ORIGIN || '').trim().toLowerCase();
  const workerName = 'novel-web-agency';
  if (!token || !zoneId || !origin) {
    const instructions = {
      state: 'configuration_required',
      message: 'Configure a dedicated Cloudflare for SaaS zone and its fallback hostname before provisioning customer domains.',
      required: ['CF_API_TOKEN', 'CF_SAAS_ZONE_ID', 'CF_SAAS_ORIGIN']
    };
    await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]);
    return c.json({ error: 'Configuration Required', instructions }, 409);
  }

  const cf = async (path: string, method = 'GET', body?: any) => {
    const response = await fetch('https://api.cloudflare.com/client/v4' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    const result: any = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
      const detail = Array.isArray(result.errors) ? result.errors.map((item: any) => item.message).join('; ') : 'Cloudflare API request failed.';
      throw new Error(detail);
    }
    return result.result;
  };

  try {
    // The SaaS fallback hostname must be a proxied originless AAAA record.
    const dnsRows = await cf('/zones/' + encodeURIComponent(zoneId) + '/dns_records?type=AAAA&name=' + encodeURIComponent(origin));
    if (!Array.isArray(dnsRows) || dnsRows.length === 0) {
      await cf('/zones/' + encodeURIComponent(zoneId) + '/dns_records', 'POST', {
        type: 'AAAA', name: origin, content: '100::', proxied: true, ttl: 1
      });
    } else if (dnsRows[0].content !== '100::' || dnsRows[0].proxied !== true) {
      return c.json({ error: 'Fallback DNS Conflict', message: 'The configured SaaS fallback hostname already has a different DNS record. Use a dedicated hostname with a proxied AAAA record pointing to 100::; existing records were not changed.' }, 409);
    }

    await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames/fallback_origin', 'PUT', { origin });
    const fallbackState = await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames/fallback_origin');
    if (fallbackState?.status !== 'active') {
      const instructions = { state: fallbackState?.status || 'pending', fallback_origin: origin, errors: fallbackState?.errors || [], message: 'Cloudflare is still activating the SaaS fallback origin. Retry domain provisioning after its status becomes active.' };
      await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]);
      return c.json({ error: 'Fallback Origin Not Ready', instructions }, 409);
    }

    // Route all hostnames in the dedicated SaaS zone through this Worker.
    const routes = await cf('/zones/' + encodeURIComponent(zoneId) + '/workers/routes');
    const wildcard = Array.isArray(routes) ? routes.find((route: any) => route.pattern === '*/*') : null;
    if (wildcard && wildcard.script !== workerName) {
      return c.json({ error: 'Worker Route Conflict', message: 'The dedicated SaaS zone already has a wildcard Worker route assigned to another script. No existing route was replaced.' }, 409);
    }
    if (!wildcard) {
      await cf('/zones/' + encodeURIComponent(zoneId) + '/workers/routes', 'POST', { pattern: '*/*', script: workerName });
    }

    const hostname = await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames', 'POST', {
      hostname: domain.domain_name,
      ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
      custom_metadata: { website_id: domain.website_id, client_id: domain.client_id }
    });
    if (!hostname?.id) throw new Error('Cloudflare did not return a custom hostname ID.');

    const records = [
      { type: 'CNAME', name: domain.domain_name, content: origin, proxied: true },
      ...(hostname.ownership_verification ? [{ type: 'TXT', name: hostname.ownership_verification.name, content: hostname.ownership_verification.value, proxied: false }] : [])
    ];
    const instructions = {
      state: hostname.status,
      fallback_origin: origin,
      records,
      ssl_validation: hostname.ssl?.validation_records || [],
      message: 'Add the listed DNS records at the customer domain provider. Cloudflare will activate the hostname and TLS certificate after validation. The SaaS zone wildcard route sends customer traffic to this Worker.'
    };
    await db.execute(
      'UPDATE domains SET cf_custom_hostname_id = ?, cf_ssl_status = ?, status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?',
      [hostname.id, hostname.ssl?.status || 'pending_validation', 'dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]
    );
    await logAuditEvent(db, c.get('user').id, domain.client_id, 'DOMAIN_CLOUDFLARE_PROVISION_REQUESTED', 'DOMAIN', domain.id, { hostname: domain.domain_name, cloudflare_hostname_id: hostname.id }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, domain: await db.queryFirst('SELECT * FROM domains WHERE id = ?', [domain.id]), instructions });
  } catch (error: any) {
    const message = String(error?.message || 'Cloudflare domain provisioning failed.');
    await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['failed', JSON.stringify({ state: 'failed', message }), new Date().toISOString(), domain.id]);
    return c.json({ error: 'Cloudflare Provisioning Failed', message }, 502);
  }
});


// Publish an approved website to its stable public URL.
app.post('/api/admin/websites/:id/publish', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute("UPDATE websites SET status = 'active', updated_at = ? WHERE id = ?", [now, website.id]);
  await logAuditEvent(db, c.get('user').id, website.client_id, 'WEBSITE_PUBLISHED', 'WEBSITE', website.id, { slug: website.slug }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, website: await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website.id]), public_url: '/site/' + website.slug });
});

app.post('/api/public/websites/:id/enquiries', async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>("SELECT * FROM websites WHERE id = ? AND status = 'active'", [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  if (boundedText(body.website_url, 200)) return c.json({ success: true });
  const name = boundedText(body.name, 100);
  const phone = boundedText(body.phone, 50);
  const email = boundedText(body.email, 180).toLowerCase();
  const service = boundedText(body.service, 120);
  const message = boundedText(body.message, 2000);
  if (!name || !phone || message.length < 8 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return c.json({ error: 'Validation Error', message: 'Enter your name, phone and a message of at least 8 characters.' }, 400);
  }
  const ip = c.req.header('cf-connecting-ip') || 'unknown';
  const limitKey = 'public_enquiry:' + hashToken(ip + ':' + website.id).slice(0, 48);
  const now = Date.now();
  const limit = await checkRateLimit(db, 'public_enquiry', limitKey, 6, 60 * 60 * 1000, { secret: c.env?.RATE_LIMIT_SECRET, isProduction: isProductionEnv(c) });
  if (!limit.allowed) return c.json({ error: 'Too Many Requests', message: 'Please wait before sending another enquiry.' }, 429);
  const id = 'enq-' + crypto.randomUUID();
  await db.execute('INSERT INTO website_enquiries (id, client_id, website_id, name, email, phone, service, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, website.client_id, website.id, name, email || null, phone, service || null, message, new Date(now).toISOString()]);
  return c.json({ success: true, message: 'Your enquiry has been sent.' }, 201);
});

app.get('/api/portal/websites/:id/enquiries', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  return c.json({ enquiries: await db.query('SELECT id,name,email,phone,service,message,status,created_at FROM website_enquiries WHERE website_id = ? AND client_id = ? ORDER BY created_at DESC LIMIT 100', [website.id, website.client_id]) });
});


app.post('/api/admin/domains/:id/refresh', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const domain = await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [c.req.param('id')]);
  if (!domain) return c.json({ error: 'Not Found', message: 'Domain request not found.' }, 404);
  if (!domain.cf_custom_hostname_id || !c.env?.CF_API_TOKEN || !c.env?.CF_SAAS_ZONE_ID) {
    return c.json({ error: 'Not Ready', message: 'Cloudflare hostname provisioning has not been configured for this domain.' }, 409);
  }
  const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(c.env.CF_SAAS_ZONE_ID)}/custom_hostnames/${encodeURIComponent(domain.cf_custom_hostname_id)}`, {
    headers: { Authorization: `Bearer ${c.env.CF_API_TOKEN}` }
  });
  const result: any = await response.json().catch(() => ({}));
  if (!response.ok || !result.success || !result.result) return c.json({ error: 'Cloudflare Lookup Failed', message: 'Could not refresh the domain status.' }, 502);
  const item = result.result;
  const active = item.status === 'active' && item.ssl?.status === 'active';
  const now = new Date().toISOString();
  await db.execute('UPDATE domains SET status = ?, cf_ssl_status = ?, dns_instructions_json = ?, last_checked_at = ?, updated_at = ? WHERE id = ?', [
    active ? 'active' : 'dns_verification', item.ssl?.status || item.status || 'pending',
    JSON.stringify({ state: item.status, ssl_status: item.ssl?.status, validation_records: item.ssl?.validation_records || [], ownership_verification: item.ownership_verification || null, verification_errors: item.verification_errors || [] }),
    now, now, domain.id
  ]);
  return c.json({ success: true, status: active ? 'active' : 'dns_verification', ssl_status: item.ssl?.status || item.status });
});


/* ----------------------------------------------------
 * Contract management — versioned master and immutable client snapshots
 * ---------------------------------------------------- */
const DEFAULT_CONTRACT_BODY = `WEBSITE DESIGN, DEVELOPMENT & MAINTENANCE AGREEMENT

1. PARTIES
Service Provider: Novel Web Agency
Agency legal name: [AGENCY LEGAL NAME]
Agency address: [AGENCY ADDRESS]
Agency email: [AGENCY EMAIL]
Client legal name: [CLIENT FULL NAME]
Business name: [CLIENT BUSINESS NAME]
Client address: [CLIENT ADDRESS]
Client email: [CLIENT EMAIL]
Effective date: [DATE]

2. SERVICES AND SCOPE
The Service Provider will provide only the website design, development, publishing and maintenance services expressly listed in the Project Scope.

3. FEES AND PAYMENT
Initial setup fee: USD $499.
Monthly maintenance: USD $149 per month.
The setup fee is due before development begins. Monthly maintenance begins after publication and Client approval. Additional work requires written approval and may incur additional fees.

4. TIMELINE
Work begins after signature, confirmed setup payment and receipt of required materials. Estimated delivery: [DELIVERY DATE]. Client delays and third-party dependencies may extend this estimate.

5. CLIENT RESPONSIBILITIES
The Client will provide accurate business information, lawful content and images, timely feedback, and required access.

6. REVISIONS AND APPROVAL
Included revision rounds: [NUMBER]. Revisions must remain within the agreed scope. New features require a written change agreement. Client approval is required before publication.

7. OWNERSHIP AND HANDOVER
After all amounts due are paid, the Client owns the final custom website materials specifically created and paid for, excluding third-party materials, pre-existing tools and reusable components. Client-supplied content remains Client property. Domain ownership should remain with the Client wherever practicable. The Service Provider will provide the agreed handover after completion and payment.

8. HOSTING AND MAINTENANCE
Maintenance includes only the routine updates, reasonable content corrections and troubleshooting specified in the scope. Domain registration, premium licenses, third-party services and external costs are excluded unless listed. Uninterrupted availability is not guaranteed.

9. THIRD-PARTY SERVICES AND RESULTS
Third-party services remain subject to their own terms and availability. No search ranking, traffic, lead, sales or revenue outcome is guaranteed unless expressly agreed in writing.

10. CONFIDENTIALITY
Each Party will reasonably protect confidential information received during this engagement and use it only for this Agreement.

11. CANCELLATION AND REFUNDS
Either Party may request termination by written notice. Client remains responsible for work performed and approved expenses. Refunds are assessed according to work completed, applicable law and mandatory consumer rights. Outstanding amounts remain payable.

12. LIMITATION OF LIABILITY
To the extent permitted by law, neither Party is liable for indirect or consequential losses. Nothing excludes liability that cannot legally be excluded.

13. GOVERNING LAW AND DISPUTES
The Parties will first attempt good-faith resolution. Governing law and venue: [COUNTRY / STATE / JURISDICTION].

14. ELECTRONIC SIGNATURES
The Parties agree to electronic signing. This Agreement takes effect when both required signers have completed signing, subject to applicable law.

15. ENTIRE AGREEMENT
This Agreement and the Project Scope form the entire agreement. Changes must be recorded in writing and accepted by both Parties.

PROJECT SCOPE
Project: [PROJECT NAME]
Website type: [WEBSITE TYPE]
Deliverables: [DELIVERABLES]
Exclusions: [EXCLUSIONS]
Start date: [START DATE]
Delivery date: [DELIVERY DATE]
Revision rounds: [NUMBER]
Setup fee: [SETUP FEE]
Monthly maintenance: [MONTHLY FEE]
Additional terms: [ADDITIONAL TERMS]

SIGNATURES
SERVICE PROVIDER — Novel Web Agency
Authorized representative: [AGENCY REPRESENTATIVE]
CLIENT
Full legal name: [CLIENT FULL NAME]
Authorized representative: [CLIENT REPRESENTATIVE]`;

function contractHtml(title: string, body: string) {
  const escape = (v: string) => v.replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch] as string));
  return '<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;color:#17212b;font-size:12pt;line-height:1.55;margin:48px}h1{font-size:20pt}pre{white-space:pre-wrap;font:inherit;overflow-wrap:anywhere}</style></head><body><h1>'+escape(title)+'</h1><pre>'+escape(body)+'</pre></body></html>';
}
function contractStatus(status: string) {
  const s=(status||'').toLowerCase();
  if (s==='completed') return 'completed';
  if (s==='declined' || s==='canceled' || s==='cancelled') return 'declined';
  if (s==='expired') return 'expired';
  if (s==='pending' || s==='in_progress') return 'partially_signed';
  if (s==='sent' || s==='viewed' || s==='bounced') return s;
  return 'sent';
}
async function getContractForUser(db: ReturnType<typeof getDb>, id: string, user: User) {
  const row=await db.queryFirst<any>('SELECT * FROM client_contracts WHERE id = ?', [id]);
  if (!row) return null;
  if (user.role==='client' && row.client_id!==user.client_id) return null;
  return row;
}

app.get('/api/contracts/template', requireAdmin, async (c) => {
  const db=getDb(c.env?.DB);
  let template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?', ['contract-master']);
  if (!template) {
    const now=new Date().toISOString();
    await db.execute('INSERT INTO contract_templates (id,title,body,version,updated_by,updated_at) VALUES (?,?,?,?,?,?)',
      ['contract-master', 'Website Design, Development & Maintenance Agreement', DEFAULT_CONTRACT_BODY, 1, c.get('user').id, now]);
    template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?', ['contract-master']);
    await db.execute('INSERT OR IGNORE INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)', ['contract-version-1','contract-master',1,template.title,template.body,c.get('user').id,now]);
  }
  const draft=await db.queryFirst<any>('SELECT * FROM contract_template_drafts WHERE id = ?', ['contract-master']);
  const versions=await db.query<any>('SELECT version,title,updated_by,created_at FROM contract_template_versions WHERE template_id = ? ORDER BY version DESC LIMIT 30',['contract-master']);
  return c.json({template,draft:draft||null,versions});
});

app.put('/api/contracts/template', requireAdmin, async (c) => {
  const body=await c.req.json().catch(()=>({}));
  const title=boundedText(body.title,160) || 'Service Agreement';
  const text=typeof body.body==='string' ? body.body : '';
  if (text.trim().length<100 || text.length>60000) return c.json({error:'Validation Error',message:'Contract text must be between 100 and 60,000 characters.'},400);
  const db=getDb(c.env?.DB); const now=new Date().toISOString();
  await db.execute('INSERT INTO contract_template_drafts (id,title,body,updated_by,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,updated_by=excluded.updated_by,updated_at=excluded.updated_at',
    ['contract-master',title,text,c.get('user').id,now]);
  await logAuditEvent(db,c.get('user').id,null,'CONTRACT_TEMPLATE_DRAFT_SAVED','CONTRACT_TEMPLATE','contract-master',null,c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,draft:{id:'contract-master',title,body:text,updated_at:now}});
});

app.post('/api/contracts/template/publish', requireAdmin, async (c) => {
  const db=getDb(c.env?.DB); const draft=await db.queryFirst<any>('SELECT * FROM contract_template_drafts WHERE id = ?',['contract-master']);
  if (!draft) return c.json({error:'Not Found',message:'Save a contract draft before publishing.'},409);
  const current=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
  const version=(current?.version||0)+1; const now=new Date().toISOString();
  await db.execute('UPDATE contract_templates SET title=?,body=?,version=?,updated_by=?,updated_at=? WHERE id=?',[draft.title,draft.body,version,c.get('user').id,now,'contract-master']);
  await db.execute('INSERT INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)',['contract-version-'+version,'contract-master',version,draft.title,draft.body,c.get('user').id,now]);
  await db.execute('DELETE FROM contract_template_drafts WHERE id = ?',['contract-master']);
  await logAuditEvent(db,c.get('user').id,null,'CONTRACT_TEMPLATE_PUBLISHED','CONTRACT_TEMPLATE','contract-master',{version},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,template:{id:'contract-master',title:draft.title,body:draft.body,version,updated_at:now}});
});

app.get('/api/contracts', requireAuth, async (c) => {
  const user=c.get('user'); const db=getDb(c.env?.DB);
  const rows=user.role==='admin'
    ? await db.query<any>('SELECT cc.*, cl.name AS client_name, cl.company AS client_company, cl.contact_email FROM client_contracts cc JOIN clients cl ON cl.id=cc.client_id ORDER BY cc.created_at DESC LIMIT 200')
    : await db.query<any>('SELECT * FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 100',[user.client_id]);
  return c.json({contracts:rows});
});

app.post('/api/contracts', requireAdmin, async (c) => {
  const body=await c.req.json().catch(()=>({}));
  const clientId=boundedText(body.client_id,100);
  if (!clientId) return c.json({error:'Validation Error',message:'Select a client.'},400);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ? AND status = ?', [clientId,'active']);
  if (!client) return c.json({error:'Not Found',message:'Active client not found.'},404);
  const adminEmail=(c.env?.ADMIN_EMAIL || (typeof process!=='undefined'?process.env?.ADMIN_EMAIL:undefined) || 'aziza.nasir.v@gmail.com').trim().toLowerCase();
  const adminName='Novel Web Agency';
  if (!adminEmail) return c.json({error:'Configuration Required',message:'ADMIN_EMAIL must be configured before sending contracts.'},503);
  const apiKey=c.env?.SIGNWELL_API_KEY || (typeof process!=='undefined'?process.env?.SIGNWELL_API_KEY:undefined);
  if (!apiKey) return c.json({error:'Configuration Required',message:'SIGNWELL_API_KEY is not configured on this Worker.'},503);
  let template=await db.queryFirst<any>('SELECT * FROM contract_templates ORDER BY updated_at DESC LIMIT 1');
  if (!template) {
    const now=new Date().toISOString();
    await db.execute('INSERT INTO contract_templates (id,title,body,version,updated_by,updated_at) VALUES (?,?,?,?,?,?)',
      ['contract-master','Website Design, Development & Maintenance Agreement',DEFAULT_CONTRACT_BODY,1,c.get('user').id,now]);
    template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
    await db.execute('INSERT OR IGNORE INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)',['contract-version-1','contract-master',1,template.title,template.body,c.get('user').id,now]);
  }
  const id='contract-'+crypto.randomUUID(); const now=new Date().toISOString();
  const title=template.title+' — '+(client.company||client.name);
  const issuedBody=template.body
    .replaceAll('[CLIENT FULL NAME]',client.name)
    .replaceAll('[CLIENT BUSINESS NAME]',client.company||client.name)
    .replaceAll('[CLIENT EMAIL]',client.contact_email)
    .replaceAll('[AGENCY EMAIL]',adminEmail)
    .replaceAll('[DATE]',new Date().toISOString().slice(0,10));
  const html=contractHtml(title,issuedBody);
  const base64=btoa(unescape(encodeURIComponent(html)));
  const response=await fetch('https://www.signwell.com/api/v1/documents', {
    method:'POST',
    headers:{'X-Api-Key':apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({
      test_mode:false,
      name:title,
      subject:'Please review and sign your service agreement',
      message:'Please review the attached service agreement and complete your electronic signature.',
      files:[{name:'service-agreement.html',file_base64:base64}],
      recipients:[
        {id:'1',placeholder_name:'Agency',name:adminName,email:adminEmail},
        {id:'2',placeholder_name:'Client',name:client.name,email:client.contact_email}
      ],
      draft:false,
      with_signature_page:true,
      embedded_signing:true,
      embedded_signing_notifications:true,
      apply_signing_order:false,
      reminders:true,
      metadata:{nexus_contract_id:id,client_id:client.id,template_version:String(template.version)}
    })
  });
  const result:any=await response.json().catch(()=>({}));
  if (!response.ok || !result.id) {
    console.error('[SIGNWELL_CREATE_FAILED]',response.status,result);
    return c.json({error:'SignWell Error',message:'SignWell could not create the signature request. Check the API key, account quota and SignWell response.'},502);
  }
  const recipients=Array.isArray(result.recipients)?result.recipients:[];
  const agency=recipients.find((r:any)=>String(r.id)==='1')||recipients[0];
  const customer=recipients.find((r:any)=>String(r.id)==='2')||recipients[1];
  await db.execute('INSERT INTO client_contracts (id,client_id,template_version,title,body_snapshot,status,signwell_document_id,agency_signing_url,client_signing_url,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [id,client.id,template.version,title,issuedBody,'sent',result.id,agency?.signing_url||agency?.embedded_signing_url||null,customer?.signing_url||customer?.embedded_signing_url||null,c.get('user').id,now,now]);
  await logAuditEvent(db,c.get('user').id,client.id,'CONTRACT_SENT','CONTRACT',id,{signwell_document_id:result.id,template_version:template.version},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,contract_id:id,signwell_document_id:result.id,status:'sent',agency_signing_url:agency?.signing_url||agency?.embedded_signing_url||null},201);
});

app.get('/api/contracts/:id', requireAuth, async (c) => {
  const row=await getContractForUser(getDb(c.env?.DB),c.req.param('id'),c.get('user'));
  if (!row) return c.json({error:'Not Found',message:'Contract not found.'},404);
  return c.json({contract:row});
});

app.post('/api/contracts/:id/refresh', requireAuth, async (c) => {
  const db=getDb(c.env?.DB); const row=await getContractForUser(db,c.req.param('id'),c.get('user'));
  if (!row) return c.json({error:'Not Found',message:'Contract not found.'},404);
  const apiKey=c.env?.SIGNWELL_API_KEY || (typeof process!=='undefined'?process.env?.SIGNWELL_API_KEY:undefined);
  if (!apiKey || !row.signwell_document_id) return c.json({error:'Not Ready',message:'SignWell document is not configured.'},409);
  const response=await fetch('https://www.signwell.com/api/v1/documents/'+encodeURIComponent(row.signwell_document_id),{headers:{'X-Api-Key':apiKey}});
  const data:any=await response.json().catch(()=>({}));
  if (!response.ok) return c.json({error:'SignWell Error',message:'Could not refresh document status.'},502);
  const status=contractStatus(data.status||data.state);
  const now=new Date().toISOString();
  await db.execute('UPDATE client_contracts SET status=?,signed_at=CASE WHEN ? = \'completed\' THEN COALESCE(signed_at,?) ELSE signed_at END,updated_at=? WHERE id=?',
    [status,status,now,now,row.id]);
  if(status==='completed') await db.execute("UPDATE clients SET onboarding_stage='payment',updated_at=? WHERE id=? AND onboarding_stage IN ('contract','business_info')",[now,row.client_id]);
  return c.json({success:true,status});
});

app.get('/api/contracts/:id/pdf', requireAuth, async (c) => {
  const row=await getContractForUser(getDb(c.env?.DB),c.req.param('id'),c.get('user'));
  if (!row) return c.json({error:'Not Found',message:'Contract not found.'},404);
  if (row.status!=='completed') return c.json({error:'Not Ready',message:'The signed PDF is available after all required signers complete the agreement.'},409);
  const apiKey=c.env?.SIGNWELL_API_KEY || (typeof process!=='undefined'?process.env?.SIGNWELL_API_KEY:undefined);
  if (!apiKey || !row.signwell_document_id) return c.json({error:'Not Ready',message:'SignWell document is not configured.'},409);
  const response=await fetch('https://www.signwell.com/api/v1/documents/'+encodeURIComponent(row.signwell_document_id)+'/completed_pdf',{headers:{'X-Api-Key':apiKey}});
  if (!response.ok) return c.json({error:'SignWell Error',message:'Could not retrieve the completed contract PDF.'},502);
  return new Response(response.body,{status:200,headers:{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="signed-contract.pdf"','Cache-Control':'private, no-store'}});
});

app.post('/api/webhooks/signwell', async (c) => {
  const db=getDb(c.env?.DB);
  const webhookConfig=await db.queryFirst<any>('SELECT callback_url,webhook_id FROM contract_webhook_config WHERE id = ?',['signwell']);
  const event:any=await c.req.json().catch(()=>({}));
  const eventMeta=event.event||{};
  if(webhookConfig?.webhook_id) {
    const eventType=String(eventMeta.type||'');
    const eventTime=String(eventMeta.time||'');
    const suppliedHash=String(eventMeta.hash||'').toLowerCase();
    if(!eventType||!eventTime||!suppliedHash) return c.json({error:'Unauthorized'},401);
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(String(webhookConfig.webhook_id)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const signed=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(eventType+'@'+eventTime));
    const expectedHash=Array.from(new Uint8Array(signed),b=>b.toString(16).padStart(2,'0')).join('');
    if(expectedHash.length!==suppliedHash.length) return c.json({error:'Unauthorized'},401);
    let diff=0;for(let i=0;i<expectedHash.length;i++)diff|=expectedHash.charCodeAt(i)^suppliedHash.charCodeAt(i);
    if(diff!==0) return c.json({error:'Unauthorized'},401);
  } else {
    let expectedSecret='';
    try{expectedSecret=new URL(webhookConfig?.callback_url||'').searchParams.get('secret')||'';}catch{}
    const secret=c.env?.SIGNWELL_WEBHOOK_SECRET || expectedSecret;
    if (!secret || c.req.query('secret')!==secret) return c.json({error:'Unauthorized'},401);
  }
  const documentId=event.data?.object?.id || event.document?.id || event.document_id || event.id;
  if (!documentId) return c.json({received:true});
  const row=await db.queryFirst<any>('SELECT * FROM client_contracts WHERE signwell_document_id = ?',[String(documentId)]);
  if (!row) return c.json({received:true});
  const eventName=String(eventMeta.type||event.event_type||event.type||'').toLowerCase();
  const status=eventName.includes('completed')?'completed':eventName.includes('declined')||eventName.includes('canceled')?'declined':eventName.includes('expired')?'expired':eventName.includes('signed')||eventName.includes('in_progress')?'partially_signed':eventName.includes('viewed')?'viewed':row.status;
  const now=new Date().toISOString();
  await db.execute('UPDATE client_contracts SET status=?,signed_at=CASE WHEN ? = \'completed\' THEN COALESCE(signed_at,?) ELSE signed_at END,updated_at=? WHERE id=?',[status,status,now,now,row.id]);
  if(status==='completed') await db.execute("UPDATE clients SET onboarding_stage='payment',updated_at=? WHERE id=? AND onboarding_stage IN ('contract','business_info')",[now,row.client_id]);
  return c.json({received:true});
});


// ----------------------------------------------------
// Client onboarding coordinator: invitation -> profile -> contract -> payment -> dashboard
// ----------------------------------------------------
async function ensureSignWellWebhook(db: ReturnType<typeof getDb>, apiKey: string, appUrl: string) {
  const existing=await db.queryFirst<any>('SELECT * FROM contract_webhook_config WHERE id = ?',['signwell']);
  if (existing?.webhook_id) return;
  const secret=crypto.randomBytes(32).toString('hex');
  const callbackUrl=appUrl.replace(/\/+$/,'')+'/api/webhooks/signwell?secret='+secret;
  const listResponse=await fetch('https://www.signwell.com/api/v1/hooks',{headers:{'X-Api-Key':apiKey}});
  if (!listResponse.ok) throw new Error('Could not inspect SignWell webhook registrations.');
  const list:any=await listResponse.json().catch(()=>({}));
  const hooks=Array.isArray(list)?list:(list.hooks||list.data||list.results||list.result||[]);
  let hook=hooks.find((item:any)=>item.callback_url===callbackUrl);
  if (!hook) {
    const created=await fetch('https://www.signwell.com/api/v1/hooks',{method:'POST',headers:{'X-Api-Key':apiKey,'Content-Type':'application/json'},body:JSON.stringify({callback_url:callbackUrl})});
    const result:any=await created.json().catch(()=>({}));
    if (!created.ok) throw new Error('Could not register the SignWell completion webhook.');
    hook=result.hook||result.data||result.result||result;
  }
  if(!hook?.id) throw new Error('SignWell webhook registration did not return its webhook ID.');
  await db.execute('INSERT INTO contract_webhook_config (id,callback_url,webhook_id,created_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET callback_url=excluded.callback_url,webhook_id=excluded.webhook_id,created_at=excluded.created_at',['signwell',callbackUrl,String(hook.id),new Date().toISOString()]);
}

app.get('/api/portal/onboarding', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id) return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client) return c.json({error:'Not Found'},404);
  const contract=await db.queryFirst<any>('SELECT id,title,status,client_signing_url,template_version,created_at FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 1',[client.id]);
  let profile:Record<string,any>={};
  try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  return c.json({client:{id:client.id,name:client.name,company:client.company,contact_email:client.contact_email,onboarding_stage:client.onboarding_stage||'existing',payment_stage:client.payment_stage||'not_started',profile},contract});
});


app.post('/api/portal/onboarding/portfolio-continue', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT onboarding_stage FROM clients WHERE id=?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  if(!['invited','portfolio'].includes(client.onboarding_stage||'invited'))return c.json({error:'Conflict',message:'Portfolio introduction has already been completed.'},409);
  await db.execute("UPDATE clients SET onboarding_stage='business_info',updated_at=? WHERE id=?",[new Date().toISOString(),user.client_id]);
  return c.json({success:true,next_stage:'business_info'});
});

app.put('/api/portal/onboarding/business-profile', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id) return c.json({error:'Forbidden'},403);
  const body=await c.req.json().catch(()=>({}));
  const company=boundedText(body.company,160);
  const category=boundedText(body.category,120);
  const phone=boundedText(body.phone,50);
  const email=boundedText(body.email,180).toLowerCase();
  const address=boundedText(body.address,300);
  const about=boundedText(body.about,3000);
  const services=boundedText(body.services,2000);
  const website=boundedText(body.website,300);
  const contactName=boundedText(body.contact_name,120);
  if(company.length<2||category.length<2||phone.length<5||!/^\S+@\S+\.\S+$/.test(email)||address.length<4||about.length<20){
    return c.json({error:'Validation Error',message:'Complete the required business name, category, phone, email, address and business description.'},400);
  }
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  const profile={company,category,phone,email,address,about,services,website,contact_name:contactName};
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET name=?,company=?,business_profile_json=?,onboarding_stage='contract',updated_at=? WHERE id=?",[contactName||client.name,company,JSON.stringify(profile),now,client.id]);
  await logAuditEvent(db,user.id,client.id,'CLIENT_BUSINESS_PROFILE_SAVED','CLIENT_ONBOARDING',client.id,{fields:['company','category','phone','email','address','about']},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,next_stage:'contract'});
});

app.post('/api/portal/onboarding/contract', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  let profile:Record<string,any>={};try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  if(!profile.company||!profile.category||!profile.phone||!profile.address||!profile.about)return c.json({error:'Conflict',message:'Complete business information before generating the contract.'},409);
  const latest=await db.queryFirst<any>('SELECT * FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 1',[client.id]);
  if(latest && latest.status!=='declined' && latest.status!=='expired')return c.json({success:true,contract_id:latest.id,status:latest.status,client_signing_url:latest.client_signing_url});
  const apiKey=c.env?.SIGNWELL_API_KEY;
  if(!apiKey)return c.json({error:'Configuration Required',message:'SignWell API key is not configured on the Worker.'},503);
  const adminEmail=(c.env?.ADMIN_EMAIL||'aziza.nasir.v@gmail.com').trim().toLowerCase();
  let template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
  if(!template){
    const now=new Date().toISOString();
    await db.execute('INSERT INTO contract_templates (id,title,body,version,updated_by,updated_at) VALUES (?,?,?,?,?,?)',['contract-master','Website Design, Development & Maintenance Agreement',DEFAULT_CONTRACT_BODY,1,user.id,now]);
    template=await db.queryFirst<any>('SELECT * FROM contract_templates WHERE id = ?',['contract-master']);
    await db.execute('INSERT OR IGNORE INTO contract_template_versions (id,template_id,version,title,body,updated_by,created_at) VALUES (?,?,?,?,?,?,?)',['contract-version-1','contract-master',1,template.title,template.body,user.id,now]);
  }
  const id='contract-'+crypto.randomUUID(); const now=new Date().toISOString();
  const title=template.title+' — '+profile.company;
  const issuedBody=template.body
    .replaceAll('[CLIENT FULL NAME]',client.name)
    .replaceAll('[CLIENT BUSINESS NAME]',profile.company)
    .replaceAll('[CLIENT EMAIL]',profile.email||client.contact_email)
    .replaceAll('[CLIENT ADDRESS]',profile.address)
    .replaceAll('[CLIENT PHONE]',profile.phone)
    .replaceAll('[AGENCY EMAIL]',adminEmail)
    .replaceAll('[DATE]',now.slice(0,10))
    .replaceAll('[BUSINESS CATEGORY]',profile.category)
    .replaceAll('[BUSINESS DESCRIPTION]',profile.about)
    .replaceAll('[BUSINESS SERVICES]',profile.services||'As agreed in the project scope');
  const html=contractHtml(title,issuedBody);
  const fileBase64=btoa(unescape(encodeURIComponent(html)));
  const origin=(c.env?.APP_URL||getPublicOrigin(c)).replace(/\/+$/,'');
  try{await ensureSignWellWebhook(db,apiKey,origin);}catch(err){console.error('[SIGNWELL_WEBHOOK_SETUP]',err);}
  const response=await fetch('https://www.signwell.com/api/v1/documents',{
    method:'POST',headers:{'X-Api-Key':apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({
      test_mode:false,draft:false,name:title,
      subject:'Please review and sign your Novel Web Agency agreement',
      message:'Please review the service agreement and complete your electronic signature.',
      files:[{name:'service-agreement.html',file_base64:fileBase64}],
      recipients:[
        {id:'1',placeholder_name:'Agency',name:'Novel Web Agency',email:adminEmail},
        {id:'2',placeholder_name:'Client',name:client.name,email:profile.email||client.contact_email}
      ],
      with_signature_page:true,embedded_signing:true,embedded_signing_notifications:true,
      apply_signing_order:false,reminders:true,
      redirect_url:origin+'/welcome?step=contract-complete',
      metadata:{nexus_contract_id:id,client_id:client.id,template_version:String(template.version)}
    })
  });
  const result:any=await response.json().catch(()=>({}));
  if(!response.ok||!result.id){console.error('[SIGNWELL_CREATE_FAILED]',response.status,result);return c.json({error:'SignWell Error',message:'SignWell could not create the agreement. Check API access and account document quota.'},502);}
  const recipients=Array.isArray(result.recipients)?result.recipients:[];
  const agency=recipients.find((r:any)=>String(r.id)==='1')||recipients[0];
  const customer=recipients.find((r:any)=>String(r.id)==='2')||recipients[1];
  await db.execute('INSERT INTO client_contracts (id,client_id,template_version,title,body_snapshot,status,signwell_document_id,agency_signing_url,client_signing_url,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [id,client.id,template.version,title,issuedBody,'sent',result.id,agency?.embedded_signing_url||agency?.signing_url||null,customer?.embedded_signing_url||customer?.signing_url||null,user.id,now,now]);
  await db.execute("UPDATE clients SET onboarding_stage='contract',updated_at=? WHERE id=?",[now,client.id]);
  await logAuditEvent(db,user.id,client.id,'ONBOARDING_CONTRACT_SENT','CONTRACT',id,{signwell_document_id:result.id,template_version:template.version},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,contract_id:id,status:'sent',client_signing_url:customer?.embedded_signing_url||customer?.signing_url||null,agency_signing_url:agency?.embedded_signing_url||agency?.signing_url||null},201);
});

app.post('/api/portal/onboarding/payment-continue', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const contract=await db.queryFirst<any>("SELECT * FROM client_contracts WHERE client_id = ? ORDER BY created_at DESC LIMIT 1",[user.client_id]);
  if(!contract||contract.status!=='completed')return c.json({error:'Conflict',message:'Both parties must sign the agreement before continuing.'},409);
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET onboarding_stage='onboarding',payment_stage='awaiting_gateway',updated_at=? WHERE id=?",[now,user.client_id]);
  return c.json({success:true,next_stage:'onboarding',payment_status:'awaiting_gateway'});
});

app.post('/api/portal/onboarding/complete', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
  const contract=await db.queryFirst<any>("SELECT * FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1",[user.client_id]);
  if(!client||!contract||contract.status!=='completed'||client.onboarding_stage!=='onboarding')return c.json({error:'Conflict',message:'Complete the signed agreement and payment continuation step before finishing onboarding.'},409);
  const body=await c.req.json().catch(()=>({}));
  let profile:Record<string,any>={};try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  profile.logo_url=boundedText(body.logo_url,1000);
  profile.brand_assets=boundedText(body.brand_assets,2000);
  profile.website_goals=boundedText(body.website_goals,2000);
  profile.additional_notes=boundedText(body.additional_notes,3000);
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET business_profile_json=?,onboarding_stage='complete',onboarding_completed_at=?,updated_at=? WHERE id=?",[JSON.stringify(profile),now,now,user.client_id]);
  await logAuditEvent(db,user.id,user.client_id,'CLIENT_ONBOARDING_COMPLETED','CLIENT_ONBOARDING',user.client_id,null,c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,next:'/portal'});
});



app.post('/api/admin/clients/:id/invite', requireAdmin, async (c) => {
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<Client>('SELECT * FROM clients WHERE id=?',[c.req.param('id')]);
  if(!client)return c.json({error:'Not Found',message:'Client not found.'},404);
  if((client as any).onboarding_stage==='existing'||(client as any).onboarding_stage==='complete')return c.json({error:'Conflict',message:'This client is already onboarded. Use the existing client portal instead.'},409);
  const user=await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email)=?',[client.contact_email.toLowerCase()]);
  if(!user||user.role!=='client'||user.client_id!==client.id)return c.json({error:'Conflict',message:'Client login is not correctly linked.'},409);
  await db.execute("UPDATE access_tokens SET used=1 WHERE email=? AND type='magic_link' AND used=0",[user.email.toLowerCase()]);
  const rawToken=generateToken(); const now=new Date(); const expiresAt=new Date(now.getTime()+MAGIC_LINK_EXPIRY_MINUTES*60*1000).toISOString();
  await db.execute('INSERT INTO access_tokens (id,email,token_hash,type,expires_at,used,created_at) VALUES (?,?,?,?,?,0,?)',['tok-'+crypto.randomUUID(),user.email.toLowerCase(),hashToken(rawToken),'magic_link',expiresAt,now.toISOString()]);
  const origin=(c.env?.APP_URL||getPublicOrigin(c)).replace(/\/+$/,'');
  const loginUrl=origin+'/login#token='+rawToken;
  const apiKey=c.env?.RESEND_API_KEY;
  const from=c.env?.RESEND_FROM_EMAIL;
  if(!apiKey||!from)return c.json({error:'Email Configuration Required',message:'Set RESEND_API_KEY and RESEND_FROM_EMAIL on the Worker before sending automatic invitations.',login_url:loginUrl,expires_at:expiresAt},503);
  const safeName=client.name.replace(/[&<>"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch] as string));
  const sent=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({
    from,to:[client.contact_email],subject:'Your Novel Web Agency client onboarding invitation',
    html:'<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17212b;line-height:1.6"><h2>Welcome to Novel Web Agency</h2><p>Hello '+safeName+',</p><p>Your private client workspace is ready. Open your secure invitation to review our portfolio, provide your business details, sign your service agreement and continue onboarding.</p><p style="margin:28px 0"><a href="'+loginUrl+'" style="background:#111827;color:#fff;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:700">Continue to your onboarding</a></p><p style="font-size:13px;color:#64748b">This one-time link expires in 12 hours.</p><p>Novel Web Agency</p></div>'
  })});
  const sentBody:any=await sent.json().catch(()=>({}));
  if(!sent.ok){console.error('[RESEND_INVITE_FAILED]',sent.status,sentBody);return c.json({error:'Email Delivery Failed',message:'The invitation could not be delivered. Check the Resend sender domain and API key.',login_url:loginUrl},502);}
  await db.execute("UPDATE clients SET onboarding_stage='invited',invitation_sent_at=?,updated_at=? WHERE id=?",[now.toISOString(),now.toISOString(),client.id]);
  await logAuditEvent(db,c.get('user').id,client.id,'CLIENT_INVITATION_EMAIL_SENT','AUTH',user.id,{recipient:maskEmail(client.contact_email)},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,email_sent:true,recipient:maskEmail(client.contact_email),expires_at:expiresAt});
});
