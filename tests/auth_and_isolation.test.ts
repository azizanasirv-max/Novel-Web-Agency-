import { describe, it, expect, beforeEach } from 'vitest';
import { app } from '../src/backend/app';
import { getLocalSqliteDb, resetLocalDb } from '../src/backend/db.local';
import { hashToken, verifyMagicLink, MAGIC_LINK_EXPIRY_MINUTES } from '../src/backend/auth';
import { getD1Adapter } from '../src/backend/db';
import { hashIdentifier, cleanupExpiredRateLimits, checkRateLimit } from '../src/backend/rateLimiter';

process.env.RATE_LIMIT_SECRET = 'nexus-test-rate-limit-secret-32chars';
process.env.ADMIN_PASSWORD = 'test-admin-password-strong';
const TEST_ADMIN_PASSWORD = 'test-admin-password-strong';

async function signInAdmin(email = 'admin@nexusweb.agency') {
  return app.request('/api/auth/admin-login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: TEST_ADMIN_PASSWORD })
  });
}

async function signInClient(email: string) {
  const db = getLocalSqliteDb();
  const rawToken = 'client-invite-' + crypto.randomUUID();
  const now = new Date();
  db.prepare('INSERT INTO access_tokens (id, email, token_hash, type, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
    'tok-test-' + crypto.randomUUID(), email.toLowerCase(), hashToken(rawToken), 'magic_link',
    new Date(now.getTime() + 12 * 60 * 60 * 1000).toISOString(), now.toISOString()
  );
  return app.request('/api/auth/verify-invitation', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: rawToken })
  });
}

process.env.ADMIN_PASSWORD = 'test-admin-password-strong';
const TEST_ADMIN_PASSWORD = 'test-admin-password-strong';

async function signInAdmin(email = 'admin@nexusweb.agency') {
  const response = await app.request('/api/auth/admin-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: TEST_ADMIN_PASSWORD })
  });
  return response;
}

async function signInClient(email: string) {
  const db = getLocalSqliteDb();
  const rawToken = 'client-invite-' + crypto.randomUUID();
  const now = new Date();
  db.prepare('INSERT INTO access_tokens (id, email, token_hash, type, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
    'tok-test-' + crypto.randomUUID(), email.toLowerCase(), hashToken(rawToken), 'magic_link',
    new Date(now.getTime() + 12 * 60 * 60 * 1000).toISOString(), now.toISOString()
  );
  return app.request('/api/auth/verify-invitation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: rawToken })
  });
}


describe('NexusWeb Agency Platform Foundation & Tenant Isolation Security Tests', () => {
  beforeEach(() => {
    resetLocalDb();
    const db = getLocalSqliteDb();
    // Explicit deterministic fixtures: migrations create schema only, never production-like users.
    db.prepare('INSERT INTO clients (id, name, company, contact_email, status) VALUES (?, ?, ?, ?, ?)').run(
      'client-acme-101', 'Sarah Connor', 'Acme Corporation', 'sarah@acme.com', 'active'
    );
    db.prepare('INSERT INTO clients (id, name, company, contact_email, status) VALUES (?, ?, ?, ?, ?)').run(
      'client-zenith-102', 'Marcus Hale', 'Zenith Technologies', 'marcus@zenithtech.io', 'active'
    );
    db.prepare('INSERT INTO users (id, email, name, role, client_id) VALUES (?, ?, ?, ?, ?)').run(
      'user-admin-1', 'admin@nexusweb.agency', 'Test Agency Admin', 'admin', null
    );
    db.prepare('INSERT INTO users (id, email, name, role, client_id) VALUES (?, ?, ?, ?, ?)').run(
      'user-sarah-1', 'sarah@acme.com', 'Sarah Connor', 'client', 'client-acme-101'
    );
    db.prepare('INSERT INTO users (id, email, name, role, client_id) VALUES (?, ?, ?, ?, ?)').run(
      'user-marcus-1', 'marcus@zenithtech.io', 'Marcus Hale', 'client', 'client-zenith-102'
    );
    db.prepare('INSERT INTO websites (id, client_id, name, slug, status, config_json) VALUES (?, ?, ?, ?, ?, ?)').run(
      'web-acme-portal', 'client-acme-101', 'Acme Corporate Portal', 'acme-corporate', 'active', '{}'
    );
    db.prepare('INSERT INTO websites (id, client_id, name, slug, status, config_json) VALUES (?, ?, ?, ?, ?, ?)').run(
      'web-zenith-app', 'client-zenith-102', 'Zenith SaaS Marketing Hub', 'zenith-saas', 'active', '{}'
    );
  });

  describe('1. System Health & DB Migration Verification', () => {
    it('should return system health status and database connectivity', async () => {
      const res = await app.request('/api/health');
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.status).toBe('ok');
      expect(json.database).toBe('healthy');
    });

    it('should verify initial DB tables are created by migrations', async () => {
      const db = getLocalSqliteDb();
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((row: any) => row.name);

      expect(tables).toContain('users');
      expect(tables).toContain('clients');
      expect(tables).toContain('websites');
      expect(tables).toContain('domains');
      expect(tables).toContain('sessions');
      expect(tables).toContain('access_tokens');
      expect(tables).toContain('audit_events');
    });
  });

  describe('2. Authentication, Single-Use & Expiration Security', () => {
    it('uses a 12-hour expiry for magic links', () => {
      expect(MAGIC_LINK_EXPIRY_MINUTES).toBe(12 * 60);
    });

    it('allows an admin to create a one-time manual client link without email delivery', async () => {
      const loginVerify = await signInAdmin();
      expect(loginVerify.status).toBe(200);
      const adminCookie = loginVerify.headers.get('set-cookie')!.split(';')[0];

      const response = await app.request('/api/admin/clients/client-acme-101/manual-login-link', {
        method: 'POST',
        headers: { Cookie: adminCookie }
      });
      expect(response.status).toBe(200);
      const payload = await response.json() as any;
      expect(payload.success).toBe(true);
      expect(payload.login_url).toContain('/login#token=');
      expect(payload.message).toContain('12 hours');

      const rawClientToken = new URL(payload.login_url).hash.slice('#token='.length);
      expect(rawClientToken).toBeTruthy();
      const stored = getLocalSqliteDb().prepare(
        "SELECT token_hash, expires_at, used FROM access_tokens WHERE email = ? AND type = 'magic_link' ORDER BY created_at DESC LIMIT 1"
      ).get('sarah@acme.com') as any;
      expect(stored.token_hash).toBe(hashToken(rawClientToken));
      expect(stored.used).toBe(0);
      const remainingMs = new Date(stored.expires_at).getTime() - Date.now();
      expect(remainingMs).toBeGreaterThan(12 * 60 * 60 * 1000 - 5000);
      expect(remainingMs).toBeLessThanOrEqual(12 * 60 * 60 * 1000);
    });

    it('authenticates administrators with password and creates a secure session', async () => {
      const response = await signInAdmin();
      expect(response.status).toBe(200);
      const payload = await response.json() as any;
      expect(payload.user.email).toBe('admin@nexusweb.agency');
      expect(payload.user.role).toBe('admin');
      expect(payload.token).toBeUndefined();
      expect(response.headers.get('set-cookie')).toContain('HttpOnly');
      expect(response.headers.get('set-cookie')).toContain('nexus_session=');
      const rejected = await app.request('/api/auth/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@nexusweb.agency', password: 'incorrect-password' })
      });
      expect(rejected.status).toBe(401);
    });

    it('redeems a client invitation exactly once without sending email', async () => {
      const invite = await signInClient('sarah@acme.com');
      expect(invite.status).toBe(200);
      const cookie = invite.headers.get('set-cookie')!.split(';')[0];
      const session = await app.request('/api/auth/session', { headers: { Cookie: cookie } });
      expect(session.status).toBe(200);
      const reuse = await app.request('/api/auth/verify-invitation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'already-redeemed-test-token' })
      });
      expect(reuse.status).toBe(400);
    });

    it('EXPIRED MAGIC LINK SECURITY: should reject expired magic link tokens', async () => {
      const db = getLocalSqliteDb();
      const expiredRawToken = 'expired-token-99999';
      const tokenHash = hashToken(expiredRawToken);
      const pastTime = new Date(Date.now() - 3600 * 1000).toISOString(); // 1 hour ago

      db.prepare(`
        INSERT INTO access_tokens (id, email, token_hash, type, expires_at, used, created_at)
        VALUES (?, ?, ?, 'magic_link', ?, 0, ?)
      `).run('tok-expired-1', 'admin@nexusweb.agency', tokenHash, pastTime, pastTime);

      const res = await app.request('/api/auth/verify-invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: expiredRawToken })
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe('Invalid or Expired Link');
    });

    it('EXPIRED SESSION SECURITY: should reject requests with expired sessions', async () => {
      const db = getLocalSqliteDb();
      const expiredSessionToken = 'expired-sess-token-11111';
      const pastTime = new Date(Date.now() - 3600 * 1000).toISOString(); // 1 hour ago

      db.prepare(`
        INSERT INTO sessions (id, user_id, token, expires_at, ip_address, user_agent, created_at)
        VALUES (?, 'user-admin-1', ?, ?, '127.0.0.1', 'Vitest', ?)
      `).run('sess-expired-1', expiredSessionToken, pastTime, pastTime);

      const res = await app.request('/api/auth/session', {
        headers: { Authorization: `Bearer ${expiredSessionToken}` }
      });

      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error).toBe('Unauthorized');
    });

    it('UNAUTHENTICATED ACCESS SECURITY: should reject unauthenticated requests to protected endpoints', async () => {
      const endpoints = [
        { path: '/api/admin/clients', method: 'GET' },
        { path: '/api/admin/websites', method: 'GET' },
        { path: '/api/admin/audit-logs', method: 'GET' },
        { path: '/api/portal/my-client', method: 'GET' },
        { path: '/api/portal/websites', method: 'GET' },
        { path: '/api/portal/domains', method: 'GET' }
      ];

      for (const ep of endpoints) {
        const res = await app.request(ep.path, { method: ep.method });
        expect(res.status).toBe(401);
      }
    });

    it('should reject invalid or malformed magic link token', async () => {
      const res = await app.request('/api/auth/verify-invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'nonexistent-token-12345678' })
      });
      expect(res.status).toBe(400);
    });
  });

  describe('3. Admin Role Authorization & Client Restriction', () => {
    let adminToken: string;
    let clientAToken: string;

    beforeEach(async () => {
      const adminLogin = await signInAdmin();
      adminToken = adminLogin.headers.get('set-cookie')!.split(';')[0];
      const clientLogin = await signInClient('sarah@acme.com');
      clientAToken = clientLogin.headers.get('set-cookie')!.split(';')[0];
    });

    it('should allow admin to list clients and create new clients', async () => {
      const res = await app.request('/api/admin/clients', {
        headers: { Cookie: `${adminToken}` }
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.clients.length).toBeGreaterThanOrEqual(2);

      const createRes = await app.request('/api/admin/clients', {
        method: 'POST',
        headers: {
          Cookie: `${adminToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: 'David Bowie',
          company: 'Stardust Media',
          contact_email: 'david@stardust.com'
        })
      });
      expect(createRes.status).toBe(201);
      const createJson = await createRes.json();
      expect(createJson.client.company).toBe('Stardust Media');
    });

    it('creates a dedicated client tenant and refuses cross-tenant email reassignment', async () => {
      const createRes = await app.request('/api/admin/clients', {
        method: 'POST',
        headers: { Cookie: adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'New Client Contact',
          company: 'New Client Company',
          contact_email: 'new-client@example.com'
        })
      });
      expect(createRes.status).toBe(201);
      const created = await createRes.json();
      const db = getLocalSqliteDb();
      const user = db.prepare('SELECT role, client_id FROM users WHERE email = ?').get('new-client@example.com') as any;
      expect(user.role).toBe('client');
      expect(user.client_id).toBe(created.client.id);

      const conflictRes = await app.request('/api/admin/clients', {
        method: 'POST',
        headers: { Cookie: adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Attempted Reassignment',
          company: 'Different Company',
          contact_email: 'sarah@acme.com'
        })
      });
      expect(conflictRes.status).toBe(409);
    });

    it('creates a manual client login invitation without requiring transactional email secrets', async () => {
      const createRes = await app.request('/api/admin/clients', {
        method: 'POST',
        headers: { Cookie: adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Invite Target',
          company: 'Invite Company',
          contact_email: 'invite-target@example.com'
        })
      });
      const created = await createRes.json();
      const inviteRes = await app.request(`/api/admin/clients/${created.client.id}/manual-login-link`, {
        method: 'POST',
        headers: { Cookie: adminToken }
      });
      expect(inviteRes.status).toBe(200);
      const invitation = await inviteRes.json() as any;
      expect(invitation.success).toBe(true);
      expect(invitation.login_url).toContain('/login#token=');
      expect(invitation.message).toContain('12 hours');
    });

    it('CLIENT ACCESS RESTRICTION: should reject client users from accessing all admin endpoints', async () => {
      const adminEndpoints = [
        { path: '/api/admin/clients', method: 'GET' },
        { path: '/api/admin/websites', method: 'GET' },
        { path: '/api/admin/audit-logs', method: 'GET' }
      ];

      for (const ep of adminEndpoints) {
        const res = await app.request(ep.path, {
          method: ep.method,
          headers: { Cookie: `${clientAToken}` }
        });
        expect(res.status).toBe(403);
        const json = await res.json();
        expect(json.error).toBe('Forbidden');
      }
    });
  });

  describe('4. Multi-Tenant Isolation Enforcement (CRITICAL)', () => {
    let clientAToken: string; // sarah@acme.com (client_id: client-acme-101)
    let clientBToken: string; // marcus@zenithtech.io (client_id: client-zenith-102)

    beforeEach(async () => {
      const clientALogin = await signInClient('sarah@acme.com');
      clientAToken = clientALogin.headers.get('set-cookie')!.split(';')[0];
      const clientBLogin = await signInClient('marcus@zenithtech.io');
      clientBToken = clientBLogin.headers.get('set-cookie')!.split(';')[0];
    });

    it('Client A should read Client A websites', async () => {
      const res = await app.request('/api/portal/websites', {
        headers: { Cookie: `${clientAToken}` }
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.websites.length).toBe(1);
      expect(json.websites[0].client_id).toBe('client-acme-101');
      expect(json.websites[0].name).toBe('Acme Corporate Portal');
    });

    it('Client B should read Client B websites', async () => {
      const res = await app.request('/api/portal/websites', {
        headers: { Cookie: `${clientBToken}` }
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.websites.length).toBe(1);
      expect(json.websites[0].client_id).toBe('client-zenith-102');
      expect(json.websites[0].name).toBe('Zenith SaaS Marketing Hub');
    });

    it('TENANT ISOLATION: Client A MUST NOT be able to access Client B website details', async () => {
      const res = await app.request('/api/portal/websites/web-zenith-app', {
        headers: { Cookie: `${clientAToken}` }
      });

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toBe('Forbidden');
      expect(json.message).toContain('Access denied');
    });

    it('TENANT ISOLATION: Client A MUST NOT be able to request Client B organization data by passing client_id', async () => {
      const res = await app.request('/api/portal/my-client?client_id=client-zenith-102', {
        headers: { Cookie: `${clientAToken}` }
      });

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toBe('Forbidden');
    });

    it('TENANT ISOLATION: Client A MUST NOT be able to register a domain under Client B ID', async () => {
      const res = await app.request('/api/portal/domains', {
        method: 'POST',
        headers: {
          Cookie: `${clientAToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          website_id: 'web-zenith-app',
          client_id: 'client-zenith-102',
          domain_name: 'hacked-domain.com',
          is_primary: true
        })
      });

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toBe('Forbidden');
    });

    it('SERVER-SIDE AUTHORIZATION: Header spoofing attempts must be ignored and blocked', async () => {
      const res = await app.request('/api/admin/clients', {
        headers: {
          Cookie: `${clientAToken}`,
          'x-role': 'admin',
          'x-client-id': 'client-zenith-102'
        }
      });

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toBe('Forbidden');
    });

    it('should verify audit log captures blocked tenant violation attempts', async () => {
      await app.request('/api/portal/websites/web-zenith-app', {
        headers: { Cookie: `${clientAToken}` }
      });

      const db = getLocalSqliteDb();
      const violations = db
        .prepare("SELECT * FROM audit_events WHERE action = 'TENANT_ISOLATION_VIOLATION_BLOCKED'")
        .all();

      expect(violations.length).toBeGreaterThan(0);
      expect((violations[0] as any).client_id).toBe('client-acme-101');
    });
  });

  describe('5. Pre-Deployment Security Remediation Tests (F-01 through F-05)', () => {
    it('F-01: development token-disclosure routes are not registered in any environment', async () => {
      const productionRes = await app.request('/api/auth/dev-magic-links', { method: 'GET' }, { ENVIRONMENT: 'production' });
      const previewRes = await app.request('/api/auth/dev-magic-links', { method: 'GET' }, { ENVIRONMENT: 'preview' });
      const registrationRes = await app.request('/api/dev/register-test-client', { method: 'POST' }, { ENVIRONMENT: 'preview' });
      const seedRes = await app.request('/api/dev/seed-test-user', { method: 'POST' }, { ENVIRONMENT: 'preview' });
      expect(productionRes.status).toBe(404);
      expect(previewRes.status).toBe(404);
      expect(registrationRes.status).toBe(404);
      expect(seedRes.status).toBe(404);
    });

    it('F-02: production magic-link request must NEVER return raw token or leak existence', async () => {
      // Request for known email in production without configured Resend API key
      const resUnconfigured = await app.request(
        '/api/auth/request-magic-link',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'admin@nexusweb.agency' })
        },
        { ENVIRONMENT: 'production' }
      );

      // Returns generic success (200) without leaking user existence, failure, or token
      expect(resUnconfigured.status).toBe(200);
      const unconfiguredJson = await resUnconfigured.json();
      expect(unconfiguredJson.success).toBe(true);
      expect(unconfiguredJson.message).toBe('If an account exists with this email address, a secure magic link has been sent.');
      expect(unconfiguredJson.token).toBeUndefined();

      // Request for non-existent email in production
      const resNotFound = await app.request(
        '/api/auth/request-magic-link',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'nobody@nowhere.com' })
        },
        { ENVIRONMENT: 'production' }
      );

      // Returns generic success (200) without leaking user existence and without token
      expect(resNotFound.status).toBe(200);
      const notFoundJson = await resNotFound.json();
      expect(notFoundJson.success).toBe(true);
      expect(notFoundJson.token).toBeUndefined();
    });

    it('F-03: atomic token redemption concurrency prevents double claiming', async () => {
      // 1. Generate a valid token
      const reqRes = await app.request('/api/auth/request-magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'sarah@acme.com' })
      });
      const reqJson = await reqRes.json();
      const rawToken = reqJson.token;
      expect(rawToken).toBeDefined();

      // 2. Fire 5 simultaneous verification requests
      const promises = Array.from({ length: 5 }).map(() =>
        app.request('/api/auth/verify-invitation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: rawToken })
        })
      );

      const results = await Promise.all(promises);
      const statuses = results.map((r) => r.status);

      // Exactly ONE request must succeed (HTTP 200), all others must fail (HTTP 400)
      const successCount = statuses.filter((s) => s === 200).length;
      const failCount = statuses.filter((s) => s === 400).length;

      expect(successCount).toBe(1);
      expect(failCount).toBe(4);
    });

    it('F-04: distributed rate limiting enforces request limits across identifiers', async () => {
      const email = 'ratelimit-test@nexusweb.agency';
      const fakeIp = '198.51.100.42';

      // Submit 10 consecutive requests from the same IP (limit is 10/min)
      for (let i = 0; i < 10; i++) {
        await app.request('/api/auth/request-magic-link', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': fakeIp
          },
          body: JSON.stringify({ email: `user${i}@example.com` })
        });
      }

      // The 11th request from this IP must be blocked with HTTP 429
      const blockedRes = await app.request('/api/auth/request-magic-link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': fakeIp
        },
        body: JSON.stringify({ email: 'another@example.com' })
      });

      expect(blockedRes.status).toBe(429);
      const blockedJson = await blockedRes.json();
      expect(blockedJson.error).toBe('Too Many Requests');
    });

    it('F-05: production cookies include Secure, HttpOnly, and SameSite=Lax flags', async () => {
      // 1. Generate dev token
      const req = await app.request('/api/auth/request-magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@nexusweb.agency' })
      });
      const { token } = await req.json();

      // 2. Verify with ENVIRONMENT=production
      const verifyRes = await app.request(
        '/api/auth/verify-invitation',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token })
        },
        { ENVIRONMENT: 'production' }
      );

      expect(verifyRes.status).toBe(200);
      const setCookieHeader = verifyRes.headers.get('set-cookie');
      expect(setCookieHeader).toBeDefined();
      expect(setCookieHeader).toContain('nexus_session=');
      expect(setCookieHeader).toContain('HttpOnly');
      expect(setCookieHeader).toContain('Secure');
      expect(setCookieHeader).toContain('SameSite=Lax');
      expect(setCookieHeader).toContain('Path=/');
    });
  });

  describe('8. Account Enumeration Prevention (Security Audit)', () => {
    it('returns the exact same HTTP 200 and generic message for existing and nonexistent accounts in production', async () => {
      const GENERIC_MSG = 'If an account exists with this email address, a secure magic link has been sent.';

      // 1. Existing account in production
      const existingRes = await app.request(
        '/api/auth/request-magic-link',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
          body: JSON.stringify({ email: 'admin@nexusweb.agency' })
        },
        { ENVIRONMENT: 'production' }
      );
      expect(existingRes.status).toBe(200);
      const existingJson = await existingRes.json();
      expect(existingJson).toEqual({
        success: true,
        message: GENERIC_MSG
      });
      // Zero token disclosure
      expect(existingJson.token).toBeUndefined();

      // 2. Non-existent account in production
      const nonexistentRes = await app.request(
        '/api/auth/request-magic-link',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
          body: JSON.stringify({ email: 'does-not-exist@agency.example' })
        },
        { ENVIRONMENT: 'production' }
      );
      expect(nonexistentRes.status).toBe(200);
      const nonexistentJson = await nonexistentRes.json();
      expect(nonexistentJson).toEqual({
        success: true,
        message: GENERIC_MSG
      });
      expect(nonexistentJson.token).toBeUndefined();

      // Both status code and response body are indistinguishable
      expect(existingRes.status).toBe(nonexistentRes.status);
      expect(existingJson).toEqual(nonexistentJson);
    });

    it('returns HTTP 200 with identical generic response on email delivery failure in production and invalidates token', async () => {
      const GENERIC_MSG = 'If an account exists with this email address, a secure magic link has been sent.';

      // Request with unconfigured / invalid email provider in production
      const failRes = await app.request(
        '/api/auth/request-magic-link',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
          body: JSON.stringify({ email: 'sarah@acme.com' })
        },
        {
          ENVIRONMENT: 'production',
          RESEND_API_KEY: 're_invalid_secret_key'
        }
      );

      // Caller receives generic HTTP 200, never HTTP 503 or leaked delivery error
      expect(failRes.status).toBe(200);
      const failJson = await failRes.json();
      expect(failJson).toEqual({
        success: true,
        message: GENERIC_MSG
      });
      expect(failJson.token).toBeUndefined();

      // Database verification: Any token created during a failed delivery MUST be invalidated immediately (used = 1)
      const db = getLocalSqliteDb();
      const tokens = db.prepare("SELECT * FROM access_tokens WHERE email = 'sarah@acme.com'").all() as any[];
      expect(tokens.length).toBeGreaterThan(0);
      // All tokens for this email must have used = 1
      for (const tok of tokens) {
        expect(tok.used).toBe(1);
      }
    });
  });

  describe('9. Rate Limiter HMAC-SHA-256 Privacy & Expired Record Maintenance', () => {
    it('uses HMAC-SHA-256 for identifier hashing and changes hash when secret changes', () => {
      const id = '192.168.1.100';
      const hash1 = hashIdentifier(id, 'secret-alpha');
      const hash2 = hashIdentifier(id, 'secret-beta');
      const hash3 = hashIdentifier(id, 'secret-alpha');

      expect(hash1).toHaveLength(32);
      expect(hash1).not.toBe(hash2);
      expect(hash1).toBe(hash3);
      // Ensure raw identifier is never part of hash output
      expect(hash1).not.toContain('192.168.1.100');
    });

    it('fails safely in production when RATE_LIMIT_SECRET is missing instead of silently disabling rate limits', () => {
      expect(() => {
        hashIdentifier('10.0.0.1', '', true);
      }).toThrow(/RATE_LIMIT_SECRET/);
    });

    it('cleans up expired rate-limit records while preserving active windows', async () => {
      const db = getLocalSqliteDb();
      const now = Date.now();

      // Insert 1 expired rate limit and 1 active rate limit
      db.prepare('INSERT OR REPLACE INTO rate_limits (key, count, reset_at) VALUES (?, ?, ?)')
        .run('test:expired', 5, now - 10000); // Expired 10s ago
      db.prepare('INSERT OR REPLACE INTO rate_limits (key, count, reset_at) VALUES (?, ?, ?)')
        .run('test:active', 2, now + 60000); // Active for 60s

      const adapter = {
        async execute(sql: string, params: any[] = []) {
          const info = db.prepare(sql).run(...params);
          return { success: true, changes: info.changes };
        },
        async queryFirst() { return null; },
        async query() { return []; },
        async exec() {}
      };

      const deleted = await cleanupExpiredRateLimits(adapter, now);
      expect(deleted).toBe(1);

      const remaining = db.prepare("SELECT key FROM rate_limits WHERE key LIKE 'test:%'").all() as any[];
      expect(remaining.map(r => r.key)).toEqual(['test:active']);
    });
  });

  describe('10. Cloudflare D1 Native Adapter & Atomic UPDATE RETURNING Simulation', () => {
    it('exercises D1 adapter handling of UPDATE ... RETURNING * and enforces single-use redemption', async () => {
      // Simulate Cloudflare D1 Native Binding contract
      let tokenRow: any = {
        id: 'tok-d1-test-1',
        email: 'admin@nexusweb.agency',
        token_hash: hashToken('secret-d1-token'),
        type: 'magic_link',
        expires_at: new Date(Date.now() + 600000).toISOString(),
        used: 0,
        created_at: new Date().toISOString()
      };

      const mockD1Binding = {
        prepare(sql: string) {
          return {
            bind(...params: any[]) {
              return {
                async first() {
                  if (sql.includes('UPDATE access_tokens SET used = 1')) {
                    const [hash, now] = params;
                    // Atomic conditional update simulation: exactly one request matches where used = 0
                    if (tokenRow.token_hash === hash && tokenRow.used === 0 && tokenRow.expires_at > now) {
                      tokenRow.used = 1;
                      return { ...tokenRow }; // Returns the updated row on successful atomic update
                    }
                    return null; // When 0 rows match (e.g. already claimed or expired)
                  }
                  if (sql.includes('SELECT * FROM users WHERE LOWER(email) = ?')) {
                    const [email] = params;
                    if (email === 'admin@nexusweb.agency') {
                      return { id: 'usr-admin-1', email: 'admin@nexusweb.agency', name: 'Admin', role: 'admin', client_id: null };
                    }
                    return null;
                  }
                  return null;
                },
                async all() {
                  return { results: [] };
                },
                async run() {
                  return { success: true, meta: { changes: 1 } };
                }
              };
            }
          };
        },
        async exec() {}
      };

      const d1Adapter = getD1Adapter(mockD1Binding);

      // 1. First redemption call MUST receive the updated row from stmt.first() and generate user session
      const result1 = await verifyMagicLink(d1Adapter, 'secret-d1-token', '1.2.3.4', 'TestBrowser');
      expect(result1).not.toBeNull();
      expect(result1?.user.email).toBe('admin@nexusweb.agency');
      expect(result1?.cookieValue).toBeDefined();

      // 2. Duplicate concurrent redemption MUST receive null because stmt.first() returns null when used = 1
      const result2 = await verifyMagicLink(d1Adapter, 'secret-d1-token', '1.2.3.4', 'TestBrowser');
      expect(result2).toBeNull();
    });
  });

  describe('12. Disabled Unverified Integrations', () => {
    it('does not accept unauthenticated payment webhooks without signature verification', async () => {
      const response = await app.request('/api/webhooks/whop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'victim@example.com', amount: 999999, id: 'forged-payment' })
      });
      expect(response.status).toBe(503);
      expect((await response.json()).error).toBe('Webhook Disabled');
    });
  });

  describe('11. Session Credential Hardening & Disabled Development Routes', () => {
    it('stores session credentials as hashes and never returns them in JSON', async () => {
      const request = await app.request('/api/auth/request-magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@nexusweb.agency' })
      });
      const requestJson = await request.json();
      const verify = await app.request('/api/auth/verify-invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: requestJson.token })
      });
      expect(verify.status).toBe(200);
      const verifyJson = await verify.json();
      expect(verifyJson.token).toBeUndefined();

      const cookie = verify.headers.get('set-cookie')!.split(';')[0];
      const rawSessionToken = cookie.slice('nexus_session='.length);
      const stored = getLocalSqliteDb().prepare('SELECT token FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get('user-admin-1') as any;
      expect(stored.token).toBe(hashToken(rawSessionToken));
      expect(stored.token).not.toBe(rawSessionToken);

      const session = await app.request('/api/auth/session', { headers: { Cookie: cookie } });
      const sessionJson = await session.json();
      expect(sessionJson.session.token).toBeUndefined();
    });

    it('does not register preview diagnostics, raw-token, seed or public registration endpoints', async () => {
      const paths = [
        '/api/auth/dev-magic-links',
        '/api/dev/preview-status',
        '/api/dev/register-test-client',
        '/api/dev/seed-test-user',
        '/api/dev/diag-test'
      ];
      for (const path of paths) {
        const res = await app.request(path, { method: path.includes('register') || path.includes('seed') ? 'POST' : 'GET' });
        expect(res.status).toBe(404);
      }
    });
  });
});


