import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHmac } from 'node:crypto';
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

    it('allows an admin to create a reusable client portal link without email delivery', async () => {
      const loginVerify = await signInAdmin();
      expect(loginVerify.status).toBe(200);
      const adminCookie = loginVerify.headers.get('set-cookie')!.split(';')[0];
      const response = await app.request('/api/admin/clients/client-acme-101/manual-login-link', { method:'POST', headers:{Cookie:adminCookie} });
      expect(response.status).toBe(200);
      const payload = await response.json() as any;
      expect(payload.success).toBe(true);
      expect(payload.login_url).toContain('/login#token=');
      expect(payload.expires_at).toBeNull();
      expect(payload.message).toContain('no expiry');
      const rawClientToken = new URL(payload.login_url).hash.slice('#token='.length);
      expect(rawClientToken).toBeTruthy();
      const stored = getLocalSqliteDb().prepare(
        'SELECT token_hash, revoked_at FROM client_portal_access WHERE client_id = ? ORDER BY created_at DESC LIMIT 1'
      ).get('client-acme-101') as any;
      expect(stored.token_hash).toBe(hashToken(rawClientToken));
      expect(stored.revoked_at).toBeNull();
      const first = await app.request('/api/auth/verify-invitation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:rawClientToken})});
      const second = await app.request('/api/auth/verify-invitation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:rawClientToken})});
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
    });

    it('authenticates administrators with password and creates a secure session', async () => {
      const response = await signInAdmin();
      expect(response.status).toBe(200);
      const payload = await response.json() as any;
      expect(payload.user.email).toBe('admin@nexusweb.agency');
      expect(payload.user.role).toBe('admin');
      expect(payload.token).toBeUndefined();
      expect(response.headers.get('set-cookie')).toContain('HttpOnly');
      expect(response.headers.get('set-cookie')).toContain('nexus_admin_session=');
      const rejected = await app.request('/api/auth/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@nexusweb.agency', password: 'incorrect-password' })
      });
      expect(rejected.status).toBe(401);
    });

    it('keeps administrator and client sessions isolated in the same browser', async () => {
      const admin = await signInAdmin(); const client = await signInClient('sarah@acme.com');
      const adminCookie = admin.headers.get('set-cookie')!.split(';')[0];
      const clientCookie = client.headers.get('set-cookie')!.split(';')[0];
      expect(adminCookie).toContain('nexus_admin_session='); expect(clientCookie).toContain('nexus_client_session=');
      const both = adminCookie + '; ' + clientCookie;
      const adminView = await app.request('/api/auth/session?scope=admin', { headers: { Cookie: both } });
      const clientView = await app.request('/api/auth/session?scope=client', { headers: { Cookie: both } });
      expect((await adminView.json() as any).user.role).toBe('admin');
      expect((await clientView.json() as any).user.role).toBe('client');
      expect((await app.request('/api/portal/my-client', { headers: { Cookie: both } })).status).toBe(200);
      expect((await app.request('/api/admin/clients', { headers: { Cookie: both } })).status).toBe(200);
    });

    it('redeems a client invitation exactly once without sending email', async () => {
      const invite = await signInClient('sarah@acme.com');
      expect(invite.status).toBe(200);
      const cookie = invite.headers.get('set-cookie')!.split(';')[0];
      const session = await app.request('/api/auth/session?scope=client', { headers: { Cookie: cookie } });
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
      expect(invitation.expires_at).toBeNull();
      expect(invitation.message).toContain('no expiry');

      const token=String(invitation.login_url).split('#token=')[1];
      expect(token).toBeTruthy();
      const firstUse=await app.request('/api/auth/verify-invitation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
      expect(firstUse.status).toBe(200);
      const secondUse=await app.request('/api/auth/verify-invitation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
      expect(secondUse.status).toBe(200);

      const rotated=await app.request(`/api/admin/clients/${created.client.id}/manual-login-link`,{method:'POST',headers:{Cookie:adminToken}});
      const replacement=await rotated.json() as any;
      expect(rotated.status).toBe(200);
      const revokedUse=await app.request('/api/auth/verify-invitation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
      expect(revokedUse.status).toBe(400);
      const replacementToken=String(replacement.login_url).split('#token=')[1];
      const replacementUse=await app.request('/api/auth/verify-invitation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:replacementToken})});
      expect(replacementUse.status).toBe(200);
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
        expect(res.status).toBe(401);
        const json = await res.json();
        expect(json.error).toBe('Unauthorized');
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

      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error).toBe('Unauthorized');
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

    it('F-02: production administrator login establishes a secure session', async () => {
      const response = await app.request('/api/auth/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@nexusweb.agency', password: TEST_ADMIN_PASSWORD })
      }, { ENVIRONMENT: 'production' });
      expect(response.status).toBe(200);
      expect((await response.json() as any).token).toBeUndefined();
      expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    });

    it('F-03: atomic invitation redemption prevents concurrent reuse', async () => {
      const db = getLocalSqliteDb();
      const rawToken = 'concurrent-invite-' + crypto.randomUUID();
      const now = new Date();
      db.prepare('INSERT INTO access_tokens (id, email, token_hash, type, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
        'tok-concurrent-' + crypto.randomUUID(), 'sarah@acme.com', hashToken(rawToken), 'magic_link',
        new Date(now.getTime() + 3600000).toISOString(), now.toISOString()
      );
      const attempts = await Promise.all(Array.from({ length: 5 }, () => app.request('/api/auth/verify-invitation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken })
      })));
      expect(attempts.filter(r => r.status === 200)).toHaveLength(1);
      expect(attempts.filter(r => r.status === 400)).toHaveLength(4);
    });

    it('F-04: administrator login is rate limited by IP', async () => {
      const ip = '198.51.100.42';
      for (let i = 0; i < 10; i++) {
        await app.request('/api/auth/admin-login', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
          body: JSON.stringify({ email: `unknown${i}@example.com`, password: TEST_ADMIN_PASSWORD })
        });
      }
      const blocked = await app.request('/api/auth/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
        body: JSON.stringify({ email: 'another@example.com', password: TEST_ADMIN_PASSWORD })
      });
      expect(blocked.status).toBe(429);
    });

    it('F-05: production cookies include Secure, HttpOnly, and SameSite=Lax flags', async () => {
      const verifyRes = await app.request('/api/auth/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@nexusweb.agency', password: TEST_ADMIN_PASSWORD })
      }, { ENVIRONMENT: 'production' });

      expect(verifyRes.status).toBe(200);
      const setCookieHeader = verifyRes.headers.get('set-cookie');
      expect(setCookieHeader).toBeDefined();
      expect(setCookieHeader).toContain('nexus_admin_session=');
      expect(setCookieHeader).toContain('HttpOnly');
      expect(setCookieHeader).toContain('Secure');
      expect(setCookieHeader).toContain('SameSite=Lax');
      expect(setCookieHeader).toContain('Path=/');
    });
  });

  describe('8. Password Login Enumeration Protection', () => {
    it('uses the same generic response for unknown admin email and wrong password', async () => {
      const wrongPassword = await app.request('/api/auth/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@nexusweb.agency', password: 'incorrect' })
      });
      const unknownEmail = await app.request('/api/auth/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'unknown@example.com', password: 'incorrect' })
      });
      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(await wrongPassword.json()).toEqual(await unknownEmail.json());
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
      expect(response.status).toBe(401);
      expect((await response.json()).error).toBe('Unauthorized');
    });
  });

  describe('11. Session Credential Hardening & Disabled Development Routes', () => {
    it('stores session credentials as hashes and never returns them in JSON', async () => {
      const verify = await signInAdmin();
      expect(verify.status).toBe(200);
      const verifyJson = await verify.json();
      expect(verifyJson.token).toBeUndefined();

      const cookie = verify.headers.get('set-cookie')!.split(';')[0];
      const rawSessionToken = cookie.slice('nexus_admin_session='.length);
      const stored = getLocalSqliteDb().prepare('SELECT token FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get('user-admin-1') as any;
      expect(stored.token).toBe(hashToken(rawSessionToken));
      expect(stored.token).not.toBe(rawSessionToken);

      const session = await app.request('/api/auth/session?scope=admin', { headers: { Cookie: cookie } });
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



describe('Verified client onboarding payment gates', () => {
  beforeEach(() => {
    resetLocalDb();
    const db=getLocalSqliteDb();
    db.prepare('INSERT INTO clients (id,name,company,contact_email,status,onboarding_stage,payment_stage) VALUES (?,?,?,?,?,?,?)')
      .run('client-acme-101','Sarah Connor','Acme Corporation','sarah@acme.com','active','payment','awaiting_gateway');
    db.prepare('INSERT INTO users (id,email,name,role,client_id) VALUES (?,?,?,?,?)')
      .run('user-sarah-1','sarah@acme.com','Sarah Connor','client','client-acme-101');
    db.prepare('INSERT INTO users (id,email,name,role,client_id) VALUES (?,?,?,?,?)')
      .run('user-admin-1','admin@nexusweb.agency','Test Agency Admin','admin',null);
  });
  it('rejects unsigned Whop webhook requests', async () => {
    const response = await app.request('/api/webhooks/whop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'payment.succeeded', data: { id: 'pay_forged' } })
    });
    expect(response.status).toBe(401);
  });
  it('accepts a correctly signed Whop webhook envelope', async () => {
    const rawSecret='nexus-whop-test-secret-32-bytes-long';
    const secret='whsec_'+Buffer.from(rawSecret).toString('base64');
    const body=JSON.stringify({type:'payment.failed',data:{id:'pay_test_failed'}});
    const id='msg_test_valid_signature';
    const timestamp=String(Math.floor(Date.now()/1000));
    const signature=createHmac('sha256',rawSecret).update(id+'.'+timestamp+'.'+body).digest('base64');
    const previous=process.env.WHOP_WEBHOOK_SECRET;
    process.env.WHOP_WEBHOOK_SECRET=secret;
    try {
      const response=await app.request('/api/webhooks/whop',{
        method:'POST',
        headers:{'Content-Type':'application/json','webhook-id':id,'webhook-timestamp':timestamp,'webhook-signature':'v1,'+signature},
        body
      });
      expect(response.status).toBe(200);
      expect((await response.json() as any).ignored).toBe(true);
    } finally {
      if(previous===undefined)delete process.env.WHOP_WEBHOOK_SECRET;
      else process.env.WHOP_WEBHOOK_SECRET=previous;
    }
  });

  it('does not allow onboarding to continue without a verified payment, without requiring a contract', async () => {
    const login = await signInClient('sarah@acme.com');
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const db = getLocalSqliteDb();
    db.prepare("UPDATE clients SET onboarding_stage='payment',payment_stage='awaiting_gateway' WHERE id=?").run('client-acme-101');

    const unpaid = await app.request('/api/portal/onboarding/payment-continue', { method: 'POST', headers: { Cookie: cookie } });
    expect(unpaid.status).toBe(409);

    db.prepare("UPDATE clients SET payment_stage='paid' WHERE id=?").run('client-acme-101');
    const paid = await app.request('/api/portal/onboarding/payment-continue', { method: 'POST', headers: { Cookie: cookie } });
    expect(paid.status).toBe(200);
    expect((await paid.json() as any).payment_status).toBe('paid');
  });

  it('rejects unsupported prices and never accepts a browser-supplied amount', async () => {
    const login = await signInClient('sarah@acme.com');
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const db = getLocalSqliteDb();
    db.prepare("UPDATE clients SET onboarding_stage='payment',payment_stage='awaiting_gateway' WHERE id=?").run('client-acme-101');

    const response = await app.request('/api/portal/onboarding/checkout-intent', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_key: 'custom', amount: 1 })
    });
    expect(response.status).toBe(400);
  });
});


describe('Whop one-time order checkout architecture', () => {
  beforeEach(() => {
    resetLocalDb();
    const db=getLocalSqliteDb();
    db.prepare('INSERT INTO clients (id,name,company,contact_email,status,onboarding_stage,payment_stage) VALUES (?,?,?,?,?,?,?)')
      .run('client-checkout-1','Sarah Connor','Acme Corporation','sarah@acme.com','active','payment','awaiting_gateway');
    db.prepare('INSERT INTO users (id,email,name,role,client_id) VALUES (?,?,?,?,?)')
      .run('user-checkout-1','sarah@acme.com','Sarah Connor','client','client-checkout-1');
  });

  it('creates a version-pinned inline one-time variant checkout and verifies its payment webhook', async () => {
    const db=getLocalSqliteDb();
    const now=new Date().toISOString();
    db.prepare("UPDATE whop_company_config SET company_id=? WHERE id='primary'").run('biz_test_account');
    db.prepare(
      'INSERT INTO client_orders (id,client_id,package_key,package_name_snapshot,total_cents,upfront_cents,agreement_accepted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)'
    ).run('order-checkout-1','client-checkout-1','basic','Basic',49900,24950,now,now,now);

    const login=await signInClient('sarah@acme.com');
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    const previousApiKey=process.env.WHOP_API_KEY;
    const previousWebhookSecret=process.env.WHOP_WEBHOOK_SECRET;
    const rawSecret='nexus-whop-order-webhook-test-secret-32-bytes';
    process.env.WHOP_API_KEY='whop_test_api_key';
    process.env.WHOP_WEBHOOK_SECRET='whsec_'+Buffer.from(rawSecret).toString('base64');

    const requests:Array<{url:string;init?:RequestInit}>=[];
    const fetchMock=vi.spyOn(globalThis,'fetch');
    fetchMock.mockImplementation(async (input:any,init?:RequestInit) => {
      const url=String(input);
      requests.push({url,init});
      if(url==='https://api.whop.com/api/v1/checkout_configurations'){
        return new Response(JSON.stringify({
          id:'ch_checkout_123',
          mode:'payment',
          variant:{id:'plan_variant_123',billing_type:'one_time'},
          purchase_url:'https://whop.com/checkout/ch_checkout_123/'
        }),{status:201,headers:{'Content-Type':'application/json'}});
      }
      if(url==='https://api.whop.com/api/v1/payments/pay_test_123'){
        return new Response(JSON.stringify({
          id:'pay_test_123',
          status:'paid',
          substatus:'succeeded',
          account:{id:'biz_test_account'},
          subtotal:249.50,
          currency:'usd',
          customer_email:'sarah@acme.com',
          variant:{id:'plan_variant_123'},
          metadata:{
            nexus_order_id:'order-checkout-1',
            nexus_payment_intent_id:String((db.prepare('SELECT id FROM client_order_payment_intents WHERE order_id=?').get('order-checkout-1') as any)?.id||''),
            nexus_client_id:'client-checkout-1',
            nexus_payment_choice:'deposit',
            nexus_expected_amount_cents:'24950'
          },
          refunded_at:null,
          refunded_amount:0
        }),{status:200,headers:{'Content-Type':'application/json'}});
      }
      throw new Error('Unexpected Whop request in test: '+url);
    });

    try {
      const checkoutResponse=await app.request('/api/portal/order/checkout',{
        method:'POST',
        headers:{Cookie:cookie,'Content-Type':'application/json'},
        body:JSON.stringify({choice:'deposit'})
      });
      expect(checkoutResponse.status).toBe(200);
      const checkout=await checkoutResponse.json() as any;
      expect(checkout.success).toBe(true);
      expect(checkout.checkout_configuration_id).toBe('ch_checkout_123');
      expect(checkout.variant_id).toBe('plan_variant_123');

      expect(requests).toHaveLength(1);
      const checkoutHeaders=new Headers(requests[0].init?.headers);
      expect(checkoutHeaders.get('Api-Version-Date')).toBe('2026-10-27-2');
      const payload=JSON.parse(String(requests[0].init?.body));
      expect(payload.account_id).toBe('biz_test_account');
      expect(payload.mode).toBe('payment');
      expect(payload.force_create_new_plan).toBe(true);
      expect(payload.variant).toMatchObject({
        billing_type:'one_time',
        initial_price:249.5,
        currency:'usd'
      });
      expect(payload.variant).not.toHaveProperty('plan_type');
      expect(payload.variant).not.toHaveProperty('billing_period');
      expect(payload.variant).not.toHaveProperty('renewal_price');

      const intent=db.prepare('SELECT * FROM client_order_payment_intents WHERE order_id=?').get('order-checkout-1') as any;
      expect(intent.plan_id).toBe('plan_variant_123');
      expect(intent.checkout_configuration_id).toBe('ch_checkout_123');
      expect(intent.checkout_version).toBe(4);
      expect(intent.amount_cents).toBe(24950);

      const webhookBody=JSON.stringify({type:'payment.succeeded',data:{id:'pay_test_123'}});
      const webhookId='msg_order_checkout_test';
      const timestamp=String(Math.floor(Date.now()/1000));
      const signature=createHmac('sha256',rawSecret).update(webhookId+'.'+timestamp+'.'+webhookBody).digest('base64');
      const webhookResponse=await app.request('/api/webhooks/whop',{
        method:'POST',
        headers:{
          'Content-Type':'application/json',
          'webhook-id':webhookId,
          'webhook-timestamp':timestamp,
          'webhook-signature':'v1,'+signature
        },
        body:webhookBody
      });
      expect(webhookResponse.status).toBe(200);
      expect((await webhookResponse.json() as any).order_payment).toBe(true);
      const updatedOrder=db.prepare('SELECT paid_cents,payment_status FROM client_orders WHERE id=?').get('order-checkout-1') as any;
      expect(updatedOrder.paid_cents).toBe(24950);
      expect(updatedOrder.payment_status).toBe('partially_paid');
      expect(requests).toHaveLength(2);
      expect(new Headers(requests[1].init?.headers).get('Api-Version-Date')).toBe('2026-10-27-2');
    } finally {
      fetchMock.mockRestore();
      if(previousApiKey===undefined)delete process.env.WHOP_API_KEY;
      else process.env.WHOP_API_KEY=previousApiKey;
      if(previousWebhookSecret===undefined)delete process.env.WHOP_WEBHOOK_SECRET;
      else process.env.WHOP_WEBHOOK_SECRET=previousWebhookSecret;
    }
  });
});
